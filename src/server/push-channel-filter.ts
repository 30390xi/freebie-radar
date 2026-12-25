import { applyChannelQuery } from "../shared/channel-query.ts";
import type { ChannelConfig } from "../shared/channels.ts";

/** 个人/全站推送的频道过滤项：`channel` 是首页频道 key，`categories` 为空表示该频道全部栏目。 */
export type PushChannelFilter = { channel: string; categories: string[] };

export type ChannelFilterItem = {
  kind?: string | null;
  category?: string | null;
  obtain?: string | null;
  aiKeep?: boolean | null;
  expiresAt?: string | null;
  publishedAt?: string | null;
  firstSeenAt?: string | null;
};

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * 把 `buildItemsQuery` 里与频道默认查询有关的 WHERE 逐条翻译成内存判定。
 *
 * 只覆盖 `channelQueryDefaults` / `applyChannelQuery` 会产生的键
 * （category / excludeCategory / kind / aiOnly / hideRejected / unexpired / maxAgeDays / obtain），
 * 其余键不会出现在频道默认值里。比较方式与 SQL 逐字一致：
 *  - 正向 category / kind / obtain 用 `= ?` / `IN (...)`，NULL 不匹配；
 *  - excludeCategory 用 `COALESCE(category,'other') NOT IN (...)`；
 *  - aiOnly 用 `ai_keep = 1`，hideRejected 用 `ai_keep IS NOT 0`；
 *  - unexpired 的保鲜期与截止时间都是 ISO 文本比较。
 */
export function matchesChannelQuery(
  item: ChannelFilterItem,
  q: Record<string, string | undefined>,
  nowMs = Date.now(),
): boolean {
  if (q.status && q.status !== "active") return false;

  if (q.category) {
    const cats = splitList(q.category);
    if (cats.length && !(item.category && cats.includes(item.category))) return false;
  }
  if (q.excludeCategory) {
    const cats = splitList(q.excludeCategory);
    if (cats.length && cats.includes(item.category ?? "other")) return false;
  }
  if (q.kind) {
    const kinds = splitList(q.kind);
    if (kinds.length && !(item.kind && kinds.includes(item.kind))) return false;
  }
  if (q.aiOnly === "1" && item.aiKeep !== true) return false;
  if (q.hideRejected === "1" && item.aiKeep === false) return false;
  if (q.unexpired === "1") {
    if (q.maxAgeDays !== "all") {
      const maxAgeDays = Math.min(Math.max(Number(q.maxAgeDays ?? 14), 1), 365);
      const cutoff = new Date(nowMs - maxAgeDays * 86_400_000).toISOString();
      const seenAt = item.publishedAt ?? item.firstSeenAt ?? null;
      if (seenAt === null || seenAt < cutoff) return false;
    }
    if (item.expiresAt != null && !(item.expiresAt > new Date(nowMs).toISOString())) return false;
  }
  if (q.obtain) {
    const modes = splitList(q.obtain);
    if (modes.length && !(item.obtain && modes.includes(item.obtain))) return false;
  }
  return true;
}

/**
 * 频道过滤匹配：空/未定义 = 不限制（老配置行为不变）。
 *
 * 非空时逐项按首页频道的 `applyChannelQuery({ preset })` 口径判定，多个频道取「或」；
 * 不在运行时频道表里的项被忽略，全部项失效时 fail-closed 返回 false（绝不退化成不限全推）。
 */
export function matchesPushChannelFilters(
  item: ChannelFilterItem,
  channelFilters: readonly PushChannelFilter[] | undefined | null,
  channels: ChannelConfig[],
  nowMs = Date.now(),
): boolean {
  if (!channelFilters || channelFilters.length === 0) return true;
  for (const filter of channelFilters) {
    const channel = channels.find((ch) => ch.key === filter.channel);
    if (!channel) continue;
    const q = applyChannelQuery({ preset: channel.key }, channels);
    if (!matchesChannelQuery(item, q, nowMs)) continue;
    if (filter.categories.length > 0 && !(item.category && filter.categories.includes(item.category))) continue;
    return true;
  }
  return false;
}
