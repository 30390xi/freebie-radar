import assert from "node:assert/strict";
import { after, before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
// 与 ingest-drops.test.ts 一致：导入 collectors/index.ts 会连带加载推送/调度模块
process.env.NODE_ENV = "test";
process.env.SITE_MODE = "selfhost";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const { migrate, closeDb, get } = await import("../src/server/db.ts");
const { DEFAULT_RETENTION, getRetention, saveRetention, runCleanup } = await import("../src/server/retention.ts");
const { ensureSources, ingestItems } = await import("../src/server/collectors/index.ts");
type RawItem = import("../src/server/collectors/types.ts").RawItem;

before(() => {
  migrate();
  ensureSources();
});

after(() => {
  // 本文件改的是全局 settings，跑完复位，别把默认值留给后续用例
  saveRetention(DEFAULT_RETENTION);
  closeDb();
});

function item(over: Partial<RawItem> & { externalId: string; url: string; title: string }): RawItem {
  return { summary: "", author: null, ...over } as RawItem;
}

/**
 * 插入线（staleCutoffMs）= max(min(itemDays, keptDays), 7) 天。
 *
 * 断言方式刻意不重抄这个表达式：在期望线两侧各放一条（线内 1 天 / 线外 1 天），
 * 看 drops.stale 落在哪一条上。差 2 天对「取 min 还是取 keptDays」「有没有 7 天地板」
 * 都足够敏感，同时改表达式时不用跟着改测试。
 */
const CASES: { itemDays: number; keptDays: number; expectDays: number; note: string }[] = [
  { itemDays: 7, keptDays: 30, expectDays: 7, note: "itemDays < keptDays 时取 itemDays，不再跟着 keptDays 放水" },
  { itemDays: 60, keptDays: 180, expectDays: 60, note: "默认配置（60/180）：插入线与 60 天的删除线对齐" },
  { itemDays: 1, keptDays: 5, expectDays: 7, note: "地板生效：min 出 1 天也要抬到 7 天" },
];

for (const c of CASES) {
  test(`插入线 = max(min(itemDays,keptDays),7)：itemDays=${c.itemDays} keptDays=${c.keptDays} → ${c.expectDays} 天`, () => {
    saveRetention({ itemDays: c.itemDays, keptDays: c.keptDays });
    const inside = new Date(Date.now() - (c.expectDays - 1) * 86_400_000).toISOString();
    const outside = new Date(Date.now() - (c.expectDays + 1) * 86_400_000).toISOString();
    const tag = `${c.itemDays}-${c.keptDays}`;

    const res = ingestItems("v2ex-deals", [
      item({
        externalId: `line-in-${tag}`,
        url: `https://www.v2ex.com/t/line-in-${tag}`,
        title: `插入线以内第 ${c.expectDays - 1} 天的免费福利 ${tag}`,
        publishedAt: inside,
      }),
      item({
        externalId: `line-out-${tag}`,
        url: `https://www.v2ex.com/t/line-out-${tag}`,
        title: `插入线以外第 ${c.expectDays + 1} 天的旧帖 ${tag}`,
        publishedAt: outside,
      }),
    ]);

    // 只有线外那条算 stale，线内那条正常入库 —— 两侧都要断言，否则「两条都丢」也能过
    assert.equal(res.drops.stale, 1, `${c.note}（线外 ${c.expectDays + 1} 天前应记 stale）`);
    assert.equal(res.inserted, 1, `${c.note}（线内 ${c.expectDays - 1} 天前应入库）`);
    assert.deepEqual(res.drops, { invalid: 0, existing: 0, stale: 1, unique: 0 });
  });
}

/** 按 (source, external_id) 读一行：清理是物理删，读不到就等于被删了 */
function readRow(externalId: string) {
  return (
    get<{ id: number; first_seen_at: string; deleted_at: string | null }>(
      "SELECT id, first_seen_at, deleted_at FROM items WHERE source_id = 'v2ex-deals' AND external_id = ?",
      externalId,
    ) ?? null
  );
}

/** 每次反推换个前缀：探针条目一旦入库，下一轮同样 id 会先走 existing，反推就永远等不到 stale */
let probeSeq = 0;

/**
 * 从行为反推插入线天数，**不抄表达式**：age = d 天 + 30 分钟时，`stale` 成立的最小 d 就是插入线天数
 * （30 分钟足够把「第 d 天整点」和边界分开，又不会跨到 d+1）。
 */
function insertionLineDays(): number {
  const run = (probeSeq += 1);
  for (let d = 1; d <= 40; d += 1) {
    const res = ingestItems("v2ex-deals", [
      item({
        externalId: `probe-line-${run}-${d}`,
        url: `https://www.v2ex.com/t/probe-line-${run}-${d}`,
        title: `插入线探针 run${run} 第 ${d} 天`,
        publishedAt: new Date(Date.now() - d * 86_400_000 - 1_800_000).toISOString(),
      }),
    ]);
    if (res.drops.stale === 1) return d;
  }
  throw new Error("40 天内没有探到插入线边界");
}

/**
 * churn 不变量（A：7/30）：插入线以内的条目不该被「清理删掉 → 下一轮又插回来」。
 *
 * 样本 published_at = now − 3 天 < itemDays=7，所以清理计划「过期非福利条目」不该命中它；
 * 第二轮采集必须走 existing（inserted=0），first_seen_at 原样不动。
 *
 * 注意分工：样本 published_at = now − 3 天在 7/30 下不碰插入线，因此本用例在**新旧公式下都绿**；
 * 插入线的公式回归由前面三组参数化用例兜（旧写法 max(keptDays,7) 下 7/30 与 60/180 两组会红）。
 * 别因为本用例通过就以为公式被守住了 —— 删掉参数化用例时，A 兜不住。
 */
test("churn 不变量 A（7/30）：插入线以内的条目清理后仍在，再采集走 existing 且 first_seen_at 不变", () => {
  saveRetention({ itemDays: 7, keptDays: 30 });
  const ret = getRetention();
  // 关系断言（比单点行为更抗重构）：7/30 下插入线 >= itemDays=7，非 ai_keep 的删除线同样是 7 天
  const line = insertionLineDays();
  assert.ok(line >= ret.itemDays, `${ret.itemDays}/${ret.keptDays}：插入线 ${line} 天应 >= itemDays ${ret.itemDays}`);
  const raw = item({
    externalId: "churn-a",
    url: "https://www.v2ex.com/t/churn-a",
    title: "三天前的免费福利（churn A）",
    publishedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  });

  const first = ingestItems("v2ex-deals", [raw]);
  assert.equal(first.inserted, 1);
  const before = readRow("churn-a");
  assert.ok(before, "首轮应入库");

  // 3 天 < itemDays=7：清理计划不该碰它
  runCleanup();
  const kept = readRow("churn-a");
  assert.ok(kept, "3 天 < itemDays=7，清理不该删这条");
  assert.equal(kept.id, before.id, "行没被删过，id 不该变");
  assert.equal(kept.first_seen_at, before.first_seen_at);

  // 再采同一批：走 existing，不是「删掉再插入」，first_seen_at 必须原样
  const second = ingestItems("v2ex-deals", [raw]);
  assert.equal(second.inserted, 0, "条目还在库里，第二轮不该插入");
  assert.equal(second.drops.existing, 1);
  assert.equal(readRow("churn-a")?.first_seen_at, before.first_seen_at, "first_seen_at 不该被重置");
});

/**
 * churn 现状（B：1/5，地板把插入线托在 7 天）——**这条断言的是「churn 会发生」，记录现状，不是期望行为**。
 *
 * 清理线跟着 itemDays 缩到 1 天，插入线却是 7 天，于是 1~7 天这一段必然被「清理删掉 → 下一轮
 * 采集又插回来」，first_seen_at 反复重置、AI 分类重复消耗。这就是 7 天地板的代价，也是 docs
 * 里「对齐前提 min(itemDays,keptDays) ≥ 7」那段的证据。
 *
 * 它与 A 记的是两个方向的**现有事实**，两条都正常通过 —— CI 里不放故意红的用例，否则以后分不清
 * 「已知坏配置」和「真回归」。要消灭这段 churn 只能把 itemDays 抬到 ≥ 7（或改地板），届时这条
 * 用例应当跟着反过来写，而不是删掉或改成 A 的孪生。
 */
test("churn 现状 B（1/5）：插入线以内、比 itemDays 老的条目被清理删除后又插回来，first_seen_at 被重置", async () => {
  saveRetention({ itemDays: 1, keptDays: 5 });
  const ret = getRetention();
  // 关系断言：1/5 下地板接管，插入线 7 天 > itemDays=1 —— [itemDays, 7) 这一段正是 churn 区
  const line = insertionLineDays();
  assert.ok(
    line > ret.itemDays,
    `${ret.itemDays}/${ret.keptDays}：插入线 ${line} 天应 > itemDays ${ret.itemDays}（[${ret.itemDays}, 7) 会 churn）`,
  );
  const raw = item({
    externalId: "churn-b",
    url: "https://www.v2ex.com/t/churn-b",
    title: "三天前的免费福利（churn B）",
    publishedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  });

  const first = ingestItems("v2ex-deals", [raw]);
  assert.equal(first.inserted, 1);
  const before = readRow("churn-b");
  assert.ok(before, "首轮应入库");

  // 3 天 > itemDays=1：「过期非福利条目」计划物理删掉它
  runCleanup();
  assert.equal(readRow("churn-b"), null, "3 天 > itemDays=1，清理会物理删掉这条");

  // first_seen_at 是 ISO 毫秒串：先把时钟推开，避免同毫秒重插导致的字符串相同掩盖 churn
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = ingestItems("v2ex-deals", [raw]);
  assert.notEqual(second.inserted, 0, "churn：条目被删掉后又被插回来");
  const reinserted = readRow("churn-b");
  assert.ok(reinserted, "第二轮应重新入库");
  assert.notEqual(reinserted.id, before.id, "这是一行新行，不是原来那行");
  assert.notEqual(reinserted.first_seen_at, before.first_seen_at, "first_seen_at 被重置 = churn 的直接证据");
});
