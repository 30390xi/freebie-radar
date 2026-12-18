import type { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { getCookie } from "hono/cookie";
import { get, all } from "./db.ts";
import { getAccessControl } from "./access.ts";
import { resolveIdentity, SESSION_COOKIE } from "./auth.ts";

/**
 * App 长连接推送（自建 WebSocket，不接第三方通道）。
 *
 * 为什么是这条路：服务端已有的个人推送（`user-push.ts`）能投递到 Telegram / Webhook，
 * 但 App 想「点通知直接进条目」必须自己持有连接。这里只做**投递成功之后的广播**，
 * 发不发、发给谁仍由既有推送引擎决定；本模块不参与筛选、频控与静默时段。
 *
 * 连接表只在进程内存里：进程重启后客户端按退避重连，不需要落库（也不会有跨进程共享，
 * 多副本部署时每个副本只广播自己持有的连接——本轮是单进程部署，故不做 Redis 之类的外部总线）。
 */

export const PUSH_WS_PATH = "/api/push/ws";

/** 客户端能收到的最小条目字段；与 App 的 push_socket.dart 对齐。 */
export type PushItemPayload = {
  id: number;
  title: string;
  url: string | null;
  category: string | null;
  obtain: string | null;
  score: number | null;
  expires_at: string | null;
  image_url: string | null;
};

export type PushWsMessage =
  | { type: "hello"; userId: number }
  | { type: "ping" }
  | { type: "item"; item: PushItemPayload; at: string }
  /**
   * 纯提示条（不是条目，点不开）。目前只有「测试消息」用它：
   * 旧版本 App 的 message switch 没有 default 分支，收到未知 type 会静默忽略，不会崩。
   */
  | { type: "notice"; text: string; at: string };

type SocketLike = {
  send: (data: string) => void;
  close: () => void;
};

type Connection = {
  userId: number;
  /** 建立连接时用的会话 id：心跳里定期复核它是否还有效 */
  sessionId: string;
  socket: SocketLike;
  lastSeenAt: number;
  /** 已经发过多少次心跳，用来决定哪一拍复核会话 */
  pings: number;
};

const connections = new Map<number, Set<Connection>>();

/** 心跳与空闲阈值；测试通过 setPushWsTimings 注入毫秒级值。 */
let pingIntervalMs = 30_000;
let idleTimeoutMs = 90_000;
/** 每 N 次心跳复核一次会话（默认 10 拍 ≈ 5 分钟）；测试注入 1 让下一拍就复核。 */
let sessionCheckPings = 10;
/** 每个用户最多同时持有几条连接，超了踢最旧的那条。 */
const MAX_CONNECTIONS_PER_USER = 8;
/** 全站 WebSocket 总连接上限：防止公开站批量账号长连接打满 256MB 容器内存/FD。 */
const DEFAULT_MAX_TOTAL_CONNECTIONS = 1000;
let maxTotalConnections = DEFAULT_MAX_TOTAL_CONNECTIONS;
let heartbeat: ReturnType<typeof setInterval> | null = null;

function totalPushConnections(): number {
  let total = 0;
  for (const set of connections.values()) total += set.size;
  return total;
}

/* ------------------------------------------------------------------ *
 * 连接表
 * ------------------------------------------------------------------ */

function ensureHeartbeat(): void {
  if (heartbeat || connections.size === 0) return;
  heartbeat = setInterval(() => heartbeatTick(Date.now()), pingIntervalMs);
  // 心跳不该单独把进程吊住（测试与 CLI 场景尤其明显）
  heartbeat.unref?.();
}

function stopHeartbeatIfIdle(): void {
  if (connections.size > 0 || !heartbeat) return;
  clearInterval(heartbeat);
  heartbeat = null;
}

function detach(connection: Connection, close: boolean): void {
  const set = connections.get(connection.userId);
  if (!set) return;
  set.delete(connection);
  if (set.size === 0) connections.delete(connection.userId);
  if (close) {
    try {
      connection.socket.close();
    } catch {
      /* 已经关了：清理动作本身不该再抛 */
    }
  }
  stopHeartbeatIfIdle();
}

/** 供 HTTP 升级成功后登记；返回的连接对象由 close/error 回调负责摘除。 */
export function registerPushConnection(userId: number, socket: SocketLike, sessionId: string): Connection {
  const connection: Connection = { userId, sessionId, socket, lastSeenAt: Date.now(), pings: 0 };
  const set = connections.get(userId) ?? new Set<Connection>();
  set.add(connection);
  connections.set(userId, set);
  // 同一账号最多留 8 条：Set 按插入顺序迭代，第一个就是最旧的
  while (set.size > MAX_CONNECTIONS_PER_USER) {
    const oldest = set.values().next().value;
    if (!oldest) break;
    detach(oldest, true);
  }
  ensureHeartbeat();
  return connection;
}

/** 任何客户端消息（含 pong）都算存活信号。 */
export function touchPushConnection(connection: Connection): void {
  connection.lastSeenAt = Date.now();
}

export function unregisterPushConnection(connection: Connection): void {
  detach(connection, false);
}

/** 账号停用时立即踢断该用户的全部 WebSocket 连接，不等心跳周期。 */
export function disconnectPushUser(userId: number): number {
  const set = connections.get(userId);
  if (!set || set.size === 0) return 0;
  let closed = 0;
  for (const connection of [...set]) {
    detach(connection, true);
    closed += 1;
  }
  return closed;
}

/** 登出单一会话时立即踢断绑定该 sessionId 的 WebSocket 连接，不影响同账号其他设备。 */
export function disconnectPushSession(sessionId: string): number {
  if (!sessionId) return 0;
  let closed = 0;
  for (const set of [...connections.values()]) {
    for (const connection of [...set]) {
      if (connection.sessionId === sessionId) {
        detach(connection, true);
        closed += 1;
      }
    }
  }
  return closed;
}

/** 会话是否还能代表这个用户：会话行还在、未过期、用户没被停用、站点没暂停个人端。 */
function sessionStillValid(sessionId: string, userId: number): boolean {
  if (!sessionId) return false;
  const row = get<{ disabled: number; expires_at: string }>(
    `SELECT u.disabled, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.user_id = ?`,
    sessionId,
    userId,
  );
  if (!row) return false;
  if (row.disabled === 1) return false;
  if (row.expires_at <= new Date().toISOString()) return false;
  const access = getAccessControl();
  return !(!access.loginEnabled && access.suspendUserSessionsOnClose);
}

/** 心跳里实际调用的复核函数；测试可替换它来模拟读库失败。 */
let sessionValidator: (sessionId: string, userId: number) => boolean = sessionStillValid;

/** 只给测试用：注入会话复核实现（null 恢复真实的读库实现）。 */
export function setPushWsSessionValidatorForTests(fn: ((sessionId: string, userId: number) => boolean) | null): void {
  sessionValidator = fn ?? sessionStillValid;
}

function heartbeatTick(now: number): void {
  for (const set of [...connections.values()]) {
    for (const connection of [...set]) {
      if (now - connection.lastSeenAt > idleTimeoutMs) {
        detach(connection, true);
        continue;
      }
      connection.pings += 1;
      // 会话可能在这个进程之外被销毁（退出登录 / 管理员停用 / 站点关闭登录）：
      // 每隔几拍复核一次，失效就主动断开，而不是等到客户端下次重连才 401。
      if (sessionCheckPings > 0 && connection.pings % sessionCheckPings === 0) {
        try {
          if (!sessionValidator(connection.sessionId, connection.userId)) {
            detach(connection, true);
            continue;
          }
        } catch (err) {
          // 读库失败（SQLITE_BUSY / 库损坏）时跳过本轮复核、保留连接：
          // 这里绝不能断开，否则一次读库抖动会让所有客户端同时重连，把故障放大。
          console.warn("[push-ws] 会话复核失败，本轮跳过:", err instanceof Error ? err.message : err);
        }
      }
      try {
        connection.socket.send(JSON.stringify({ type: "ping" } satisfies PushWsMessage));
      } catch {
        // 单条连接发不出去就摘掉，不影响同一用户的其他连接
        detach(connection, true);
      }
    }
  }
}

/** 在线用户 id（全局群推只发给其中没有个人推送配置的那部分）。 */
export function onlineUserIds(): number[] {
  return [...connections.keys()];
}

/** 测试与排障用：当前某个用户（不传则全部）的连接数。 */
export function pushSocketConnectionCount(userId?: number): number {
  if (userId === undefined) {
    let total = 0;
    for (const set of connections.values()) total += set.size;
    return total;
  }
  return connections.get(userId)?.size ?? 0;
}

/* ------------------------------------------------------------------ *
 * 广播
 * ------------------------------------------------------------------ */

export function broadcastToUser(userId: number, message: PushWsMessage): number {
  const set = connections.get(userId);
  if (!set || set.size === 0) return 0;
  let text: string;
  try {
    text = JSON.stringify(message);
  } catch {
    return 0;
  }
  let delivered = 0;
  for (const connection of [...set]) {
    try {
      connection.socket.send(text);
      delivered += 1;
    } catch {
      // 一条断掉的连接不能拖累其他连接，也不能让调用方（推送标记）看到异常
      detach(connection, true);
    }
  }
  return delivered;
}

/* ------------------------------------------------------------------ *
 * 去重：同一个 item 对同一个用户最多广播一次
 * ------------------------------------------------------------------ */

/** 内存去重窗口：1 小时或最近 100 条，先到先得（个人规则与全站规则撞同一条时以先到的为准）。 */
const RECENT_TTL_MS = 60 * 60_000;
const RECENT_MAX = 100;
const MAX_RECENT_USERS = 2000;
const recent = new Map<number, Map<number, number>>();

function alreadyBroadcast(userId: number, itemId: number, now: number): boolean {
  const seen = recent.get(userId);
  if (!seen) return false;
  const at = seen.get(itemId);
  if (at === undefined) return false;
  if (now - at > RECENT_TTL_MS) {
    seen.delete(itemId);
    return false;
  }
  // 刷新时间戳：高活跃用户保持「最近 100 条」是最近发生的那批
  return true;
}

function rememberBroadcast(userId: number, itemId: number, now: number): void {
  let seen = recent.get(userId);
  if (seen) {
    // 活跃用户挪到队尾：淘汰按 LRU 丢最久没广播过的用户，不丢还在活跃的去重状态
    recent.delete(userId);
  } else {
    seen = new Map<number, number>();
  }
  seen.set(itemId, now);
  recent.set(userId, seen);
  for (const [id, at] of seen) {
    if (now - at > RECENT_TTL_MS) seen.delete(id);
  }
  while (seen.size > RECENT_MAX) {
    const oldest = seen.keys().next();
    if (oldest.done) break;
    seen.delete(oldest.value);
  }
  while (recent.size > MAX_RECENT_USERS) {
    const oldestUser = recent.keys().next();
    if (oldestUser.done) break;
    recent.delete(oldestUser.value);
  }
}

/* ------------------------------------------------------------------ *
 * 有个人推送配置的用户（全局群推要跳过他们）
 * ------------------------------------------------------------------ */

/**
 * 全局群推发送成功时，广播对象是「在线 + 没有 enabled 个人配置」的用户。
 * 每次广播都 `SELECT` 一遍会把高频推送变成扫表；这里缓存一小段时间，
 * 个人配置保存时（`saveUserPushConfig`）再主动失效，避免刚打开个人推送还收到群推。
 */
const CONFIGURED_TTL_MS = 60_000;
let configuredCache: { ids: Set<number> | null; at: number } | null = null;

/**
 * 返回 null 表示「查不出来」：调用方整批跳过，绝不能当成「谁都没有个人配置」
 * 而把群推刷给所有在线用户。
 */
function usersWithEnabledPersonalPush(now: number): Set<number> | null {
  if (configuredCache && now - configuredCache.at < CONFIGURED_TTL_MS) return configuredCache.ids;
  let ids: Set<number> | null;
  try {
    ids = new Set(all<{ user_id: number }>("SELECT user_id FROM user_push_configs WHERE enabled = 1").map((row) => row.user_id));
  } catch {
    ids = null;
  }
  configuredCache = { ids, at: now };
  return ids;
}

export function invalidatePersonalPushUserCache(): void {
  configuredCache = null;
}

/* ------------------------------------------------------------------ *
 * 条目 → 推送载荷
 * ------------------------------------------------------------------ */

export type PushItemLike = {
  id: number;
  title: string;
  url?: string | null;
  category?: string | null;
  obtain?: string | null;
  score?: number | null;
  expiresAt?: string | null;
  expires_at?: string | null;
  imageUrl?: string | null;
};

function lookupImageUrl(itemId: number): string | null {
  try {
    return get<{ image_url: string | null }>("SELECT image_url FROM items WHERE id = ?", itemId)?.image_url ?? null;
  } catch {
    return null;
  }
}

export function toPushItemPayload(item: PushItemLike): PushItemPayload {
  return {
    id: item.id,
    title: item.title,
    url: item.url ?? null,
    category: item.category ?? null,
    obtain: item.obtain ?? null,
    score: item.score ?? null,
    expires_at: item.expiresAt ?? item.expires_at ?? null,
    image_url: item.imageUrl ?? lookupImageUrl(item.id),
  };
}

/* ------------------------------------------------------------------ *
 * 投递成功后的广播入口（内部吞掉所有异常：广播不能把推送标记成失败）
 * ------------------------------------------------------------------ */

/**
 * 给某个用户的在线连接推一条提示条帧，返回成功送达的连接数。
 *
 * 与 item 帧分开：提示条没有 item 载荷，客户端点不开也不该进列表。
 * 调用方（`POST /api/me/push/test`）用返回值判断「通道通不通」，
 * 0 表示当前没有连接可投 —— 路由层据此回 ok:false，不在这里抛错。
 */
export function broadcastNoticeToUser(userId: number, text: string, at = new Date()): number {
  try {
    return broadcastToUser(userId, { type: "notice", text, at: at.toISOString() });
  } catch (err) {
    console.warn("[push-ws] App 提示帧广播失败:", err instanceof Error ? err.message : err);
    return 0;
  }
}

/** 个人推送投递成功 → 该用户所有在线连接。 */
export function broadcastPersonalPush(userId: number, item: PushItemPayload): number {
  try {
    const now = Date.now();
    if (alreadyBroadcast(userId, item.id, now)) return 0;
    const delivered = broadcastToUser(userId, { type: "item", item, at: new Date(now).toISOString() });
    if (delivered > 0) rememberBroadcast(userId, item.id, now);
    return delivered;
  } catch (err) {
    console.warn("[push-ws] 个人推送广播失败:", err instanceof Error ? err.message : err);
    return 0;
  }
}

/**
 * 全站推送投递成功 → 在线且没有 enabled 个人配置的用户。
 * 有个人规则的用户只走 `broadcastPersonalPush`，同一条不会收两遍（另有按用户去重兜底）。
 */
export function broadcastGlobalPush(items: readonly PushItemPayload[]): number {
  try {
    const now = Date.now();
    const configured = usersWithEnabledPersonalPush(now);
    // 查不出「谁有个人配置」时整批跳过：宁可少推一次，也不能把群推刷给所有在线用户
    if (!configured) return 0;
    let delivered = 0;
    for (const item of items) {
      for (const [userId, set] of connections) {
        if (configured.has(userId) || set.size === 0) continue;
        if (alreadyBroadcast(userId, item.id, now)) continue;
        const count = broadcastToUser(userId, { type: "item", item, at: new Date(now).toISOString() });
        if (count > 0) {
          rememberBroadcast(userId, item.id, now);
          delivered += count;
        }
      }
    }
    return delivered;
  } catch (err) {
    console.warn("[push-ws] 全站推送广播失败:", err instanceof Error ? err.message : err);
    return 0;
  }
}

/* ------------------------------------------------------------------ *
 * 路由
 * ------------------------------------------------------------------ */
/**
 * 挂载 GET /api/push/ws。
 *
 * 鉴权复用 `radar_session` Cookie（与其它接口同一个 `resolveIdentity`）：
 *   - 无会话 / 会话失效 → 升级前就回 401（连接不会建立）；
 *   - 关闭登录且勾了「暂停个人端」→ 403（与 /api/me/* 同一语义）；
 *   - 登录墙（LOGIN_REQUIRED=1）下未登录访客本来就没有会话，同样落在 401。
 *
 * 注意 @hono/node-ws 在「非 2xx / 没有进入 upgradeWebSocket」时只回状态行
 * （Content-Length: 0），所以 401 没有 JSON 体；客户端按状态码判断即可。
 */
export function registerPushWebSocket(app: Hono, upgradeWebSocket: UpgradeWebSocket): void {
  // 换连接时不走 /api/* 的通用鉴权闸门（那条会要求管理凭据），这里自己做同一套身份判定
  app.get(
    PUSH_WS_PATH,
    async (c, next) => {
      const identity = resolveIdentity(c);
      if (!identity.user) return c.json({ error: "login_required", needLogin: true }, 401);
      if (identity.personalSuspended) return c.json({ error: "站点已暂停个人功能" }, 403);
      const userCount = connections.get(identity.user.id)?.size ?? 0;
      if (totalPushConnections() >= maxTotalConnections && userCount < MAX_CONNECTIONS_PER_USER) {
        return c.json({ error: "推送连接数已达上限，请稍后重试" }, 503);
      }
      // 身份只在中间件与建连回调里各判定一次；这里不往 Context 塞缓存，
      // 因为 upgradeWebSocket 的建连回调可能在响应返回之后才执行。
      await next();
    },
    upgradeWebSocket((c) => {
      const identity = resolveIdentity(c);
      const userId = identity.user?.id;
      // 中间件已经挡过一次；这里再判一次是因为 upgradeWebSocket 的上下文与普通请求
      // 不是同一份对象，宁可多查一次库也不能给匿名连接发数据。
      if (!userId) return {};
      // 会话 id 留给心跳复核：客户端只带 Cookie 握手一次，之后每次心跳都用它回查会话是否还有效
      const sessionId = getCookie(c, SESSION_COOKIE) ?? "";
      let connection: Connection | null = null;
      return {
        onOpen(_event, ws) {
          connection = registerPushConnection(userId, {
            send: (data) => ws.send(data),
            close: () => ws.close(1000, "closed"),
          }, sessionId);
          ws.send(JSON.stringify({ type: "hello", userId } satisfies PushWsMessage));
        },
        onMessage(_event, _ws) {
          if (connection) touchPushConnection(connection);
        },
        onClose() {
          if (connection) unregisterPushConnection(connection);
          connection = null;
        },
        onError() {
          if (connection) unregisterPushConnection(connection);
          connection = null;
        },
      };
    }),
  );
}

/* ------------------------------------------------------------------ *
 * 测试辅助
 * ------------------------------------------------------------------ */
/** 只给测试用：把心跳与会话复核阈值压到毫秒级 / 每拍一次。 */
export function setPushWsTimings(timings: { pingIntervalMs?: number; idleTimeoutMs?: number; sessionCheckPings?: number }): void {
  if (timings.pingIntervalMs !== undefined) pingIntervalMs = timings.pingIntervalMs;
  if (timings.idleTimeoutMs !== undefined) idleTimeoutMs = timings.idleTimeoutMs;
  if (timings.sessionCheckPings !== undefined) sessionCheckPings = timings.sessionCheckPings;
  if (heartbeat) {
    clearInterval(heartbeat);
    heartbeat = null;
    ensureHeartbeat();
  }
}

/** 只给测试用：覆盖全站 WebSocket 总连接上限。 */
export function setPushWsMaxTotalForTests(limit: number): void {
  maxTotalConnections = limit;
}

/** 只给测试用：断开所有连接、清空去重与配置缓存，恢复默认阈值。 */
export function resetPushWsForTests(): void {
  for (const set of [...connections.values()]) {
    for (const connection of [...set]) detach(connection, true);
  }
  connections.clear();
  recent.clear();
  configuredCache = null;
  maxTotalConnections = DEFAULT_MAX_TOTAL_CONNECTIONS;
  pingIntervalMs = 30_000;
  idleTimeoutMs = 90_000;
  sessionCheckPings = 10;
  sessionValidator = sessionStillValid;
  if (heartbeat) {
    clearInterval(heartbeat);
    heartbeat = null;
  }
}
