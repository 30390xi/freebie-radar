import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, test } from "node:test";

/**
 * 优化①：`matchesEntryNoise` / `shouldReview` 的 AI 设置读取
 * 从「每条候选一次」改成「每个事件一次」。
 *
 * 这里用**真实 SQL 计数**当探针（`SELECT value FROM settings WHERE key = ?` 的 prepare 次数），
 * 不 mock 任何业务函数 —— 数出来的就是实际读了几次库。同一个探针也用来证明
 * 「改前的逐条读」确实存在：按旧调用方式跑一遍，读库次数与候选条数 1:1。
 *
 * 注意：标题刻意避开 URGENT 正则（`免费领` / `限时免费` / `送\s*\d+` 等），
 * 否则会命中「限量/限时直推」分支，score 门槛就测不到了。
 */

process.env.DATABASE_PATH = ":memory:";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;

/** `getAiSettings()` / `getPushSettings()` 共用的语句；这里数的就是「设置读库」次数。 */
const SETTINGS_READ = /^\s*SELECT value FROM settings WHERE key = \?\s*$/;
let settingsReads = 0;
const originalPrepare = DatabaseSync.prototype.prepare;
(DatabaseSync.prototype as unknown as { prepare: (sql: string) => unknown }).prepare = function patchedPrepare(
  this: DatabaseSync,
  sql: string,
) {
  if (SETTINGS_READ.test(sql)) settingsReads += 1;
  return originalPrepare.call(this, sql);
};

const { migrate, run, get, closeDb } = await import("../src/server/db.ts");
const { DEFAULT_SETTINGS, aiAllowed, canEnterBatch, decide, passesPushFilters } = await import("../src/server/push.ts");
const { dispatchUserPush, flushUserBatches, saveUserPushConfig } = await import("../src/server/user-push.ts");
const { resetPushWsForTests, registerPushConnection } = await import("../src/server/push-ws.ts");
const { matchesEntryNoise } = await import("../src/server/enrich/ai.ts");
const { getAiSettings, saveAiSettings } = await import("../src/server/enrich/ai-settings.ts");

globalThis.fetch = (async () => {
  throw new Error("app 通道不应发起任何出站请求");
}) as typeof fetch;

before(() => {
  migrate();
  // 噪音初筛打开 + 一个自定义噪音词：命中 / 不命中都由用例控制
  saveAiSettings({ preFilterEnabled: true, customNoiseKeywords: ["水帖"] });
});

beforeEach(() => {
  resetPushWsForTests();
  run("DELETE FROM users");
  run("DELETE FROM items");
});

after(() => {
  resetPushWsForTests();
  (DatabaseSync.prototype as unknown as { prepare: unknown }).prepare = originalPrepare;
  closeDb();
});

let seq = 0;
type Seed = {
  title?: string;
  kind?: string;
  category?: string;
  obtain?: string;
  score?: number;
  price?: number | null;
  isFree?: boolean;
  /** null = 还没有 AI 结论（aiKeep 为空），用来走到 aiAllowed 的 aiReady 分支 */
  aiKeep?: boolean | null;
};

