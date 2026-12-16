import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { test } from "node:test";
import { Hono } from "hono";
import { lookup } from "node:dns/promises";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.WEBHOOK_ALLOW_PRIVATE = "1";
process.env.RATE_LIMIT_ENABLED = "0";

const modelCatalog = await import("../src/server/enrich/model-catalog.ts");
const { createHttp, MAX_HTTP_RESPONSE_BYTES } = await import("../src/server/http.ts");
const { registerSecurity } = await import("../src/server/security.ts");
const { redactLogLine } = await import("../src/server/log-redact.ts");
const { validateWebhookUrl, resolveWebhookTarget } = await import("../src/server/webhook.ts");

function startLocalServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve({
        port: addr.port,
        close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

test("model-catalog：即使开启 WEBHOOK_ALLOW_PRIVATE=1，仍永久硬封锁云端元数据 IMDS（IP/域名/DNS 解析）", async () => {
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://169.254.169.254/latest/meta-data"), /元数据|不允许/);
  await assert.rejects(() => modelCatalog.assertPublicEndpoint("http://169.254.0.23/v1"), /元数据|不允许/);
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

test("webhook：WEBHOOK_ALLOW_PRIVATE=1 也不放行云端元数据地址（IP/域名/DNS 解析）", async () => {
  for (const url of [
    "http://169.254.169.254/latest/meta-data",
    "http://169.254.170.2/v2/credentials",
    "http://192.0.0.192/opc/v2/instance",
    "http://100.100.100.200/latest/meta-data",
    "http://[fd00:ec2::254]/latest/meta-data",
    "http://[::ffff:169.254.0.23]/v1",
    "http://[::ffff:192.0.0.192]/v1",
    "http://metadata.google.internal/computeMetadata/v1",
    "http://metadata.tencentyun.com/latest/meta-data",
  ]) assert.throws(() => validateWebhookUrl(url), /元数据/, url);
  for (const address of ["169.254.169.254", "169.254.0.23", "192.0.0.192", "100.100.100.200", "fd00:ec2::254"]) {
    const resolver = (async () => [{ address, family: address.includes(":") ? 6 : 4 }]) as unknown as typeof lookup;
    await assert.rejects(resolveWebhookTarget(new URL("https://imds-alias.example.com/hook"), resolver), /元数据/, address);
  }
  // 私网放行本身不受影响（本机回环仍可用于本地测试）
  const localDns = (async () => [{ address: "127.0.0.1", family: 4 }]) as unknown as typeof lookup;
  assert.deepEqual(await resolveWebhookTarget(new URL("http://local.example/hook"), localDns), { address: "127.0.0.1", family: 4 });
});

test("http：超过 maxBytes+4096 的响应流在读取中被立即中止，普通与 gzip 两条路径都覆盖", async () => {
  assert.equal(MAX_HTTP_RESPONSE_BYTES, 16 * 1024 * 1024);
  const bomb = gzipSync(Buffer.alloc(128 * 1024, 0x41));
  const srv = await startLocalServer((req, res) => {
    if (req.url === "/bomb") {
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
      res.end(bomb);
      return;
    }
    if (req.url === "/big") {
      // 超过 maxBytes(1024)+4096：故意不结束响应，只有超限即杀才会让它快速 reject，
      // 否则只能等到 timeout 才报错。
      res.writeHead(200, { "content-type": "text/plain" });
      res.write(Buffer.alloc(8192, 0x41));
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("A".repeat(4096));
  });
  try {
    for (const disableCurl of [false, true]) {
      const http = createHttp({ gapMs: 0, timeoutMs: 3000, maxResponseBytes: 1024, disableCurl });
      await assert.rejects(() => http.raw(`http://127.0.0.1:${srv.port}/big`), /响应体超过上限/, `disableCurl=${disableCurl}`);
      await assert.rejects(() => http.raw(`http://127.0.0.1:${srv.port}/bomb`), /响应体超过上限/, `disableCurl=${disableCurl}`);
    }
  } finally {
    await srv.close();
  }
});

test("http：POST body 以 @ 开头时按字面发送（--data-raw），不会被当作文件读取", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fr-body-"));
  const file = join(dir, "secret.txt");
  writeFileSync(file, "SECRET-FROM-FILE");
  // @ 必须指向真实存在的文件：--data 会成功读到内容并发出（断言必红），
  // 用不存在的文件会被 curl exit 26 快速失败后回退 fetch，测试就锁不住修复了。
  const literal = `@${file}`;
  let received = "";
  const srv = await startLocalServer((req, res) => {
    req.on("data", (chunk: Buffer) => { received += chunk.toString(); });
    req.on("end", () => { res.writeHead(200, { "content-type": "text/plain" }); res.end("ok"); });
  });
  try {
    for (const disableCurl of [false, true]) {
      received = "";
      const http = createHttp({ gapMs: 0, timeoutMs: 3000, disableCurl });
      const res = await http.raw(`http://127.0.0.1:${srv.port}/echo`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: literal,
      });
      assert.equal(res.body, "ok");
      assert.equal(received, literal, `disableCurl=${disableCurl}`);
      assert.equal(received.includes("SECRET-FROM-FILE"), false, `disableCurl=${disableCurl}`);
    }
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("security：RATE_LIMIT_ENABLED=0 时全局限流关闭，写入桶超过 60 次仍不 429", async () => {
  const app = new Hono();
  registerSecurity(app);
  app.post("/api/ping", (c) => c.json({ ok: true }));
  for (let i = 0; i < 70; i++) {
    assert.equal((await app.request("/api/ping", { method: "POST" })).status, 200, `第 ${i + 1} 次`);
  }
});

test("security：16 槽短请求并发上限覆盖所有 /api/*，/api/push/ws 升级回调在响应返回后执行不占槽", async () => {
  const app = new Hono();
  registerSecurity(app);
  let releaseHold!: () => void;
  const hold = new Promise<void>((resolve) => { releaseHold = resolve; });
  app.get("/api/slow-hold", async (c) => { await hold; return c.json({ ok: true }); });
  app.get("/api/push/ws", (c) => c.json({ ws: true }));

  const inflight = Array.from({ length: 16 }, () => app.request("/api/slow-hold"));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await app.request("/api/slow-hold")).status, 429);
  assert.equal((await app.request("/api/push/ws")).status, 429);
  releaseHold();
  await Promise.all(inflight);
  // 升级处理立即返回 Response，连续请求不会泄漏占用 16 槽
  for (let i = 0; i < 16; i++) assert.equal((await app.request("/api/push/ws")).status, 200);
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
