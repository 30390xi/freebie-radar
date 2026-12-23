import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Hono } from "hono";

/**
 * PR-06 路由鉴权清单与公开 GET 收紧的安全边界单测。
 *
 * 覆盖三类：
 *   1. manifest 判定（public / me / self / bot / admin 五类）与公开 GET 正则收紧：
 *      合法路径放行，非法后缀 401/403；
 *   2. /api/admin/* 规范别名鉴权与旧路径兼容（含登录用户不因 Cookie 获得管理权限）；
 *   3. bot / ingest 独立凭据通道不受管理区闸门影响。
 */
process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
process.env.ADMIN_TOKEN = "test-manifest-admin";
process.env.INGEST_TOKEN = "test-manifest-ingest";
process.env.ADMIN_HOSTS = "localhost,admin.example";
process.env.NODE_ENV = "development";
process.env.AUTH_DEV_MOCK = "true";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.AI_BASE_URL = "";
process.env.AI_MODEL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");
const { resolveRoute, classifyRoute, PUBLIC_GET_ITEMS_RE, PUBLIC_GET_DIGESTS_RE } = await import(
  "../src/server/routes/manifest.ts"
);

const app = new Hono();
const admin = { authorization: "Bearer test-manifest-admin" };
const stamp = new Date().toISOString();
let memberCookie = "";

