import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

/**
 * 个人推送的 `app` 通道（仅服务端）。
 *
 * 钉住四件事：
 *   1. 只配 app 的用户确实收到「按自己规则」筛出来的条目，且同一条不会被全站广播再推一遍；
 *   2. `enabled: true` 不再要求 Bot Token / Chat ID；
 *   3. `copyFromGlobal` 与通道无关：显式请求即整份覆盖五项，**绝不改通道也不改开关**；
 *      通道切换（任何方向）开着推送都算拒绝（`channel_locked`），且拒绝时零副作用；
 *   4. 离线（0 连接）的 app 用户在派发阶段就被跳过：不落 deliveries、不动 consecutive_fails。
 */

process.env.DATABASE_PATH = ":memory:";
process.env.PUSH_CHANNEL = "none";
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_CHAT_ID;
process.env.ENABLE_SCHEDULER = "false";

const { migrate, run, get, all, closeDb } = await import("../src/server/db.ts");
const { DEFAULT_SETTINGS, normalizeSettings, savePushSettings, getPushSettings } = await import("../src/server/push.ts");
const { dispatchUserPush, getUserPushConfig, ruleSetOf, saveUserPushConfig, saveUserPushConfigWithReceipt } = await import(
  "../src/server/user-push.ts"
);
const { broadcastGlobalPush, pushSocketConnectionCount, registerPushConnection, resetPushWsForTests, toPushItemPayload } =
  await import("../src/server/push-ws.ts");

