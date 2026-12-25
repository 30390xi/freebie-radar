import assert from "node:assert/strict";
import { before, test } from "node:test";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
Object.assign(process.env, {
  SITE_MODE: "selfhost",
  NODE_ENV: "test",
  ADMIN_TOKEN: "",
  AI_BASE_URL: "",
  AI_MODEL: "",
  AI_API_KEY: "",
  PUSH_CHANNEL: "none",
  ENABLE_SCHEDULER: "false",
});

const db = await import("../src/server/db.ts");
const { dedupeByTitle, extractIssueIndexes, extractPlatformBrands, TitleDeduper } = await import(
  "../src/server/enrich/dedup.ts"
);
const { hasRelevanceOverlap, dedupeKeptItemsWithAi } = await import("../src/server/enrich/ai-dedup.ts");
const { reconcileRecentCanonicalClusters } = await import("../src/server/enrich/canonical-reconcile.ts");
const { registerApi, resetClusterIndexCacheForTests, resetFeedRepsCacheForTests } = await import(
  "../src/server/routes.ts"
);
const { ensureSources } = await import("../src/server/collectors/index.ts");

before(() => {
  db.migrate();
  ensureSources();
});

const insertItem = (o: {
  id: number;
  title: string;
  summary?: string;
  category?: string | null;
  kind?: string | null;
  score?: number;
  canonicalId?: number | null;
  aiKeep?: number | null;
  titleKey?: string;
  publishedAt?: string;
  sourceId?: string;
}) => {
  const at = o.publishedAt ?? new Date().toISOString();
  db.run(
    `INSERT INTO items (id, source_id, external_id, url, url_key, title, title_key, summary, category, kind, score,
                        is_free, obtain, status, ai_keep, canonical_id, first_seen_at, last_seen_at, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'free', 'active', ?, ?, ?, ?, ?)`,
    o.id,
    o.sourceId ?? "rss-fixture",
    `ext-${o.id}`,
    `https://example.invalid/${o.id}`,
    `example.invalid/${o.id}`,
    o.title,
    o.titleKey ?? `tk-${o.id}-unique`,
    o.summary ?? "",
    o.category ?? "game",
    o.kind ?? "freebie",
    o.score ?? 60,
    o.aiKeep === undefined ? 1 : o.aiKeep,
    o.canonicalId ?? null,
    at,
    at,
    at,
  );
};

test("平台别名与期数序号归一：E宝/Epic 同一品牌，第九款/第9款 同一序号，#N 与第N期/弹/波 不再算期数", () => {
  assert.deepEqual([...extractPlatformBrands("E宝第9款开箱：《星之海》0元领")], ["epic"]);
  assert.deepEqual([...extractPlatformBrands("epic连送游戏第九款")], ["epic"]);
  assert.deepEqual([...extractIssueIndexes("E宝第9款开箱：《星之海》0元领")], ["idx:9"]);
  assert.deepEqual([...extractIssueIndexes("epic连送游戏第九款")], ["idx:9"]);
  assert.equal(extractIssueIndexes("神秘遊戲 #9《星之海》暮光版").size, 0, "裸 #N 是话题号/楼层号，不再做期数桥接");
  assert.equal(extractIssueIndexes("Epic 周报第1期：《游戏A》").size, 0, "第 N 期是栏目名，不再做期数桥接");
  assert.equal(extractIssueIndexes("Epic 第2弹：《游戏A》").size, 0, "第 N 弹噪声大，不再做期数桥接");
  assert.equal(extractIssueIndexes("Epic 第3波福利").size, 0, "第 N 波噪声大，不再做期数桥接");
  assert.deepEqual([...extractIssueIndexes("Epic 第8款免费领取：《奥日》")], ["idx:8"]);
  assert.equal(extractIssueIndexes("Epic 喜加一：《斗阵骑士》").size, 0, "喜加一是数量不是期数");
});

