process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { HttpClient } from "../src/server/http.ts";

const { migrate, closeDb, run } = await import("../src/server/db.ts");
const { config } = await import("../src/server/config.ts");
const mutableConfig = config as { -readonly [K in keyof typeof config]: typeof config[K] };
const { flaresolverrGet, releaseFlareSession } = await import("../src/server/flaresolverr.ts");
const { formatCookieHeader, parseCookieInput, updateCookieSettings } = await import("../src/server/cookie-store.ts");
const { cookieIngestCollector } = await import("../src/server/collectors/cookie.ts");
const { __ngaInternals, ngaCollector } = await import("../src/server/collectors/nga.ts");
const { __weiboInternals } = await import("../src/server/collectors/weibo.ts");
const { telegramCollector } = await import("../src/server/collectors/telegram.ts");
const { decodeEntities, parseDate } = await import("../src/server/enrich/normalize.ts");

before(() => {
  migrate();
});

after(async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 })) as typeof fetch;
  try {
    await releaseFlareSession();
  } finally {
    globalThis.fetch = prevFetch;
  }
  closeDb();
});

test("flaresolverr：并发冷启动共用单一 sessions.create（Single-Flight 防竞态）", async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = config.flaresolverrUrl;
  const prevTimeout = config.flaresolverrTimeoutMs;
  mutableConfig.flaresolverrUrl = "http://flare.b6.local:8191/v1";
  mutableConfig.flaresolverrTimeoutMs = 5_000;

  let createCount = 0;
  let releaseCreate!: () => void;
  const createGate = new Promise<void>((resolve) => { releaseCreate = resolve; });

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { cmd?: string; url?: string };
    if (body.cmd === "sessions.create") {
      createCount += 1;
      await createGate;
      return new Response(JSON.stringify({ status: "ok", session: "radar" }), { status: 200 });
    }
    if (body.cmd === "sessions.destroy") return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    return new Response(JSON.stringify({ status: "ok", solution: { status: 200, url: body.url, response: `ok:${body.url}` } }), { status: 200 });
  }) as typeof fetch;

  try {
    await releaseFlareSession();
    createCount = 0;
    const p1 = flaresolverrGet("https://example.test/1");
    const p2 = flaresolverrGet("https://example.test/2");
    const p3 = flaresolverrGet("https://example.test/3");
    await new Promise((r) => setTimeout(r, 20));
    releaseCreate();
    const results = await Promise.all([p1, p2, p3]);
    assert.equal(results.length, 3);
    assert.equal(createCount, 1);
  } finally {
    await releaseFlareSession();
    globalThis.fetch = prevFetch;
    mutableConfig.flaresolverrUrl = prevUrl;
    mutableConfig.flaresolverrTimeoutMs = prevTimeout;
  }
});

test("cookie-store / nga / weibo：拦截 Cookie 中的 CRLF、控制字符与非法分号注入", async () => {
  const jsonEvil = JSON.stringify([
    { name: "SUB", value: "good_val_123" },
    { name: "BAD\r\nX-Evil", value: "1" },
    { name: "EVIL_VAL", value: "abc\r\nX-Injected: yes" },
    { name: "SEMI_VAL", value: "abc; injected=1" },
  ]);
  assert.deepEqual(parseCookieInput(jsonEvil, "weibo").map((c) => `${c.name}=${c.value}`), ["SUB=good_val_123"]);

  const headerEvil = "ngaPassportUid=12345; ngaPassportCid=valid\r\nX-Injected: evil";
  assert.deepEqual(parseCookieInput(headerEvil, "nga").map((c) => `${c.name}=${c.value}`), ["ngaPassportUid=12345"]);

  updateCookieSettings({ cookies: { weibo: jsonEvil, nga: headerEvil } });
  assert.equal(__weiboInternals.cookieHeader(), "SUB=good_val_123");

  let seenNgaCookie = "";
  const fakeHttp = {
    raw: async () => { throw new Error("unused"); },
    json: async () => { throw new Error("unused"); },
    text: async (_url: string, opts?: { headers?: Record<string, string> }) => {
      seenNgaCookie = opts?.headers?.cookie ?? "";
      return { status: 200, url: "https://bbs.nga.cn/thread.php?fid=570&page=1", headers: {}, body: `<a href='/read.php?tid=999001' class='topic'>免费领取测试福利帖</a>` };
    },
  } as unknown as HttpClient;
  await ngaCollector.collect({ sourceId: "nga-deals", config: { fid: 570 }, cursor: null, maxItems: 10, http: fakeHttp, log: () => {} });
  assert.equal(/[\r\n]/.test(seenNgaCookie), false);
  assert.match(seenNgaCookie, /^ngaPassportUid=12345; guestJs=\d+$/);
});

