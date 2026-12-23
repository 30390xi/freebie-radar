import type { Hono } from "hono";
import {
  adminAlias,
  catalogWithStatus,
  clientAddress,
  config,
  deleteProvider,
  exportAllProviders,
  exportProvider,
  get,
  guestHiddenClause,
  identityOf,
  importProviders,
  installCatalogEntry,
  listProviderRows,
  saveProvider,
  searchExternal,
  siteMode,
  streamSSE,
  takeExternalQuota,
  testProvider,
} from "./shared.ts";

/** 外部检索：第三方搜索源配置、插件目录与公开检索（结果永不落 items）。 */
export function registerExternalRoutes(app: Hono) {
  /* 外部检索：走第三方搜索源，结果永不落 items。红线见 external/index.ts 头注释。 */
  adminAlias(app, "get", "/api/external/providers", (c) =>
    c.json({
      providers: listProviderRows().map((r) => ({
        id: r.id,
        label: r.label,
        builtin: r.builtin === 1,
        enabled: r.enabled === 1,
      })),
    }),
  );

  /* 管理用的完整配置列表：不在公开白名单里，需要 ADMIN_TOKEN。 */
  adminAlias(app, "get", "/api/external/providers/config", (c) =>
    c.json({
      providers: listProviderRows().map((r) => ({
        id: r.id,
        label: r.label,
        builtin: r.builtin === 1,
        enabled: r.enabled === 1,
        config: r.configParsed,
      })),
    }),
  );

  /* 插件商店：目录 + 一键安装 + 连通自检 */
  adminAlias(app, "get", "/api/external/catalog", (c) => c.json({ entries: catalogWithStatus() }));

  adminAlias(app, "post", "/api/external/catalog/:id/install", (c) => {
    try {
      return c.json(installCatalogEntry(c.req.param("id")));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  adminAlias(app, "post", "/api/external/providers/:id/test", async (c) => {
    try {
      return c.json(await testProvider(c.req.param("id")));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  /* 源定义分享：导出脱敏后的 JSON，导入支持单源 / {sources:[...]} / 摊平写法。 */
  adminAlias(app, "get", "/api/external/providers/export", (c) => c.json(exportAllProviders()));

  adminAlias(app, "get", "/api/external/providers/:id/export", (c) => {
    const item = exportProvider(c.req.param("id"));
    return item ? c.json(item) : c.json({ error: "源不存在" }, 404);
  });

  adminAlias(app, "post", "/api/external/providers/import", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "请求体必须是 JSON" }, 400);
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const url = typeof body.url === "string" ? body.url.trim() : "";
    if (!text && !url) {
      // 也允许把源定义 / 索引当作请求体直接发过来（脚本和 curl 更好用）
      if (typeof body.id === "string" || Array.isArray(body.sources)) return c.json(importProviders(body));
      return c.json({ error: "缺少 text 或 url，或源定义对象" }, 400);
    }

    let payload: unknown;
    try {
      if (text) {
        payload = JSON.parse(text);
      } else {
        const target = new URL(url);
        if (target.protocol !== "https:" && target.protocol !== "http:") throw new Error("url 必须是 http(s)");
        const res = await fetch(target.toString(), { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`拉取失败：HTTP ${res.status}`);
        payload = JSON.parse(await res.text());
      }
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
    return c.json(importProviders(payload));
  });

  adminAlias(app, "put", "/api/external/providers/:id", async (c) => {
    const id = c.req.param("id");
    let body: { label?: string; enabled?: boolean; config?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "请求体必须是 JSON" }, 400);
    }
    try {
      saveProvider({
        id,
        label: typeof body.label === "string" ? body.label : undefined,
        enabled: body.enabled !== false,
        config: body.config && typeof body.config === "object" && !Array.isArray(body.config)
          ? (body.config as Record<string, unknown>)
          : {},
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
    return c.json({ ok: true });
  });

  adminAlias(app, "delete", "/api/external/providers/:id", (c) => {
    try {
      return deleteProvider(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "源不存在" }, 404);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  let externalInFlight = 0;
  const MAX_EXTERNAL_INFLIGHT = 8;

  app.get("/api/external/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (!q) return c.json({ error: "缺少关键词" }, 400);
    if (q.length > 100) return c.json({ error: "关键词过长（100 字符以内）" }, 400);
    const id = identityOf(c);
    const ip = clientAddress(c);
    const key = id.user ? `u${id.user.id}` : ip;
    const wait = takeExternalQuota(key, id.user ? 20 : 8);
    if (wait) {
      c.header("Retry-After", String(wait));
      return c.json({ error: `外部检索过于频繁，请 ${wait} 秒后重试`, retryAfter: wait }, 429);
    }
    if (externalInFlight >= MAX_EXTERNAL_INFLIGHT) {
      c.header("Retry-After", "5");
      return c.json({ error: "外部检索并发已满，请稍后重试" }, 429);
    }
    const providerIds = (c.req.query("providers") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const skipCache = c.req.query("refresh") === "1";
    const hiddenCategories = guestHiddenClause({ publicMode: id.siteMode === "public", userId: id.user?.id ?? null })?.params ?? [];
    externalInFlight += 1;
    return streamSSE(c, async (sse) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 45_000);
      timer.unref();
      sse.onAbort(() => ac.abort());
      try {
        await searchExternal({ query: q, limit: 80, providerIds, skipCache, hiddenCategories, signal: ac.signal }, async (ev) => {
          if (ac.signal.aborted) return;
          await sse.writeSSE({ data: JSON.stringify(ev) });
        });
      } catch (err) {
        if (!ac.signal.aborted) {
          await sse.writeSSE({
            event: "error",
            data: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
          });
        }
      } finally {
        clearTimeout(timer);
        externalInFlight = Math.max(0, externalInFlight - 1);
      }
    });
  });
}
