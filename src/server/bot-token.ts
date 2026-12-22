import type { Context } from "hono";
import { maskBotToken, randomToken, sha256Hex, timingSafeEqualStr } from "./crypto.ts";
import { all, get, run } from "./db.ts";

/**
 * 个人 Bot 专用接入凭证。
 *
 * 它是一套**独立身份**：不认登录会话 Cookie、不认 ADMIN_TOKEN、不认 INGEST_TOKEN、
 * 也不认用户的 RSS token。由管理员在管理区生成，明文只在创建 / 轮换时返回一次，
 * 库里只存 sha256 摘要（与 app 交接码同款，库被读走也换不出凭证）。
 *
 * 用途：没有公网 IP 的个人 bot 无法被 Webhook 主动推到，只能自己出站拉取；
 * 它拿这枚 token 调 /api/bot/items，筛选口径与站点推送完全一致（见 bot-items.ts）。
 */
export const BOT_TOKEN_PREFIX = "frbot_";

export type BotTokenRow = {
  id: number;
  name: string;
  token_hash: string;
  token_mask: string;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};

/** 管理接口回执：永远不含摘要或明文，只给可安全展示的掩码。 */
export type BotTokenView = {
  id: number;
  name: string;
  tokenMask: string;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  revoked: boolean;
};

/** 通过鉴权后的 bot 身份；bot 不绑定登录用户，只携带自己的凭证 id 与备注名。 */
export type BotIdentity = { id: number; name: string };

function toView(row: BotTokenRow): BotTokenView {
  return {
    id: row.id,
    name: row.name,
    tokenMask: row.token_mask,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
    revoked: row.revoked_at !== null,
  };
}

function newToken(): string {
  return BOT_TOKEN_PREFIX + randomToken(32);
}

export function listBotTokens(): BotTokenView[] {
  return all<BotTokenRow>(
    "SELECT id, name, token_hash, token_mask, created_at, revoked_at, last_used_at FROM bot_tokens ORDER BY id DESC",
  ).map(toView);
}

export function createBotToken(name = ""): { token: string; view: BotTokenView } {
  const token = newToken();
  const cleanName = name.trim().slice(0, 40);
  const now = new Date().toISOString();
  const res = run(
    "INSERT INTO bot_tokens (name, token_hash, token_mask, created_at) VALUES (?, ?, ?, ?)",
    cleanName,
    sha256Hex(token),
    maskBotToken(token),
    now,
  );
  const row = get<BotTokenRow>("SELECT * FROM bot_tokens WHERE id = ?", Number(res.lastInsertRowid))!;
  return { token, view: toView(row) };
}

/** 撤销：撤销后旧 token 立刻失效；重复撤销返回 false（幂等回执）。 */
export function revokeBotToken(id: number): boolean {
  const res = run(
    "UPDATE bot_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    new Date().toISOString(),
    id,
  );
  return Number(res.changes) === 1;
}

/**
 * 轮换：生成新 token 替换摘要，旧 token 当场失效；已撤销的凭证不再轮换（应重新创建）。
 * 明文同样只返回这一次。轮换不换 id，便于管理端追踪同一枚 bot 的审计轨迹。
 */
export function rotateBotToken(id: number): { token: string; view: BotTokenView } | null {
  const row = get<BotTokenRow>("SELECT * FROM bot_tokens WHERE id = ?", id);
  if (!row || row.revoked_at) return null;
  const token = newToken();
  run(
    "UPDATE bot_tokens SET token_hash = ?, token_mask = ?, last_used_at = NULL WHERE id = ?",
    sha256Hex(token),
    maskBotToken(token),
    id,
  );
  const fresh = get<BotTokenRow>("SELECT * FROM bot_tokens WHERE id = ?", id)!;
  return { token, view: toView(fresh) };
}

/**
 * 校验一枚 bot token。找不到、已撤销、形状不对一律返回 null。
 * 摘要查询走唯一索引；比对仍用定长摘要比较，避免长度泄漏与提前返回。
 */
export function resolveBotToken(token: string): BotIdentity | null {
  const value = token.trim();
  if (!value.startsWith(BOT_TOKEN_PREFIX) || value.length < BOT_TOKEN_PREFIX.length + 16) return null;
  const hash = sha256Hex(value);
  const row = get<BotTokenRow>(
    "SELECT id, name, token_hash, revoked_at FROM bot_tokens WHERE token_hash = ?",
    hash,
  );
  if (!row || row.revoked_at) return null;
  if (!timingSafeEqualStr(row.token_hash, hash)) return null;
  run("UPDATE bot_tokens SET last_used_at = ? WHERE id = ?", new Date().toISOString(), row.id);
  return { id: row.id, name: row.name };
}

/** 只从 Authorization: Bearer 取凭证；不认 Cookie 与查询串，避免浏览器/代理把会话顺带带上。 */
export function botTokenFromRequest(c: Context): string | null {
  const auth = c.req.header("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  return token || null;
}

export function authenticateBot(c: Context): BotIdentity | null {
  const token = botTokenFromRequest(c);
  if (!token) return null;
  return resolveBotToken(token);
}