function seedItem(overrides: Seed = {}): number {
  seq += 1;
  const now = new Date().toISOString();
  const kind = overrides.kind ?? "freebie";
  const title = overrides.title ?? "开发者额度发放 " + seq;
  const aiKeep = overrides.aiKeep === undefined ? true : overrides.aiKeep;
  run(
    `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, summary, category, kind, score, published_at,
                        status, is_free, obtain, ai, ai_keep, codes, price, canonical_id, first_seen_at, last_seen_at)
     VALUES ('v2ex-deals', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'active', ?, ?, ?, ?, '[]', ?, NULL, ?, ?)`,
    "once-ext-" + seq,
    "https://example.com/once/" + seq,
    "once/item/" + seq,
    title,
    "once-tk-" + seq,
    overrides.category ?? "ai",
    kind,
    overrides.score ?? 90,
    now,
    overrides.isFree === false ? 0 : 1,
    overrides.obtain ?? "free",
    aiKeep === null
      ? null
      : JSON.stringify({ keep: aiKeep, kind, category: overrides.category ?? "ai", obtain: overrides.obtain ?? "free", quality: 5, reason: "用例" }),
    aiKeep === null ? null : aiKeep ? 1 : 0,
    overrides.price === undefined ? 0 : overrides.price,
    now,
    now,
  );
  return (get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id;
}

type Fresh = {
  id: number;
  title: string;
  url: string;
  score: number;
  codes: string[];
  expiresAt: null;
  publishedAt: string;
  price: number | null;
  isFree: boolean;
  aiKeep: boolean | null;
  aiReason: string | null;
  kind: string | null;
  category: string | null;
  obtain: string | null;
  summary: string;
  canonicalId: null;
};

function freshOf(id: number): Fresh {
  const row = get<{
    title: string;
    url: string;
    score: number;
    category: string | null;
    kind: string | null;
    obtain: string | null;
    price: number | null;
    is_free: number;
    ai_keep: number | null;
    published_at: string;
  }>("SELECT title, url, score, category, kind, obtain, price, is_free, ai_keep, published_at FROM items WHERE id = ?", id);
  assert.ok(row, "条目必须已落库");
  return {
    id,
    title: row.title,
    url: row.url,
    score: row.score,
    codes: [],
    expiresAt: null,
    publishedAt: row.published_at,
    price: row.price,
    isFree: row.is_free === 1,
    aiKeep: row.ai_keep === null ? null : row.ai_keep === 1,
    aiReason: null,
    kind: row.kind,
    category: row.category,
    obtain: row.obtain,
    summary: "",
    canonicalId: null,
  };
}

let userSeq = 0;
function seedAppUser(settings: Record<string, unknown> = {}): number {
  userSeq += 1;
  const now = new Date().toISOString();
  run(
    `INSERT INTO users (linuxdo_id, username, name, trust_level, disabled, rss_token, created_at, last_login_at)
     VALUES (?, ?, ?, 2, 0, ?, ?, ?)`,
    30_000 + userSeq,
    "once-tester" + userSeq,
    "Once Tester " + userSeq,
    "rss-once-" + userSeq,
    now,
    now,
  );
  const userId = (get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id;
  // 切通道必须在关闭状态下做（服务端通道护栏），所以先切再开
  saveUserPushConfig(userId, { deliverVia: "app", enabled: false });
  saveUserPushConfig(userId, {
    enabled: true,
    quietEnabled: false,
    dedupeByTitle: false,
    batchIntervalMin: 0,
    aiFallbackMode: "rule_fallback",
    ...settings,
  } as never);
  registerPushConnection(userId, { send: () => {}, close: () => {} }, "once-session-" + userSeq);
  return userId;
}

test("计数桩：一次 dispatchUserPush 处理 10 条候选，AI 设置只读 1 次（改前是每条一次）", async () => {
  const userId = seedAppUser();

  const ids = [
    // 3 条命中噪音初筛（自定义噪音词「水帖」）
    seedItem({ title: "水帖：今天随便聊聊" }),
    seedItem({ title: "水帖：这周的开销记录" }),
    seedItem({ title: "水帖：周末去哪玩" }),
    // 2 条还没有 AI 结论 —— 会走 aiAllowed → aiReady(settings) 这条分支；分数低于即时门槛
    seedItem({ title: "开发者额度发放", score: 40, aiKeep: null }),
    seedItem({ title: "对象存储额度发放", score: 40, aiKeep: null }),
    // 5 条普通候选（≥ instantScore）
    seedItem({ title: "云函数额度发放" }),
    seedItem({ title: "设计素材发放" }),
    seedItem({ title: "监控额度发放" }),
    seedItem({ title: "短信额度发放" }),
    seedItem({ title: "构建额度发放" }),
  ];
  const fresh = ids.map(freshOf);

  // 探针自证：按「改前」的调用方式逐条判定，10 条候选就是 10 次读库
  settingsReads = 0;
  for (const item of fresh) matchesEntryNoise(item.title);
  assert.equal(settingsReads, 10, "探针必须能看见逐条读取：10 条候选 = 10 次设置读库");

  // 改后：整个事件只读一次
  settingsReads = 0;
  const sent = await dispatchUserPush("v2ex-deals", fresh);
  assert.equal(settingsReads, 1, "一次投递事件只应读一次 AI 设置（改前这里是 10 次）");

  // 省掉的是重复读，不是判定：噪音仍被挡，5 条达标候选仍全部发出
  assert.equal(sent, 5, "5 条 ≥ instantScore 的候选应全部发出（maxPerInstant 默认 5）");
  const delivered = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM user_push_deliveries WHERE user_id = ? AND status = 'sent'",
    userId,
  )?.n ?? 0;
  assert.equal(delivered, 5);
  const noiseDelivered = get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM user_push_deliveries d JOIN items i ON i.id = d.item_id
      WHERE d.user_id = ? AND i.title LIKE '%水帖%'`,
    userId,
  )?.n ?? 0;
  assert.equal(noiseDelivered, 0, "噪音标题不得进入投递记录");
});

test("计数桩：一次 flushUserBatches 冲刷多条目时，AI 设置也只读 1 次", async () => {
  const userId = seedAppUser({ kinds: ["deal"], instantScore: 100, batchScore: 60, batchIntervalMin: 30, maxPerBatch: 8 });
  const ids = [
    // 3 条已有 AI 结论：aiAllowed 在 aiKeep === true 时提前返回，本来就不读设置
    seedItem({ title: "云主机特价方案", kind: "deal", score: 70 }),
    seedItem({ title: "对象存储特价方案", kind: "deal", score: 70 }),
    seedItem({ title: "监控服务特价方案", kind: "deal", score: 70 }),
    // 3 条还没有 AI 结论：会走 aiAllowed → aiReady(settings)，改前每条读一次
    seedItem({ title: "短信服务特价方案", kind: "deal", score: 70, aiKeep: null }),
    seedItem({ title: "构建服务特价方案", kind: "deal", score: 70, aiKeep: null }),
    seedItem({ title: "函数服务特价方案", kind: "deal", score: 70, aiKeep: null }),
    // 噪音条目：入队前就被 canEnterBatch 挡掉
    seedItem({ title: "水帖：今天随便聊聊", kind: "deal", score: 70 }),
  ];
  await dispatchUserPush("v2ex-deals", ids.map(freshOf));
  const queued = get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM user_push_deliveries WHERE user_id = ? AND status = 'queued'",
    userId,
  )?.n ?? 0;
  assert.equal(queued, 6, "6 条应进入攒批队列；噪音条目在 canEnterBatch 就被挡掉");

  // 探针自证：按「改前」的调用方式（不传 aiSettings）逐条判定，3 条无 AI 结论的条目 = 3 次读库
  settingsReads = 0;
  for (const item of ids.map(freshOf).filter((it) => it.aiKeep === null)) {
    aiAllowed(item, { ...DEFAULT_SETTINGS, aiFallbackMode: "rule_fallback" });
  }
  assert.equal(settingsReads, 3, "改前口径确实每条待发条目读一次设置");

  settingsReads = 0;
  const flushed = await flushUserBatches(true, userId);
  assert.equal(flushed, 6, "队列里 6 条一次冲刷发出（噪音条目根本没入队）");
  assert.equal(settingsReads, 1, "一次冲刷事件只应读一次 AI 设置（改前是每条待发条目一次）");
});

test("行为等价：显式传入的设置快照与默认参数（每条现读）判定结果逐条相等", () => {
  const s = { ...DEFAULT_SETTINGS, instantScore: 80, batchScore: 60, quietEnabled: false, aiFallbackMode: "rule_fallback" as const };
  const snapshot = getAiSettings();

  const items = [
    // 噪音 3 条（分数再高也必须被拒）
    freshOf(seedItem({ title: "水帖：今天随便聊聊", score: 95 })),
    freshOf(seedItem({ title: "水帖：这周的开销记录", score: 88 })),
    freshOf(seedItem({ title: "水帖：周末去哪玩", score: 70 })),
    // 非噪音 3 条：≥ instantScore / 介于中间 / 低于门槛
    freshOf(seedItem({ title: "云主机特价方案", score: 95 })),
    freshOf(seedItem({ title: "对象存储特价方案", score: 70 })),
    freshOf(seedItem({ title: "监控服务归档方案", score: 40 })),
  ];

  // 「改前」= 不传第五个参数（内部每条现读）；「改后」= 传事件级快照。两者必须逐条一致。
  const passBefore = items.map((it) => passesPushFilters({ ...it, sourceId: "v2ex-deals" }, s));
  const passAfter = items.map((it) => passesPushFilters({ ...it, sourceId: "v2ex-deals" }, s, snapshot));
  assert.deepEqual(passAfter, passBefore, "passesPushFilters 结果必须逐条一致");

  const decideBefore = items.map((it) => decide(it, s, [], null));
  const decideAfter = items.map((it) => decide(it, s, [], null, snapshot));
  assert.deepEqual(decideAfter, decideBefore, "decide 结果必须逐条一致");

  const batchBefore = items.map((it, i) => canEnterBatch(it, s, decideBefore[i]!));
  const batchAfter = items.map((it, i) => canEnterBatch(it, s, decideAfter[i]!, snapshot));
  assert.deepEqual(batchAfter, batchBefore, "canEnterBatch 结果必须逐条一致");

  // 噪音确实被拒（否则上面的「相等」毫无意义）
  assert.deepEqual(decideAfter.slice(0, 3).map((d) => d.push), [false, false, false]);
  assert.deepEqual(decideAfter.slice(3).map((d) => d.push), [true, false, false]);

  // 传进去的快照确实被使用：关掉 preFilterEnabled 后同一条噪音不再被噪音规则拦下
  const lax = { ...snapshot, preFilterEnabled: false };
  assert.equal(decide(items[0]!, s, [], null, snapshot).push, false, "默认快照下噪音被拒");
  assert.equal(decide(items[0]!, s, [], null, lax).push, true, "关掉初筛后同一条不再被噪音规则拒绝 —— 说明参数真的被读了，不是摆设");

  // 快照读第 2 次仍是同一个值（「只读一次」没有留下脏状态）
  assert.deepEqual(getAiSettings(), snapshot);
});
