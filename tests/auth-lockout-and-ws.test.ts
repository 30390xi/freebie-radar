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

test("password：临近锁定（9 次失败）的账号不可被洗表重置锁定", () => {
  pw.resetPasswordLimiterForTests();
  const t0 = 1_700_000_000_000;
  // 失败 9 次（未满 10，未锁定，但计数已很高）
  for (let i = 0; i < pw.PASSWORD_MAX_FAILURES - 1; i += 1) {
    pw.registerPasswordFailure(["account:victim2", "ip:203.0.113.7"], t0);
  }
  assert.equal(pw.passwordLockRemaining(["account:victim2"], t0), 0, "9 次失败时尚未锁定");

  // 攻击者用 5005 组 [account, ip] 双 key（与真实调用一致）洗表，撑爆上限并触发淘汰
  for (let i = 0; i < 5005; i += 1) {
    pw.registerPasswordFailure([`account:spray2_${i}`, `ip:spray2_${i}`], t0 + 1000);
  }

  // 第 10 次失败应立即锁定；洗表不得把 9 次失败的计数洗掉
  pw.registerPasswordFailure(["account:victim2", "ip:203.0.113.7"], t0 + 2000);
  assert.ok(
    pw.passwordLockRemaining(["account:victim2"], t0 + 2000) > 0,
    "第 10 次失败后应锁定；旧逻辑会先淘汰 9 次失败的未锁定条目，导致此处剩余时间为 0",
  );
  pw.resetPasswordLimiterForTests();
});

test("password：满表（5000 条 failures>=2）时新 key fail-closed，不静默丢弃计数", () => {
  pw.resetPasswordLimiterForTests();
  const t0 = 1_700_000_000_000;
  // 用 5000 条 failures>=2 的未锁定条目占满表：旧逻辑下新 key 建档后会在同一次调用末尾
  // 被 prune 淘汰，导致新账号 12 连败仍然 locked=0。
  for (let i = 0; i < 5000; i += 1) {
    const key = `account:fill_${i}`;
    pw.registerPasswordFailure([key], t0);
    pw.registerPasswordFailure([key], t0);
  }
  assert.equal(pw.passwordFailureEntryCountForTests(), 5000, "应占满 5000 槽");

  // 真实调用是 [account, ip] 双 key：满表且无可淘汰低风险条目时，两者都 fail closed。
  const keys = ["account:newcomer", "ip:198.51.100.99"];
  const overflow = pw.registerPasswordFailure(keys, t0);
  assert.ok(overflow > 0, "满表应返回 overflow 秒数（调用方据此 429），不能静默丢弃");
  assert.equal(pw.passwordLockRemaining(["account:newcomer"], t0), 0, "fail-closed 不建档，自然不锁定");
  assert.equal(pw.passwordFailureEntryCountForTests(), 5000, "表 size 恒 <= 5000");
  for (let i = 0; i < 11; i += 1) {
    assert.ok(pw.registerPasswordFailure(keys, t0) > 0, "每次满表失败都显式 overflow");
  }
  assert.equal(pw.passwordFailureEntryCountForTests(), 5000);

  // 对照组：空表时双 key 第 10 次应锁定，证明 overflow 只发生在满表、不是误伤正常路径。
  pw.resetPasswordLimiterForTests();
  const baseline = ["account:baseline", "ip:198.51.100.98"];
  for (let i = 0; i < pw.PASSWORD_MAX_FAILURES; i += 1) {
    assert.equal(pw.registerPasswordFailure(baseline, t0), 0);
  }
  assert.ok(pw.passwordLockRemaining(["account:baseline"], t0) > 0, "空表第 10 次 account 应锁定");
  assert.ok(pw.passwordLockRemaining(["ip:198.51.100.98"], t0) > 0, "空表第 10 次 ip 也应锁定");
  assert.ok(pw.passwordFailureEntryCountForTests() <= 5000);
  pw.resetPasswordLimiterForTests();
});

test("password：passwordFailureRoom 满表预检全有或全无，已有条目与过期清理语义", () => {
  pw.resetPasswordLimiterForTests();
  const t0 = 1_700_000_000_000;

  // 空表：新 key 不等待；建档后 needNew=0 也不等待。
  assert.equal(pw.passwordFailureRoom(["account:a"], t0), 0);
  pw.registerPasswordFailure(["account:a"], t0);
  assert.equal(pw.passwordFailureRoom(["account:a"], t0), 0);

  // 填到 4999：只剩 1 个空槽。
  for (let i = 0; i < 4998; i += 1) pw.registerPasswordFailure([`account:f_${i}`], t0);
  assert.equal(pw.passwordFailureEntryCountForTests(), 4999);

  // 需要 2 槽却只有 1 槽：整次 overflow，且预检不建档、不做半记账。
  assert.equal(pw.passwordFailureRoom(["account:new1", "account:new2"], t0), 300);
  assert.equal(pw.passwordFailureEntryCountForTests(), 4999, "预检只清过期条目，不建档");
  // 需要 1 槽：放行；满表但两 key 都已存在：needNew=0，放行。
  assert.equal(pw.passwordFailureRoom(["account:new1"], t0), 0);
  assert.equal(pw.passwordFailureRoom(["account:a", "account:f_0"], t0), 0);

  // 过期且未锁定的条目应被预检清理，腾出槽位后放行。
  pw.registerPasswordFailure(["account:last"], t0); // size -> 5000
  assert.equal(pw.passwordFailureEntryCountForTests(), 5000);
  const t1 = t0 + pw.PASSWORD_WINDOW_MS + 1;
  assert.equal(pw.passwordFailureRoom(["account:brand-new"], t1), 0);
  assert.equal(pw.passwordFailureEntryCountForTests(), 0, "过期条目应被清理干净");

  pw.resetPasswordLimiterForTests();
});

