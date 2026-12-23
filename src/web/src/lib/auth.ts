/**
 * 管理端凭据：只存在 sessionStorage，关掉标签页就没了。
 * 用全局 fetch 包装统一带上 Authorization，避免每个调用点都要改。
 */
const KEY = "radar-admin-token";

export function getToken(): string {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function setToken(token: string): void {
  try {
    sessionStorage.setItem(KEY, token);
  } catch {
    /* 隐私模式下不可用，退化为不保存 */
  }
}

export function clearToken(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* 同上 */
  }
}

/** 管理区显式请求（如管理员打开待复核条目详情）使用的头；没有凭据时返回空对象。 */
export function adminAuthHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { authorization: `Bearer ${token}` } : {};
}

/**
 * 管理区已解锁（adminReady）时的显式读取头。
 * 公开 GET 不再由 installAuthFetch 自动附带 Bearer，但管理员视图需要管理身份：
 *   - GET /api/sources 的管理字段（consecutive_fails/config 等）只返回给 admin；
 *   - selfhost 配了 ADMIN_TOKEN 且开启登录时，items/stats 的读取必须与 /api/self/* 写入同身份
 *     （服务端 globalStateHidden 只放行 adminVerified），否则刷新后个人状态被清零。
 * adminReady=false（匿名公开浏览）返回 undefined，保持不附头。
 */
export function adminReadHeaders(adminReady: boolean): Record<string, string> | undefined {
  if (!adminReady) return undefined;
  const headers = adminAuthHeaders();
  return Object.keys(headers).length ? headers : undefined;
}

/**
 * 条目详情的显式管理头：待复核/已关闭等非 active 条目只对管理员开放。
 * detail 尚未加载（undefined）时也附带，避免深链先拿到 404；active 公开详情不附。
 */
export function adminItemReadHeaders(adminReady: boolean, status?: string): Record<string, string> | undefined {
  if (!adminReady || status === "active") return undefined;
  const headers = adminAuthHeaders();
  return Object.keys(headers).length ? headers : undefined;
}

let installed = false;
export const ADMIN_AUTH_EVENT = "radar-admin-auth-change";

/**
 * 服务端公开只读 GET 白名单（与 src/server/routes.ts 的 PUBLIC_GET_EXACT / PUBLIC_GET_PREFIX 对齐）。
 * 这些路径普通浏览就能拿到，附上 ADMIN_TOKEN 只会造成身份混淆与凭据泄露面。
 */
const PUBLIC_GET_EXACT = new Set([
  "/api/auth/check",
  "/api/items",
  "/api/stats",
  "/api/sources",
  "/api/digests",
  "/api/export",
  "/api/hot",
  "/api/taxonomy",
  "/api/source-quality",
  "/api/site/bootstrap",
  "/api/rss",
  "/api/external/providers",
  "/api/external/search",
]);
/**
 * 公开 GET 的条目读路径与日报/周报存档：与 src/server/routes/manifest.ts 的
 * PUBLIC_GET_ITEMS_RE / PUBLIC_GET_DIGESTS_RE 逐字一致。
 * 旧口径 `/api/items/`、`/api/digests/` 前缀会把 `/api/items/not-a-number`、
 * `/api/items/1/anything`、`/api/digests/../x` 也当成公开读（服务端已收紧为精确形状）。
 */
export const PUBLIC_GET_ITEMS_RE = /^\/api\/items\/\d+(?:\/related)?$/;
export const PUBLIC_GET_DIGESTS_RE = /^\/api\/digests\/\d{4}-\d{2}-\d{2}(?:~\d{2}-\d{2})?$/;

/**
 * 判断一次同源 API 请求是否需要附带 Bearer ADMIN_TOKEN。
 *
 * 规则按服务端鉴权分层对齐：
 *   - 独立凭据通道（/api/ingest、/api/bot/*）、登录/站点元信息（/api/auth/*、/api/site/bootstrap）、
 *     App 长连接（/api/push/ws）与个人会话（/api/me/*）一律不附；
 *   - 管理域（/api/admin/*）与 selfhost 个人状态写入口（/api/self/*）必须附：
 *     selfhost 配了 ADMIN_TOKEN 时点赞/收藏/标已读走 /api/self/*，不附会 401；
 *   - 公开只读 GET 默认不附；但管理区专用的列表查询（待复核 preset=review、屏蔽预览
 *     includeBlocked=1）确实需要管理凭据，保留附加以免管理视图失效；
 *   - 其余非公开入口（/api/push、/api/ai、/api/runs、/api/items 写入口等）都落在服务端
 *     仅 ADMIN_TOKEN 的分支，照旧附带。
 */
export function shouldAttachAdminToken(pathname: string, method = "GET", search = ""): boolean {
  if (!pathname.startsWith("/api/")) return false;
  const m = method.toUpperCase();
  if (pathname.startsWith("/api/ingest")) return false;
  if (pathname.startsWith("/api/bot/")) return false;
  if (pathname.startsWith("/api/auth/") || pathname === "/api/site/bootstrap") return false;
  if (pathname === "/api/push/ws") return false;
  if (pathname === "/api/me" || pathname.startsWith("/api/me/")) return false;
  if (pathname === "/api/admin" || pathname.startsWith("/api/admin/")) return true;
  if (pathname === "/api/self" || pathname.startsWith("/api/self/")) return true;
  if (m === "GET") {
    if (pathname === "/api/items") {
      const params = new URLSearchParams(search);
      return params.get("includeBlocked") === "1" || params.get("preset") === "review";
    }
    if (PUBLIC_GET_EXACT.has(pathname)) return false;
    if (PUBLIC_GET_ITEMS_RE.test(pathname) || PUBLIC_GET_DIGESTS_RE.test(pathname)) return false;
  }
  return true;
}

/** 在 main.tsx 里调用一次：仅对确实需要管理凭据的 API 自动附带管理密码。 */
export function installAuthFetch(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const orig = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const token = getToken();
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    const method = init.method ?? (input instanceof Request ? input.method : "GET");
    if (
      !token ||
      url.origin !== window.location.origin ||
      !shouldAttachAdminToken(url.pathname, method, url.search)
    ) {
      return orig(input, init);
    }
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    if (!headers.has("authorization")) headers.set("authorization", `Bearer ${token}`);
    return orig(input, { ...init, headers }).then((response) => {
      if (response.status === 401 && headers.get("authorization") === `Bearer ${token}`) {
        // Personal-session expiry must not log the administrator out.
        // 个人状态写入口（登录用户的 /api/me/*、自建站的 /api/self/*）与站点级凭据无关，
        // 它们的 401 只说明「个人身份不可用」，绝不能顺手清掉管理员的 ADMIN_TOKEN。
        if (!url.pathname.startsWith("/api/me/") && !url.pathname.startsWith("/api/self/")) {
          clearToken();
          window.dispatchEvent(new Event(ADMIN_AUTH_EVENT));
        }
      }
      return response;
    });
  }) as typeof fetch;
}

/** 验证密码：命中返回 true。 */
export async function verifyToken(token: string): Promise<boolean> {
  const r = await fetch("/api/auth/check", { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) return false;
  return Boolean(((await r.json()) as { isAdmin?: boolean }).isAdmin);
}
