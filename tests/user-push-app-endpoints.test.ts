import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

/**
 * 个人推送 app 通道的**HTTP 面**：
 *   必修 1：`POST /api/me/push/test` 对 app 用户真投一帧 notice；0 连接时不许 ok:true
 *   必修 2：`copyFromGlobal` 时五项强制取自全站；不传时仍 raw 优先；数值夹紧不变
 *   必修 3：调非通道字段不会把 deliverVia 回写成 telegram；app → 其他通道必须先关推送
 */

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "test-admin";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";
delete process.env.LOGIN_REQUIRED;
delete process.env.SITE_FEED_TOKEN;

const { Hono } = await import("hono");
const db = await import("../src/server/db.ts");
const pushWs = await import("../src/server/push-ws.ts");
const { registerApi } = await import("../src/server/routes.ts");
const { getUserPushConfig, saveUserPushConfig } = await import("../src/server/user-push.ts");
const { getPushSettings, savePushSettings } = await import("../src/server/push.ts");

const app = new Hono();

before(() => {
  db.migrate();
  registerApi(app, {});
});

beforeEach(() => {
  pushWs.resetPushWsForTests();
  db.run("DELETE FROM users");
});

after(() => {
  pushWs.resetPushWsForTests();
  db.closeDb();
});

let seq = 0;
function createUser(): { id: number; cookie: string } {
  seq += 1;
  const now = new Date().toISOString();
  db.run(
    "INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (?, ?, ?, 0, ?, ?)",
    500_000 + seq,
    "endpoint-user-" + seq,
    "rss-endpoint-" + seq,
    now,
    now,
  );
  const id = Number((db.get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id);
  const sessionId = "endpoint-session-" + seq;
  db.run("INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)", sessionId, id, new Date(Date.now() + 3_600_000).toISOString(), now);
  return { id, cookie: `radar_session=${sessionId}` };
}


async function patchPush(cookie: string, body: unknown): Promise<{ status: number; text: string; body: Record<string, unknown> }> {
  const res = await app.request("/api/me/push", {
    method: "PATCH",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as Record<string, unknown> };
}

/* ------------------------------ 必修 1 ------------------------------ */

test("必修1：app 用户发测试消息 → 真投一帧 notice，响应带 delivered", async () => {
  const { id, cookie } = createUser();
  saveUserPushConfig(id, { deliverVia: "app", enabled: true, quietEnabled: false });
  const frames: string[] = [];
  pushWs.registerPushConnection(id, { send: (data: string) => frames.push(data), close: () => {} }, "conn-1");
  assert.equal(pushWs.pushSocketConnectionCount(id), 1);

  const res = await app.request("/api/me/push/test", { method: "POST", headers: { cookie } });
  const text = await res.text();
  const body = JSON.parse(text) as { ok?: boolean; channel?: string; delivered?: number; error?: string };

  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.channel, "app");
  assert.ok((body.delivered ?? 0) >= 1, "有在线连接时必须报出真实送达数");

  const messages = frames.map((raw) => JSON.parse(raw) as { type: string; text?: string; at?: string });
  const notices = messages.filter((message) => message.type === "notice");
  assert.equal(notices.length, 1, "客户端必须收到恰好一帧 notice");
  assert.equal(notices[0]!.text, "资源雷达测试消息");
  assert.ok(typeof notices[0]!.at === "string" && notices[0]!.at!.length > 0, "notice 必须带 ISO 时间");
});

test("必修1：app 用户 0 连接 → 响应里不许出现 ok:true，连接表也不被污染", async () => {
  const { id, cookie } = createUser();
  saveUserPushConfig(id, { deliverVia: "app", enabled: true });
  assert.equal(pushWs.pushSocketConnectionCount(id), 0);

  const res = await app.request("/api/me/push/test", { method: "POST", headers: { cookie } });
  const text = await res.text();
  const body = JSON.parse(text) as { ok?: boolean; channel?: string; error?: string };

  assert.equal(res.status, 200);
  assert.equal(body.ok, false, "没有连接时绝不能报成功");
  assert.equal(body.channel, "app");
  assert.match(String(body.error), /没有在线连接/, "错误文案要能直接给前端显示");
  assert.equal(text.includes('"ok":true'), false, "响应体里不能出现 ok:true");
  assert.equal(pushWs.pushSocketConnectionCount(id), 0);
  assert.equal(pushWs.pushSocketConnectionCount(), 0, "测试消息不得建立/残留任何连接");
});

/* ------------------------------ 必修 2 ------------------------------ */

test("必修2：copyFromGlobal 时五项强制取自全站，客户端提交的同名字段不生效", () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo", "free"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const global = getPushSettings();
  const { id } = createUser();

  const cfg = saveUserPushConfig(id, {
    deliverVia: "app",
    enabled: true,
    copyFromGlobal: true,
    // 客户端带全量 settings：这些值必须被忽略
    kinds: ["freebie"],
    obtainModes: ["free"],
    categories: [],
    instantScore: 70,
    batchScore: 60,
  });

  assert.deepEqual(cfg.settings.kinds, ["deal"]);
  assert.deepEqual(cfg.settings.obtainModes, global.obtainModes);
  assert.deepEqual(cfg.settings.categories, global.categories);
  assert.equal(cfg.settings.instantScore, 88);
  assert.equal(cfg.settings.batchScore, 66);

  const row = db.get<{ settings: string }>("SELECT settings FROM user_push_configs WHERE user_id = ?", id);
  const stored = JSON.parse(row!.settings) as { kinds: string[]; instantScore: number; batchScore: number };
  assert.deepEqual(stored.kinds, ["deal"], "落库也要是 deal，不是客户端提交的 freebie");
  assert.equal(stored.instantScore, 88);
  assert.equal(stored.batchScore, 66);
});

