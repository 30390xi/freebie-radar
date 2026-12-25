import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";
import ts from "typescript";

function stubGlobals(overrides: Record<string, unknown>): () => void {
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(overrides)) {
    prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    if (value === undefined) delete (globalThis as Record<string, unknown>)[key];
    else Object.defineProperty(globalThis, key, { value, configurable: true, writable: true, enumerable: true });
  }
  return () => {
    for (const [key, desc] of prev) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  };
}

async function loadAuth(tag: string) {
  return (await tsImport(`../src/web/src/lib/auth.ts?${tag}`, import.meta.url)) as typeof import("../src/web/src/lib/auth.ts");
}

type FetchCall = { url: string; method: string; headers: Headers };

function mockFetch(calls: FetchCall[], status = 200): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    calls.push({
      url: input instanceof Request ? input.url : String(input),
      method: init.method ?? (input instanceof Request ? input.method : "GET"),
      headers,
    });
    return new Response(status === 200 ? '{"ok":true}' : '{"error":"nope"}', {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

function mockWindow(fetchImpl: typeof fetch, events: string[] = []) {
  return {
    location: { href: "https://radar.example/", origin: "https://radar.example" },
    fetch: fetchImpl,
    dispatchEvent: (event: Event) => {
      events.push(event.type);
      return true;
    },
  };
}

function mockSession(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    store,
  };
}

test("shouldAttachAdminToken：公开 GET 与 /api/me/* 不附，管理域与 selfhost 写入口附带", async () => {
  const auth = await loadAuth("predicate");
  const noBearer: Array<[string, string?]> = [
    ["/api/items"],
    ["/api/items", "GET"],
    ["/api/stats"],
    ["/api/hot"],
    ["/api/digests"],
    ["/api/digests/2026-01-01"],
    ["/api/taxonomy"],
    ["/api/sources"],
    ["/api/export"],
    ["/api/rss"],
    ["/api/source-quality"],
    ["/api/site/bootstrap"],
    ["/api/items/123"],
    ["/api/items/123/related"],
    ["/api/external/search"],
    ["/api/external/providers"],
    ["/api/me"],
    ["/api/me/preferences", "GET"],
    ["/api/me/items/1", "PATCH"],
    ["/api/me/exposures", "POST"],
    ["/api/auth/check"],
    ["/api/auth/logout", "POST"],
    ["/api/ingest", "POST"],
    ["/api/bot/items"],
    ["/api/push/ws"],
    ["/assets/app.js"],
  ];
  for (const [path, method] of noBearer) {
    assert.equal(
      auth.shouldAttachAdminToken(path, method ?? "GET"),
      false,
      `${method ?? "GET"} ${path} 不应附带管理 Bearer`,
    );
  }

  const withBearer: Array<[string, string?]> = [
    ["/api/admin/overview"],
    ["/api/admin/items/1/classification", "PATCH"],
    ["/api/admin/classification"],
    ["/api/admin/users"],
    ["/api/self/items/1", "PATCH"],
    ["/api/self/items/batch", "POST"],
    ["/api/self/preferences", "GET"],
    ["/api/self/exposures", "POST"],
    ["/api/push", "GET"],
    ["/api/push/preview"],
    ["/api/ai", "GET"],
    ["/api/runs"],
    ["/api/items", "PATCH"],
    ["/api/items/batch", "POST"],
  ];
  for (const [path, method] of withBearer) {
    assert.equal(
      auth.shouldAttachAdminToken(path, method ?? "GET"),
      true,
      `${method ?? "GET"} ${path} 需要管理 Bearer`,
    );
  }

  // 公开 GET 里的管理区专用查询仍保留 Bearer（待复核队列 / 屏蔽预览）
  assert.equal(auth.shouldAttachAdminToken("/api/items", "GET", "?preset=review"), true);
  assert.equal(auth.shouldAttachAdminToken("/api/items", "GET", "?includeBlocked=1&limit=80"), true);
  assert.equal(auth.shouldAttachAdminToken("/api/items", "GET", "?preset=verified"), false);
  assert.equal(auth.shouldAttachAdminToken("/api/items", "GET", "?preset=all"), false);
  assert.equal(auth.shouldAttachAdminToken("/api/items/123", "GET", "?preset=review"), false);
});

test("installAuthFetch：selfhost 有密时 /api/self/* 附 Bearer，公开 GET 与 /api/me/* 不附，Request 原头保留", async () => {
  const calls: FetchCall[] = [];
  const win = mockWindow(mockFetch(calls));
  const restore = stubGlobals({ sessionStorage: mockSession(), window: win });
  try {
    const auth = await loadAuth("selfhost-password");
    auth.installAuthFetch();
    auth.setToken("secret");

    await win.fetch("https://third-party.example/api/items");
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    await win.fetch("/assets/app.js");
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);

    for (const [url, method] of [
      ["/api/items?preset=verified", "GET"],
      ["/api/stats", "GET"],
      ["/api/hot?hours=24", "GET"],
      ["/api/digests", "GET"],
      ["/api/digests/2026-01-01", "GET"],
      ["/api/taxonomy", "GET"],
      ["/api/items/123", "GET"],
      ["/api/me/preferences", "GET"],
      ["/api/me/items/1", "PATCH"],
      ["/api/me/items/batch", "POST"],
      ["/api/me/exposures", "POST"],
      ["/api/auth/check", "GET"],
    ] as const) {
      await win.fetch(url, { method });
      assert.equal(
        calls.at(-1)!.headers.has("authorization"),
        false,
        `${method} ${url} 不应附带管理 Bearer`,
      );
    }

    await win.fetch(new Request("https://radar.example/api/items", { headers: { accept: "application/json", "x-test": "kept" } }));
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    assert.equal(calls.at(-1)!.headers.get("x-test"), "kept");

    await win.fetch(new Request("https://radar.example/api/me/preferences", { method: "PATCH", headers: { accept: "application/json", "x-test": "kept" } }));
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    assert.equal(calls.at(-1)!.headers.get("x-test"), "kept");

    for (const [url, method] of [
      ["/api/self/items/1", "PATCH"],
      ["/api/self/items/batch", "POST"],
      ["/api/self/preferences", "GET"],
      ["/api/admin/overview", "GET"],
      ["/api/admin/items/1/classification", "PATCH"],
      ["/api/items", "PATCH"],
      ["/api/items/batch", "POST"],
      ["/api/push", "GET"],
      ["/api/ai", "GET"],
      ["/api/items?preset=review", "GET"],
      ["/api/items?includeBlocked=1&limit=80", "GET"],
    ] as const) {
      await win.fetch(url, { method });
      assert.equal(
        calls.at(-1)!.headers.get("authorization"),
        "Bearer secret",
        `${method} ${url} 应附带管理 Bearer`,
      );
    }
  } finally {
    restore();
  }
});

