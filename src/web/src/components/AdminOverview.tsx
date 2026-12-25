import { useCallback, useEffect, useState } from "react";
import { Activity, Bot, Database, RefreshCw, Users, Zap } from "lucide-react";
import { adminFetch } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import type { Tab } from "../lib/navigation.ts";
import { ADMIN_ENTRIES } from "../lib/shellConstants.ts";
import type { AiPayload, PushPayload, Source, Stats } from "../types.ts";
import { PageHeading } from "./PageHeading.tsx";
import { AdminDeployChecklist } from "./AdminDeployChecklist.tsx";

type PublicOverviewMeta = {
  users: number;
  invites: number;
  access?: { registrationMode?: "open" | "invite" | "closed"; loginEnabled?: boolean };
};

export function countUnhealthySources(sources: Source[]): number {
  return sources.filter(
    (s) =>
      s.enabled &&
      (s.last_status === "failed" ||
        s.last_status === "degraded" ||
        (s.consecutive_fails ?? 0) >= 3 ||
        Boolean(s.alerted_at)),
  ).length;
}
export function formatPushChannel(channel: string | undefined): string {
  const ch = (channel ?? "").trim().toLowerCase();
  if (!ch || ch === "none") return t("未配置通道");
  if (ch === "telegram") return "Telegram";
  if (ch === "webhook") return "Webhook";
  if (ch === "app") return "App";
  return channel!;
}