test("必修2：不传 copyFromGlobal 时仍是 raw 优先（老行为不变）", () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo", "free"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const { id } = createUser();

  const cfg = saveUserPushConfig(id, {
    deliverVia: "app",
    enabled: true,
    kinds: ["freebie"],
    obtainModes: ["free"],
    categories: [],
    instantScore: 70,
    batchScore: 60,
  });

  assert.deepEqual(cfg.settings.kinds, ["freebie"]);
  assert.deepEqual(cfg.settings.obtainModes, ["free"]);
  assert.deepEqual(cfg.settings.categories, []);
  assert.equal(cfg.settings.instantScore, 70);
  assert.equal(cfg.settings.batchScore, 60);
});

test("必修2：batchScore ≤ instantScore 的夹紧仍生效", () => {
  const { id } = createUser();
  const cfg = saveUserPushConfig(id, { deliverVia: "app", enabled: true, instantScore: 50, batchScore: 80 });
  assert.equal(cfg.settings.instantScore, 50);
  assert.equal(cfg.settings.batchScore, 50, "攒批阈值不得高于即时阈值");
});

/* ------------------------------ 必修 3 ------------------------------ */

test("必修3：调非通道字段不会把 deliverVia 回写成 telegram", async () => {
  const { id, cookie } = createUser();
  saveUserPushConfig(id, { deliverVia: "app", enabled: true });

  const res = await patchPush(cookie, { enabled: true, quietHours: "23:00-07:00", maxPerHour: 12 });
  assert.equal(res.status, 200, res.text);
  const settings = (res.body.settings ?? {}) as { deliverVia?: string; quietHours?: string; maxPerHour?: number };
  assert.equal(settings.deliverVia, "app", "只改免打扰时段等字段，通道必须是 app");
  assert.equal(settings.quietHours, "23:00-07:00");
  assert.equal(settings.maxPerHour, 12);
  assert.equal(getUserPushConfig(id).settings.deliverVia, "app", "落库也仍是 app");
});

test("必修3：app → telegram 必须同时关推送（400，且不写入）", async () => {
  const { id, cookie } = createUser();
  saveUserPushConfig(id, { deliverVia: "app", enabled: true });

  const bad = await patchPush(cookie, { deliverVia: "telegram", enabled: true });
  assert.equal(bad.status, 400, bad.text);
  assert.match(String(bad.body.error), /切换通道请先关闭推送/);
  assert.equal(getUserPushConfig(id).settings.deliverVia, "app", "被拒的请求不得部分写入");
  assert.equal(getUserPushConfig(id).enabled, true, "被拒的请求不得改动 enabled");

  const ok = await patchPush(cookie, { deliverVia: "telegram", enabled: false });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((ok.body.settings as { deliverVia?: string }).deliverVia, "telegram");
  assert.equal(getUserPushConfig(id).settings.deliverVia, "telegram");
});

test("必修3：app 用户的 GET /api/me/push 报 ready 与 channel 都是 app", async () => {
  const { id, cookie } = createUser();
  saveUserPushConfig(id, { deliverVia: "app", enabled: true });

  const res = await app.request("/api/me/push", { headers: { cookie } });
  const body = (await res.json()) as { channel?: string; ready?: boolean; config?: { hasToken?: boolean; chatId?: string } };
  assert.equal(res.status, 200);
  assert.equal(body.channel, "app");
  assert.equal(body.ready, true, "app 通道没有必填凭据，恒为就绪");
  assert.equal(body.config?.hasToken, false);
  assert.equal(body.config?.chatId, "");
});
