import assert from "node:assert/strict";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";
import {
  PUBLIC_GET_DIGESTS_RE as SERVER_DIGESTS_RE,
  PUBLIC_GET_ITEMS_RE as SERVER_ITEMS_RE,
} from "../src/server/routes/manifest.ts";

/**
 * 统一前端请求层（src/web/src/lib/api.ts）与 auth.ts 公开 GET 正则同步。
 *
 * 1. auth.ts 的 PUBLIC_GET_ITEMS_RE / PUBLIC_GET_DIGESTS_RE 必须与
 *    src/server/routes/manifest.ts 逐字一致，旧前缀口径的非法后缀不再被当成公开读；
 * 2. apiFetch / adminFetch / adminJsonHeaders 的行为（默认 accept、管理凭据、调用方优先）。
 */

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

function mockSession(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
    store,
  };
}

type FetchCall = { url: string; method: string; headers: Headers };

function mockFetch(calls: FetchCall[]): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    calls.push({
      url: input instanceof Request ? input.url : String(input),
      method: init.method ?? (input instanceof Request ? input.method : "GET"),
      headers,
    });
    return new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

async function loadAuth(tag: string) {
  return (await tsImport(`../src/web/src/lib/auth.ts?${tag}`, import.meta.url)) as typeof import("../src/web/src/lib/auth.ts");
}

test("auth 的公开 GET 正则与 routes/manifest.ts 逐字一致（收紧旧前缀口径）", async () => {
  const auth = await loadAuth("api-regex-sync");
  assert.equal(auth.PUBLIC_GET_ITEMS_RE.source, SERVER_ITEMS_RE.source, "PUBLIC_GET_ITEMS_RE 必须与 manifest 一致");
  assert.equal(auth.PUBLIC_GET_ITEMS_RE.flags, SERVER_ITEMS_RE.flags);
  assert.equal(auth.PUBLIC_GET_DIGESTS_RE.source, SERVER_DIGESTS_RE.source, "PUBLIC_GET_DIGESTS_RE 必须与 manifest 一致");
  assert.equal(auth.PUBLIC_GET_DIGESTS_RE.flags, SERVER_DIGESTS_RE.flags);

  // 旧前缀口径会放行的非法形状，现在必须落回管理区（与 manifest fail-closed 一致）
  for (const path of [
    "/api/items/not-a-number",
    "/api/items/1/anything",
    "/api/digests/../x",
    "/api/digests/2026-01-01/extra",
    "/api/external/search/extra",
  ]) {
    assert.equal(auth.shouldAttachAdminToken(path, "GET"), true, `GET ${path} 不应再被当作公开读`);
  }
  // 合法公开形状仍不附管理凭据
  for (const path of [
    "/api/items/123",
    "/api/items/123/related",
    "/api/digests/2026-01-01",
    "/api/digests/2026-01-01~01-07",
    "/api/external/search",
  ]) {
    assert.equal(auth.shouldAttachAdminToken(path, "GET"), false, `GET ${path} 是公开只读，不应附管理凭据`);
  }
});

test("apiFetch：默认补 accept: application/json，调用方 headers 优先，不附带管理凭据", async () => {
  const calls: FetchCall[] = [];
  const restore = stubGlobals({ sessionStorage: mockSession({ "radar-admin-token": "secret" }), fetch: mockFetch(calls) });
  try {
    const api = (await tsImport("../src/web/src/lib/api.ts?api=fetch", import.meta.url)) as typeof import("../src/web/src/lib/api.ts");
    await api.apiFetch("/api/items");
    assert.equal(calls.at(-1)!.headers.get("accept"), "application/json");
    assert.equal(calls.at(-1)!.headers.has("authorization"), false, "apiFetch 不自动附管理凭据");

    await api.apiFetch("/api/items", { headers: { accept: "text/csv", "x-trace": "1" } });
    assert.equal(calls.at(-1)!.headers.get("accept"), "text/csv", "调用方 accept 不应被覆盖");
    assert.equal(calls.at(-1)!.headers.get("x-trace"), "1");
  } finally {
    restore();
  }
});

test("adminFetch / adminJsonHeaders：附带 ADMIN_TOKEN，调用方 authorization 优先，无凭据时不造空 Bearer", async () => {
  const calls: FetchCall[] = [];
  const session = mockSession({ "radar-admin-token": "secret" });
  const restore = stubGlobals({ sessionStorage: session, fetch: mockFetch(calls) });
  try {
    const api = (await tsImport("../src/web/src/lib/api.ts?api=admin", import.meta.url)) as typeof import("../src/web/src/lib/api.ts");

    await api.adminFetch("/api/admin/users?limit=8");
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer secret");
    assert.equal(calls.at(-1)!.headers.get("accept"), "application/json");

    await api.adminFetch("/api/admin/users", { headers: { authorization: "Bearer explicit" } });
    assert.equal(calls.at(-1)!.headers.get("authorization"), "Bearer explicit", "调用方显式凭据优先");

    assert.deepEqual(api.adminJsonHeaders(), { "content-type": "application/json", authorization: "Bearer secret" });

    session.removeItem("radar-admin-token");
    await api.adminFetch("/api/admin/users");
    assert.equal(calls.at(-1)!.headers.has("authorization"), false, "没有凭据时不应构造空 Bearer");
    assert.deepEqual(api.adminJsonHeaders(), { "content-type": "application/json" });
  } finally {
    restore();
  }
});

test("全站前端源码不再调用原生 window.confirm / window.prompt（改用 ConfirmDialog）", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = join(import.meta.dirname, "..", "src", "web", "src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  walk(root);
  assert.ok(files.length > 0, "前端源码目录为空，检查路径");
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /\b(?:window|globalThis)\.(?:confirm|prompt)\b/, `${file} 仍在使用原生 confirm/prompt`);
  }
  // 原语确实被用上（而不是只建了文件没人接）
  const dialogUsers = [
    "components/ClassificationPanel.tsx",
    "components/ExternalProvidersPanel.tsx",
    "components/ItemClassificationEditor.tsx",
    "components/PushPanel.tsx",
    "components/UserPushPanel.tsx",
  ];
  for (const rel of dialogUsers) {
    const src = readFileSync(join(root, rel), "utf8");
    assert.match(src, /import \{ useConfirm \} from "\.\/ConfirmDialog\.tsx";/, `${rel} 应改用 ConfirmDialog`);
    assert.match(src, /\{confirmDialog\}/, `${rel} 应渲染 confirmDialog`);
  }
  assert.match(readFileSync(join(root, "components/ModalHost.tsx"), "utf8"), /import \{ Toast \} from "\.\/Toast\.tsx";/, "ModalHost 应复用 components/Toast.tsx");
});