test("TitleDeduper：E宝第9款与 epic连送游戏第九款纯文本层直接 union，第8款/Steam 不误并", () => {
  const now = new Date().toISOString();
  const entries = [
    { id: 1, title: "E宝第9款开箱：年度佳作《星之海》0元领，明晚0点下架", category: "game", kind: "freebie", publishedAt: now },
    { id: 2, title: "epic连送游戏第九款", category: "game", kind: "freebie", publishedAt: now },
    { id: 3, title: "Epic 第8款免费领取：《奥日与黑暗森林》", category: "game", kind: "freebie", publishedAt: now },
    { id: 4, title: "Steam 喜加一：肉鸽射击游戏《CyberArena》转付费前免费领", category: "game", kind: "freebie", publishedAt: now },
  ];
  const deduper = new TitleDeduper(entries, []);
  assert.equal(deduper.rootOf(entries[0]!), deduper.rootOf(entries[1]!), "E宝第9款 与 第九款 应合并");
  assert.notEqual(deduper.rootOf(entries[2]!), deduper.rootOf(entries[0]!), "第8款不应并入第9款");
  assert.notEqual(deduper.rootOf(entries[3]!), deduper.rootOf(entries[0]!), "Steam 游戏不应并入 Epic 第9款");
  const out = dedupeByTitle(entries);
  assert.equal(out.some((e) => e.id === 2), false);
});

test("语义预筛：1 条 epic连送游戏第九款能命中《星之海》第9款锚点，完全无关候选不送 LLM", () => {
  const anchor = { title: "Epic游戏商城假日特卖第9款免费领取：《星之海》，明日为神秘游戏" };
  assert.equal(hasRelevanceOverlap({ title: "epic连送游戏第九款", summary: "epic连送游戏第九款" }, [anchor]), true);
  assert.equal(hasRelevanceOverlap({ title: "《星之海：日落版》限时免费" }, [anchor]), true);
  assert.equal(hasRelevanceOverlap({ title: "阿里云免费领取 3 个月 ECS 云服务器", summary: "云主机体验" }, [anchor]), false);
});

test("dedupeKeptItemsWithAi：单条候选有交集时仍必须送 LLM 比对并写回 canonical_id", async (t) => {
  const now = new Date().toISOString();
  insertItem({ id: 1, title: "B站免费送所有人大会员", summary: "", category: "media", kind: "freebie", score: 90, publishedAt: now });
  insertItem({ id: 2, title: "哔哩哔哩为庆祝BLG夺冠赠送大会员", summary: "", category: "media", kind: "freebie", score: 80, publishedAt: now });
  const settings = {
    enabled: true,
    baseUrl: "https://ai-dedup.invalid/v1",
    apiKey: "",
    model: "fixture",
    timeoutSec: 10,
    aiDedupEnabled: true,
    aiDedupWindowHours: 48,
  };
  let calls = 0;
  let seenCandidates: Array<{ id: number }> = [];
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const payload = JSON.parse(body.messages[1]!.content) as { candidates: Array<{ id: number }> };
    seenCandidates = payload.candidates;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify([{ index: 0, duplicateOfId: 1, reason: "同为B站夺冠送大会员" }]) } }],
      }),
      { headers: { "content-type": "application/json" } },
    );
  });
  await dedupeKeptItemsWithAi([2], settings as never);
  assert.equal(calls, 1, "即使只有 1 条候选，有语义交集也必须调用 LLM");
  assert.deepEqual(seenCandidates.map((c) => c.id), [2]);
  const row = db.get<{ canonical_id: number | null }>("SELECT canonical_id FROM items WHERE id = 2");
  assert.equal(row?.canonical_id, 1);
});

