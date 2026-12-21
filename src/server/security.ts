import type { Context, Hono } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { isIP } from "node:net";
import { config } from "./config.ts";
import { dbRevision } from "./db.ts";

export function adminHostAllowed(c: Context): boolean {
  return !config.adminHosts.length || config.adminHosts.includes(new URL(c.req.url).host.toLowerCase());
}

export class WindowLimiter {
  private entries = new Map<string, { count: number; until: number }>();
  private maxKeys: number;
  constructor(maxKeys = 10_000) { this.maxKeys = maxKeys; }
  take(key: string, limit: number, windowMs: number, now = Date.now()): number {
    let entry = this.entries.get(key);
    if (!entry || entry.until <= now) {
      if (!entry && this.entries.size >= this.maxKeys) {
        for (const [k, v] of this.entries) if (v.until <= now) this.entries.delete(k);
        // Fail closed instead of evicting active buckets and letting an attacker reset them.
        if (this.entries.size >= this.maxKeys) return Math.ceil(windowMs / 1000);
      }
      entry = { count: 0, until: now + windowMs };
      this.entries.set(key, entry);
    }
    if (entry.count >= limit) return Math.max(1, Math.ceil((entry.until - now) / 1000));
    entry.count += 1;
    return 0;
  }
  /** 测试用：清零所有计数桶，避免用例之间互相触发限流 */
  resetForTests(): void {
    this.entries.clear();
  }
}

const limiter = new WindowLimiter();
export function clientAddress(c: Context): string {
  if (config.trustProxy) {
    // 取反代附加的最右有效 IP：单跳覆写与追加模式均能防御客户端前置伪造 XFF
    const parts = c.req.header("x-forwarded-for")?.split(",");
    const forwarded = parts?.length ? parts[parts.length - 1]?.trim() : "";
    if (forwarded && isIP(forwarded)) return forwarded;
  }
  try { return getConnInfo(c).remote.address ?? "unknown"; } catch { return "unknown"; }
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.trim().toLowerCase().replace(/^::ffff:/, "");
  return normalized === "::1" || (isIP(normalized) === 4 && normalized.startsWith("127."));
}

export function isSecureRequest(c: Context): boolean {
  let remoteAddr: string | undefined;
  try { remoteAddr = getConnInfo(c).remote.address; } catch { remoteAddr = undefined; }
  if (config.trustProxy || isLoopbackAddress(remoteAddr)) {
    // 显式信任反代，或请求来自本机回环（兼容同机 Nginx/Caddy 默认未设 TRUST_PROXY=true）时，
    // 读取最右协议；外网直连在未启用 TRUST_PROXY 时拒绝伪造 X-Forwarded-Proto
    const parts = c.req.header("x-forwarded-proto")?.split(",");
    const proto = parts?.length ? parts[parts.length - 1]?.trim().toLowerCase() : "";
    if (proto === "https") return true;
    if (proto === "http") return false;
  }
  try {
    return new URL(c.req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function limitUserAction(c: Context, userId: number, action: string, limit = 2, windowMs = 60_000): Response | null {
  const wait = limiter.take(`user:${userId}:${action}`, limit, windowMs);
  if (!wait) return null;
  c.header("Retry-After", String(wait));
  return c.json({ error: `操作过于频繁，请 ${wait} 秒后重试`, retryAfter: wait }, 429);
}

/** 按来源 IP 限流：给还没有登录身份的前置接口用（App 交接码换会话） */
export function limitClientAction(c: Context, action: string, limit = 5, windowMs = 60_000): Response | null {
  const wait = limiter.take(`ip:${clientAddress(c)}:${action}`, limit, windowMs);
  if (!wait) return null;
  c.header("Retry-After", String(wait));
  return c.json({ error: `操作过于频繁，请 ${wait} 秒后重试`, retryAfter: wait }, 429);
}

/** 测试用：限流是进程内内存状态，用例之间必须能清零 */
export function resetSecurityLimiterForTests(): void {
  limiter.resetForTests();
}

const installed = new WeakSet<Hono>();
export function registerSecurity(app: Hono): void {
  if (installed.has(app)) return;
  installed.add(app);
  app.use("*", secureHeaders({
    referrerPolicy: "no-referrer",
    // 已由 CSP frame-ancestors 'none' 禁止嵌入，关闭默认的 SAMEORIGIN 避免语义冲突
    xFrameOptions: false,
    // HSTS 仅在 HTTPS 上下文下发（见下方中间件），避免本机/内网纯 HTTP 误发
    strictTransportSecurity: false,
    xDownloadOptions: false,
    xPermittedCrossDomainPolicies: false,
    permissionsPolicy: {
      camera: [],
      microphone: [],
      geolocation: [],
      payment: [],
      usb: [],
    },
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:", "http:"],
      connectSrc: ["'self'", "http://127.0.0.1:18789", ...(process.env.NODE_ENV === "production" ? [] : ["ws:", "http://localhost:5173", "http://127.0.0.1:5173"])],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
    },
  }));
  app.use("*", async (c, next) => {
    await next();
    if (isSecureRequest(c)) c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  });
  app.use("*", async (c, next) => {
    const path = c.req.path;
    if (!path.startsWith("/api/") && !path.startsWith("/rss") && path !== "/health") return next();
    c.header("Cache-Control", "private, no-store");
    const writing = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    if (writing) {
      const origin = c.req.header("origin");
      const site = c.req.header("sec-fetch-site");
      const allowed = new Set([new URL(c.req.url).origin]);
      if (config.publicBaseUrl) {
        try { allowed.add(new URL(config.publicBaseUrl).origin); } catch { /* invalid configuration */ }
      }
      if (process.env.NODE_ENV !== "production") {
        allowed.add("http://localhost:5173");
        allowed.add("http://127.0.0.1:5173");
      }
      if ((origin && !allowed.has(origin)) || (!origin && site === "cross-site")) {
        return c.json({ error: "不允许跨站写操作" }, 403);
      }
    }
    const query = c.req.query();
    if (c.req.url.length > 8192 || Object.values(query).some((v) => v.length > 1000)) {
      return c.json({ error: "查询参数过长" }, 400);
    }
    for (const name of ["limit", "offset", "hours", "maxAgeDays", "minScore", "maxPrice"]) {
      const value = query[name];
      if (name === "maxAgeDays" && value === "all") continue; // Explicit unlimited publish age; deadline filtering still applies.
      if (value !== undefined && (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1_000_000)) {
        return c.json({ error: `${name} 必须是有效的非负数` }, 400);
      }
    }
    const itemId = path.match(/^\/api\/(?:items|me\/items)\/([^/]+)/)?.[1];
    if (itemId && !["batch", "import-guest"].includes(itemId) && (!/^\d+$/.test(itemId) || !Number.isSafeInteger(Number(itemId)) || Number(itemId) < 1)) {
      return c.json({ error: "条目 ID 无效" }, 400);
    }
    if (config.rateLimitEnabled && path !== "/health") {
      const ip = clientAddress(c);
      const expensive = ["/api/export", "/api/hot", "/api/stats", "/api/external/search"].includes(path) || Boolean(query.search) || path.endsWith("/related") || path.endsWith("/preview") || path.endsWith("/block-rules");
      const auth = path.startsWith("/api/auth/") && path !== "/api/auth/me";
      const bucket = writing ? "write" : auth ? "auth" : expensive ? "expensive" : "read";
      const max = writing ? 60 : auth ? 30 : expensive ? 30 : 240;
      const wait = limiter.take(`${ip}:${bucket}`, max, 60_000);
      if (wait) {
        c.header("Retry-After", String(wait));
        return c.json({ error: "请求过于频繁，请稍后重试", retryAfter: wait }, 429);
      }
    }
    return next();
  });
  let inFlight = 0;
  const inFlightByIp = new Map<string, number>();
  const MAX_INFLIGHT_PER_IP = 4;
  app.use("/api/*", async (c, next) => {
    const ip = clientAddress(c);
    const ipCount = inFlightByIp.get(ip) ?? 0;
    if (inFlight >= 16 || ipCount >= MAX_INFLIGHT_PER_IP) {
      c.header("Retry-After", "5");
      return c.json({ error: "服务繁忙，请稍后重试" }, 429);
    }
    inFlight += 1;
    inFlightByIp.set(ip, ipCount + 1);
    try {
      await next();
    } finally {
      inFlight -= 1;
      const cur = (inFlightByIp.get(ip) ?? 1) - 1;
      if (cur <= 0) inFlightByIp.delete(ip);
      else inFlightByIp.set(ip, cur);
    }
  });
  // Admission happens before buffering, so slow uploads cannot allocate unbounded bodies.
  app.use("*", bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json({ error: "请求体超过 2 MB 上限" }, 413) }));
}