test("auth：失败表满时 /api/auth/password/login 返回 429 + Retry-After，不误报 401", async () => {
  pw.resetPasswordLimiterForTests();
  // 路由用的是真实 Date.now()，填充条目必须处于窗口内，否则会被当成过期清理掉
  const now = Date.now();
  for (let i = 0; i < 5000; i += 1) {
    const key = `account:fill_${i}`;
    pw.registerPasswordFailure([key], now);
    pw.registerPasswordFailure([key], now);
  }
  const res = await app.request("/api/auth/password/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "overflow_probe_user", password: "wrong-password" }),
  });
  assert.equal(res.status, 429, "满表 fail-closed 应返回 429，而不是 401");
  assert.ok(Number(res.headers.get("retry-after")) > 0, "应带 Retry-After");
  const body = (await res.json()) as { retryAfter?: number };
  assert.ok((body.retryAfter ?? 0) > 0, "错误体应带 retryAfter");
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


const ADMIN_AUTH = { authorization: "Bearer b2-admin-token-secret" };
const jsonAdmin = { "content-type": "application/json", ...ADMIN_AUTH };

function seedSession(id: string, userId: number, now: string): void {
  const exp = new Date(Date.now() + 86_400_000).toISOString();
  db.run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)", id, userId, exp, now);
}

function seedUser(linuxdoId: number, username: string, passwordHash: string | null, now: string): number {
  db.run("DELETE FROM users WHERE linuxdo_id = ?", linuxdoId);
  db.run(
    `INSERT INTO users (linuxdo_id, username, password_hash, rss_token, disabled, created_at, last_login_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)`,
    linuxdoId, username, passwordHash, `rss-${username}-token-123456`, now, now,
  );
  return db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = ?", linuxdoId)!.id;
}

test("auth：改密保留当前会话、踢掉其他会话并断开其 Push WS，被踢会话下次请求 401", async () => {
  pushWs.resetPushWsForTests();
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  const userId = seedUser(777101, "pwd_dual_device", await pw.hashPassword("OldPass12345"), now);
  seedSession("sid-pwd-a", userId, now);
  seedSession("sid-pwd-b", userId, now);
  let otherClosed = false;
  pushWs.registerPushConnection(userId, { send: () => {}, close: () => { otherClosed = true; } }, "sid-pwd-b");

  const res = await app.request("/api/auth/password/set", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "radar_session=sid-pwd-a" },
    body: JSON.stringify({ currentPassword: "OldPass12345", newPassword: "NewPass12345" }),
  });
  const body = (await res.json()) as { ok?: boolean; revokedSessions?: number; error?: string };
  assert.equal(res.status, 200, body.error);
  assert.equal(body.revokedSessions, 1);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE id = 'sid-pwd-a'")!.n, 1, "当前会话保留");
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE id = 'sid-pwd-b'")!.n, 0, "其他会话被删");
  assert.equal(otherClosed, true, "另一端的 Push WS 立即断开");

  const other = await app.request("/api/me/overview", { headers: { cookie: "radar_session=sid-pwd-b" } });
  assert.equal(other.status, 401, "被踢会话下次请求立即 401");
  const self = await app.request("/api/me/overview", { headers: { cookie: "radar_session=sid-pwd-a" } });
  assert.equal(self.status, 200, "当前会话仍可用");
  pushWs.resetPushWsForTests();
});

test("admin：重置密码默认踢掉全部会话，revokeSessions:false 保留；越权请求 401", async () => {
  pushWs.resetPushWsForTests();
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  const userId = seedUser(777102, "admin_reset_target", null, now);
  const seedTwo = () => {
    seedSession("sid-reset-1", userId, now);
    seedSession("sid-reset-2", userId, now);
  };
  seedTwo();
  let closed = 0;
  pushWs.registerPushConnection(userId, { send: () => {}, close: () => { closed += 1; } }, "sid-reset-1");

  // 越权：普通会话 cookie 不能调用管理重置
  const anon = await app.request(`/api/admin/users/${userId}/password`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "radar_session=sid-reset-1" },
    body: JSON.stringify({ password: "HackedPass123" }),
  });
  assert.equal(anon.status, 401);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", userId)!.n, 2, "越权请求不影响会话");

  const res = await app.request(`/api/admin/users/${userId}/password`, {
    method: "POST",
    headers: jsonAdmin,
    body: JSON.stringify({}),
  });
  const body = (await res.json()) as { ok?: boolean; password?: string; revokedSessions?: number; error?: string };
  assert.equal(res.status, 200, body.error);
  assert.equal(body.revokedSessions, 2);
  assert.ok(body.password && body.password.length === 12);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", userId)!.n, 0);
  assert.equal(closed, 1, "重置后 Push WS 断开");
  const after = await app.request("/api/me/overview", { headers: { cookie: "radar_session=sid-reset-1" } });
  assert.equal(after.status, 401);

  seedTwo();
  const keep = await app.request(`/api/admin/users/${userId}/password`, {
    method: "POST",
    headers: jsonAdmin,
    body: JSON.stringify({ password: "AnotherPass123", revokeSessions: false }),
  });
  const keepBody = (await keep.json()) as { revokedSessions?: number };
  assert.equal(keep.status, 200);
  assert.equal(keepBody.revokedSessions, 0);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", userId)!.n, 2);
  pushWs.resetPushWsForTests();
});

