import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Hono } from "hono";

/**
 * PR-04：用户自助 Bot Token API（/api/me/bot-tokens）+ 单用户 Bot 频率配额。
 *
 * 覆盖：
 *   1. /api/me/bot-tokens 的登录闸门与 personalSuspended 拦截；
 *   2. 用户 A/B 越权隔离（列表只见自己；rotate / revoke 他人 token 一律 404）；
 *   3. 有效 token 上限 3（超限 409，撤销后释放名额）；
 *   4. 自助轮换 / 撤销与旧 token 立即失效；
 *   5. 绑定用户 token 走账号画像 vs 未绑定 token 仍按游客隐藏分类过滤；
 *   6. /api/me/bot-tokens 个人限流与 /api/bot/* 绑定用户单用户配额（按 userId 独立）；
 *   7. 鉴权写入 last_used_at 不抬高 dbRevision（不打穿公开读缓存）；
 *   8. /api/admin/bot-tokens 仍可全局审计并支持按 userId 筛选。
 */

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "test-admin";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";
process.env.AI_BASE_URL = "";
delete process.env.LOGIN_REQUIRED;
delete process.env.SITE_FEED_TOKEN;

const db = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const security = await import("../src/server/security.ts");
const { DEFAULT_SETTINGS, savePushSettings } = await import("../src/server/push.ts");
const { saveManualOverrides } = await import("../src/server/personalize.ts");
const { getAccessControl, saveAccessControl } = await import("../src/server/access.ts");

const app = new Hono();

before(() => {
  db.migrate();
  registerApi(app, {});
});

beforeEach(() => {
  security.resetSecurityLimiterForTests();
  db.run("DELETE FROM items");
  db.run("DELETE FROM bot_tokens");
  db.run("DELETE FROM users");
  db.run("DELETE FROM sessions");
  db.run("DELETE FROM user_preference_overrides");
  db.run("DELETE FROM block_rules");
  savePushSettings({ ...DEFAULT_SETTINGS });
});

after(() => {
  db.closeDb();
});

let seq = 0;

function makeUser(username = "u"): { userId: number; cookie: string } {
  seq += 1;
  const now = new Date().toISOString();
  const res = db.run(
    "INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (?, ?, ?, 0, ?, ?)",
    900_000 + seq,
    `${username}-${seq}`,
    `rss-mb-${seq}`,
    now,
    now,
  );
  const userId = Number(res.lastInsertRowid);
  const sid = `sess-mb-${seq}`;
  db.run(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    sid,
    userId,
    new Date(Date.now() + 86_400_000).toISOString(),
    now,
  );
  return { userId, cookie: `radar_session=${sid}` };
}

