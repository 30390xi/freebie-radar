import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

/**
 * 个人 Bot 接入契约的验收测试：
 *   1. bot token 无 / 错 / 对三种鉴权
 *   2. 其它凭据（会话 / ADMIN_TOKEN / RSS token）不是 bot token
 *   3. 字段精简（只有 12 个机器字段）
 *   4. 筛选复用（改全站推送规则 / 屏蔽词 / 去重，bot 结果跟着变）
 *   5. 撤销与轮换后旧 token 立即失效
 */

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "test-admin";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";
delete process.env.LOGIN_REQUIRED;
delete process.env.SITE_FEED_TOKEN;

const { Hono } = await import("hono");
const db = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const { createBotToken, listBotTokens, revokeBotToken, rotateBotToken } = await import("../src/server/bot-token.ts");
const { DEFAULT_SETTINGS, savePushSettings } = await import("../src/server/push.ts");

const app = new Hono();

before(() => {
  db.migrate();
  registerApi(app, {});
});

beforeEach(() => {
  db.run("DELETE FROM items");
  db.run("DELETE FROM bot_tokens");
  db.run("DELETE FROM block_rules");
  savePushSettings({ ...DEFAULT_SETTINGS });
});

after(() => {
  db.closeDb();
});

let seq = 0;
type ItemPatch = {
  title?: string;
  category?: string | null;
  kind?: string | null;
  obtain?: string | null;
  price?: number | null;
  isFree?: boolean;
  score?: number;
  ai?: string | null;
  publishedAt?: string | null;
  firstSeenAt?: string;
  urlKey?: string;
};

function insertItem(patch: ItemPatch = {}): number {
  seq += 1;
  const now = new Date().toISOString();
  const firstSeenAt = patch.firstSeenAt ?? now;
  const publishedAt = patch.publishedAt === undefined ? now : patch.publishedAt;
  db.run(
    `INSERT INTO items
       (source_id, external_id, url, url_key, title, summary, category, kind, score, codes, price, is_free,
        obtain, expires_at, published_at, image_url, ai, canonical_id, status, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    "epic-free",
    `ext-${seq}`,
    `https://example.com/${seq}`,
    patch.urlKey ?? `example.com/${seq}`,
    patch.title ?? `免费游戏 ${seq}`,
    null,
    patch.category === undefined ? "game" : patch.category,
    patch.kind === undefined ? "freebie" : patch.kind,
    patch.score ?? 80,
    JSON.stringify([`CODE-${seq}`]),
    patch.price === undefined ? 0 : patch.price,
    patch.isFree === undefined ? 1 : patch.isFree ? 1 : 0,
    patch.obtain === undefined ? "free" : patch.obtain,
    new Date(Date.now() + 7 * 86_400_000).toISOString(),
    publishedAt,
    `https://img.example.com/${seq}.png`,
    patch.ai === undefined ? JSON.stringify({ keep: true, reason: `AI 理由 ${seq}` }) : patch.ai,
    null,
    "active",
    firstSeenAt,
    now,
  );
  return Number((db.get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id);
}

async function getItems(
  headers: Record<string, string> = {},
  query = "",
): Promise<{ status: number; body: { items?: Array<Record<string, unknown>>; has_more?: boolean; next_cursor?: number | null; error?: string } }> {
  const res = await app.request(`/api/bot/items${query}`, { headers });
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text) as { items?: Array<Record<string, unknown>>; has_more?: boolean; next_cursor?: number | null; error?: string } };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/* ------------------------------ 1. 三种鉴权 ------------------------------ */

test("鉴权：无 token → 401；错 token → 401；正确 bot token → 200", async () => {
  insertItem();

  const missing = await getItems();
  assert.equal(missing.status, 401);
  assert.equal(missing.body.items, undefined);

  const wrong = await getItems(bearer("frbot_this_is_not_a_real_token_xxxxxxxxxxxx"));
  assert.equal(wrong.status, 401);

  const created = createBotToken("我的 bot");
  const ok = await getItems(bearer(created.token));
  assert.equal(ok.status, 200);
  assert.equal((ok.body.items ?? []).length, 1);
});