/** 管理首页 #admin：4 张健康概览卡（点击直达对应子页）+ 快捷入口。 */
export function AdminOverview({
  isPublicSite,
  adminConfigured,
  sources,
  stats,
  subscriptionsCount,
  blockRulesCount,
  onNavigate,
}: {
  isPublicSite: boolean;
  adminConfigured: boolean;
  sources: Source[];
  stats: Stats | null;
  subscriptionsCount: number;
  blockRulesCount: number;
  onNavigate: (tab: Tab) => void;
}) {
  const [ai, setAi] = useState<AiPayload | null>(null);
  const [push, setPush] = useState<PushPayload | null>(null);
  const [overview, setOverview] = useState<PublicOverviewMeta | null>(null);
  const [reviewTotal, setReviewTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aiRes, pushRes, ovRes, revRes] = await Promise.all([
        adminFetch("/api/ai"),
        adminFetch("/api/push"),
        isPublicSite ? adminFetch("/api/admin/overview") : Promise.resolve(null),
        isPublicSite ? adminFetch("/api/items?preset=review&limit=1") : Promise.resolve(null),
      ]);
      if (aiRes.ok) setAi((await aiRes.json()) as AiPayload);
      if (pushRes.ok) setPush((await pushRes.json()) as PushPayload);
      if (ovRes?.ok) setOverview((await ovRes.json()) as PublicOverviewMeta);
      if (revRes?.ok) {
        const revJson = (await revRes.json()) as { total?: number };
        setReviewTotal(typeof revJson.total === "number" ? revJson.total : 0);
      }
    } catch {
      setError(t("部分概览指标读取失败"));
    } finally {
      setLoading(false);
    }
  }, [isPublicSite]);

  useEffect(() => {
    void load();
  }, [load]);

  const enabledSources = sources.filter((s) => s.enabled).length;
  const unhealthyCount = countUnhealthySources(sources);

  const activeJobs = ai?.stats.telemetry?.active?.length ?? 0;
  const aiQueued = ai?.stats.queue?.queued ?? 0;
  const aiRunning = activeJobs > 0 || Boolean(ai?.stats.queue?.running);
  const aiStatText = !ai
    ? loading
      ? "…"
      : t("暂无数据")
    : !ai.settings.enabled
      ? t("已关闭")
      : !ai.settings.ready
        ? t("未配置")
        : aiRunning
          ? t("审核中 ({n})", { n: aiQueued + activeJobs })
          : t("待审 {n}", { n: ai.stats.pending });
  const aiTone = !ai || !ai.settings.enabled ? "text-ink-500" : !ai.settings.ready ? "text-code" : ai.stats.pending > 0 ? "text-accent" : "text-deal";

  const pushFailures = push ? push.stats.failures + push.stats.permanentlyFailed + push.stats.givenUp : 0;
  const pushTone = !push || !push.settings.enabled ? "text-ink-500" : pushFailures > 0 ? "text-alert" : "text-deal";

  const activeItems = stats?.totals.active ?? 0;
  const effectiveBlockRules = stats?.totals.blockRules ?? blockRulesCount;
  const recentItems = stats?.totals.last24h ?? 0;

  return (
    <div className="admin-panel mx-auto max-w-[1160px] space-y-6">
      <PageHeading
        title={t("管理后台")}
        description={
          isPublicSite
            ? t("查看数据源、AI 审核、推送投递与用户待处理状态，点击卡片直达对应配置页。")
            : t("查看数据源、AI 审核、推送投递与收录规则状态，点击卡片直达对应配置页。")
        }
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
          >
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            {t("刷新状态")}
          </button>
        }
      />

      {error && (
        <div role="alert" className="rounded-lg border border-alert-border bg-alert-subtle px-3.5 py-2.5 text-[12px] text-alert">
          {error}
        </div>
      )}

      <AdminDeployChecklist
        adminConfigured={adminConfigured}
        sources={sources}
        ai={ai}
        push={push}
        onNavigate={onNavigate}
      />
      {/* 4 张健康概览卡 */}
      <section aria-label={t("健康概览")} className="admin-overview-cards grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate("ops")}
          className="flex min-h-[108px] flex-col justify-between gap-2 rounded-lg border border-ink-200 bg-surface p-4 text-left transition-colors hover:border-ink-300 hover:bg-surface-hover"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-500">{t("异常数据源")}</span>
            <Activity size={14} className={unhealthyCount > 0 ? "text-alert" : "text-deal"} aria-hidden="true" />
          </div>
          <div className={`font-mono text-[18px] font-semibold tabular-nums ${unhealthyCount > 0 ? "text-alert" : "text-deal"}`}>
            {t("{n} 个异常", { n: unhealthyCount })}
          </div>
          <div className="text-[12px] text-ink-500">
            {t("已启用 {enabled}/{total} 个数据源", { enabled: enabledSources, total: sources.length })}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("ai")}
          className="flex min-h-[108px] flex-col justify-between gap-2 rounded-lg border border-ink-200 bg-surface p-4 text-left transition-colors hover:border-ink-300 hover:bg-surface-hover"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-500">{t("AI 队列与审核")}</span>
            <Bot size={14} className="text-accent" aria-hidden="true" />
          </div>
          <div className={`font-mono text-[18px] font-semibold tabular-nums ${aiTone}`}>
            {aiStatText}
          </div>
          <div className="truncate text-[12px] text-ink-500">
            {ai
              ? t("保留 {kept} · 拦截 {rejected}", { kept: ai.stats.kept, rejected: ai.stats.rejected })
              : t("加载 AI 状态…")}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("push")}
          className="flex min-h-[108px] flex-col justify-between gap-2 rounded-lg border border-ink-200 bg-surface p-4 text-left transition-colors hover:border-ink-300 hover:bg-surface-hover"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-500">{t("推送投递状态")}</span>
            <Zap size={14} className={pushFailures > 0 ? "text-alert" : "text-accent"} aria-hidden="true" />
          </div>
          <div className={`font-mono text-[18px] font-semibold tabular-nums ${pushTone}`}>
            {push
              ? t("{ok} 成功 · {fail} 失败", { ok: push.stats.pushedLast24h, fail: pushFailures })
              : loading
                ? "…"
                : t("暂无数据")}
          </div>
          <div className="truncate text-[12px] text-ink-500">
            {push
              ? push.settings.enabled
                ? t("近 24h · 队列 {q} · {ch}", { q: push.stats.queued, ch: formatPushChannel(push.channel) })
                : t("推送已关闭 · 近 24h {n} 条", { n: push.stats.pushedLast24h })
              : t("加载推送状态…")}
          </div>
        </button>

        {isPublicSite ? (
          <button
            type="button"
            onClick={() => onNavigate("site")}
            className="flex min-h-[108px] flex-col justify-between gap-2 rounded-lg border border-ink-200 bg-surface p-4 text-left transition-colors hover:border-ink-300 hover:bg-surface-hover"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-ink-500">{t("用户与待处理")}</span>
              <Users size={14} className="text-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-950">
              {overview ? t("{n} 位用户", { n: overview.users }) : loading ? "…" : t("暂无数据")}
            </div>
            <div className="truncate text-[12px] text-ink-500">
              {overview
                ? t("待复核 {review} · 邀请码 {invites}", { review: reviewTotal ?? 0, invites: overview.invites })
                : t("加载站点摘要…")}
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onNavigate("rules")}
            className="flex min-h-[108px] flex-col justify-between gap-2 rounded-lg border border-ink-200 bg-surface p-4 text-left transition-colors hover:border-ink-300 hover:bg-surface-hover"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-ink-500">{t("收录与规则摘要")}</span>
              <Database size={14} className="text-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-950">
              {t("{n} 条在库", { n: activeItems })}
            </div>
            <div className="truncate text-[12px] text-ink-500">
              {t("订阅 {subs} · 屏蔽 {rules} · 24h +{recent}", {
                subs: subscriptionsCount,
                rules: effectiveBlockRules,
                recent: recentItems,
              })}
            </div>
          </button>
        )}
      </section>

      {/* 功能快捷入口 */}
      <div className="admin-entries grid gap-x-8 sm:grid-cols-2">
        {ADMIN_ENTRIES.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => onNavigate(entry.key)}
            className="admin-entry flex flex-col items-start gap-1.5 py-4 text-left transition-colors hover:border-ink-400"
          >
            <entry.icon size={16} className="text-accent" />
            <span className="text-[14px] font-semibold text-ink-950">{entry.label}</span>
            <span className="text-[12px] leading-relaxed text-ink-500">
              {entry.desc}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