test("installAuthFetch：selfhost 无密（没有 token）时任何接口都不附 Authorization", async () => {
  const calls: FetchCall[] = [];
  const win = mockWindow(mockFetch(calls));
  const restore = stubGlobals({ sessionStorage: mockSession(), window: win });
  try {
    const auth = await loadAuth("selfhost-open");
    auth.installAuthFetch();
    for (const [url, method] of [
      ["/api/self/items/1", "PATCH"],
      ["/api/self/items/batch", "POST"],
      ["/api/admin/overview", "GET"],
      ["/api/push", "GET"],
      ["/api/items", "GET"],
    ] as const) {
      await win.fetch(url, { method });
      assert.equal(calls.at(-1)!.headers.has("authorization"), false, `${method} ${url} 无凭据时不附头`);
    }
  } finally {
    restore();
  }
});

test("installAuthFetch：公开站管理员 /api/me/* 保持成员身份（无 Bearer），管理域仍带 Bearer", async () => {
  const calls: FetchCall[] = [];
  const win = mockWindow(mockFetch(calls));
  const restore = stubGlobals({ sessionStorage: mockSession(), window: win });
  try {
    const auth = await loadAuth("public-admin");
    auth.installAuthFetch();
    auth.setToken("secret");

    // 管理员同时登录成员账号时，/api/me/* 只能靠 cookie，不能被提升成 admin 身份
    await win.fetch("/api/me/items/1", { method: "PATCH", body: JSON.stringify({ starred: true }) });
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    await win.fetch("/api/me/push", { method: "PATCH", body: "{}" });
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    await win.fetch("/api/me/preferences");
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    // 公开浏览不附
    await win.fetch("/api/items?preset=verified");
    assert.equal(calls.at(-1)!.headers.has("authorization"), false);
    // 管理区接口附
    await win.fetch("/api/admin/users");
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret");
    await win.fetch("/api/admin/classification");
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret");
  } finally {
    restore();
  }
});