test("鉴权：会话 Cookie / ADMIN_TOKEN / RSS token 都不能当 bot token 用", async () => {
  insertItem();
  const now = new Date().toISOString();
  db.run(
    "INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (?, ?, ?, 0, ?, ?)",
    777001,
    "bot-test-user",
    "rss-secret-token",
    now,
    now,
  );
  const userId = Number((db.get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id);
  db.run(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    "bot-test-session",
    userId,
    new Date(Date.now() + 3_600_000).toISOString(),
    now,
  );

  assert.equal((await getItems({ cookie: "radar_session=bot-test-session" })).status, 401);
  assert.equal((await getItems(bearer("test-admin"))).status, 401);
  assert.equal((await getItems(bearer("rss-secret-token"))).status, 401);
});

/* ------------------------------ 2. 字段精简 ------------------------------ */

test("字段精简：只返回 12 个机器字段，不含网页专用字段", async () => {
  insertItem({ title: "字段精简用例" });
  const created = createBotToken();
  const { body } = await getItems(bearer(created.token));
  const item = body.items?.[0];
  assert.ok(item, "应该返回一条条目");

  const expected = [
    "ai_reason",
    "category",
    "codes",
    "expires_at",
    "id",
    "image_url",
    "obtain",
    "published_at",
    "score",
    "source",
    "title",
    "url",
  ];
  assert.deepEqual(Object.keys(item!).sort(), expected);
  for (const leaked of ["summary", "tags", "raw", "status", "starred", "liked", "read", "ai", "url_key", "canonical_id"]) {
    assert.equal(Object.hasOwn(item!, leaked), false, `不应泄露网页字段 ${leaked}`);
  }
  assert.ok(Array.isArray(item!.codes));
  assert.match(String(item!.codes[0]!), /^CODE-\d+$/);
  assert.equal(item!.source, "epic-free");
  assert.match(String(item!.ai_reason ?? ""), /^AI 理由 \d+$/);
});

/* ------------------------------ 3. 筛选复用 ------------------------------ */

test("筛选复用：全站推送的 kinds / categories / maxPrice 改了，bot 结果立刻跟着变", async () => {
  insertItem({ title: "免费游戏A", category: "game", kind: "freebie", obtain: "free", price: 0, isFree: true });
  insertItem({ title: "AI 工具B", category: "ai", kind: "freebie", obtain: "free", price: 0, isFree: true });
  insertItem({ title: "付费折扣C", category: "game", kind: "deal", obtain: "paid", price: 50, isFree: false });
  const created = createBotToken();
  const titles = async () => (await getItems(bearer(created.token))).body.items?.map((it) => it.title).sort() ?? [];

  // 出厂默认：kinds=['freebie']、obtainModes=['free'] → 付费 deal 被挡掉
  assert.deepEqual(await titles(), ["AI 工具B", "免费游戏A"]);

  savePushSettings({ categories: ["ai"] });
  assert.deepEqual(await titles(), ["AI 工具B"], "categories 必须复用推送口径");

  savePushSettings({ categories: [], kinds: ["deal"], obtainModes: ["paid"], maxPrice: null });
  assert.deepEqual(await titles(), ["付费折扣C"], "kinds/obtainModes 必须复用推送口径");

  savePushSettings({ kinds: ["freebie"], categories: [], obtainModes: [], maxPrice: 0 });
  assert.deepEqual(await titles(), ["AI 工具B", "免费游戏A"], "maxPrice=0 必须挡掉付费条目");
});

test("筛选复用：屏蔽词与去重走的是同一套既有函数", async () => {
  insertItem({ title: "独特福利XYZ" });
  insertItem({ title: "独特福利XYZ" }); // 同标题 → 被 TitleDeduper 折成一条
  insertItem({ title: "另一个福利" });
  const created = createBotToken();
  let res = await getItems(bearer(created.token));
  assert.equal(res.body.items?.length, 2, "同标题的两条必须去重成一条");

  db.run(
    "INSERT INTO block_rules (pattern, mode, scope, enabled, created_at) VALUES (?, 'keyword', 'all', 1, ?)",
    "独特福利XYZ",
    new Date().toISOString(),
  );
  res = await getItems(bearer(created.token));
  assert.equal(res.body.items?.length, 1);
  assert.equal(res.body.items?.[0]?.title, "另一个福利", "命中屏蔽词的标题必须被挡掉");
});

/* ------------------------------ 4. 撤销 / 轮换 ------------------------------ */

test("撤销后 token 立即失效；重复撤销状态幂等但 HTTP 返回 404；已撤销不能轮换", async () => {
  insertItem();
  const created = createBotToken("待撤销");
  assert.equal((await getItems(bearer(created.token))).status, 200);

  const revokeHttp = () =>
    app.request(`/api/admin/bot-tokens/${created.view.id}/revoke`, {
      method: "POST",
      headers: { authorization: "Bearer test-admin" },
    });
  assert.equal((await revokeHttp()).status, 200, "首次撤销返回 200");
  assert.equal((await getItems(bearer(created.token))).status, 401, "撤销后旧 token 必须立刻失效");
  assert.equal((await revokeHttp()).status, 404, "重复撤销返回 404（状态不变）");
  assert.equal(revokeBotToken(created.view.id), false, "函数层重复撤销返回 false");
  assert.equal(rotateBotToken(created.view.id), null, "已撤销的凭证不允许轮换");
});

test("轮换后旧 token 失效、新 token 可用；列表只返回掩码", async () => {
  insertItem();
  const created = createBotToken("待轮换");
  const rotated = rotateBotToken(created.view.id);
  assert.ok(rotated);
  assert.notEqual(rotated!.token, created.token);

  assert.equal((await getItems(bearer(created.token))).status, 401, "轮换后旧 token 必须立刻失效");
  assert.equal((await getItems(bearer(rotated!.token))).status, 200);

  const listed = listBotTokens();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]!.id, created.view.id, "轮换不改 id");
  assert.equal(Object.hasOwn(listed[0] as object, "token_hash"), false, "列表不得泄露摘要");
  assert.match(listed[0]!.tokenMask, /^frbot_/);
});