function insertItem(patch: { title?: string; category?: string; score?: number } = {}): number {
  seq += 1;
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO items
       (source_id, external_id, url, url_key, title, summary, category, kind, score, codes, price, is_free,
        obtain, expires_at, published_at, image_url, ai, canonical_id, status, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    "epic-free",
    `ext-mb-${seq}`,
    `https://example.com/mb/${seq}`,
    `example.com/mb/${seq}`,
    patch.title ?? `免费游戏 ${seq}`,
    null,
    patch.category ?? "game",
    "freebie",
    patch.score ?? 80,
    JSON.stringify([`CODE-${seq}`]),
    0,
    1,
    "free",
    new Date(Date.now() + 7 * 86_400_000).toISOString(),
    now,
    `https://img.example.com/${seq}.png`,
    JSON.stringify({ keep: true, reason: `AI 理由 ${seq}` }),
    null,
    "active",
    now,
    now,
  );
  return Number((db.get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id);
}

function botAuth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

async function createMyToken(cookie: string, name = "my bot"): Promise<{ status: number; retryAfter: string | null; body: { token?: string; view?: { id: number; userId: number | null }; error?: string; limit?: number } }> {
  const res = await app.request("/api/me/bot-tokens", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return { status: res.status, retryAfter: res.headers.get("retry-after"), body: (await res.json()) as { token?: string; view?: { id: number; userId: number | null }; error?: string; limit?: number } };
}

/* ------------------------------ 1. 登录闸门与 personalSuspended ------------------------------ */

test("登录闸门：未登录访问 /api/me/bot-tokens 四个端点一律 401", async () => {
  const created = await app.request("/api/me/bot-tokens", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(created.status, 401);
  assert.equal((await app.request("/api/me/bot-tokens")).status, 401);
  assert.equal((await app.request("/api/me/bot-tokens/1/rotate", { method: "POST" })).status, 401);
  assert.equal((await app.request("/api/me/bot-tokens/1/revoke", { method: "POST" })).status, 401);
});

test("personalSuspended：暂停个人功能期间 /api/me/bot-tokens 全部 403，绑定用户的 /api/bot/* 也 403", async () => {
  const a = makeUser("susp");
  const bot = await createMyToken(a.cookie, "susp-bot");
  assert.equal(bot.status, 201);
  const token = bot.body.token!;

  const prev = getAccessControl();
  saveAccessControl({ loginEnabled: false, suspendUserSessionsOnClose: true });
  try {
    assert.equal((await app.request("/api/me/bot-tokens", { headers: { cookie: a.cookie } })).status, 403);
    assert.equal((await createMyToken(a.cookie)).status, 403);
    assert.equal((await app.request(`/api/me/bot-tokens/${bot.body.view!.id}/rotate`, { method: "POST", headers: { cookie: a.cookie } })).status, 403);
    assert.equal((await app.request(`/api/me/bot-tokens/${bot.body.view!.id}/revoke`, { method: "POST", headers: { cookie: a.cookie } })).status, 403);
    assert.equal((await app.request("/api/bot/preferences", { headers: botAuth(token) })).status, 403);
    assert.equal((await app.request("/api/bot/exposures", { method: "POST", headers: { ...botAuth(token), "content-type": "application/json" }, body: JSON.stringify({ itemIds: [1] }) })).status, 403);
  } finally {
    saveAccessControl(prev);
  }
});

/* ------------------------------ 2. 越权隔离与上限 ------------------------------ */

test("越权隔离：B 看不到 A 的 token，rotate / revoke 他人 token 一律 404 且不影响 A 的凭证", async () => {
  insertItem({ title: "隔离用条目" });
  const a = makeUser("alice");
  const b = makeUser("bob");
  const created = await createMyToken(a.cookie, "alice-bot");
  assert.equal(created.status, 201);
  const token = created.body.token!;
  const id = created.body.view!.id;

  // 列表只含自己
  const listA = (await (await app.request("/api/me/bot-tokens", { headers: { cookie: a.cookie } })).json()) as {
    tokens: Array<{ id: number; tokenMask: string; userId: number }>;
  };
  assert.equal(listA.tokens.length, 1);
  assert.equal(listA.tokens[0]!.id, id);
  assert.equal(listA.tokens[0]!.userId, a.userId);
  assert.equal(JSON.stringify(listA).includes(token), false, "列表不得回显明文");
  assert.equal(Object.hasOwn(listA.tokens[0] as object, "token_hash"), false, "列表不得泄露摘要");
  assert.match(listA.tokens[0]!.tokenMask, /^frbot_/);

  const listB = (await (await app.request("/api/me/bot-tokens", { headers: { cookie: b.cookie } })).json()) as { tokens: unknown[] };
  assert.equal(listB.tokens.length, 0, "B 不得看到 A 的 token");

  // B 对 A 的 token 轮换 / 撤销 → 404（不泄露是否存在）
  const rotateOther = await app.request(`/api/me/bot-tokens/${id}/rotate`, { method: "POST", headers: { cookie: b.cookie } });
  assert.equal(rotateOther.status, 404);
  const revokeOther = await app.request(`/api/me/bot-tokens/${id}/revoke`, { method: "POST", headers: { cookie: b.cookie } });
  assert.equal(revokeOther.status, 404);
  // 不存在的 id 同样 404，与越权不可区分
  assert.equal((await app.request("/api/me/bot-tokens/999999/rotate", { method: "POST", headers: { cookie: b.cookie } })).status, 404);
  assert.equal((await app.request("/api/me/bot-tokens/999999/revoke", { method: "POST", headers: { cookie: b.cookie } })).status, 404);

  // A 的 token 仍然有效
  assert.equal((await app.request("/api/bot/items", { headers: botAuth(token) })).status, 200);
});

test("创建强制绑定本人：请求体里伪造 userId 被忽略", async () => {
  const a = makeUser("alice");
  const b = makeUser("bob");
  const res = await app.request("/api/me/bot-tokens", {
    method: "POST",
    headers: { cookie: a.cookie, "content-type": "application/json" },
    body: JSON.stringify({ name: "spoof", userId: b.userId }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { token: string; view: { userId: number } };
  assert.equal(body.view.userId, a.userId);
  assert.match(body.token, /^frbot_/);
});

test("有效 token 上限 3：第 4 个返回 409，撤销一个后释放名额", async () => {
  const a = makeUser("limit");
  const ids: number[] = [];
  for (let i = 0; i < 3; i++) {
    const res = await createMyToken(a.cookie, `bot-${i}`);
    assert.equal(res.status, 201, `第 ${i + 1} 个应创建成功`);
    ids.push(res.body.view!.id);
  }
  const fourth = await createMyToken(a.cookie, "bot-over");
  assert.equal(fourth.status, 409);
  assert.equal(fourth.body.limit, 3);
  assert.equal(typeof fourth.body.error, "string");

  // 撤销一个后可以再建
  assert.equal((await app.request(`/api/me/bot-tokens/${ids[0]}/revoke`, { method: "POST", headers: { cookie: a.cookie } })).status, 200);
  const again = await createMyToken(a.cookie, "bot-again");
  assert.equal(again.status, 201);

  // 上限按用户独立：另一个用户不受影响
  const b = makeUser("limit-b");
  assert.equal((await createMyToken(b.cookie, "b-bot")).status, 201);
});

test("自助轮换与撤销：轮换后旧 token 立即失效、新 token 可用；重复撤销 404；已撤销不能轮换", async () => {
  insertItem({ title: "轮换用条目" });
  const a = makeUser("rotate");
  const created = await createMyToken(a.cookie, "rotate-bot");
  assert.equal(created.status, 201);
  const id = created.body.view!.id;
  assert.equal((await app.request("/api/bot/items", { headers: botAuth(created.body.token!) })).status, 200);

  const rotated = await app.request(`/api/me/bot-tokens/${id}/rotate`, { method: "POST", headers: { cookie: a.cookie } });
  assert.equal(rotated.status, 200);
  const rotatedBody = (await rotated.json()) as { token: string; view: { id: number } };
  assert.notEqual(rotatedBody.token, created.body.token);
  assert.equal(rotatedBody.view.id, id, "轮换不改 id");
  assert.equal((await app.request("/api/bot/items", { headers: botAuth(created.body.token!) })).status, 401, "旧 token 必须立刻失效");
  assert.equal((await app.request("/api/bot/items", { headers: botAuth(rotatedBody.token) })).status, 200);

  const revoke = () => app.request(`/api/me/bot-tokens/${id}/revoke`, { method: "POST", headers: { cookie: a.cookie } });
  assert.equal((await revoke()).status, 200);
  assert.equal((await app.request("/api/bot/items", { headers: botAuth(rotatedBody.token) })).status, 401, "撤销后 token 必须立刻失效");
  assert.equal((await revoke()).status, 404, "重复撤销返回 404");
  assert.equal((await app.request(`/api/me/bot-tokens/${id}/rotate`, { method: "POST", headers: { cookie: a.cookie } })).status, 404, "已撤销不能轮换");

  // 列表里保留撤销记录与 last_used_at 元数据
  const listed = (await (await app.request("/api/me/bot-tokens", { headers: { cookie: a.cookie } })).json()) as {
    tokens: Array<{ id: number; revoked: boolean; revokedAt: string | null; lastUsedAt: string | null }>;
  };
  const row = listed.tokens.find((t) => t.id === id)!;
  assert.equal(row.revoked, true);
  assert.ok(row.revokedAt);
  assert.ok(row.lastUsedAt, "撤销前用过的 token 应保留 last_used_at");
});

/* ------------------------------ 3. 画像口径 vs 游客隐藏分类 ------------------------------ */

test("绑定用户 token 走本人画像，未绑定 token 仍按游客隐藏分类过滤", async () => {
  const a = makeUser("profile");
  const aiId = insertItem({ title: "AI 工具画像条目", category: "ai", score: 85 });
  const panId = insertItem({ title: "隐藏分类网盘条目", category: "pan", score: 90 });
  saveManualOverrides(a.userId, { ai: 1.25 });
  const created = await createMyToken(a.cookie, "profile-bot");
  assert.equal(created.status, 201);
  const bound = botAuth(created.body.token!);

  // 绑定用户：不受游客隐藏分类限制，看到 pan，且 personal=1 使用 A 的画像
  const boundRes = await app.request("/api/bot/items?sort=score&personal=1&limit=10", { headers: bound });
  assert.equal(boundRes.status, 200);
  const boundBody = (await boundRes.json()) as {
    personal_active?: boolean;
    items: Array<{ id: number; personal_multiplier?: number }>;
  };
  const boundIds = boundBody.items.map((it) => it.id);
  assert.ok(boundIds.includes(aiId), "绑定用户应看到 ai 条目");
  assert.ok(boundIds.includes(panId), "绑定用户不受游客隐藏分类过滤");
  assert.equal(boundBody.personal_active, true, "绑定用户应启用本人画像");
  const aiRow = boundBody.items.find((it) => it.id === aiId)!;
  assert.equal(aiRow.personal_multiplier, 1.25, "personal_multiplier 应反映 A 的手动倍率");

  // 未绑定 token（公开站）：游客口径隐藏 pan/course，且不启用任何人的画像
  // 用真实创建接口生成未绑定 token（函数层 createBotToken 绑定 null 更贴近既有管理路径）
  const { createBotToken } = await import("../src/server/bot-token.ts");
  const unboundCreated = createBotToken("unbound-real");
  const unboundRes = await app.request("/api/bot/items?sort=score&personal=1&limit=10", { headers: botAuth(unboundCreated.token) });
  assert.equal(unboundRes.status, 200);
  const unboundBody = (await unboundRes.json()) as {
    personal_active?: boolean;
    items: Array<{ id: number; personal_multiplier?: number }>;
  };
  const unboundIds = unboundBody.items.map((it) => it.id);
  assert.ok(unboundIds.includes(aiId), "未绑定 token 仍能看到公开分类条目");
  assert.equal(unboundIds.includes(panId), false, "未绑定 token 必须按游客隐藏分类过滤 pan");
  assert.equal(unboundBody.personal_active, false, "未绑定 token 不得启用任何用户画像");
});

/* ------------------------------ 4. 个人限流与单用户 Bot 配额 ------------------------------ */

test("个人限流：/api/me/bot-tokens 列表 60 次/分钟、写操作 10 次/分钟，超限 429", async () => {
  const a = makeUser("ratelimit");
  for (let i = 0; i < 60; i++) {
    assert.equal((await app.request("/api/me/bot-tokens", { headers: { cookie: a.cookie } })).status, 200, `第 ${i + 1} 次列表应 200`);
  }
  const listLimited = await app.request("/api/me/bot-tokens", { headers: { cookie: a.cookie } });
  assert.equal(listLimited.status, 429);
  assert.ok(Number(listLimited.headers.get("retry-after")) >= 1);

  // 写操作共享 10 次/分钟配额（创建 / 轮换 / 撤销同桶）
  for (let i = 0; i < 10; i++) {
    const res = await createMyToken(a.cookie, `w-${i}`);
    assert.ok(res.status === 201 || res.status === 409, `第 ${i + 1} 次写不应被限流，实际 ${res.status}`);
  }
  const writeLimited = await createMyToken(a.cookie, "w-over");
  assert.equal(writeLimited.status, 429);
  assert.ok(Number(writeLimited.retryAfter) >= 1);

  // 配额按用户独立：另一个用户不受影响
  const b = makeUser("ratelimit-b");
  assert.equal((await app.request("/api/me/bot-tokens", { headers: { cookie: b.cookie } })).status, 200);
});

test("单用户 Bot 频率配额：绑定用户 token 共享 120 次/分钟，超限 429；其他用户与未绑定 token 不受影响", async () => {
  insertItem({ title: "配额用条目" });
  const a = makeUser("quota-a");
  const b = makeUser("quota-b");
  const botA = await createMyToken(a.cookie, "quota-bot-a");
  const botB = await createMyToken(b.cookie, "quota-bot-b");
  assert.equal(botA.status, 201);
  assert.equal(botB.status, 201);
  const authA = botAuth(botA.body.token!);
  const authB = botAuth(botB.body.token!);

  // /api/bot/* 各端点共享同一份 userId 配额：先打 119 次 items + 1 次 preferences = 120
  for (let i = 0; i < 119; i++) {
    assert.equal((await app.request("/api/bot/items?limit=1", { headers: authA })).status, 200, `第 ${i + 1} 次应 200`);
  }
  assert.equal((await app.request("/api/bot/preferences", { headers: authA })).status, 200, "第 120 次仍应 200");

  const overItems = await app.request("/api/bot/items?limit=1", { headers: authA });
  assert.equal(overItems.status, 429, "第 121 次必须被单用户配额拦截");
  assert.ok(Number(overItems.headers.get("retry-after")) >= 1);
  const overPref = await app.request("/api/bot/preferences", { headers: authA });
  assert.equal(overPref.status, 429, "配额按 userId 共享，换端点同样受限");

  // 用户 B 不受 A 的配额影响
  assert.equal((await app.request("/api/bot/items?limit=1", { headers: authB })).status, 200);
  // 未绑定 token 不占用户配额（只受 IP 桶约束，这里是公开站 unbound 路径）
  const { createBotToken } = await import("../src/server/bot-token.ts");
  const unbound = createBotToken("quota-unbound");
  assert.equal((await app.request("/api/bot/items?limit=1", { headers: botAuth(unbound.token) })).status, 200);
});

/* ------------------------------ 5. 缓存口径与管理员入口 ------------------------------ */

test("鉴权写入 last_used_at 不抬高 dbRevision（不打穿公开读缓存），绑定用户同样成立", async () => {
  insertItem();
  const a = makeUser("cache");
  const created = await createMyToken(a.cookie, "cache-bot");
  assert.equal(created.status, 201);
  const revBefore = db.dbRevision();
  const res = await app.request("/api/bot/items", { headers: botAuth(created.body.token!) });
  assert.equal(res.status, 200);
  assert.equal(db.dbRevision(), revBefore, "last_used_at 写入不得抬高 dbRevision");
  const used = db.get<{ last_used_at: string | null }>("SELECT last_used_at FROM bot_tokens WHERE id = ?", created.body.view!.id)!;
  assert.ok(used.last_used_at, "last_used_at 仍应正常写入");
});

test("管理入口保留：/api/admin/bot-tokens 全局审计 + 按 userId 筛选，管理员撤销仍 200/404", async () => {
  const a = makeUser("admin-a");
  const b = makeUser("admin-b");
  const ta = await createMyToken(a.cookie, "a-bot");
  const tb = await createMyToken(b.cookie, "b-bot");
  assert.equal(ta.status, 201);
  assert.equal(tb.status, 201);

  const all = (await (await app.request("/api/admin/bot-tokens", { headers: { authorization: "Bearer test-admin" } })).json()) as {
    tokens: Array<{ id: number; userId: number | null }>;
  };
  assert.equal(all.tokens.length, 2);

  const filtered = (await (await app.request(`/api/admin/bot-tokens?userId=${a.userId}`, { headers: { authorization: "Bearer test-admin" } })).json()) as {
    tokens: Array<{ id: number; userId: number | null }>;
  };
  assert.equal(filtered.tokens.length, 1);
  assert.equal(filtered.tokens[0]!.userId, a.userId);

  const bad = await app.request("/api/admin/bot-tokens?userId=abc", { headers: { authorization: "Bearer test-admin" } });
  assert.equal(bad.status, 400);

  const revoke = () => app.request(`/api/admin/bot-tokens/${ta.body.view!.id}/revoke`, { method: "POST", headers: { authorization: "Bearer test-admin" } });
  assert.equal((await revoke()).status, 200);
  assert.equal((await revoke()).status, 404, "重复撤销仍返回 404");
  assert.equal((await app.request("/api/bot/items", { headers: botAuth(ta.body.token!) })).status, 401);
});