test("installAuthFetch：401 清理只在附带 Bearer 的管理请求上触发，/api/self/* 与 /api/me/* 不清管理员凭据", async () => {
  const calls: FetchCall[] = [];
  const events: string[] = [];
  const win = mockWindow(mockFetch(calls, 401), events);
  const session = mockSession();
  const restore = stubGlobals({ sessionStorage: session, window: win });
  try {
    const auth = await loadAuth("401-clear");
    auth.installAuthFetch();
    auth.setToken("secret");

    await win.fetch("/api/me/preferences");
    assert.equal(session.getItem("radar-admin-token"), "secret");
    assert.deepEqual(events, []);

    await win.fetch("/api/self/items/1", { method: "PATCH" });
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret");
    assert.equal(session.getItem("radar-admin-token"), "secret", "/api/self/* 401 不能清管理凭据");
    assert.deepEqual(events, []);

    await win.fetch("/api/admin/overview");
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret");
    assert.equal(session.getItem("radar-admin-token"), null, "管理请求 401 应清凭据");
    assert.deepEqual(events, ["radar-admin-auth-change"]);
  } finally {
    restore();
  }
});

test("AdminGate 状态条提升到所有 ADMIN_TABS 顶层，不再只在 AdminGate 局部出现", () => {
  const app = readFileSync(new URL("../src/web/src/App.tsx", import.meta.url), "utf8");
  const gate = readFileSync(new URL("../src/web/src/components/AdminGate.tsx", import.meta.url), "utf8");
  assert.match(app, /import \{ AdminGate, AdminStatusBar \} from "\.\/components\/AdminGate\.tsx";/);
  assert.match(
    app,
    /\{\(ADMIN_TABS\.has\(tab\) \|\| tab === "admin"\) && protectedMode && adminReady && \(\s*<AdminStatusBar onLogout=\{\(\) => setAdminAuthed\(false\)\} \/>/,
  );
  assert.match(gate, /export function AdminStatusBar/);
  assert.equal((gate.match(/已登录管理后台/g) ?? []).length, 1, "状态条只定义一次，AdminGate 内不再重复渲染");
  assert.match(gate, /window\.dispatchEvent\(new CustomEvent\(ADMIN_AUTH_EVENT, \{ detail: "logout" \}\)\)/);
});

test("adminReadHeaders / adminItemReadHeaders：adminReady 才附 Bearer，active 公开详情不附，detail 为空附", async () => {
  const restore = stubGlobals({ sessionStorage: mockSession() });
  try {
    const auth = await loadAuth("admin-read-headers");
    assert.equal(auth.adminReadHeaders(false), undefined);
    assert.equal(auth.adminReadHeaders(true), undefined, "没有管理凭据时不构造空 Bearer");
    auth.setToken("secret");
    assert.deepEqual(auth.adminReadHeaders(true), { authorization: "Bearer secret" });
    assert.equal(auth.adminReadHeaders(false), undefined);
    assert.equal(auth.adminItemReadHeaders(true, "active"), undefined);
    assert.deepEqual(auth.adminItemReadHeaders(true, "review"), { authorization: "Bearer secret" });
    assert.deepEqual(auth.adminItemReadHeaders(true, "ignored"), { authorization: "Bearer secret" });
    assert.deepEqual(auth.adminItemReadHeaders(true, undefined), { authorization: "Bearer secret" }, "detail 为空时也应带管理头");
    assert.equal(auth.adminItemReadHeaders(false, "review"), undefined);
  } finally {
    restore();
  }
});

test("selfhost 有密 + loginEnabled：adminReady 时 sources/stats/items 读与 /api/self 写携带同一 ADMIN_TOKEN", async () => {
  const calls: FetchCall[] = [];
  const win = mockWindow(mockFetch(calls));
  const restore = stubGlobals({ sessionStorage: mockSession(), window: win });
  try {
    const auth = await loadAuth("selfhost-login-enabled");
    auth.installAuthFetch();
    auth.setToken("secret");
    const readHeaders = auth.adminReadHeaders(true);
    assert.ok(readHeaders, "adminReady 时读取必须带管理头");
    for (const url of ["/api/items?preset=verified", "/api/stats", "/api/sources", "/api/items/1"]) {
      await win.fetch(url, { headers: readHeaders });
      assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret", `${url} 读应与写入同身份`);
    }
    await win.fetch("/api/self/items/1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ starred: true }),
    });
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret", "/api/self 写入口自动附带同一凭据");
    // adminReady=false（匿名公开浏览）：读不附头，既有公开 GET 口径不变
    const anonHeaders = auth.adminReadHeaders(false);
    assert.equal(anonHeaders, undefined);
    await win.fetch("/api/items?preset=verified", anonHeaders ? { headers: anonHeaders } : undefined);
    assert.equal(calls.at(-1)!.headers.has("authorization"), false, "匿名公开 GET 仍不附 Bearer");
  } finally {
    restore();
  }
});

test("App 接线：adminReady 时 sources/stats/items 与详情/patch 重拉显式附带管理头，/api/me/* 不带", () => {
  const src = readFileSync(new URL("../src/web/src/hooks/useFeedController.ts", import.meta.url), "utf8");
  const sf = ts.createSourceFile("useFeedController.ts", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const text = (node: ts.Node): string => node.getText(sf);
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const useApiCalls = calls.filter((c) => ts.isIdentifier(c.expression) && c.expression.text === "useApi");
  for (const [needle, label] of [["/api/stats", "stats"], ["feedItemsUrl", "items"], ["/api/sources", "sources"]] as const) {
    const call = useApiCalls.find((c) => text(c.arguments[0] ?? c).includes(needle));
    assert.ok(call, `${label} 的 useApi 调用应存在`);
    assert.equal(call.arguments[2] ? text(call.arguments[2]) : "", "adminReady", `${label} 读取应把 adminReady 作为显式管理头开关`);
  }

  const detailFetch = calls.find(
    (c) => ts.isIdentifier(c.expression) && c.expression.text === "fetch" && text(c.arguments[0] ?? c).includes("/api/items/${detailId}"),
  );
  assert.ok(detailFetch, "详情 fetch 应存在");
  assert.match(text(detailFetch.arguments[1] ?? detailFetch), /headers:\s*detailHeaders/, "详情 fetch 应附带 detailHeaders");
  const detailEffect = calls.find(
    (c) => ts.isIdentifier(c.expression) && c.expression.text === "useEffect" && text(c).includes("/api/items/${detailId}"),
  );
  assert.ok(detailEffect, "详情 useEffect 应存在");
  assert.match(text(detailEffect), /adminItemReadHeaders\(adminReady, detail\?\.status\)/, "详情读取应使用 adminItemReadHeaders(adminReady, detail?.status)");
  assert.match(text(detailEffect.arguments[1] ?? detailEffect), /detail\?\.status/, "详情 effect 依赖应包含 detail?.status");

  const patchCallback = calls.find(
    (c) => ts.isIdentifier(c.expression) && c.expression.text === "useCallback" && text(c).includes("/api/items/${id}${detailPersonalSuffix}"),
  );
  assert.ok(patchCallback, "patch 的 useCallback 应存在");
  assert.match(text(patchCallback), /adminReadHeaders\(adminReady\)/, "patch 后重拉详情应附带 adminReadHeaders(adminReady)");
  assert.match(text(patchCallback.arguments[1] ?? patchCallback), /adminReady/, "patch 依赖应包含 adminReady");

  for (const call of calls) {
    if (!ts.isIdentifier(call.expression) || call.expression.text !== "fetch") continue;
    const first = text(call.arguments[0] ?? call);
    if (!first.includes("/api/me")) continue;
    assert.doesNotMatch(text(call), /adminAuthHeaders|adminReadHeaders|adminItemReadHeaders|Bearer/, `fetch ${first} 不应显式附管理头`);
  }
});