/** app 用户不该有任何出站请求：这里的 stub 只负责在出现时把 URL 记下来。 */
const outbox: string[] = [];
globalThis.fetch = (async (url: string | URL | Request) => {
  outbox.push(String(url));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

before(() => {
  migrate();
});

beforeEach(() => {
  outbox.length = 0;
  resetPushWsForTests();
  run("DELETE FROM users");
  run("DELETE FROM items");
});

after(() => {
  resetPushWsForTests();
  closeDb();
});

let itemSeq = 0;
type ItemSeed = {
  title?: string;
  kind?: string;
  category?: string;
  obtain?: string;
  score?: number;
  price?: number | null;
  isFree?: boolean;
  sourceId?: string;
};

function seedItem(overrides: ItemSeed = {}): number {
  itemSeq += 1;
  const now = new Date().toISOString();
  const kind = overrides.kind ?? "freebie";
  const title = overrides.title ?? "免費領取開發者額度 " + itemSeq;
  run(
    `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, summary, category, kind, score, published_at,
                        status, is_free, obtain, ai, ai_keep, codes, price, canonical_id, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'active', ?, ?, ?, 1, '[]', ?, NULL, ?, ?)`,
    overrides.sourceId ?? "v2ex-deals",
    "app-ext-" + itemSeq,
    "https://example.com/app/" + itemSeq,
    "app/item/" + itemSeq,
    title,
    "app-tk-" + itemSeq,
    overrides.category ?? "ai",
    kind,
    overrides.score ?? 85,
    now,
    overrides.isFree === false ? 0 : 1,
    overrides.obtain ?? "free",
    JSON.stringify({ keep: true, kind, category: overrides.category ?? "ai", obtain: overrides.obtain ?? "free", quality: 5, reason: "用例" }),
    overrides.price === undefined ? 0 : overrides.price,
    now,
    now,
  );
  return (get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id;
}

function freshOf(id: number, overrides: ItemSeed = {}) {
  const row = get<{
    title: string;
    url: string;
    score: number;
    category: string | null;
    kind: string | null;
    obtain: string | null;
    price: number | null;
    is_free: number;
    published_at: string;
  }>("SELECT title, url, score, category, kind, obtain, price, is_free, published_at FROM items WHERE id = ?", id);
  assert.ok(row, "条目必须已经落库（dispatchUserPush 的 fresh 参数与库内行一致）");
  return {
    id,
    title: row.title,
    url: row.url,
    score: row.score,
    codes: [] as string[],
    expiresAt: null,
    publishedAt: row.published_at,
    price: row.price,
    isFree: row.is_free === 1,
    aiKeep: true,
    aiReason: "用例",
    kind: row.kind,
    category: row.category,
    obtain: row.obtain,
    summary: "",
    canonicalId: null,
    ...overrides,
  };
}

let userSeq = 0;
function seedUser(): number {
  userSeq += 1;
  const now = new Date().toISOString();
  run(
    `INSERT INTO users (linuxdo_id, username, name, trust_level, disabled, rss_token, created_at, last_login_at)
     VALUES (?, ?, ?, 2, 0, ?, ?, ?)`,
    20_000 + userSeq,
    "app-tester" + userSeq,
    "App Tester " + userSeq,
    "rss-app-" + userSeq,
    now,
    now,
  );
  return (get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id;
}

type FakeConnection = { sent: string[] };

/** 注册一条假的 App 长连接（不经过 HTTP 升级，直接进连接表）。 */
function connectApp(userId: number): FakeConnection {
  const connection: FakeConnection = { sent: [] };
  registerPushConnection(
    userId,
    { send: (data: string) => connection.sent.push(data), close: () => {} },
    `app-session-${userId}-${connection.sent.length}`,
  );
  return connection;
}

function itemMessages(connection: FakeConnection): Array<{ item: { id: number } }> {
  return connection.sent
    .map((raw) => JSON.parse(raw) as { type: string; item?: { id: number } })
    .filter((message): message is { type: "item"; item: { id: number } } => message.type === "item");
}

/** 只配 app 通道的通用设置：静默关掉、攒批关掉、AI 用规则兜底，保证派发结果只由用例决定。 */
const APP_BASE = {
  quietEnabled: false,
  dedupeByTitle: false,
  batchIntervalMin: 0,
  aiFallbackMode: "ignore_ai" as const,
};

/**
 * 把用户切到 app 通道并开启，**必须分两步**：服务端不允许在开启状态下换通道
 * （会静默改掉投递去向）。第一步切通道且 enabled=false，第二步再开启。
 */
function enableApp(userId: number, extra: Record<string, unknown> = {}) {
  saveUserPushConfig(userId, { deliverVia: "app", enabled: false });
  return saveUserPushConfig(userId, { ...extra, enabled: true });
}

test("端到端：只配 app 的用户按自己规则收到命中项，同一批条目不会被全站广播再推一遍", async () => {
  const userId = seedUser();
  enableApp(userId, { ...APP_BASE, kinds: ["deal"], instantScore: 80, batchScore: 60 });
  const plainUser = seedUser(); // 没有任何个人配置的在线用户，用来证明全站广播这条路仍然通

  const first = connectApp(userId);
  const second = connectApp(userId);
  const plain = connectApp(plainUser);
  assert.equal(pushSocketConnectionCount(userId), 2);

  const hitA = seedItem({ title: "雲端主機特價 50 元", kind: "deal", score: 85, price: 0, isFree: true });
  const hitB = seedItem({ title: "物件存儲限時特價", kind: "deal", score: 90, price: 0, isFree: true });
  const miss = [
    seedItem({ title: "免費領取開發者額度", kind: "freebie", score: 95 }),
    seedItem({ title: "免費領取設計素材包", kind: "freebie", score: 88 }),
    seedItem({ title: "免費領取雲端試用", kind: "freebie", score: 82 }),
  ];

  const fresh = [hitA, hitB, ...miss].map((id) => freshOf(id));
  const sent = await dispatchUserPush("v2ex-deals", fresh);

  assert.equal(sent, 2, "只应派出两条命中 kinds:['deal'] 的条目");
  assert.equal(itemMessages(first).length, 2, "第 1 条连接应收到恰好 2 条");
  assert.equal(itemMessages(second).length, 2, "第 2 条连接应收到恰好 2 条");
  assert.deepEqual(itemMessages(first).map((m) => m.item.id).sort((a, b) => a - b), [hitA, hitB].sort((a, b) => a - b));
  assert.equal(outbox.length, 0, "app 通道不外发，不应出现任何 HTTP 请求");

  // 1) 同一批条目走全站广播：A 有 enabled=1 的个人配置，必须被排除
  const deliveredSame = broadcastGlobalPush(fresh.map(toPushItemPayload));
  assert.equal(deliveredSame, fresh.length, "全站广播只应命中那个没有个人配置的在线用户");
  assert.equal(itemMessages(first).length, 2, "个人推送过的那批条目不能再经全站广播重复到达 A");
  assert.equal(itemMessages(second).length, 2);
  assert.equal(itemMessages(plain).length, fresh.length);

  // 2) 换一批 A 从没收到过的条目：仍然只到 B —— 说明排除靠的是「有 enabled 个人配置」，不是去重记忆
  const globalOnly = [seedItem({ title: "全站广播專用條目一", kind: "deal", score: 99 })].map((id) => freshOf(id));
  const deliveredOther = broadcastGlobalPush(globalOnly.map(toPushItemPayload));
  assert.equal(deliveredOther, 1, "只有 1 条无个人配置的连接应该收到");
  assert.equal(itemMessages(first).length, 2, "有个人配置的 app 用户不该收到全站广播");
  assert.equal(itemMessages(plain).length, fresh.length + 1);
});

test("saveUserPushConfig：无 Bot Token / Chat ID 时 deliverVia=app 也能开启并落库 enabled=1", () => {
  const userId = seedUser();
  const cfg = enableApp(userId);

  assert.equal(cfg.enabled, true);
  assert.equal(cfg.hasToken, false);
  assert.equal(cfg.chatId, "");
  assert.equal(cfg.settings.deliverVia, "app");

  const row = get<{ enabled: number; bot_token_enc: string | null; chat_id: string; settings: string }>(
    "SELECT enabled, bot_token_enc, chat_id, settings FROM user_push_configs WHERE user_id = ?",
    userId,
  );
  assert.ok(row);
  assert.equal(row.enabled, 1, "app 通道没有必填凭据，就绪即应写入 enabled=1");
  assert.equal(row.bot_token_enc, null);
  assert.equal(row.chat_id, "");
  assert.equal((JSON.parse(row.settings) as { deliverVia: string }).deliverVia, "app");

  // 同一份配置再打开一次也不能报错（幂等）
  assert.doesNotThrow(() => saveUserPushConfig(userId, { enabled: true }));
});

test("copyFromGlobal：切到 app 的两步里，开启那一步能顺带复制全站规则", () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo", "free"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const global = getPushSettings();

  const userId = seedUser();
  // 通道必须在关闭状态下切（服务端强护栏），所以「切通道」与「开启 + 复制」自然是两步
  saveUserPushConfig(userId, { deliverVia: "app", enabled: false });
  const { config: cfg, adopted } = saveUserPushConfigWithReceipt(userId, { enabled: true, copyFromGlobal: true });

  assert.equal(adopted, true, "复制动作发生即 adopted=true（不看值有没有变）");
  assert.deepEqual(ruleSetOf(cfg.settings), ruleSetOf(global), "回执里的五项必须与全站一致");
  assert.deepEqual(cfg.settings.kinds, global.kinds);
  assert.deepEqual(cfg.settings.obtainModes, global.obtainModes);
  assert.deepEqual(cfg.settings.categories, global.categories);
  assert.equal(cfg.settings.instantScore, global.instantScore);
  assert.equal(cfg.settings.batchScore, global.batchScore);
  assert.equal(cfg.settings.deliverVia, "app");
  assert.equal(cfg.enabled, true, "复制全站规则后仍要能正常开启");

  // copyFromGlobal 只是请求级开关，不该被当成设置项落库
  const row = get<{ settings: string }>("SELECT settings FROM user_push_configs WHERE user_id = ?", userId);
  assert.equal("copyFromGlobal" in (JSON.parse(row!.settings) as Record<string, unknown>), false);
});

test("copyFromGlobal：app 通道 + 已有自定义阈值的老用户显式复制 → 五项被全站覆盖", () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const global = getPushSettings();

  const userId = seedUser();
  enableApp(userId, { ...APP_BASE, instantScore: 80, batchScore: 60 });
  assert.equal(getUserPushConfig(userId).settings.instantScore, 80, "先造一个「已自定义」的老用户");

  // 本次改动的新行为：显式请求即同意覆盖，不再被「此前自定义过」挡掉
  const { config: cfg, adopted } = saveUserPushConfigWithReceipt(userId, { copyFromGlobal: true });

  assert.equal(adopted, true);
  assert.equal(cfg.settings.instantScore, global.instantScore, "老用户的 80 必须真的被全站值替换");
  assert.equal(cfg.settings.batchScore, global.batchScore);
  assert.deepEqual(cfg.settings.kinds, global.kinds);
  assert.deepEqual(cfg.settings.obtainModes, global.obtainModes);
  assert.deepEqual(cfg.settings.categories, global.categories);
  assert.equal(cfg.settings.deliverVia, "app");
  assert.equal(cfg.enabled, true, "复制不改开关状态");
});

test("copyFromGlobal：webhook 通道的用户点复制 → 规则被覆盖，通道与开关原样", () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const global = getPushSettings();

  const userId = seedUser();
  // webhook 同样必须先进关闭态再切通道
  saveUserPushConfig(userId, { deliverVia: "webhook", webhookUrl: "https://example.com/hook", enabled: false });
  saveUserPushConfig(userId, { enabled: true });

  const { config: cfg, adopted } = saveUserPushConfigWithReceipt(userId, { copyFromGlobal: true });

  assert.equal(adopted, true, "复制与通道无关，非 app 也照样覆盖");
  assert.equal(cfg.settings.deliverVia, "webhook", "复制不许顺手换通道");
  assert.equal(cfg.enabled, true, "复制不许顺手关推送");
  assert.deepEqual(ruleSetOf(cfg.settings), ruleSetOf(global));
});

test("copyFromGlobal：telegram 开着推送的老用户点复制 → 规则被覆盖，通道仍是 telegram 且仍开着", () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const global = getPushSettings();

  const userId = seedUser();
  saveUserPushConfig(userId, {
    deliverVia: "telegram",
    botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAA",
    chatId: "chat-old-user",
    enabled: true,
    kinds: ["freebie"],
    instantScore: 55,
    batchScore: 45,
  });

  // 复制只发 copyFromGlobal，不带 deliverVia —— 通道不该被这个动作碰到
  const { config: cfg, adopted } = saveUserPushConfigWithReceipt(userId, { copyFromGlobal: true });

  assert.equal(adopted, true);
  assert.deepEqual(ruleSetOf(cfg.settings), ruleSetOf(global), "五项被全站覆盖");
  assert.equal(cfg.settings.deliverVia, "telegram", "复制全站规则不能顺手把通道换成 app");
  assert.equal(cfg.enabled, true, "复制不改开关状态");
});

