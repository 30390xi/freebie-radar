import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.PUSH_CHANNEL = "telegram";
process.env.TELEGRAM_BOT_TOKEN = "test-token";
process.env.TELEGRAM_CHAT_ID = "test-chat";

const { migrate, run, all, get, closeDb } = await import("../src/server/db.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");
const { getChannels } = await import("../src/server/channels.ts");
const { DEFAULT_CHANNELS } = await import("../src/shared/channels.ts");
const { buildItemsQuery } = await import("../src/server/routes/shared.ts");
const { matchesPushChannelFilters } = await import("../src/server/push-channel-filter.ts");
const {
  DEFAULT_SETTINGS,
  checkPushFilter,
  normalizeSettings,
  resetPushQueueForTests,
} = await import("../src/server/push.ts");
const { dispatchUserPush, previewUserPush, saveUserPushConfig } = await import("../src/server/user-push.ts");

const outbox: Array<{ url: string; body: string }> = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  outbox.push({ url: String(url), body: String(init?.body ?? "") });
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

before(() => {
  migrate();
  ensureSources();
});

beforeEach(() => {
  outbox.length = 0;
  resetPushQueueForTests();
  run("DELETE FROM user_push_deliveries");
  run("DELETE FROM user_push_configs");
  run("DELETE FROM items");
  run("DELETE FROM users");
});

after(() => {
  closeDb();
});

let seq = 0;
type Seeded = {
  kind: string | null;
  category: string | null;
  obtain: string | null;
  aiKeep: boolean | null;
  expiresAt: string | null;
  publishedAt: string | null;
  firstSeenAt: string;
  status: string;
  title: string;
};

