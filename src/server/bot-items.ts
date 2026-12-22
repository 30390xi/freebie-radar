import { all, type SqlValue } from "./db.ts";
import { getPushSettings, parseAiMeta, passesPushFilters } from "./push.ts";
import { isBlocked, loadActiveBlockRules } from "./enrich/blocklist.ts";
import { getAiSettings } from "./enrich/ai-settings.ts";
import { dedupeByTitle, type DedupeEntry } from "./enrich/dedup.ts";
import type { FreshItem } from "./collectors/index.ts";

/**
 * 机器可读的条目投影：只给 bot 真正需要的字段。
 *
 * 这里**刻意不**返回 summary / tags / raw / status / starred / liked / read / ai 原对象
 * 等网页专用字段 —— 那既是无用带宽，也会把站点内部状态暴露给一个只读凭证。
 * 字段顺序即文档 docs/bot-integration.md 的字段表顺序。
 */
export type BotItem = {
  id: number;
  title: string;
  url: string;
  category: string | null;
  obtain: string | null;
  score: number;
  expires_at: string | null;
  image_url: string | null;
  codes: string[];
  ai_reason: string | null;
  source: string;
  published_at: string | null;
};

export type BotItemsQuery = {
  /** 本页最多几条，默认 20，上限 100 */
  limit?: number;
  /** 有效时间下限（ISO）；按 COALESCE(published_at, first_seen_at) 比较，增量拉取用 */
  since?: string;
  /** 游标：只返回 id 小于它的条目，按 id 倒序分页；与 since 可叠加 */
  after?: number;
};

export type BotItemsResult = {
  items: BotItem[];
  /** 下一页游标：锚定本页实际返回的最后一条 id（kept 为空时回退到本批扫描末位 id）；调用方按 has_more 判断是否还有更多 */
  next_cursor: number | null;
  has_more: boolean;
};

type BotItemRow = {
  id: number;
  source_id: string;
  title: string;
  summary: string | null;
  url: string;
  category: string | null;
  kind: string | null;
  score: number;
  codes: string;
  price: number | null;
  is_free: number;
  obtain: string | null;
  expires_at: string | null;
  published_at: string | null;
  first_seen_at: string;
  image_url: string | null;
  ai: string | null;
  canonical_id: number | null;
};

type Candidate = DedupeEntry & { row: BotItemRow; fresh: FreshItem };

const SELECT_COLUMNS =
  "id, source_id, title, summary, url, category, kind, score, codes, price, is_free, obtain, expires_at, published_at, first_seen_at, image_url, ai, canonical_id";

function parseCodes(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * 列出符合**站点推送口径**的条目。
 *
 * 筛选全部复用既有函数，不另起一套：
 * - `loadActiveBlockRules()` + `isBlocked()`：全局屏蔽词 / 正则；
 * - `passesPushFilters()`：时效 / 来源 / 语言 / 形态(kinds) / 分类 / 最高价格 / AI 验真 / 获取方式 / 多路由关键词；
 * - `dedupeByTitle()`：与推送同一个 `TitleDeduper`（同标题 / 同 canonical_id / 同 URL 只留一条）。
 *
 * 注意扫描粒度：SQL 先按时间/游标召回一批（最多 500 行），JS 过滤后再截到 limit。
 * 游标锚定本页实际返回的最后一条 id，截断时下一页从其后继续，被过滤掉的行不会卡住翻页；
 * kept 为空时回退到本批扫描到的最小 id，跳过空批继续推进。
 */
export function listBotItems(query: BotItemsQuery = {}): BotItemsResult {
  const limit = Math.min(Math.max(Math.floor(Number(query.limit) || 20), 1), 100);
  const scanLimit = Math.min(Math.max(limit * 4, 100), 500);
  const where = ["status = 'active'", "deleted_at IS NULL"];
  const params: SqlValue[] = [];

  if (Number.isFinite(query.after) && Number(query.after) > 0) {
    where.push("id < ?");
    params.push(Math.floor(Number(query.after)));
  }
  if (typeof query.since === "string" && query.since.trim()) {
    const ts = Date.parse(query.since);
    if (Number.isFinite(ts)) {
      where.push("COALESCE(published_at, first_seen_at) >= ?");
      params.push(new Date(ts).toISOString());
    }
  }
  params.push(scanLimit);

  const rows = all<BotItemRow>(
    `SELECT ${SELECT_COLUMNS} FROM items WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
    ...params,
  );
  if (!rows.length) return { items: [], next_cursor: null, has_more: false };

  const settings = getPushSettings();
  const rules = loadActiveBlockRules();
  // 事件级快照：整批候选共用一份 AI 设置，不每行读一次库
  const aiSettings = getAiSettings();

  const candidates: Candidate[] = [];
  for (const row of rows) {
    if (isBlocked(row, rules)) continue;
    const ai = parseAiMeta(row.ai);
    const fresh: FreshItem = {
      id: row.id,
      title: row.title,
      url: row.url,
      score: row.score,
      codes: parseCodes(row.codes),
      expiresAt: row.expires_at,
      publishedAt: row.published_at,
      price: row.price,
      isFree: row.is_free === 1,
      aiKeep: ai.aiKeep,
      aiReason: ai.aiReason,
      kind: row.kind,
      category: row.category,
      obtain: row.obtain,
      summary: row.summary,
      canonicalId: row.canonical_id,
    };
    if (!passesPushFilters({ ...fresh, sourceId: row.source_id }, settings, aiSettings)) continue;
    candidates.push({
      row,
      fresh,
      title: row.title,
      canonicalId: row.canonical_id ?? null,
      category: row.category ?? null,
      publishedAt: row.published_at ?? row.first_seen_at,
    });
  }

  const deduped = dedupeByTitle(candidates, []);
  const kept = deduped.slice(0, limit);
  const items: BotItem[] = kept.map(({ row, fresh }) => ({
    id: row.id,
    title: row.title,
    url: row.url,
    category: row.category,
    obtain: row.obtain,
    score: row.score,
    expires_at: row.expires_at,
    image_url: row.image_url,
    codes: fresh.codes,
    ai_reason: fresh.aiReason ?? null,
    source: row.source_id,
    published_at: row.published_at,
  }));
  // 游标锚定本页**实际返回**的最后一条 id：被过滤/去重掉的行不会越过未返回的候选，
  // 截断（kept > limit）时下一页从最后返回项之后继续，不丢条目；kept 为空时回退到
  // 本批扫描到的最小 id，跳过这个空批继续推进，不会卡在同一批上死循环。
  const nextCursor = kept.length > 0 ? kept[kept.length - 1]!.row.id : rows[rows.length - 1]!.id;
  return {
    items,
    next_cursor: nextCursor,
    has_more: deduped.length > limit || rows.length === scanLimit,
  };
}
