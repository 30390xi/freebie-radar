import { t } from "../../lib/i18n.ts";
import { CATEGORY_LABEL, KIND_LABEL, KIND_ORDER, categoryOptionGroups } from "../../lib/sources.ts";
import { DEFAULT_FIXED_CATEGORIES } from "../../../../shared/source-classification.ts";
import type { Source } from "../../types.ts";

export const INTERVAL_OPTIONS = [
  { label: t("60 秒"), sec: 60 },
  { label: t("90 秒"), sec: 90 },
  { label: t("2 分钟"), sec: 120 },
  { label: t("5 分钟"), sec: 300 },
  { label: t("15 分钟"), sec: 900 },
  { label: t("30 分钟"), sec: 1800 },
  { label: t("1 小时"), sec: 3600 },
  { label: t("6 小时"), sec: 21600 },
];

export const KIND_HINT_OPTIONS = [
  { value: "", label: t("用途：自动识别") },
  ...KIND_ORDER.map((key) => ({ value: key, label: t("用途：{v}", { v: t(KIND_LABEL[key] ?? key) }) })),
];

export const CATEGORY_HINT_GROUPS = categoryOptionGroups();

export function categoryHintLabel(value: string): string {
  return value ? t(CATEGORY_LABEL[value as keyof typeof CATEGORY_LABEL] ?? value) : t("自动识别");
}

export function sourceHints(source: Source): { category: string; kind: string } {
  const cfg = source.config ?? {};
  const feeds = Array.isArray(cfg.feeds) ? (cfg.feeds as Array<Record<string, unknown>>) : [];
  const channels = Array.isArray(cfg.channels) ? (cfg.channels as unknown[]) : [];
  const pick = (key: "categoryHint" | "kindHint"): string => {
    const values = [
      cfg[key],
      ...feeds.map((f) => f?.[key]),
      ...channels.map((c) => (c && typeof c === "object" ? (c as Record<string, unknown>)[key] : undefined)),
    ]
      .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
      .map((v) => v.trim());
    const unique = [...new Set(values)];
    if (!unique.length) return "";
    const labelOf = (v: string) => (key === "categoryHint" ? categoryHintLabel(v) : t(KIND_LABEL[v] ?? v));
    if (unique.length === 1) return labelOf(unique[0]!);
    return `${labelOf(unique[0]!)} +${unique.length - 1}`;
  };
  const fixed = typeof cfg.fixedCategory === "string" ? cfg.fixedCategory : DEFAULT_FIXED_CATEGORIES[source.id];
  return { category: fixed ? t("固定 · {v}", { v: categoryHintLabel(fixed) }) : pick("categoryHint"), kind: pick("kindHint") };
}

export type CookieSiteKey = "zhihu" | "xhs" | "xiaoheihe" | "nga" | "weibo";

export type CookieStatus = {
  runnerUrl: string;
  xhsProxy: string;
  sites: Record<
    CookieSiteKey,
    {
      site: CookieSiteKey;
      configured: boolean;
      count: number;
      keyNames: string[];
      hasAuthHint: boolean;
      updatedAt: string | null;
    }
  >;
};

export function siteKeyOf(id: string): CookieSiteKey {
  if (id.startsWith("zhihu")) return "zhihu";
  if (id.startsWith("xhs")) return "xhs";
  if (id.startsWith("nga")) return "nga";
  if (id.startsWith("weibo")) return "weibo";
  return "xiaoheihe";
}

export function sourceHealthLight(s: Source): { color: string; label: string } {
  if (!s.enabled) return { color: "bg-ink-300", label: t("已禁用") };
  if (s.last_status === "failed" || (s.consecutive_fails ?? 0) >= 3 || Boolean(s.alerted_at)) {
    return { color: "bg-alert-solid", label: t("异常") };
  }
  if (s.last_status === "degraded") return { color: "bg-code", label: t("降级") };
  if (s.last_status === "ok") return { color: "bg-deal", label: t("正常") };
  return { color: "bg-ink-300", label: t("未运行") };
}

export type FeedRow = {
  url: string;
  limit: string;
  categoryHint: string;
  kindHint: string;
  titleKeywords: string;
  excludeTitleKeywords: string;
  includeCategories: string;
  excludeCategories: string;
};

export const EMPTY_FEED_ROW: FeedRow = {
  url: "",
  limit: "30",
  categoryHint: "",
  kindHint: "",
  titleKeywords: "",
  excludeTitleKeywords: "",
  includeCategories: "",
  excludeCategories: "",
};

export function feedToRow(feed: Record<string, unknown>): FeedRow {
  return {
    url: typeof feed.url === "string" ? feed.url : "",
    limit: typeof feed.limit === "number" ? String(feed.limit) : "30",
    categoryHint: typeof feed.categoryHint === "string" ? feed.categoryHint : "",
    kindHint: typeof feed.kindHint === "string" ? feed.kindHint : "",
    titleKeywords: Array.isArray(feed.titleKeywords) ? (feed.titleKeywords as string[]).join(", ") : "",
    excludeTitleKeywords: Array.isArray(feed.excludeTitleKeywords) ? (feed.excludeTitleKeywords as string[]).join(", ") : "",
    includeCategories: Array.isArray(feed.includeCategories) ? (feed.includeCategories as string[]).join(", ") : "",
    excludeCategories: Array.isArray(feed.excludeCategories) ? (feed.excludeCategories as string[]).join(", ") : "",
  };
}

export function splitKeywords(raw: string): string[] {
  return raw.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
}

export function CategoryHintSelect({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  const known = CATEGORY_HINT_GROUPS.some((g) => g.options.some((o) => o.value === value));
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className ?? "w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"}
    >
      <option value="">{placeholder}</option>
      {value && !known && <option value={value}>{categoryHintLabel(value)}</option>}
      {CATEGORY_HINT_GROUPS.map((group) => (
        <optgroup key={group.label} label={t(group.label)}>
          {group.options.map((opt) => (
            <option key={opt.value} value={opt.value}>{t(opt.label)}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
