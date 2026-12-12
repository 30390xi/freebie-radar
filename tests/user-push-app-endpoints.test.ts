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
const { getUserPushConfig, ruleSetOf, saveUserPushConfig } = await import("../src/server/user-push.ts");
const { DEFAULT_SETTINGS, getPushSettings, savePushSettings } = await import("../src/server/push.ts");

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

/** 切通道 + 开启必须两步：开着推送时换任何通道都会被服务端拒绝（channel_locked）。 */
function enableApp(id: number, extra: Record<string, unknown> = {}) {
  saveUserPushConfig(id, { deliverVia: "app", enabled: false });
  return saveUserPushConfig(id, { ...extra, enabled: true });
}

/* ------------------------------ 必修 1 ------------------------------ */

test("必修1：app 用户发测试消息 → 真投一帧 notice，响应带 delivered", async () => {
  const { id, cookie } = createUser();
  enableApp(id, { quietEnabled: false });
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
  enableApp(id);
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

  saveUserPushConfig(id, { deliverVia: "app", enabled: false });
  const cfg = saveUserPushConfig(id, {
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

  saveUserPushConfig(id, { deliverVia: "app", enabled: false });
  const cfg = saveUserPushConfig(id, {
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

test("必修2：PATCH /api/me/push 回执带 adopted 与复制后的五项 rules", async () => {
  savePushSettings({ kinds: ["deal"], obtainModes: ["promo", "free"], categories: ["ai"], instantScore: 88, batchScore: 66 });
  const global = getPushSettings();

  // 已经是 app 通道、且改过阈值的老用户：显式「复制全站规则」必须真的覆盖并回执
  const { id, cookie } = createUser();
  enableApp(id, { instantScore: 80, batchScore: 60 });

  const res = await patchPush(cookie, { copyFromGlobal: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.adopted, true, "动作发生就必须回 adopted=true");
  assert.deepEqual(res.body.rules, ruleSetOf(global), "rules 必须是落库后的五项实际值");
  const settings = res.body.settings as { instantScore: number; batchScore: number };
  assert.equal(settings.instantScore, 88, "回执与 settings 必须一致（都是覆盖后的值）");

  // R1 端到端：telegram 通道、推送开着的用户点复制 → 规则变了、通道没变、enabled 仍 true
  const second = createUser();
  saveUserPushConfig(second.id, {
    deliverVia: "telegram",
    botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAA",
    chatId: "chat-receipt",
    enabled: true,
    instantScore: 41,
  });
  const response = await patchPush(second.cookie, { copyFromGlobal: true });
  assert.equal(response.status, 200);
  assert.equal(response.body.adopted, true, "复制与通道无关");
  assert.deepEqual(response.body.rules, ruleSetOf(global), "telegram 用户的规则也被整份覆盖");
  const after = (response.body.settings ?? {}) as { deliverVia?: string; enabled?: boolean };
  assert.equal(after.deliverVia, "telegram", "复制不许把通道换成 app");
  assert.equal(after.enabled, true, "复制不许把推送关掉");
  assert.equal(getUserPushConfig(second.id).enabled, true);
  assert.equal(getUserPushConfig(second.id).settings.deliverVia, "telegram");
});

test("必修2：batchScore ≤ instantScore 的夹紧仍生效", () => {
  const { id } = createUser();
  const cfg = enableApp(id, { instantScore: 50, batchScore: 80 });
  assert.equal(cfg.settings.instantScore, 50);
  assert.equal(cfg.settings.batchScore, 50, "攒批阈值不得高于即时阈值");
});

test("F1：只改即时门槛时，攒批门槛按出厂比例重算（70/60 → 50/43 → 80/69）", () => {
  const { id } = createUser();
  enableApp(id);
  // 出厂默认 70/60（DEFAULT_SETTINGS），先确认起点
  const start = getUserPushConfig(id).settings;
  assert.equal(start.instantScore, DEFAULT_SETTINGS.instantScore);
  assert.equal(start.batchScore, DEFAULT_SETTINGS.batchScore);

  const low = saveUserPushConfig(id, { instantScore: 50 });
  assert.equal(low.settings.instantScore, 50);
  assert.equal(low.settings.batchScore, 43, "round(50 * 60/70) = 43");

  const back = saveUserPushConfig(id, { instantScore: 80 });
  assert.equal(back.settings.instantScore, 80);
  assert.equal(back.settings.batchScore, 69, "round(80 * 60/70) = 69 —— 不是被永久夹低的 50");

  // 显式提交 batchScore 时行为不变（仍夹紧到 ≤ instantScore）
  const explicit = saveUserPushConfig(id, { instantScore: 80, batchScore: 40 });
  assert.equal(explicit.settings.batchScore, 40);
});

/* ------------------------------ 必修 3 ------------------------------ */

test("必修3：调非通道字段不会把 deliverVia 回写成 telegram", async () => {
  const { id, cookie } = createUser();
  enableApp(id);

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
  enableApp(id);

  const bad = await patchPush(cookie, { deliverVia: "telegram", enabled: true });
  assert.equal(bad.status, 400, bad.text);
  assert.match(String(bad.body.error), /请先关闭推送 → 切换通道 → 再开启推送/);
  assert.equal(bad.body.code, "channel_locked", "拒绝要带机器可读的 code，App 不用猜文案");
  assert.equal(getUserPushConfig(id).settings.deliverVia, "app", "被拒的请求不得部分写入");
  assert.equal(getUserPushConfig(id).enabled, true, "被拒的请求不得改动 enabled");

  const ok = await patchPush(cookie, { deliverVia: "telegram", enabled: false });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((ok.body.settings as { deliverVia?: string }).deliverVia, "telegram");
  assert.equal(getUserPushConfig(id).settings.deliverVia, "telegram");
});

test("通道护栏：telegram 开启中直接切到 app → 400，且 GET 回包逐字段不变", async () => {
  const { id, cookie } = createUser();
  saveUserPushConfig(id, {
    deliverVia: "telegram",
    botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAA",
    chatId: "chat-r1",
    enabled: true,
    kinds: ["freebie"],
    instantScore: 55,
  });

  const snapshot = async () => {
    const res = await app.request("/api/me/push", { headers: { cookie } });
    return (await res.json()) as Record<string, unknown>;
  };
  const before = await snapshot();

  // 这就是返工前 App 会发的那种请求：一步把通道切到 app 且保持开启
  const bad = await patchPush(cookie, { deliverVia: "app", enabled: true });
  assert.equal(bad.status, 400, bad.text);
  assert.equal(bad.body.code, "channel_locked");
  assert.deepEqual(await snapshot(), before, "被拒绝的请求不许有任何副作用（不只是状态码）");
});

test("必修3：app 用户的 GET /api/me/push 报 ready 与 channel 都是 app", async () => {
  const { id, cookie } = createUser();
  enableApp(id);

  const res = await app.request("/api/me/push", { headers: { cookie } });
  const body = (await res.json()) as { channel?: string; ready?: boolean; config?: { hasToken?: boolean; chatId?: string } };
  assert.equal(res.status, 200);
  assert.equal(body.channel, "app");
  assert.equal(body.ready, true, "app 通道没有必填凭据，恒为就绪");
  assert.equal(body.config?.hasToken, false);
  assert.equal(body.config?.chatId, "");
});