test("通道护栏：开着推送时直接切通道 → 拒绝，且落库配置逐字段零变化", () => {
  const userId = seedUser();
  saveUserPushConfig(userId, {
    deliverVia: "telegram",
    botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAA",
    chatId: "chat-guard",
    enabled: true,
    kinds: ["freebie"],
    instantScore: 55,
  });

  const snapshot = () =>
    get<Record<string, unknown>>(
      `SELECT enabled, bot_token_enc, bot_token_mask, chat_id, settings, use_global_blocks, daily_enabled, updated_at
         FROM user_push_configs WHERE user_id = ?`,
      userId,
    );
  const before = snapshot();

  assert.throws(
    () => saveUserPushConfig(userId, { deliverVia: "app", enabled: true }),
    /请先关闭推送 → 切换通道 → 再开启推送/,
    "开着推送直接换通道必须拒绝，并给出三步指令",
  );
  // 拒绝发生在写库之前：整行（含 updated_at）必须逐字段一致，不能「写了一半再抛」
  assert.deepEqual(snapshot(), before, "被拒绝的请求不许留下任何副作用");

  // 合法路径：先关 → 再切 → 再开
  saveUserPushConfig(userId, { enabled: false });
  saveUserPushConfig(userId, { deliverVia: "app" });
  const cfg = saveUserPushConfig(userId, { enabled: true });
  assert.equal(cfg.settings.deliverVia, "app");
  assert.equal(cfg.enabled, true);
});