/* ------------------------------ 5. 管理接口 ------------------------------ */

test("管理接口：生成 / 列表 / 撤销 / 轮换都走 ADMIN_TOKEN 闸门", async () => {
  const noAdmin = await app.request("/api/admin/bot-tokens", { headers: {} });
  assert.equal(noAdmin.status, 401, "管理接口不能匿名访问");

  const createdRes = await app.request("/api/admin/bot-tokens", {
    method: "POST",
    headers: { authorization: "Bearer test-admin", "content-type": "application/json" },
    body: JSON.stringify({ name: "HTTP 创建" }),
  });
  assert.equal(createdRes.status, 201);
  const createdBody = (await createdRes.json()) as { token: string; view: { id: number } };
  assert.match(createdBody.token, /^frbot_/);

  const listRes = await app.request("/api/admin/bot-tokens", { headers: { authorization: "Bearer test-admin" } });
  assert.equal(listRes.status, 200);
  const listBody = (await listRes.json()) as { tokens: Array<{ id: number; name: string }> };
  assert.equal(listBody.tokens.length, 1);
  assert.equal(listBody.tokens[0]!.name, "HTTP 创建");
  assert.equal(JSON.stringify(listBody).includes(createdBody.token), false, "列表不得回显明文");

  const revokeRes = await app.request(`/api/admin/bot-tokens/${createdBody.view.id}/revoke`, {
    method: "POST",
    headers: { authorization: "Bearer test-admin" },
  });
  assert.equal(revokeRes.status, 200);
  assert.equal((await getItems(bearer(createdBody.token))).status, 401);
});

/* ------------------------------ 6. 游标与翻页连续性 ------------------------------ */

test("翻页：扫描批次内含被过滤行且 kept 截断到 limit 时，游标锚定最后返回项，两页不漏条目", async () => {
  const limit = 30;
  // 30 条付费/非福利行（会被推送口径整批过滤）+ 60 条福利行；标题用互不相似的 ASCII 串，
  // 避免 TitleDeduper 的话题聚类把相似中文标题折叠，干扰截断场景的构造。
  for (let i = 0; i < 30; i++) {
    insertItem({ title: `付费行${i}`, kind: "deal", obtain: "paid", price: 50, isFree: false });
  }
  const passingIds: number[] = [];
  for (let i = 0; i < 60; i++) {
    passingIds.push(insertItem({ title: `Freebie Item ${String(i).padStart(3, "0")} v${i}` }));
  }

  const created = createBotToken();
  const page1 = await getItems(bearer(created.token), `?limit=${limit}`);
  assert.equal(page1.body.items?.length, limit, "第一页应返回满 limit 条");
  assert.equal(page1.body.has_more, true, "去重后超过 limit 被截断，has_more 必须为 true");
  const cursor = page1.body.next_cursor as number;
  assert.equal(cursor, passingIds[passingIds.length - limit], "游标必须锚定本页最后返回的那一行，不能跳到扫描批末尾");

  const page2 = await getItems(bearer(created.token), `?limit=${limit}&after=${cursor}`);
  assert.equal(page2.body.items?.length, limit, "第二页应把截断剩下的候选补齐");
  assert.equal(page2.body.has_more, false);

  const ids1 = page1.body.items!.map((it) => it.id as number);
  const ids2 = page2.body.items!.map((it) => it.id as number);
  assert.equal(new Set([...ids1, ...ids2]).size, passingIds.length, "两页合并后必须覆盖全部福利行，不漏不重");
  assert.deepEqual(
    [...ids1, ...ids2].sort((a, b) => b - a),
    [...passingIds].sort((a, b) => b - a),
    "两页合起来恰好是全部通过过滤的条目",
  );
});

