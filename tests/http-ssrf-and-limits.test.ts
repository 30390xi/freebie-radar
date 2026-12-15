import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { test } from "node:test";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.WEBHOOK_ALLOW_PRIVATE = "1";
process.env.RATE_LIMIT = "0";

const modelCatalog = await import("../src/server/enrich/model-catalog.ts");
const { createHttp, MAX_HTTP_RESPONSE_BYTES } = await import("../src/server/http.ts");
const { registerSecurity } = await import("../src/server/security.ts");
const { redactLogLine } = await import("../src/server/log-redact.ts");

function startLocalServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        port: addr.port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

test("model-catalog：即使开启 WEBHOOK_ALLOW_PRIVATE=1，仍永久硬封锁云端元数据 IMDS（IP/域名/DNS 解析）", async () => {
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://169.254.169.254/latest/meta-data"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://169.254.0.23/latest/meta-data"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://169.254.12.34/v1"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://192.0.0.192/opc/v2/instance"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://[::ffff:169.254.0.23]/v1"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://[::ffff:192.0.0.192]/v1"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://[fd00:ec2::254]/latest/meta-data"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://metadata.google.internal/computeMetadata/v1"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://metadata.tencentyun.com/latest/meta-data"), /元数据|不允许/);
  const imdsResolver = (async () => [{ address: "169.254.169.254", family: 4 }]) as never;
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("https://imds-alias.example.com/v1", imdsResolver), /元数据|不允许/);
  const oracleResolver = (async () => [{ address: "192.0.0.192", family: 4 }]) as never;
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("https://oracle-imds.example.com/v1", oracleResolver), /元数据|不允许/);
});

test("http：超过 maxResponseBytes 的普通响应与 gzip 膨胀响应均立即中止报错，防止 OOM", async () => {
  assert.equal(MAX_HTTP_RESPONSE_BYTES, 16 * 1024 * 1024);
  const bomb = gzipSync(Buffer.alloc(128 * 1024, 0x41));
  const srv = await startLocalServer((req, res) => {
    if (req.url === "/bomb") {
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
      res.end(bomb);
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("A".repeat(4096));
  });
  try {
    const http = createHttp({ gapMs: 0, maxResponseBytes: 1024 });
    await assert.rejects(() => http.raw(`http://127.0.0.1:${srv.port}/big`), /响应体超过上限/);
    await assert.rejects(() => http.raw(`http://127.0.0.1:${srv.port}/bomb`), /响应体超过上限/);
  } finally {
    await srv.close();
  }
});

test("security：全站 16 槽短请求并发上限豁免 /api/push/ws", async () => {
  const app = new Hono();
  registerSecurity(app);
  let releaseHold!: () => void;
  const hold = new Promise<void>((resolve) => { releaseHold = resolve; });
  app.get("/api/slow-hold", async (c) => { await hold; return c.json({ ok: true }); });
  app.get("/api/push/ws", (c) => c.json({ ws: true }));

  const inflight = Array.from({ length: 16 }, () => app.request("/api/slow-hold"));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await app.request("/api/slow-hold")).status, 429);
  assert.equal((await app.request("/api/push/ws")).status, 200);
  releaseHold();
  await Promise.all(inflight);
});

test("log-redact：脱敏 challenge / verifier / secret / password / api_key 查询参数", () => {
  assert.equal(
    redactLogLine("<-- GET /api/auth/linuxdo/login?app=1&challenge=AbCdEf1234567890"),
    "<-- GET /api/auth/linuxdo/login?app=1&challenge=***",
  );
  assert.equal(
    redactLogLine("<-- GET /api/test?api_key=sk-123&secret=top&password=pw1"),
    "<-- GET /api/test?api_key=***&secret=***&password=***",
  );
});
