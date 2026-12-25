import { all, get, run, tx } from "./db.ts";

const DATAFIX_SETTING_KEY = "datafix_time_v1";
const FUTURE_TOLERANCE_MS = 15 * 60_000;
const TZ_OFFSET_MS = 8 * 3600_000;
/** 非标准空格格式：`2026-12-24 11:06:26`（gamerpower 原值，UTC）。 */
const SPACE_ISO_GLOB = "????-??-?? ??:??:??";
const SPACE_ISO_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export type TimeDatafixSummary = {
  /** published_at 比 first_seen_at 快 8h 且减 8h 后合理，恢复真实发布时间的行数 */
  shiftedTz: number;
  /** 减 8h 后仍不合理，封顶到 first_seen_at 的行数 */
  clampedToFirstSeen: number;
  /** 空格分隔非标准 ISO 规范化为 `...Z` 的行数 */
  normalizedIso: number;
};

function normalizeSpaceIso(value: string): string {
  return `${value.slice(0, 10)}T${value.slice(11, 19)}.000Z`;
}

/**
 * 存量时间修正（幂等，无 schema 迁移、不改 user_version）：
 *  a) `YYYY-MM-DD HH:MM:SS` 非标准格式规范为标准 UTC ISO；
 *  b) published_at 比 first_seen_at 晚超 15min 的行（时区错位 8h 或上游刷新老帖 pubDate）：
 *     先尝试减 8h，合理则采纳；否则封顶到 first_seen_at。
 * 明确预告源（Epic 即将免费）的未来开卖时间保持原样。
 */
export function runTimeAccuracyDatafix(): TimeDatafixSummary {
  const done = get<{ value: string }>("SELECT value FROM settings WHERE key = ?", DATAFIX_SETTING_KEY);
  if (done) return { shiftedTz: 0, clampedToFirstSeen: 0, normalizedIso: 0 };

  const summary = tx<TimeDatafixSummary>(() => {
    const result: TimeDatafixSummary = { shiftedTz: 0, clampedToFirstSeen: 0, normalizedIso: 0 };

    const spaceRows = all<{ id: number; published_at: string | null; expires_at: string | null }>(
      "SELECT id, published_at, expires_at FROM items WHERE published_at GLOB ? OR expires_at GLOB ?",
      SPACE_ISO_GLOB,
      SPACE_ISO_GLOB,
    );
    for (const row of spaceRows) {
      const pub = row.published_at && SPACE_ISO_RE.test(row.published_at) ? normalizeSpaceIso(row.published_at) : row.published_at;
      const exp = row.expires_at && SPACE_ISO_RE.test(row.expires_at) ? normalizeSpaceIso(row.expires_at) : row.expires_at;
      if (pub !== row.published_at || exp !== row.expires_at) {
        run("UPDATE items SET published_at = ?, expires_at = ? WHERE id = ?", pub, exp, row.id);
        result.normalizedIso += 1;
      }
    }

    const candidates = all<{
      id: number;
      published_at: string;
      first_seen_at: string;
    }>(
      `SELECT id, published_at, first_seen_at
         FROM items
        WHERE published_at IS NOT NULL AND first_seen_at IS NOT NULL
          AND NOT (source_id = 'epic-free' AND (title LIKE '%即将免费%' OR title LIKE '%预告%'))
          AND julianday(published_at) > julianday(first_seen_at) + ?`,
      FUTURE_TOLERANCE_MS / 86_400_000,
    );
    for (const row of candidates) {
      const pubMs = Date.parse(row.published_at);
      const firstSeenMs = Date.parse(row.first_seen_at);
      if (Number.isNaN(pubMs) || Number.isNaN(firstSeenMs)) continue;
      const shifted = pubMs - TZ_OFFSET_MS;
      if (shifted <= firstSeenMs + FUTURE_TOLERANCE_MS) {
        run("UPDATE items SET published_at = ? WHERE id = ?", new Date(shifted).toISOString(), row.id);
        result.shiftedTz += 1;
      } else {
        run("UPDATE items SET published_at = ? WHERE id = ?", row.first_seen_at, row.id);
        result.clampedToFirstSeen += 1;
      }
    }

    run(
      "INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING",
      DATAFIX_SETTING_KEY,
      JSON.stringify(result),
      new Date().toISOString(),
    );
    return result;
  });

  console.info(
    `[datafix] 时间修正完成：时区偏移 ${summary.shiftedTz} 条，封顶到首次发现 ${summary.clampedToFirstSeen} 条，ISO 规范化 ${summary.normalizedIso} 条`,
  );
  return summary;
}