test("nga：parseJson 遇含大括号的 HTML 错误页安全返回空数组", () => {
  assert.doesNotThrow(() => {
    assert.deepEqual(__ngaInternals.parseJson("<html><style>body { color: red; }</style></html>"), []);
  });
});

test("normalize：decodeEntities 防越界码点 RangeError 与原型键泄漏，parseDate 防非法数字 RangeError", () => {
  assert.doesNotThrow(() => {
    const out = decodeEntities("promo &#x110000; and &#999999999; ok");
    assert.ok(out.includes("promo") && out.includes("ok"));
  });
  assert.equal(decodeEntities("&toString;&constructor;"), "&toString;&constructor;");
  assert.equal(decodeEntities("A &AMP; B &QUOT;ok&QUOT;"), 'A & B "ok"');
  assert.equal(parseDate(Number.NaN), null);
  assert.equal(parseDate(Number.POSITIVE_INFINITY), null);
  assert.equal(parseDate(1e20), null);
});

test("telegram：封面图萃取套用 sanitizeImageUrl，非法背景图自动回退合法 <img>", async () => {
  const html = `
    <div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="demo/501">
      <a class="tgme_widget_message_photo_wrap" style="background-image:url('javascript:alert(1)')"></a>
      <img src="https://cdn.t.me/valid-cover.jpg" />
      <div class="tgme_widget_message_text">限时免费领取云端开发者额度</div>
      <time datetime="2026-05-01T10:00:00+00:00"></time>
    </div></div>
    <div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="demo/502">
      <a class="tgme_widget_message_photo_wrap" style="background-image:url('javascript:alert(2)')"></a>
      <div class="tgme_widget_message_text">另一则限时免费软件授权</div>
      <time datetime="2026-05-01T10:05:00+00:00"></time>
    </div></div>`;
  const fakeHttp = {
    raw: async () => { throw new Error("unused"); },
    json: async () => { throw new Error("unused"); },
    text: async (url: string) => ({ status: 200, url, headers: {}, body: html }),
  } as unknown as HttpClient;
  const res = await telegramCollector.collect({ sourceId: "tg-demo", config: { channels: ["demo"] }, cursor: null, maxItems: 10, http: fakeHttp, log: () => {} });
  assert.equal(res.items[0]?.imageUrl, "https://cdn.t.me/valid-cover.jpg");
  assert.equal(res.items[1]?.imageUrl, null);
});