test("翻页：kept 为空的批次能推进到下一批并最终终止，不死循环", async () => {
  const limit = 20;
  // 120 条全部被过滤：第一批扫描 100 行（scanLimit）kept 为空，游标必须跳过这 100 行进到第二批；
  // 第二批只剩 20 行且不足 scanLimit，必须收尾。
  const insertedIds: number[] = [];
  for (let i = 0; i < 120; i++) {
    insertedIds.push(
      insertItem({ title: `全过滤行${i}`, kind: "deal", obtain: "paid", price: 50, isFree: false }),
    );
  }

  const created = createBotToken();
  const page1 = await getItems(bearer(created.token), `?limit=${limit}`);
  assert.equal(page1.body.items?.length, 0);
  assert.equal(page1.body.has_more, true, "扫描批满且 kept 为空时仍需推进，不能报没有更多");
  const cursor1 = page1.body.next_cursor as number;
  assert.equal(cursor1, insertedIds[20], "空批游标应推进到本批扫描到的最小 id 之后");

  const page2 = await getItems(bearer(created.token), `?limit=${limit}&after=${cursor1}`);
  assert.equal(page2.body.items?.length, 0);
  assert.equal(page2.body.has_more, false, "不足 scanLimit 且 kept 为空时收尾");
  assert.equal(page2.body.next_cursor, insertedIds[0]);
});

/* ------------------------------ 7. follow-up 回归 ------------------------------ */

test("since 增量：晚入库但 published_at 较旧的条目由 first_seen_at 兜底返回，null published_at 不丢，水位之外的老条目仍被挡", async () => {
  const nowMs = Date.now();
  const iso = (offsetMs: number) => new Date(nowMs + offsetMs).toISOString();
  const since = iso(-60 * 60 * 1000); // 1 小时前的水位
  // 晚入库：published_at 在 48h 前（仍在推送 72h 时效内），first_seen_at 晚于水位
  insertItem({ title: "Late Ingest Old Publish 111", publishedAt: iso(-48 * 3_600_000) });
  // published_at 为 null：靠 first_seen_at 命中，响应里 published_at 仍是 null
  insertItem({ title: "Null Published Item 222", publishedAt: null });
  // 正常新条目：published_at 晚于水位
  insertItem({ title: "Fresh Published Item 333", publishedAt: iso(-10 * 60 * 1000) });
  // 老条目：published_at 与 first_seen_at 都早于水位 → 必须被挡掉
  insertItem({ title: "Old Both Timestamps 444", publishedAt: iso(-48 * 3_600_000), firstSeenAt: iso(-2 * 3_600_000) });

  const created = createBotToken();
  const res = await getItems(bearer(created.token), `?since=${encodeURIComponent(since)}`);
  assert.equal(res.status, 200);
  const titles = (res.body.items ?? []).map((it) => String(it.title)).sort();
  assert.deepEqual(titles, ["Fresh Published Item 333", "Late Ingest Old Publish 111", "Null Published Item 222"]);
  const nullItem = (res.body.items ?? []).find((it) => it.title === "Null Published Item 222");
  assert.equal(nullItem?.published_at, null, "响应 published_at 保持原始语义（可为 null）");
});

test("去重：候选携带 urlKey，同 URL（url_key 相同）的两条条目折叠为一条", async () => {
  // items.url_key 有唯一索引；这里临时去掉索引，模拟历史/异常数据下两条同 URL 候选同时进入列表
  db.run("DROP INDEX IF EXISTS idx_items_url_key");
  try {
    insertItem({ title: "Freebie Alpha Unique 111", urlKey: "example.com/same-url" });
    insertItem({ title: "Totally Different Beta 222", urlKey: "example.com/same-url" });
    const created = createBotToken();
    const res = await getItems(bearer(created.token));
    assert.equal(res.body.items?.length, 1, "同 urlKey 的候选必须由 TitleDeduper 折叠为一条");
  } finally {
    db.run("DELETE FROM items");
    db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_items_url_key ON items(url_key)");
  }
});

test("鉴权写入 last_used_at 不抬高 dbRevision（不打穿公开读缓存），其它主库写入仍正常抬高", async () => {
  insertItem();
  const created = createBotToken();
  const revBefore = db.dbRevision();
  const res = await getItems(bearer(created.token));
  assert.equal(res.status, 200);
  assert.equal(db.dbRevision(), revBefore, "last_used_at 写入不得抬高 dbRevision");
  const used = db.get<{ last_used_at: string | null }>("SELECT last_used_at FROM bot_tokens WHERE id = ?", created.view.id)!;
  assert.ok(used.last_used_at, "last_used_at 仍应正常写入");
  insertItem();
  assert.notEqual(db.dbRevision(), revBefore, "其它主库写入必须仍然让 dbRevision 变化");
});
