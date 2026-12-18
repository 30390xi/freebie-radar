import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Hono } from "hono";
import { createNodeWebSocket } from "@hono/node-ws";
import { serve } from "@hono/node-server";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
process.env.NODE_ENV = "test";
process.env.TRUST_PROXY = "true";
process.env.ADMIN_TOKEN = "test-admin-edge";
process.env.INGEST_TOKEN = "test-ingest-edge-secret";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";
delete process.env.LOGIN_REQUIRED;

const db = await import("../src/server/db.ts");
const { clientAddress } = await import("../src/server/security.ts");
const pushWs = await import("../src/server/push-ws.ts");
const { registerApi } = await import("../src/server/routes.ts");

const app = new Hono();
const nodeWebSocket = createNodeWebSocket({ app });
const server: Server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }) as Server;
nodeWebSocket.injectWebSocket(server);
let origin = "";

let seq = 0;
function createUser(): { id: number; cookie: string } {
  const n = ++seq;
  const now = new Date().toISOString();
  const res = db.run(
    "INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (?, ?, ?, 0, ?, ?)",
    900_000 + n,
    `edge-user-${n}`,
    `rss-edge-${n}`,
    now,
    now,
  );
  const id = Number(res.lastInsertRowid);
  const sessionId = `edge-session-${n}`;
  db.run(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    sessionId,
    id,
    new Date(Date.now() + 3_600_000).toISOString(),
    now,
  );
  return { id, cookie: `radar_session=${sessionId}` };
}

type NodeWebSocketInit = { headers?: Record<string, string> };
const OpenWebSocket = WebSocket as unknown as new (url: string, init?: NodeWebSocketInit) => WebSocket;

function openWs(cookie: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new OpenWebSocket(`ws://${origin}/api/push/ws`, { headers: { cookie } });
    const timer = setTimeout(() => reject(new Error("WS open timeout")), 3000);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(ws); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("WS error")); }, { once: true });
  });
}

function probeWsStatus(cookie: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const [hostname, portStr] = origin.split(":");
    const req = httpRequest({
      hostname,
      port: Number(portStr),
      path: "/api/push/ws",
      method: "GET",
      headers: {
        cookie,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": Buffer.from("edge-test-key!!!").toString("base64"),
      },
    });
    req.on("response", (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on("upgrade", (_res, socket) => { socket.destroy(); resolve(101); });
    req.on("error", reject);
    req.end();
  });
}

before(async () => {
  db.migrate();
  registerApi(app, { upgradeWebSocket: nodeWebSocket.upgradeWebSocket });
  if (!server.listening) await once(server, "listening");
  const address = server.address() as AddressInfo;
  origin = `127.0.0.1:${address.port}`;
});

after(() => {
  pushWs.resetPushWsForTests();
  server.close();
  db.closeDb();
});

test("clientAddress：TRUST_PROXY=true 时取最右可信反代附加 IP，防止客户端前置伪造 XFF", async () => {
  const probeApp = new Hono();
  probeApp.get("/ip", (c) => c.text(clientAddress(c)));

  const single = await probeApp.request("/ip", { headers: { "x-forwarded-for": "203.0.113.5" } });
  assert.equal(await single.text(), "203.0.113.5");

  const spoofed = await probeApp.request("/ip", { headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9" } });
  assert.equal(await spoofed.text(), "203.0.113.9", "必须取反代附加的最右 IP，而非客户端可伪造的最左 IP");
});

test("/api/external/search：使用 clientAddress 受 TRUST_PROXY 门控，前置伪造 XFF 无法绕过匿名 8 次限流", async () => {
  for (let i = 1; i <= 8; i++) {
    const res = await app.request("/api/external/search?q=test&providers=__none__", {
      headers: { "x-forwarded-for": `10.0.0.${i}, 198.51.100.77` },
    });
    assert.equal(res.status, 200, `第 ${i} 次请求应放行`);
    await res.text();
  }
  const blocked = await app.request("/api/external/search?q=test&providers=__none__", {
    headers: { "x-forwarded-for": "10.0.0.9, 198.51.100.77" },
  });
  assert.equal(blocked.status, 429, "同一真实反代 IP 前置伪造不同 XFF 时第 9 次应命中 429");
});

test("/api/ingest*：拒绝错误或空令牌并返回 401，合法令牌放行", async () => {
  const bad1 = await app.request("/api/ingest/keywords", { headers: { authorization: "Bearer wrong-token" } });
  assert.equal(bad1.status, 401);

  const bad2 = await app.request("/api/ingest/keywords", { headers: { authorization: "Bearer test-ingest-edge-secre" } });
  assert.equal(bad2.status, 401);

  const ok = await app.request("/api/ingest/keywords", { headers: { authorization: "Bearer test-ingest-edge-secret" } });
  assert.equal(ok.status, 200);
});

test("/api/push/ws：达到全站总连接数上限时新用户升级被 503 拒绝，释放后恢复", async () => {
  pushWs.setPushWsMaxTotalForTests(2);

  const u1 = createUser();
  const u2 = createUser();
  const u3 = createUser();

  const ws1 = await openWs(u1.cookie);
  const ws2 = await openWs(u2.cookie);
  try {
    const statusFull = await probeWsStatus(u3.cookie);
    assert.equal(statusFull, 503, "超过全站 WS 总连接上限应返回 503");

    const closed = new Promise<void>((r) => ws1.addEventListener("close", () => r(), { once: true }));
    ws1.close();
    await closed;
    await new Promise((r) => setTimeout(r, 30));

    const ws3 = await openWs(u3.cookie);
    ws3.close();
  } finally {
    if (ws1.readyState === WebSocket.OPEN) ws1.close();
    if (ws2.readyState === WebSocket.OPEN) ws2.close();
    pushWs.resetPushWsForTests();
  }
});