test("cookie-store：formatCookieHeader 直接过滤脏 Cookie 数组，runner 请求体同样过滤旧库脏数据", async () => {
  const dirty = [
    { name: "SUB", value: "good_val", domain: ".weibo.com", path: "/" },
    { name: "BAD\r\nX-Evil", value: "1", domain: ".weibo.com", path: "/" },
    { name: "EVIL_VAL", value: "abc\r\nX-Injected: yes", domain: ".weibo.com", path: "/" },
    { name: "SEMI_VAL", value: "abc; injected=1", domain: ".weibo.com", path: "/" },
  ];
  assert.equal(formatCookieHeader(dirty), "SUB=good_val");

  // 模拟旧库存量：绕过 parseCookieInput 直接写进 settings 表
  run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    "cookies",
    JSON.stringify({
      runnerUrl: "http://runner.test:18790",
      xhsProxy: "",
      sites: {
        zhihu: {
          raw: "legacy",
          updatedAt: new Date().toISOString(),
          cookies: [
            { name: "z_c0", value: "good_val", domain: ".zhihu.com", path: "/" },
            { name: "BAD\r\nX-Evil", value: "1", domain: ".zhihu.com", path: "/" },
            { name: "EVIL_VAL", value: "abc\r\nX-Injected: yes", domain: ".zhihu.com", path: "/" },
          ],
        },
        nga: {
          raw: "legacy",
          updatedAt: new Date().toISOString(),
          cookies: [
            { name: "ngaPassportUid", value: "12345", domain: ".nga.cn", path: "/" },
            // 脏的 guestJs 会被 formatCookieHeader 丢掉，判断是否要补 guestJs 必须看过滤后的 base
            { name: "guestJs", value: "1\r\nX-Injected: yes", domain: ".nga.cn", path: "/" },
          ],
        },
      },
    }),
    new Date().toISOString(),
  );

  const prevFetch = globalThis.fetch;
  let sentCookies: unknown = null;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { cookies?: unknown };
    sentCookies = body.cookies;
    return new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 });
  }) as typeof fetch;
  const fakeHttp = {
    raw: async () => { throw new Error("unused"); },
    json: async () => { throw new Error("unused"); },
    text: async () => { throw new Error("unused"); },
  } as unknown as HttpClient;
  try {
    await cookieIngestCollector.collect({ sourceId: "zhihu-search", config: {}, cursor: null, maxItems: 5, http: fakeHttp, log: () => {} });
    assert.deepEqual(sentCookies, [{ name: "z_c0", value: "good_val", domain: ".zhihu.com", path: "/" }]);

    let seenNgaCookie = "";
    const ngaHttp = {
      raw: async () => { throw new Error("unused"); },
      json: async () => { throw new Error("unused"); },
      text: async (_url: string, opts?: { headers?: Record<string, string> }) => {
        seenNgaCookie = opts?.headers?.cookie ?? "";
        return { status: 200, url: "https://bbs.nga.cn/thread.php?fid=570&page=1", headers: {}, body: `<a href='/read.php?tid=999002' class='topic'>免费领取测试福利帖</a>` };
      },
    } as unknown as HttpClient;
    await ngaCollector.collect({ sourceId: "nga-deals", config: { fid: 570 }, cursor: null, maxItems: 10, http: ngaHttp, log: () => {} });
    assert.match(seenNgaCookie, /^ngaPassportUid=12345; guestJs=\d+$/);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("telegram：<img> 分支同样经 sanitizeImageUrl 过滤 javascript:/data:image 封面图", async () => {
  const html = `
    <div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="demo/503">
      <img src="javascript:alert(1)" />
      <div class="tgme_widget_message_text">经 img 标签注入的脚本封面图</div>
      <time datetime="2026-05-01T10:10:00+00:00"></time>
    </div></div>
    <div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="demo/504">
      <img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" />
      <div class="tgme_widget_message_text">经 img 标签内联的 data 封面图</div>
      <time datetime="2026-05-01T10:15:00+00:00"></time>
    </div></div>`;
  const fakeHttp = {
    raw: async () => { throw new Error("unused"); },
    json: async () => { throw new Error("unused"); },
    text: async (url: string) => ({ status: 200, url, headers: {}, body: html }),
  } as unknown as HttpClient;
  const res = await telegramCollector.collect({ sourceId: "tg-demo", config: { channels: ["demo"] }, cursor: null, maxItems: 10, http: fakeHttp, log: () => {} });
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0]?.imageUrl, null);
  assert.equal(res.items[1]?.imageUrl, null);
});

test("flaresolverr：sessions.create 先失败后成功可重建，不卡死在失败的 Promise 上", async () => {
  const prevFetch = globalThis.fetch;
  const prevUrl = config.flaresolverrUrl;
  const prevTimeout = config.flaresolverrTimeoutMs;
  mutableConfig.flaresolverrUrl = "http://flare.retry.local:8191/v1";
  mutableConfig.flaresolverrTimeoutMs = 5_000;

  let createCount = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { cmd?: string; url?: string };
    if (body.cmd === "sessions.create") {
      createCount += 1;
      if (createCount === 1) {
        return new Response(JSON.stringify({ status: "error", message: "browser crashed" }), { status: 200 });
      }
      return new Response(JSON.stringify({ status: "ok", session: "radar" }), { status: 200 });
    }
    if (body.cmd === "sessions.destroy") return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
    return new Response(JSON.stringify({ status: "ok", solution: { status: 200, url: body.url, response: `ok:${body.url}` } }), { status: 200 });
  }) as typeof fetch;

  try {
    await releaseFlareSession();
    await assert.rejects(() => flaresolverrGet("https://example.test/fail"), /创建 session 失败/);
    const res = await flaresolverrGet("https://example.test/ok");
    assert.equal(res.body, "ok:https://example.test/ok");
    assert.equal(createCount, 2);
  } finally {
    await releaseFlareSession();
    globalThis.fetch = prevFetch;
    mutableConfig.flaresolverrUrl = prevUrl;
    mutableConfig.flaresolverrTimeoutMs = prevTimeout;
  }
});