test("reconcileRecentCanonicalClusters：5 条漏并的《星之海》/第9款全部并入 292760 簇，网盘/Steam/第8款不误并且幂等", () => {
  db.run("DELETE FROM items");
  const now = new Date().toISOString();
  const base = { category: "game", aiKeep: 1, publishedAt: now };

  // 已存在的簇：根 292760 + 3 个成员
  insertItem({ ...base, id: 292760, title: "Epic游戏商城假日特卖第9款免费领取：《星之海》，明日为神秘游戏", kind: "info", score: 70, canonicalId: 292760 });
  insertItem({ ...base, id: 292927, title: "Epic 圣诞喜加一：原价 165 元《星之海：日落版》游戏免费领", kind: "freebie", score: 88, canonicalId: 292760 });
  insertItem({ ...base, id: 293219, title: "Epic 限时免费 截止于2026/12/26 00:00", kind: "freebie", score: 75, canonicalId: 292760 });
  insertItem({ ...base, id: 293621, title: "喜加二｜EPIC 圣诞限免（12.25）:「星之海：日落版」和Calico", kind: "freebie", score: 78, canonicalId: 292760 });

  // 线上 5 条 canonical_id 为 NULL 的真实漏并条目
  insertItem({ ...base, id: 294257, title: "E宝第9款开箱：年度佳作《星之海》0元领，明晚0点下架", kind: "freebie", score: 89 });
  insertItem({ ...base, id: 294226, title: "epic连送游戏第九款", summary: "epic连送游戏第九款", kind: "freebie", score: 80 });
  insertItem({ ...base, id: 293140, title: "【2026-12-24】新闻汇总:Epic游戏商城假日特卖第9款免费领取：《星之海》", kind: "freebie", score: 72 });
  insertItem({ ...base, id: 292992, title: "EPIC喜+1 | 假日特卖第9款免费领取《星之海：日落版》【仅24小时】【截止至12月26日0点】", kind: "deal", score: 76 });
  insertItem({ ...base, id: 292600, title: "【預告】Epic Games 2026 假期特賣神秘遊戲 #9《星之海》暮光版", kind: "info", score: 68 });

  // 反向用例：网盘资源 / Steam 游戏 / Epic 第8款
  insertItem({ ...base, id: 219979, title: "星之海 v1.1.53063 全DLC PC/手机双端", category: "pan", kind: "deal", score: 95 });
  insertItem({ ...base, id: 295001, title: "Steam 喜加一：肉鸽射击游戏《CyberArena》转付费前免费领", kind: "freebie", score: 80 });
  insertItem({ ...base, id: 295002, title: "Epic 第8款免费领取：《奥日与黑暗森林》", kind: "freebie", score: 75 });

  const t0 = performance.now();
  const first = reconcileRecentCanonicalClusters({ nowMs: Date.now() });
  const elapsed = performance.now() - t0;
  assert.equal(first.linked, 5, "5 条漏并条目应被并入簇");
  assert.ok(elapsed < 200, `单次补聚类应远小于 200ms，实际 ${elapsed.toFixed(1)}ms`);

  const canonicalOf = (id: number) =>
    db.get<{ canonical_id: number | null }>("SELECT canonical_id FROM items WHERE id = ?", id)?.canonical_id ?? null;
  for (const id of [294257, 294226, 293140, 292992, 292600, 292927, 293219, 293621]) {
    assert.equal(canonicalOf(id), 292760, `#${id} 应并入 292760 簇`);
  }
  assert.equal(canonicalOf(292760), 292760);
  assert.equal(canonicalOf(219979), null, "网盘资源不得并入 Epic 限免簇");
  assert.equal(canonicalOf(295001), null, "Steam 游戏不得并入 Epic 限免簇");
  assert.equal(canonicalOf(295002), null, "Epic 第8款不得并入第9款簇");

  const second = reconcileRecentCanonicalClusters({ nowMs: Date.now() });
  assert.equal(second.linked, 0, "重复执行必须幂等");
});

test("reconcileRecentCanonicalClusters：绝不改写任何已有的非 NULL canonical_id，只挂 NULL 新条目", () => {
  db.run("DELETE FROM items");
  const now = new Date().toISOString();
  const base = { category: "game", aiKeep: 1, publishedAt: now };
  // 两个已存在的不同簇（标题都含「Epic 第9款」+《星之海》，故意落进同一 bucket 组）
  insertItem({ ...base, id: 10, title: "Epic 第9款免费领取：《星之海》", score: 70, canonicalId: 10 });
  insertItem({ ...base, id: 20, title: "Epic 第9款《星之海：日落版》限时免费", score: 90, canonicalId: 20 });
  // 一条尚未入簇的同主题新条目
  insertItem({ ...base, id: 30, title: "E宝第9款开箱：《星之海》0元领", score: 80 });

  const canonicalOf = (id: number) =>
    db.get<{ canonical_id: number | null }>("SELECT canonical_id FROM items WHERE id = ?", id)?.canonical_id ?? null;

  const first = reconcileRecentCanonicalClusters({ nowMs: Date.now() });
  assert.equal(canonicalOf(10), 10, "既有簇 10 的根不得被改写");
  assert.equal(canonicalOf(20), 20, "既有簇 20 的根不得被改写（不整簇吞并）");
  assert.equal(first.linked, 1, "只有 NULL 新条目应被挂接");
  assert.notEqual(canonicalOf(30), null, "NULL 新条目应挂到目标根");
  assert.equal(canonicalOf(30), 10, "目标根取已有根中最小 id");

  const second = reconcileRecentCanonicalClusters({ nowMs: Date.now() });
  assert.equal(second.linked, 0, "重复执行必须幂等");
});