before(async () => {
  db.migrate();
  ensureSources();
  registerApi(app);
  db.run(
    "INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)",
    "access_control",
    JSON.stringify({ loginEnabled: true, registrationMode: "open" }),
    stamp,
  );
  db.run(
    `INSERT INTO items(id,source_id,external_id,url,url_key,title,title_key,category,kind,score,is_free,obtain,status,summary,first_seen_at,last_seen_at,published_at)
     VALUES(1,'test','m-1','https://example.com/m-1','example.com/m-1','清单测试条目','清单测试条目','software','freebie',90,1,'free', 'active','摘要',?,?,?)`,
    stamp,
    stamp,
    stamp,
  );
  db.run(
    "INSERT INTO digests(date, item_ids, payload, created_at) VALUES(?,?,?,?)",
    "2026-01-02",
    JSON.stringify([1]),
    JSON.stringify({ text: "日报正文", count: 1 }),
    stamp,
  );
  const login = await app.request("/api/auth/dev-login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ preset: "alice" }),
  });
  assert.equal(login.status, 200, "测试前置：普通成员登录失败");
  memberCookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

after(() => {
  db.closeDb();
});

/* ------------------------------------------------------------------ *
 * 1. manifest 判定与公开 GET 正则收紧
 * ------------------------------------------------------------------ */

test("manifest：五类路由判定表（公开只读 / me / self / bot / 管理区 / 未登记 fail-closed）", () => {
  const cases: Array<[string, string, string]> = [
    ["GET", "/api/items", "public"],
    ["GET", "/api/stats", "public"],
    ["GET", "/api/sources", "public"],
    ["GET", "/api/digests", "public"],
    ["GET", "/api/export", "public"],
    ["GET", "/api/hot", "public"],
    ["GET", "/api/taxonomy", "public"],
    ["GET", "/api/source-quality", "public"],
    ["GET", "/api/rss", "public"],
    ["GET", "/api/external/providers", "public"],
    ["GET", "/api/external/search", "public"],
    ["GET", "/api/auth/check", "public"],
    ["GET", "/api/items/123", "public"],
    ["GET", "/api/items/123/related", "public"],
    ["GET", "/api/digests/2026-01-02", "public"],
    ["GET", "/api/digests/2026-11-03~11-09", "public"],
    // 写方法与未登记后缀一律不公开
    ["PATCH", "/api/items/123", "admin"],
    ["POST", "/api/items/batch", "admin"],
    ["POST", "/api/items", "admin"],
    ["GET", "/api/items/abc", "admin"],
    ["GET", "/api/items/123/extra", "admin"],
    ["GET", "/api/items/123/related/extra", "admin"],
    ["GET", "/api/items/123/", "admin"],
    ["GET", "/api/digests/abc", "admin"],
    ["GET", "/api/digests/2026-01-02/extra", "admin"],
    ["GET", "/api/digests/2026-11-03~11-09/extra", "admin"],
    ["GET", "/api/digests/2026-1-2", "admin"],
    ["GET", "/api/external/search/extra", "admin"],
    // 个人会话 / 自建站个人写 / bot
    ["GET", "/api/me/overview", "me"],
    ["PATCH", "/api/me/items/1", "me"],
    ["POST", "/api/me/rss-token/reset", "me"],
    ["GET", "/api/self/preferences", "self"],
    ["PATCH", "/api/self/items/1", "self"],
    ["GET", "/api/bot/items", "bot"],
    ["POST", "/api/bot/feedback", "bot"],
    // 规范管理前缀与历史管理路径
    ["GET", "/api/admin/overview", "admin"],
    ["POST", "/api/admin/ai/reclassify", "admin"],
    ["GET", "/api/ai", "admin"],
    ["PATCH", "/api/ai", "admin"],
    ["GET", "/api/push", "admin"],
    ["PATCH", "/api/cookies", "admin"],
    ["GET", "/api/retention", "admin"],
    ["GET", "/api/runs", "admin"],
    ["PUT", "/api/channels", "admin"],
    ["GET", "/api/block-rules", "admin"],
    ["POST", "/api/sources", "admin"],
    ["GET", "/api/external/providers/config", "admin"],
    ["GET", "/api/external/catalog", "admin"],
    // 未登记路径 fail-closed
    ["GET", "/api/does-not-exist", "admin"],
    ["DELETE", "/api/items/123", "admin"],
  ];
  for (const [method, path, expected] of cases) {
    assert.equal(classifyRoute(method, path), expected, `${method} ${path} 应为 ${expected}`);
  }
});

test("公开 GET 收紧正则：只接受数字 ID 详情/关联与日报/周报存档形状", () => {
  for (const ok of ["/api/items/1", "/api/items/42", "/api/items/42/related", "/api/items/9007199254740991"]) {
    assert.equal(PUBLIC_GET_ITEMS_RE.test(ok), true, ok + " 应放行");
  }
  for (const bad of ["/api/items/", "/api/items/abc", "/api/items/1/", "/api/items/1/extra", "/api/items/1/related/2", "/api/items/1/relatedx", "/api/items/-1", "/api/items/1.5"]) {
    assert.equal(PUBLIC_GET_ITEMS_RE.test(bad), false, bad + " 不应公开");
  }
  for (const ok of ["/api/digests/2026-01-02", "/api/digests/2026-11-03~11-09"]) {
    assert.equal(PUBLIC_GET_DIGESTS_RE.test(ok), true, ok + " 应放行");
  }
  for (const bad of ["/api/digests/", "/api/digests/abc", "/api/digests/2026-01-02/", "/api/digests/2026-01-02/extra", "/api/digests/2026-01-02~11-09~11-10", "/api/digests/2026-11-03~11-09~x", "/api/digests/../etc/passwd"]) {
    assert.equal(PUBLIC_GET_DIGESTS_RE.test(bad), false, bad + " 不应公开");
  }
});

test("公开 GET 合法路径不需要管理凭据；非法后缀落回管理区 401/403", async () => {
  for (const path of ["/api/items", "/api/items/1", "/api/items/1/related", "/api/digests/2026-01-02", "/api/digests/2026-11-03~11-09"]) {
    const res = await app.request(path);
    assert.notEqual(res.status, 401, path + " 是合法公开读路径，不应 401");
    assert.notEqual(res.status, 403, path + " 是合法公开读路径，不应 403");
  }
  for (const path of ["/api/items/1/extra", "/api/items/1/related/x", "/api/items/1/", "/api/digests/abc", "/api/digests/2026-01-02/extra", "/api/external/search/extra"]) {
    const res = await app.request(path);
    assert.ok(res.status === 401 || res.status === 403, `${path} 非法后缀应 401/403，实际 ${res.status}`);
  }
  // 非数字 ID 在安全层先被拒（400），同样不公开
  assert.equal((await app.request("/api/items/not-a-number")).status, 400);
});

/* ------------------------------------------------------------------ *
 * 2. 管理区：登录用户不因 Cookie 获得管理权限
 * ------------------------------------------------------------------ */

test("非管理员（无凭据 / 带登录 Cookie）访问管理端点一律 401", async () => {
  const adminPaths: Array<[string, string]> = [
    ["GET", "/api/admin/overview"],
    ["GET", "/api/admin/users"],
    ["GET", "/api/admin/bot-tokens"],
    ["GET", "/api/ai"],
    ["PATCH", "/api/ai"],
    ["POST", "/api/ai/reclassify"],
    ["GET", "/api/push"],
    ["PATCH", "/api/push"],
    ["POST", "/api/push/flush"],
    ["POST", "/api/sources"],
    ["PUT", "/api/channels"],
    ["POST", "/api/channels/reset"],
    ["GET", "/api/retention"],
    ["PATCH", "/api/retention"],
    ["GET", "/api/runs"],
    ["GET", "/api/cookies"],
    ["PATCH", "/api/cookies"],
    ["GET", "/api/block-rules"],
    ["POST", "/api/block-rules"],
    ["GET", "/api/subscriptions"],
    ["GET", "/api/external/providers/config"],
    ["GET", "/api/external/catalog"],
    ["POST", "/api/external/catalog/x/install"],
    ["PATCH", "/api/items/1"],
    ["POST", "/api/items/batch"],
  ];
  for (const [method, path] of adminPaths) {
    const anon = await app.request(path, { method });
    assert.ok(anon.status === 401 || anon.status === 403, `匿名 ${method} ${path} 应 401/403，实际 ${anon.status}`);
    const member = await app.request(path, { method, headers: { cookie: memberCookie } });
    assert.ok(member.status === 401 || member.status === 403, `登录用户 ${method} ${path} 应 401/403，实际 ${member.status}`);
  }
  // 管理员凭据能通过闸门（GET 类返回 200）
  for (const path of ["/api/admin/overview", "/api/push", "/api/runs", "/api/retention", "/api/cookies", "/api/external/catalog"]) {
    const res = await app.request(path, { headers: admin });
    assert.equal(res.status, 200, `管理员 GET ${path} 应 200，实际 ${res.status}`);
  }
});

/* ------------------------------------------------------------------ *
 * 3. bot / ingest 独立凭据通道不受管理区闸门影响
 * ------------------------------------------------------------------ */

test("bot 通道：无 token 走到 handler（401 文案不是管理密码），有效 bot token 正常出数", async () => {
  const anon = await app.request("/api/bot/items");
  assert.equal(anon.status, 401);
  const anonBody = (await anon.json()) as { error?: string };
  assert.match(String(anonBody.error), /bot token/, "应是被 handler 的 bot 校验拒绝，而不是管理区闸门");
  assert.equal((await app.request("/api/bot/preferences")).status, 401);

  const created = await app.request("/api/admin/bot-tokens", {
    method: "POST",
    headers: { ...admin, "content-type": "application/json" },
    body: JSON.stringify({ name: "manifest-test", userId: null }),
  });
  assert.equal(created.status, 201);
  const { token } = (await created.json()) as { token: string };
  assert.ok(token.startsWith("frbot_"), "bot token 前缀应为 frbot_");

  const ok = await app.request("/api/bot/items", { headers: { authorization: "Bearer " + token } });
  assert.equal(ok.status, 200, "有效 bot token 应能拉取条目");
  const body = (await ok.json()) as { items: Array<{ id: number }> };
  assert.ok(Array.isArray(body.items));
});

test("ingest 通道：无/错 INGEST_TOKEN 被 handler 拒绝，正确 token 正常回传", async () => {
  const noToken = await app.request("/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sourceId: "rss-ithome", items: [] }),
  });
  assert.equal(noToken.status, 401);
  assert.equal(((await noToken.json()) as { error?: string }).error, "unauthorized", "应是 handler 的 ingest 校验拒绝");

  const wrong = await app.request("/api/ingest", {
    method: "POST",
    headers: { authorization: "Bearer wrong-ingest", "content-type": "application/json" },
    body: JSON.stringify({ sourceId: "rss-ithome", items: [] }),
  });
  assert.equal(wrong.status, 401);

  const ok = await app.request("/api/ingest", {
    method: "POST",
    headers: { authorization: "Bearer test-manifest-ingest", "content-type": "application/json" },
    body: JSON.stringify({ sourceId: "rss-ithome", items: [] }),
  });
  assert.equal(ok.status, 200, "正确 INGEST_TOKEN 应能回传");

  const keywords = await app.request("/api/ingest/keywords", { headers: { authorization: "Bearer test-manifest-ingest" } });
  assert.equal(keywords.status, 200);
  const keywordsAnon = await app.request("/api/ingest/keywords");
  assert.equal(keywordsAnon.status, 401);
});

