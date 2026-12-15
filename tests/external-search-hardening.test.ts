process.env.DATABASE_PATH = ":memory:";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tsImport } from "tsx/esm/api";
import type { HttpClient } from "../src/server/http.ts";
import type { ExternalEvent } from "../src/server/external/index.ts";

const { migrate, closeDb } = await import("../src/server/db.ts");
const { createGenericProvider } = await import("../src/server/external/generic.ts");
const { exportProvider, saveProvider, searchExternal } = await import("../src/server/external/index.ts");

let mockServer: Server;
let mockBaseUrl = "";
let serverHandler: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;

before(async () => {
  migrate();
  mockServer = createServer((req, res) => {
    if (serverHandler) { serverHandler(req, res); return; }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>((r) => mockServer.listen(0, "127.0.0.1", () => r()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === "object");
  mockBaseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  serverHandler = null;
  await new Promise<void>((r) => mockServer.close(() => r()));
  closeDb();
});

test("external/generic：保留 fieldMap.tags 数组，禁止 dig() 原型链遍历并拦截 CRLF 自定义头", async () => {
  let seenHeaders: Record<string, string> | undefined;
  const provider = createGenericProvider({
    id: "gen-hardening",
    label: "Gen Hardening",
    timeoutMs: 5_000,
    config: {
      url: "https://example.test/api?q={{query}}",
      headers: { "x-safe": "ok-value", "x-evil-val": "bad\r\nX-Injected: yes", "x-evil\r\nname": "1" },
      listPath: "items",
      fieldMap: { title: "name", url: "link", tags: "labels", summary: "{toString}" },
    },
  });

  const fakeHttp = {
    raw: async (_url: string, opts?: { headers?: Record<string, string> }) => {
      seenHeaders = opts?.headers;
      return {
        status: 200,
        url: "https://example.test/api?q=demo",
        headers: {},
        body: JSON.stringify({
          items: [{ name: "Tagged Resource", link: "https://example.test/r/1", labels: ["NoReq", "NoSplDrive", "Direct"] }],
        }),
      };
    },
  } as unknown as HttpClient;

  const hits = await provider.search({ query: "demo", limit: 10, config: {}, timeoutMs: 5_000, http: fakeHttp, log: () => {} });
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0]!.tags, ["NoReq", "NoSplDrive", "Direct"]);
  assert.equal(hits[0]!.summary, null);
  assert.deepEqual(seenHeaders, { "x-safe": "ok-value" });
});

test("external/index：嵌套配置（fieldMap）变更必须失效缓存，且不同 limit 互不污染", async () => {
  let upstreamCalls = 0;
  serverHandler = (_req, res) => {
    upstreamCalls += 1;
    const items = Array.from({ length: 12 }, (_, idx) => ({
      t1: `OldTitle-${idx + 1}`,
      t2: `NewTitle-${idx + 1}`,
      u: `https://example.test/res/${idx + 1}`,
    }));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ items }));
  };

  saveProvider({
    id: "cache-probe", label: "Cache Probe", enabled: true,
    config: { url: `${mockBaseUrl}/s?q={{query}}`, listPath: "items", fieldMap: { title: "t1", url: "u" } },
  });

  const ev1: ExternalEvent[] = [];
  await searchExternal({ query: "nested-test", providerIds: ["cache-probe"], limit: 5 }, (e) => { ev1.push(e); });
  const p1 = ev1.find((e) => e.type === "provider");
  assert.ok(p1 && p1.type === "provider" && p1.value.ok && p1.value.hits.length === 5);

  const ev2: ExternalEvent[] = [];
  await searchExternal({ query: "nested-test", providerIds: ["cache-probe"], limit: 12 }, (e) => { ev2.push(e); });
  const p2 = ev2.find((e) => e.type === "provider");
  assert.ok(p2 && p2.type === "provider" && p2.value.ok && p2.value.hits.length === 12);

  saveProvider({
    id: "cache-probe", label: "Cache Probe", enabled: true,
    config: { url: `${mockBaseUrl}/s?q={{query}}`, listPath: "items", fieldMap: { title: "t2", url: "u" } },
  });
  const ev3: ExternalEvent[] = [];
  await searchExternal({ query: "nested-test", providerIds: ["cache-probe"], limit: 12 }, (e) => { ev3.push(e); });
  const p3 = ev3.find((e) => e.type === "provider");
  assert.ok(p3 && p3.type === "provider" && p3.value.ok);
  assert.equal(p3.value.cached ?? false, false);
  assert.equal(p3.value.hits[0]!.title, "NewTitle-1");
  assert.equal(upstreamCalls, 3);
});

test("external/index：exportProvider 脱敏覆盖 apiKey/api_key/secret/password 与敏感请求头", () => {
  saveProvider({
    id: "secret-probe", label: "Secret Probe", enabled: true,
    config: {
      url: "https://example.test/search?q={{query}}",
      token: "tok-1", apiKey: "key-2", api_key: "key-3", secret: "sec-4", password: "pwd-5",
      headers: { Authorization: "Bearer abc", "X-Auth-Token": "auth-tok", "X-Access-Token": "acc-tok", "Proxy-Authorization": "Basic xyz", Accept: "application/json" },
    },
  });
  const exported = exportProvider("secret-probe")!;
  assert.equal(exported.config.token, "");
  assert.equal(exported.config.apiKey, "");
  assert.equal(exported.config.api_key, "");
  assert.equal(exported.config.secret, "");
  assert.equal(exported.config.password, "");
  const headers = exported.config.headers as Record<string, string>;
  assert.equal(headers.Authorization, "");
  assert.equal(headers["X-Auth-Token"], "");
  assert.equal(headers["X-Access-Token"], "");
  assert.equal(headers["Proxy-Authorization"], "");
  assert.equal(headers.Accept, "application/json");
});

test("ExternalHitRow 与 SearchPage：标签查表防原型链展开，重新查询透传 skipCache", async () => {
  const { ExternalHitRow } = (await tsImport("../src/web/src/components/ExternalHitList.tsx", import.meta.url)) as typeof import("../src/web/src/components/ExternalHitList.tsx");
  const html = renderToStaticMarkup(
    createElement(ExternalHitRow, {
      hit: { title: "Proto Tag Check", url: "https://example.test/p", provider: "searchgal", providerLabel: "SearchGal", tags: ["toString", "constructor", "NoReq"] },
    }),
  );
  assert.doesNotMatch(html, /function toString|native code/i);
  assert.match(html, /toString/);
  assert.match(html, /constructor/);

  const searchPageSrc = readFileSync(resolve(import.meta.dirname, "../src/web/src/components/SearchPage.tsx"), "utf8");
  assert.match(searchPageSrc, /useExternalSearch\([\s\S]*?skipCache[\s\S]*?\)/);
});