test("离线削峰：0 连接的 app 用户不产生 deliveries，也不动 consecutive_fails", async () => {
  const userId = seedUser();
  enableApp(userId, { ...APP_BASE, kinds: ["deal"], instantScore: 80 });
  run("UPDATE user_push_configs SET consecutive_fails = 2, last_error = '上次的错' WHERE user_id = ?", userId);
  assert.equal(pushSocketConnectionCount(userId), 0);

  const hit = seedItem({ title: "雲端主機特價 50 元", kind: "deal", score: 92, price: 0, isFree: true });
  const sent = await dispatchUserPush("v2ex-deals", [freshOf(hit)]);

  assert.equal(sent, 0, "离线 app 用户零收益，派发阶段就该跳过");
  const deliveries = all("SELECT id FROM user_push_deliveries WHERE user_id = ?", userId);
  assert.equal(deliveries.length, 0, "不该堆一行永远读不到的 queued 投递");
  const row = get<{ consecutive_fails: number; last_error: string | null }>(
    "SELECT consecutive_fails, last_error FROM user_push_configs WHERE user_id = ?",
    userId,
  );
  assert.equal(row?.consecutive_fails, 2, "跳过不能让失败计数变化");
  assert.equal(row?.last_error, "上次的错");
});

test("回归：deliverVia 非法值回落到 base（默认仍是 telegram）", () => {
  assert.equal(normalizeSettings({ deliverVia: "sms" as never }).deliverVia, "telegram");
  assert.equal(normalizeSettings({}, { ...DEFAULT_SETTINGS, deliverVia: "app" }).deliverVia, "app");
  assert.equal(normalizeSettings({ deliverVia: "app" }).deliverVia, "app");
  assert.equal(DEFAULT_SETTINGS.deliverVia, "telegram", "出厂默认不能被这次改动带偏");

  const userId = seedUser();
  enableApp(userId);
  const cfg = saveUserPushConfig(userId, { deliverVia: "carrier-pigeon" as never });
  assert.equal(cfg.settings.deliverVia, "app", "非法值应回落到该用户当前值");
});