/* ------------------------------------------------------------------ *
 * 4. /api/admin/* 规范别名：同 handler 同响应，旧路径兼容期保留
 * ------------------------------------------------------------------ */

test("规范别名与旧路径同响应（GET 类），且两者都要求管理凭据", async () => {
  const pairs: Array<[string, string]> = [
    ["/api/ai", "/api/admin/ai"],
    ["/api/ai/live", "/api/admin/ai/live"],
    ["/api/ai/prompt-sync", "/api/admin/ai/prompt-sync"],
    ["/api/push", "/api/admin/push"],
    ["/api/push/preview", "/api/admin/push/preview"],
    ["/api/push/log", "/api/admin/push/log"],
    ["/api/retention", "/api/admin/retention"],
    ["/api/retention/soft-deleted", "/api/admin/retention/soft-deleted"],
    ["/api/runs", "/api/admin/runs"],
    ["/api/cookies", "/api/admin/cookies"],
    ["/api/external-tools", "/api/admin/external-tools"],
    ["/api/block-rules", "/api/admin/block-rules"],
    ["/api/subscriptions", "/api/admin/subscriptions"],
    ["/api/sources", "/api/admin/sources"],
    ["/api/external/providers", "/api/admin/external/providers"],
    ["/api/external/providers/config", "/api/admin/external/providers/config"],
    ["/api/external/providers/export", "/api/admin/external/providers/export"],
    ["/api/external/catalog", "/api/admin/external/catalog"],
  ];
  for (const [legacy, canonical] of pairs) {
    const viaLegacy = await app.request(legacy, { headers: admin });
    const viaCanonical = await app.request(canonical, { headers: admin });
    assert.equal(viaLegacy.status, 200, `旧路径 ${legacy} 应 200，实际 ${viaLegacy.status}`);
    assert.equal(viaCanonical.status, 200, `规范别名 ${canonical} 应 200，实际 ${viaCanonical.status}`);
    const stripVolatile = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(stripVolatile);
      if (value && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (k === "serverNow" || k === "serverTime" || k === "uptime") continue;
          out[k] = stripVolatile(v);
        }
        return out;
      }
      return value;
    };
    assert.deepEqual(stripVolatile(await viaCanonical.json()), stripVolatile(await viaLegacy.json()), `${canonical} 与 ${legacy} 必须同一 handler 同响应`);

    const anon = await app.request(canonical);
    assert.ok(anon.status === 401 || anon.status === 403, `匿名 ${canonical} 应 401/403，实际 ${anon.status}`);
    const member = await app.request(canonical, { headers: { cookie: memberCookie } });
    assert.ok(member.status === 401 || member.status === 403, `登录用户 ${canonical} 应 401/403，实际 ${member.status}`);
  }
});