test("admin：revoke-sessions 踢掉目标用户会话并断开 WS，不影响其他用户；越权与非法参数边界", async () => {
  pushWs.resetPushWsForTests();
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  const targetId = seedUser(777103, "revoke_target", null, now);
  const bystanderId = seedUser(777104, "revoke_bystander", null, now);
  seedSession("sid-rv-1", targetId, now);
  seedSession("sid-rv-2", targetId, now);
  seedSession("sid-rv-other", bystanderId, now);
  let targetClosed = 0;
  let bystanderClosed = false;
  pushWs.registerPushConnection(targetId, { send: () => {}, close: () => { targetClosed += 1; } }, "sid-rv-1");
  pushWs.registerPushConnection(bystanderId, { send: () => {}, close: () => { bystanderClosed = true; } }, "sid-rv-other");

  const anon = await app.request(`/api/admin/users/${targetId}/revoke-sessions`, { method: "POST" });
  assert.equal(anon.status, 401);

  const bad = await app.request("/api/admin/users/abc/revoke-sessions", { method: "POST", headers: ADMIN_AUTH });
  assert.equal(bad.status, 400);
  const missing = await app.request("/api/admin/users/999999/revoke-sessions", { method: "POST", headers: ADMIN_AUTH });
  assert.equal(missing.status, 404);

  const res = await app.request(`/api/admin/users/${targetId}/revoke-sessions`, { method: "POST", headers: ADMIN_AUTH });
  const body = (await res.json()) as { ok?: boolean; revokedSessions?: number };
  assert.equal(res.status, 200);
  assert.equal(body.revokedSessions, 2);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", targetId)!.n, 0);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", bystanderId)!.n, 1, "其他用户会话不受影响");
  assert.equal(targetClosed, 1);
  assert.equal(bystanderClosed, false);
  pushWs.resetPushWsForTests();
});

test("admin：DELETE 用户级联清理会话与推送配置并断开 WS；越权与不存在边界", async () => {
  pushWs.resetPushWsForTests();
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  const userId = seedUser(777105, "delete_target", null, now);
  seedSession("sid-del-1", userId, now);
  db.run("INSERT INTO user_push_configs (user_id, updated_at) VALUES (?, ?)", userId, now);
  let closed = false;
  pushWs.registerPushConnection(userId, { send: () => {}, close: () => { closed = true; } }, "sid-del-1");

  const anon = await app.request(`/api/admin/users/${userId}`, { method: "DELETE" });
  assert.equal(anon.status, 401);
  assert.ok(db.get<{ id: number }>("SELECT id FROM users WHERE id = ?", userId), "越权请求不删除用户");

  const res = await app.request(`/api/admin/users/${userId}`, { method: "DELETE", headers: ADMIN_AUTH });
  assert.equal(res.status, 200);
  assert.equal(db.get<{ id: number }>("SELECT id FROM users WHERE id = ?", userId), undefined);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", userId)!.n, 0);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM user_push_configs WHERE user_id = ?", userId)!.n, 0);
  assert.equal(closed, true);

  const again = await app.request(`/api/admin/users/${userId}`, { method: "DELETE", headers: ADMIN_AUTH });
  assert.equal(again.status, 404);
  const bad = await app.request("/api/admin/users/0", { method: "DELETE", headers: ADMIN_AUTH });
  assert.equal(bad.status, 400);
  pushWs.resetPushWsForTests();
});

test("admin：用户列表返回当前活跃会话数（过期会话不计）", async () => {
  const now = new Date().toISOString();
  db.run("DELETE FROM sessions");
  const userId = seedUser(777106, "active_session_user", null, now);
  seedSession("sid-as-1", userId, now);
  seedSession("sid-as-2", userId, now);
  db.run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES ('sid-as-expired', ?, ?, ?)", userId, "2000-01-01T00:00:00.000Z", now);

  const res = await app.request("/api/admin/users?q=active_session_user", { headers: ADMIN_AUTH });
  const body = (await res.json()) as { users?: { id: number; active_sessions: number }[] };
  assert.equal(res.status, 200);
  const row = body.users?.find((u) => u.id === userId);
  assert.ok(row);
  assert.equal(row.active_sessions, 2);
});