/** Anonymous JSON only. Never share cookie/Bearer responses; bound both keys and bytes. */
export function registerPublicCache(app: Hono): void {
  const cache = new Map<string, { body: string; until: number }>();
  let revision = "";
  let bytes = 0;
  const paths = new Set(["/api/items", "/api/stats", "/api/sources", "/api/taxonomy", "/api/source-quality"]);
  // FEED_TIMING=1 时额外打一行 [feed-cache]：命中 / 未命中、是不是被 revision 变化清掉的。
  // 「#1 346ms、#2 298ms、#3 3.7ms」这种稳定形态只能靠这行区分「缓存没生效」还是「#2 走的是另一条路」。
  const timingEnabled = Number(process.env.FEED_TIMING ?? 0) > 0;
  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET" || !paths.has(c.req.path) || c.req.header("cookie") || c.req.header("authorization")) return next();
    const current = dbRevision();
    const cleared = current !== revision;
    if (cleared) {
      if (timingEnabled) console.log(`[feed-cache] clear ${cache.size} entries rev ${revision || "(初始)"} → ${current}`);
      cache.clear();
      bytes = 0;
      revision = current;
    }
    const url = new URL(c.req.url);
    url.searchParams.sort();
    const key = url.pathname + url.search;
    const hit = cache.get(key);
    if (hit && hit.until > Date.now() && !c.req.header("cache-control")?.includes("no-cache")) {
      if (timingEnabled) console.log(`[feed-cache] hit ${key} age=${(10_000 - (hit.until - Date.now())) | 0}ms`);
      return c.body(hit.body, 200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=10", Vary: "Cookie, Authorization" });
    }
    if (timingEnabled) console.log(`[feed-cache] miss ${key} cleared=${cleared ? 1 : 0} present=${hit ? 1 : 0} expired=${hit && hit.until <= Date.now() ? 1 : 0}`);
    await next();
    if (c.res.status !== 200 || !c.res.headers.get("content-type")?.includes("application/json")) return;
    const body = await c.res.clone().text();
    const size = Buffer.byteLength(body);
    if (size > 512_000) return;
    if (cache.size >= 128 || bytes + size > 4_000_000) { cache.clear(); bytes = 0; }
    const previous = cache.get(key);
    if (previous) bytes -= Buffer.byteLength(previous.body);
    cache.set(key, { body, until: Date.now() + 10_000 });
    bytes += size;
    c.header("Cache-Control", "public, max-age=10");
    c.header("Vary", "Cookie, Authorization");
  });
}