test("公开旧路径与规范别名口径不同：GET /api/sources、/api/external/providers 公开，别名必须管理员", async () => {
  for (const [legacy, canonical] of [
    ["/api/sources", "/api/admin/sources"],
    ["/api/external/providers", "/api/admin/external/providers"],
  ] as const) {
    const pub = await app.request(legacy);
    assert.equal(pub.status, 200, `${legacy} 仍是公开读`);
    const memberLegacy = await app.request(legacy, { headers: { cookie: memberCookie } });
    assert.equal(memberLegacy.status, 200, `登录用户读 ${legacy} 照旧 200`);
    const anonAlias = await app.request(canonical);
    assert.ok(anonAlias.status === 401 || anonAlias.status === 403, `匿名 ${canonical} 必须 401/403，实际 ${anonAlias.status}`);
    const memberAlias = await app.request(canonical, { headers: { cookie: memberCookie } });
    assert.ok(memberAlias.status === 401 || memberAlias.status === 403, `登录用户 ${canonical} 必须 401/403，实际 ${memberAlias.status}`);
  }
});

test("规范别名覆盖写端点：匿名/登录用户 401/403，bot 与 ingest 凭据也不认", async () => {
  const writes: Array<[string, string]> = [
    ["POST", "/api/admin/ai/reclassify"],
    ["POST", "/api/admin/ai/backfill"],
    ["POST", "/api/admin/ai/dedup"],
    ["PATCH", "/api/admin/ai"],
    ["PATCH", "/api/admin/push"],
    ["POST", "/api/admin/push/flush"],
    ["PUT", "/api/admin/channels"],
    ["POST", "/api/admin/channels/reset"],
    ["POST", "/api/admin/sources"],
    ["PATCH", "/api/admin/sources/x"],
    ["DELETE", "/api/admin/sources/x"],
    ["POST", "/api/admin/sources/x/collect"],
    ["PATCH", "/api/admin/block-rules/1"],
    ["DELETE", "/api/admin/block-rules/1"],
    ["POST", "/api/admin/subscriptions"],
    ["DELETE", "/api/admin/subscriptions/1"],
    ["PATCH", "/api/admin/retention"],
    ["POST", "/api/admin/retention/run"],
    ["POST", "/api/admin/retention/restore"],
    ["PATCH", "/api/admin/cookies"],
    ["POST", "/api/admin/cookies/test-runner"],
    ["PUT", "/api/admin/external/providers/x"],
    ["DELETE", "/api/admin/external/providers/x"],
    ["POST", "/api/admin/external/providers/import"],
    ["POST", "/api/admin/external/catalog/x/install"],
    ["PATCH", "/api/admin/items/1"],
    ["POST", "/api/admin/items/batch"],
    ["POST", "/api/admin/digests/weekly"],
    ["POST", "/api/admin/digests/run"],
  ];
  for (const [method, path] of writes) {
    const anon = await app.request(path, { method });
    assert.ok(anon.status === 401 || anon.status === 403, `匿名 ${method} ${path} 应 401/403，实际 ${anon.status}`);
    const member = await app.request(path, { method, headers: { cookie: memberCookie } });
    assert.ok(member.status === 401 || member.status === 403, `登录用户 ${method} ${path} 应 401/403，实际 ${member.status}`);
  }

  // bot token / ingest token 是独立凭据，不能进入管理区
  const created = await app.request("/api/admin/bot-tokens", {
    method: "POST",
    headers: { ...admin, "content-type": "application/json" },
    body: JSON.stringify({ name: "alias-boundary", userId: null }),
  });
  const { token: botToken } = (await created.json()) as { token: string };
  const withBot = await app.request("/api/admin/ai", { headers: { authorization: "Bearer " + botToken } });
  assert.equal(withBot.status, 401, "bot token 不能当管理凭据");
  const withIngest = await app.request("/api/admin/ai", { headers: { authorization: "Bearer test-manifest-ingest" } });
  assert.equal(withIngest.status, 401, "INGEST_TOKEN 不能当管理凭据");
});

test("规范别名写操作可用（管理员凭据）：/api/admin/channels 非法载荷与旧路径同 400", async () => {
  const legacy = await app.request("/api/channels", {
    method: "PUT",
    headers: { ...admin, "content-type": "application/json" },
    body: JSON.stringify({ channels: "bad", version: 1 }),
  });
  const canonical = await app.request("/api/admin/channels", {
    method: "PUT",
    headers: { ...admin, "content-type": "application/json" },
    body: JSON.stringify({ channels: "bad", version: 1 }),
  });
  assert.ok(legacy.status === 400 || legacy.status === 409, `旧路径非法载荷应 400/409，实际 ${legacy.status}`);
  assert.equal(canonical.status, legacy.status, "规范别名与旧路径必须同一 handler 同状态码");
  assert.deepEqual(await canonical.json(), await legacy.json());
});