test("reconcileRecentCanonicalClusters：组内全是 NULL 时目标根自指，且幂等", () => {
  db.run("DELETE FROM items");
  const now = new Date().toISOString();
  const base = { category: "game", aiKeep: 1, publishedAt: now };
  insertItem({ ...base, id: 40, title: "Epic 第9款免费领取：《星之海》", score: 60 });
  insertItem({ ...base, id: 50, title: "E宝第9款《星之海》0元领", score: 80 });
  const first = reconcileRecentCanonicalClusters({ nowMs: Date.now() });
  const canonicalOf = (id: number) =>
    db.get<{ canonical_id: number | null }>("SELECT canonical_id FROM items WHERE id = ?", id)?.canonical_id ?? null;
  assert.equal(first.linked, 2);
  assert.equal(canonicalOf(50), 50, "无既有根时选 score 最高者做根，根自指");
  assert.equal(canonicalOf(40), 50);
  assert.equal(reconcileRecentCanonicalClusters({ nowMs: Date.now() }).linked, 0, "重复执行必须幂等");
});

test("列表折叠与 N 个来源对齐 canonical_id：跨 kind 4 条只出 1 条代表，related 展开 N-1 条", async () => {
  db.run("DELETE FROM items");
  const app = new Hono();
  registerApi(app);
  const base = new Date(Date.now() - 3600_000).toISOString();
  const t = (min: number) => new Date(Date.parse(base) + min * 60_000).toISOString();

  // 同一 canonical 簇 500：kind 分别为 info / freebie / deal / freebie，分数最高者最新
  insertItem({ id: 500, title: "Epic 第9款：《星之海》来源A", titleKey: "canon-cluster-a", category: "game", kind: "info", score: 70, canonicalId: 500, publishedAt: t(1) });
  insertItem({ id: 501, title: "Epic 第9款：《星之海》来源B", titleKey: "canon-cluster-b", category: "game", kind: "freebie", score: 89, canonicalId: 500, publishedAt: t(4) });
  insertItem({ id: 502, title: "Epic 第9款：《星之海》来源C", titleKey: "canon-cluster-c", category: "game", kind: "deal", score: 80, canonicalId: 500, publishedAt: t(2) });
  insertItem({ id: 503, title: "Epic 第9款：《星之海》来源D", titleKey: "canon-cluster-d", category: "game", kind: "freebie", score: 60, canonicalId: 500, publishedAt: t(3) });
  // 未入簇条目保持原行为
  insertItem({ id: 600, title: "独立未入簇条目", titleKey: "solo-600-unique", category: "game", kind: "freebie", score: 50, publishedAt: t(0) });

  resetClusterIndexCacheForTests();
  resetFeedRepsCacheForTests();

  const res = await app.request("/api/items?merge=1&limit=50", { headers: { "cache-control": "no-cache" } });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { items: Array<{ id: number; dupCount: number }> };
  const clusterItems = body.items.filter((i) => [500, 501, 502, 503].includes(i.id));
  assert.equal(clusterItems.length, 1, "同 canonical_id 的跨 kind 4 条只应出 1 条代表");
  assert.equal(clusterItems[0]!.dupCount, 4, "徽标 N 个来源应等于簇内可见成员数");
  const solo = body.items.find((i) => i.id === 600);
  assert.ok(solo, "未入簇条目应正常出现");
  assert.equal(solo!.dupCount, 1);

  const repId = clusterItems[0]!.id;
  const relRes = await app.request(`/api/items/${repId}/related`, { headers: { "cache-control": "no-cache" } });
  assert.equal(relRes.status, 200);
  const rel = (await relRes.json()) as { items: Array<{ id: number }> };
  assert.equal(rel.items.length, 3, "related 展开应正好是 N-1 条");
  const relIds = new Set(rel.items.map((i) => i.id));
  for (const id of [500, 501, 502, 503]) {
    if (id !== repId) assert.ok(relIds.has(id), `related 应包含 #${id}`);
  }
});