function seedRow(row: Partial<Seeded>): number {
  seq += 1;
  const now = new Date().toISOString();
  run(
    `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, summary, category, kind, score, published_at,
                        status, is_free, obtain, ai, ai_keep, codes, price, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 80, ?, ?, 1, ?, NULL, ?, '[]', 0, ?, ?)`,
    "linuxdo-welfare",
    "u-ext-" + seq,
    "https://example.com/u/" + seq,
    "example/u/" + seq,
    row.title ?? "测试条目 " + seq,
    "utk-" + seq,
    row.category === undefined ? "ai" : row.category,
    row.kind === undefined ? "freebie" : row.kind,
    row.publishedAt === undefined ? now : row.publishedAt,
    row.status ?? "active",
    row.obtain === undefined ? "free" : row.obtain,
    row.aiKeep === undefined ? 1 : row.aiKeep === null ? null : row.aiKeep ? 1 : 0,
    row.firstSeenAt ?? now,
    now,
  );
  return (get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id;
}

const NOW = Date.now();
const DAY = 86_400_000;
const recent = new Date(NOW - 1 * DAY).toISOString();
const mid = new Date(NOW - 10 * DAY).toISOString();
const old = new Date(NOW - 40 * DAY).toISOString();
const future = new Date(NOW + 3 * DAY).toISOString();
const past = new Date(NOW - 2 * DAY).toISOString();

function seedVariedSet() {
  const kinds = ["freebie", "deal", "opensource", "info", "news", "noise", null];
  const categories = ["ai", "dev", "tech", "news", "finance", "stock", "security", "other", "pan", "course", "offline", "lottery", "game", null];
  const obtains = ["free", "conditional", "lottery", "trial", "promo", "paid", null];
  const aiKeeps: (boolean | null)[] = [true, false, null];
  const published = [recent, mid, old, null];
  const expires = [null, future, past];
  const statuses = ["active", "active", "active", "expired", "review", "ignored"];
  let i = 0;
  for (const kind of kinds) {
    for (const category of categories) {
      i += 1;
      seedRow({
        kind,
        category,
        obtain: obtains[i % obtains.length],
        aiKeep: aiKeeps[i % aiKeeps.length],
        publishedAt: published[i % published.length],
        firstSeenAt: i % 5 === 0 ? old : recent,
        expiresAt: expires[i % expires.length],
        status: statuses[i % statuses.length],
      });
    }
  }
  // 再补一批边界组合，保证总量 90+ 且覆盖 news/tech/finance 的正反例
  for (let n = 0; n < 40; n += 1) {
    seedRow({
      kind: n % 2 === 0 ? "news" : "info",
      category: n % 3 === 0 ? "news" : n % 3 === 1 ? "tech" : "finance",
      obtain: "free",
      aiKeep: n % 4 !== 0,
      publishedAt: recent,
      expiresAt: n % 5 === 0 ? past : null,
      status: "active",
    });
  }
}

type DbItem = {
  id: number;
  kind: string | null;
  category: string | null;
  obtain: string | null;
  ai_keep: number | null;
  expires_at: string | null;
  published_at: string | null;
  first_seen_at: string;
  status: string;
};

function activeItems() {
  return all<DbItem>("SELECT id, kind, category, obtain, ai_keep, expires_at, published_at, first_seen_at, status FROM items")
    .filter((r) => r.status === "active")
    .map((r) => ({
      id: r.id,
      item: {
        kind: r.kind,
        category: r.category,
        obtain: r.obtain,
        aiKeep: r.ai_keep === 1 ? true : r.ai_keep === 0 ? false : null,
        expiresAt: r.expires_at,
        publishedAt: r.published_at,
        firstSeenAt: r.first_seen_at,
      },
    }));
}

function sqlIds(input: Record<string, string>): Set<number> {
  const { where, params } = buildItemsQuery(input, [], false, { userId: null, publicMode: false });
  const sql = `SELECT id FROM items WHERE ${where.join(" AND ")}`;
  return new Set(all<{ id: number }>(sql, ...params).map((r) => r.id));
}

function memoryIds(filter: { channel: string; categories: string[] }, nowMs = NOW): Set<number> {
  const channels = getChannels();
  const out = new Set<number>();
  for (const { id, item } of activeItems()) {
    if (matchesPushChannelFilters(item, [filter], channels, nowMs)) out.add(id);
  }
  return out;
}

function assertSameSet(actual: Set<number>, expected: Set<number>, label: string) {
  const onlyActual = [...actual].filter((id) => !expected.has(id));
  const onlyExpected = [...expected].filter((id) => !actual.has(id));
  assert.deepEqual(
    { onlyActual, onlyExpected },
    { onlyActual: [], onlyExpected: [] },
    `${label}：内存匹配与首页 SQL 不一致（actual=${actual.size}, expected=${expected.size}）`,
  );
}

test("等价性：频道过滤的内存判定与首页 /api/items SQL 逐条一致", () => {
  seedVariedSet();
  assert.ok(activeItems().length >= 80, "样本量要足够（活跃条目 80+）");

  assertSameSet(
    memoryIds({ channel: "news", categories: [] }),
    sqlIds({ preset: "news" }),
    "news 全频道",
  );
  assertSameSet(
    memoryIds({ channel: "news", categories: ["news"] }),
    sqlIds({ preset: "news", category: "news" }),
    "news → 综合资讯",
  );
  assertSameSet(
    memoryIds({ channel: "news", categories: ["tech"] }),
    sqlIds({ preset: "news", category: "tech" }),
    "news → 科技前沿",
  );
  assertSameSet(
    memoryIds({ channel: "verified", categories: [] }),
    sqlIds({ preset: "verified" }),
    "verified 全频道",
  );
  assertSameSet(
    memoryIds({ channel: "info", categories: ["ai", "dev"] }),
    sqlIds({ preset: "info", category: "ai,dev" }),
    "info → ai/dev",
  );
  assertSameSet(
    memoryIds({ channel: "pan", categories: [] }),
    sqlIds({ preset: "pan" }),
    "pan 全频道",
  );
  assertSameSet(
    memoryIds({ channel: "deal", categories: [] }),
    sqlIds({ preset: "deal" }),
    "deal 全频道",
  );
  assertSameSet(
    memoryIds({ channel: "offline", categories: [] }),
    sqlIds({ preset: "offline" }),
    "offline 全频道",
  );
  assertSameSet(
    memoryIds({ channel: "opensource", categories: [] }),
    sqlIds({ preset: "opensource" }),
    "opensource 全频道",
  );
});

test("news → 综合资讯：只放行 kind=news 且 category=news，排除 info/news 与 news/tech", () => {
  const good = seedRow({ kind: "news", category: "news", obtain: "free", aiKeep: true, publishedAt: recent });
  const infoNews = seedRow({ kind: "info", category: "news", obtain: "free", aiKeep: true, publishedAt: recent });
  const newsTech = seedRow({ kind: "news", category: "tech", obtain: "free", aiKeep: true, publishedAt: recent });
  const rejected = seedRow({ kind: "news", category: "news", obtain: "free", aiKeep: false, publishedAt: recent });
  const ids = memoryIds({ channel: "news", categories: ["news"] });
  assert.ok(ids.has(good), "kind=news category=news 应通过");
  assert.ok(!ids.has(infoNews), "kind=info category=news 不应混入");
  assert.ok(!ids.has(newsTech), "kind=news category=tech 不属于综合资讯");
  assert.ok(!ids.has(rejected), "ai_keep=0 被 hideRejected 排除");

  const techIds = memoryIds({ channel: "news", categories: ["tech"] });
  assert.ok(techIds.has(newsTech), "重要新闻 → 科技前沿应能选中 kind=news category=tech");
  assert.ok(!techIds.has(good));
});

test("fail-closed：频道 key 不存在时匹配 0 条，不退化成不限全推", () => {
  seedRow({ kind: "freebie", category: "ai", obtain: "free", aiKeep: true, publishedAt: recent });
  const channels = getChannels();
  const item = { kind: "freebie", category: "ai", obtain: "free", aiKeep: true, publishedAt: recent, expiresAt: null };
  assert.equal(matchesPushChannelFilters(item, [{ channel: "deleted-channel", categories: [] }], channels, NOW), false);
  assert.equal(matchesPushChannelFilters(item, [{ channel: "deleted-channel", categories: [] }, { channel: "nope", categories: [] }], channels, NOW), false);
  // 一项有效一项失效：有效项照常生效
  assert.equal(matchesPushChannelFilters(item, [{ channel: "deleted-channel", categories: [] }, { channel: "verified", categories: [] }], channels, NOW), true);
  // 空/未定义 = 不限制（老行为不变）
  assert.equal(matchesPushChannelFilters(item, [], channels, NOW), true);
  assert.equal(matchesPushChannelFilters(item, undefined, channels, NOW), true);
});

test("normalizeSettings：channelFilters 清洗（非法丢弃 / 同频道合并 / 栏目去重）且老配置默认 []", () => {
  const base = normalizeSettings({}, DEFAULT_SETTINGS);
  assert.deepEqual(base.channelFilters, [], "缺省为 []（不按频道限制）");

  const cleaned = normalizeSettings(
    {
      channelFilters: [
        { channel: "news", categories: ["news", "news", "tech"] },
        { channel: "news", categories: ["finance"] },
        { channel: "Bad_Key", categories: ["ai"] },
        { channel: "", categories: [] },
        { channel: "verified", categories: "ai" },
        "not-an-object",
        { channel: "pan", categories: ["pan", 1, "course"] },
      ] as never,
    },
    DEFAULT_SETTINGS,
  );
  assert.deepEqual(cleaned.channelFilters, [
    { channel: "news", categories: ["news", "tech", "finance"] },
    { channel: "verified", categories: [] },
    { channel: "pan", categories: ["pan", "course"] },
  ]);

  const mergedAll = normalizeSettings(
    { channelFilters: [{ channel: "news", categories: [] }, { channel: "news", categories: ["tech"] }] as never },
    DEFAULT_SETTINGS,
  );
  assert.deepEqual(mergedAll.channelFilters, [{ channel: "news", categories: [] }], "全选项与部分项合并仍为全选");

  assert.deepEqual(normalizeSettings({ channelFilters: "oops" as never }, DEFAULT_SETTINGS).channelFilters, []);
});

function freshItem(id: number, overrides: Partial<{
  title: string;
  kind: string;
  category: string;
  obtain: string;
  score: number;
  aiKeep: boolean | null;
}> = {}) {
  return {
    id,
    title: overrides.title ?? "测试条目 " + id,
    url: "https://example.com/u/" + id,
    score: overrides.score ?? 90,
    codes: [] as string[],
    expiresAt: null,
    publishedAt: recent,
    price: 0,
    isFree: true,
    aiKeep: overrides.aiKeep === undefined ? true : overrides.aiKeep,
    aiReason: "测试理由",
    kind: overrides.kind ?? "freebie",
    category: overrides.category ?? "ai",
    obtain: overrides.obtain ?? "free",
    summary: "",
    canonicalId: null,
  };
}

let userSeq = 0;
function seedUser(): number {
  userSeq += 1;
  const now = new Date().toISOString();
  run(
    `INSERT INTO users (linuxdo_id, username, name, trust_level, disabled, rss_token, created_at, last_login_at)
     VALUES (?, ?, ?, 2, 0, ?, ?, ?)`,
    20000 + userSeq,
    "tester" + userSeq,
    "Tester " + userSeq,
    "rss-token-" + userSeq,
    now,
    now,
  );
  return (get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id;
}

test("checkPushFilter：channelFilters 非空时跳过旧 routes 截胡，不命中返回 category；为空时旧行为不变", () => {
  const item = {
    sourceId: "linuxdo-welfare",
    title: "重要新闻：某公司发布新品",
    summary: "",
    score: 90,
    codes: [],
    price: 0,
    isFree: true,
    aiKeep: true,
    kind: "news",
    category: "news",
    obtain: "free",
    publishedAt: recent,
    expiresAt: null,
  };
  const enabledRoute = {
    id: "r1",
    name: "真福利直推",
    enabled: true,
    kinds: ["freebie"],
    categories: [],
    obtainModes: [],
    keywords: [],
    maxPrice: null,
    minScore: 60,
    instant: true,
  };

  // channelFilters 为空：老逻辑被 route 拦下（kind 不匹配）
  assert.equal(
    checkPushFilter(item, { ...DEFAULT_SETTINGS, routes: [enabledRoute], channelFilters: [] }),
    "route",
    "空 channelFilters 时旧 routes 行为必须保持",
  );
  assert.equal(
    checkPushFilter(item, { ...DEFAULT_SETTINGS, routes: [enabledRoute] }),
    "route",
    "未定义 channelFilters 时旧 routes 行为必须保持",
  );

  // channelFilters 非空：即使 route 不匹配也按频道放行
  assert.equal(
    checkPushFilter(item, {
      ...DEFAULT_SETTINGS,
      routes: [enabledRoute],
      channelFilters: [{ channel: "news", categories: ["news"] }],
    }),
    null,
  );
  // 频道过滤命中但条目质量门槛仍生效
  assert.equal(
    checkPushFilter({ ...item, aiKeep: false }, {
      ...DEFAULT_SETTINGS,
      channelFilters: [{ channel: "news", categories: ["news"] }],
    }),
    "ai",
    "AI 拦截门槛在频道过滤之前",
  );
  // 频道不命中
  assert.equal(
    checkPushFilter(item, {
      ...DEFAULT_SETTINGS,
      routes: [enabledRoute],
      channelFilters: [{ channel: "news", categories: ["tech"] }],
    }),
    "category",
  );
});

test("dispatchForUser：channelFilters 非空时不被 enabled 路由截胡，空时保持旧行为", async () => {
  const userId = seedUser();
  const enabledRoute = {
    id: "free-only",
    name: "真福利直推",
    enabled: true,
    kinds: ["freebie"],
    categories: [],
    obtainModes: [],
    keywords: [],
    maxPrice: 0,
    minScore: 60,
    instant: true,
  };

  saveUserPushConfig(userId, {
    enabled: true,
    botToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
    chatId: "999888777",
    quietEnabled: false,
    dedupeByTitle: false,
    aiFallbackMode: "ignore_ai",
    batchIntervalMin: 30,
    routes: [enabledRoute],
    channelFilters: [{ channel: "news", categories: ["news"] }],
  });

  const newsId = seedRow({ kind: "news", category: "news", obtain: "free", aiKeep: true, publishedAt: recent, title: "重要新闻：综合资讯" });
  const infoNewsId = seedRow({ kind: "info", category: "news", obtain: "free", aiKeep: true, publishedAt: recent, title: "行业资讯：不是重要新闻" });
  const newsTechId = seedRow({ kind: "news", category: "tech", obtain: "free", aiKeep: true, publishedAt: recent, title: "重要新闻：科技前沿" });

  // 预览同步走 channelFilters（在 dispatch 之前看，已发条目不进预览）
  const pv = previewUserPush(userId, 10);
  assert.ok(pv.instant.some((line) => line.includes("综合资讯")), "预览能看到命中条目");
  assert.ok(!pv.instant.some((line) => line.includes("不是重要新闻")));
  assert.ok((pv.rejectedBy.category ?? 0) >= 2, "未命中频道的条目计入 category 拒因");

  const sent = await dispatchUserPush("linuxdo-welfare", [
    freshItem(newsId, { title: "重要新闻：综合资讯", kind: "news", category: "news" }),
    freshItem(infoNewsId, { title: "行业资讯：不是重要新闻", kind: "info", category: "news" }),
    freshItem(newsTechId, { title: "重要新闻：科技前沿", kind: "news", category: "tech" }),
  ]);

  assert.equal(sent, 1, "只有命中 news→综合资讯 的条目被推送");
  const rows = all<{ item_id: number }>("SELECT item_id FROM user_push_deliveries WHERE user_id = ?", userId);
  assert.deepEqual(rows.map((r) => r.item_id), [newsId]);

});

test("dispatchForUser：channelFilters 为空时 enabled 路由照旧截胡（回归）", async () => {
  const userId = seedUser();
  saveUserPushConfig(userId, {
    enabled: true,
    botToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345",
    chatId: "999888777",
    quietEnabled: false,
    dedupeByTitle: false,
    aiFallbackMode: "ignore_ai",
    batchIntervalMin: 30,
    routes: [
      {
        id: "free-only",
        name: "真福利直推",
        enabled: true,
        kinds: ["freebie"],
        categories: [],
        obtainModes: [],
        keywords: [],
        maxPrice: 0,
        minScore: 60,
        instant: true,
      },
    ],
    channelFilters: [],
  });
  const newsId = seedRow({ kind: "news", category: "news", obtain: "free", aiKeep: true, publishedAt: recent });
  const sent = await dispatchUserPush("linuxdo-welfare", [
    freshItem(newsId, { title: "重要新闻：综合资讯", kind: "news", category: "news" }),
  ]);
  assert.equal(sent, 0, "空 channelFilters 时旧路由不匹配照旧不推");
  assert.equal(
    get<{ n: number }>("SELECT COUNT(*) AS n FROM user_push_deliveries WHERE user_id = ?", userId)?.n,
    0,
  );
});

test("默认频道表就是运行时频道表（防止测试与线上频道表漂移）", () => {
  assert.deepEqual(
    getChannels().map((c) => c.key),
    DEFAULT_CHANNELS.map((c) => c.key),
  );
});
