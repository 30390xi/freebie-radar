import assert from "node:assert/strict";
import { before, test } from "node:test";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
process.env.NODE_ENV = "test";
process.env.LOGIN_REQUIRED = "1";
process.env.LINUXDO_CLIENT_ID = "b2-test-client";
process.env.LINUXDO_CLIENT_SECRET = "b2-test-secret";
process.env.ADMIN_TOKEN = "b2-admin-token-secret";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";
process.env.RATE_LIMIT = "0";

const db = await import("../src/server/db.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");
const { registerApi } = await import("../src/server/routes.ts");
const pw = await import("../src/server/password.ts");
const cryptoLib = await import("../src/server/crypto.ts");
const access = await import("../src/server/access.ts");
const pushWs = await import("../src/server/push-ws.ts");
const loginWall = await import("../src/server/login-wall.ts");
const security = await import("../src/server/security.ts");

const app = new Hono();

before(() => {
  db.migrate();
  ensureSources();
  registerApi(app);
});

test("password：暴力破解锁定表不可被 5000+ 随机账号洗表清空", () => {
  pw.resetPasswordLimiterForTests();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < pw.PASSWORD_MAX_FAILURES; i += 1) {
    pw.registerPasswordFailure(["account:victim", "ip:198.51.100.10"], t0);
  }
  assert.ok(pw.passwordLockRemaining(["account:victim"], t0) > 0);
  assert.ok(pw.passwordLockRemaining(["ip:198.51.100.10"], t0) > 0);

  for (let i = 0; i < 5005; i += 1) {
    pw.registerPasswordFailure([`account:spray_${i}`], t0 + 1000);
  }
  assert.ok(pw.passwordLockRemaining(["account:victim"], t0 + 2000) > 0);
  assert.ok(pw.passwordLockRemaining(["ip:198.51.100.10"], t0 + 2000) > 0);
  pw.resetPasswordLimiterForTests();
});

test("auth：POST /api/auth/redeem-invite 拒绝已停用账号并具备防枚举限流", async () => {
  security.resetSecurityLimiterForTests();
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  db.run("DELETE FROM users WHERE linuxdo_id = 777001");
  db.run(
    `INSERT INTO users (linuxdo_id, username, name, avatar_url, trust_level, disabled, rss_token, invited_by_id, created_at, last_login_at)
     VALUES (777001, 'banned_pending_user', 'Banned', NULL, 2, 1, 'banned-rss-token-123456', NULL, ?, ?)`,
    now, now,
  );
  const banned = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = 777001")!;
  const pendingToken = cryptoLib.signToken(
    { profile: { id: 777001, username: "banned_pending_user", name: "Banned", avatar_url: null, trust_level: 2, active: true, silenced: false } },
    600,
  );

  const res = await app.request("/api/auth/redeem-invite", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `radar_pending_reg=${pendingToken}` },
    body: JSON.stringify({ code: "ANY-CODE" }),
  });
  assert.equal(res.status, 403);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", banned.id)!.n, 0);

  // 连续枚举邀请码应触发 429
  security.resetSecurityLimiterForTests();
  const probeToken = cryptoLib.signToken(
    { profile: { id: 777099, username: "invite_probe_user", name: "Probe", avatar_url: null, trust_level: 2, active: true, silenced: false } },
    600,
  );
  let got429 = false;
  for (let i = 0; i < 15; i += 1) {
    const r = await app.request("/api/auth/redeem-invite", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `radar_pending_reg=${probeToken}` },
      body: JSON.stringify({ code: `WRONG-${i}` }),
    });
    if (r.status === 429) { got429 = true; break; }
  }
  assert.equal(got429, true);
  security.resetSecurityLimiterForTests();
});

test("login-wall：开启登录墙时 /rss.xml 与 /api/rss 返回 Cache-Control: private, no-store", async () => {
  assert.equal(loginWall.loginWallActive(), true);
  const token = loginWall.getSiteFeedToken();
  for (const path of [`/rss.xml?token=${token}`, `/api/rss?token=${token}`]) {
    const res = await app.request(path);
    assert.equal(res.status, 200);
    const cc = (res.headers.get("cache-control") ?? "").toLowerCase();
    assert.equal(cc.includes("public"), false);
    assert.ok(cc.includes("private") && cc.includes("no-store"));
  }
});

test("push-ws：停用账号或登出单会话时立即断开对应 WebSocket 连接", async () => {
  pushWs.resetPushWsForTests();
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  db.run("DELETE FROM users WHERE linuxdo_id IN (777002, 777003)");
  db.run("INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (777002, 'ws_ban_user', 'ws-ban-rss-token-1234', 0, ?, ?)", now, now);
  db.run("INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (777003, 'ws_logout_user', 'ws-logout-rss-token-1234', 0, ?, ?)", now, now);
  const banUser = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = 777002")!;
  const logoutUser = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = 777003")!;
  const exp = new Date(Date.now() + 86_400_000).toISOString();
  db.run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sid-ban-1', ?, ?, ?)", banUser.id, exp, now);
  db.run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sid-logout-1', ?, ?, ?)", logoutUser.id, exp, now);
  db.run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sid-logout-2', ?, ?, ?)", logoutUser.id, exp, now);

  let banClosed = false;
  let logoutClosed1 = false;
  let logoutClosed2 = false;
  pushWs.registerPushConnection(banUser.id, { send: () => {}, close: () => { banClosed = true; } }, "sid-ban-1");
  pushWs.registerPushConnection(logoutUser.id, { send: () => {}, close: () => { logoutClosed1 = true; } }, "sid-logout-1");
  pushWs.registerPushConnection(logoutUser.id, { send: () => {}, close: () => { logoutClosed2 = true; } }, "sid-logout-2");

  access.setUserDisabled(banUser.id, true);
  assert.equal(banClosed, true);
  assert.equal(pushWs.pushSocketConnectionCount(banUser.id), 0);

  const logoutRes = await app.request("/api/auth/logout", { method: "POST", headers: { cookie: "radar_session=sid-logout-1" } });
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutClosed1, true);
  assert.equal(logoutClosed2, false);
  assert.equal(pushWs.pushSocketConnectionCount(logoutUser.id), 1);
  pushWs.resetPushWsForTests();
});

test("password：generateInitialPassword 稳定生成 12 位字母数字且全部通过 validatePassword", () => {
  for (let i = 0; i < 200; i += 1) {
    const out = pw.generateInitialPassword(12);
    assert.equal(out.length, 12);
    assert.match(out, /^[A-Za-z0-9]{12}$/);
    assert.equal(pw.validatePassword(out), null);
  }
});
