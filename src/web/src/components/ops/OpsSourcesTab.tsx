import { useState } from "react";
import { ExternalLink, KeyRound, Loader2, Pencil, Play, Plus } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { KIND_LABEL, KIND_ORDER, formatInterval, timeAgo } from "../../lib/sources.ts";
import type { Source } from "../../types.ts";
import { ClassificationPanel } from "../ClassificationPanel.tsx";
import {
  CategoryHintSelect,
  INTERVAL_OPTIONS,
  siteKeyOf,
  sourceHealthLight,
  sourceHints,
  type CookieStatus,
} from "./OpsShared.tsx";

type StatusFilter = "all" | "ok" | "error" | "disabled" | "custom";

/** 源列表页签：健康灯 + 状态筛选 + 桌面表格/移动卡片 + 按需展开添加 RSS 与分类审计。 */
export function OpsSourcesTab({
  sources,
  cookieStatus,
  editingId,
  isRunning,
  onEdit,
  onCollect,
  onToggle,
  onChangeInterval,
  onAddRss,
  onOpenCookieSite,
  onStartLoopback,
  onClassificationChanged,
}: {
  sources: Source[];
  cookieStatus: CookieStatus | null;
  editingId: string | null;
  isRunning: (id: string) => boolean;
  onEdit: (id: string) => void;
  onCollect: (id: string) => Promise<void>;
  onToggle: (id: string, enabled: boolean) => Promise<void>;
  onChangeInterval: (id: string, sec: number) => Promise<void>;
  onAddRss: (name: string, url: string, intervalSec: number, kindHint?: string, categoryHint?: string, fixedCategory?: string) => Promise<void>;
  onOpenCookieSite: (sourceId: string) => void;
  onStartLoopback: (sourceId: string) => Promise<void>;
  onClassificationChanged?: () => void;
}) {
  const [filterText, setFilterText] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [showAddRss, setShowAddRss] = useState(false);
  const [rssName, setRssName] = useState("");
  const [rssUrl, setRssUrl] = useState("");
  const [rssInterval, setRssInterval] = useState(1800);
  const [rssKindHint, setRssKindHint] = useState("");
  const [rssCategoryHint, setRssCategoryHint] = useState("");
  const [rssFixedCategory, setRssFixedCategory] = useState("");
  const [addingRss, setAddingRss] = useState(false);

  const visibleSources = sources.filter((s) => {
    if (filterText && !(s.name + " " + s.id + " " + s.kind).toLowerCase().includes(filterText.toLowerCase())) {
      return false;
    }
    if (statusFilter === "disabled") return !s.enabled;
    if (statusFilter === "error") return s.last_status === "failed" || s.last_status === "degraded";
    if (statusFilter === "ok") return s.enabled && s.last_status === "ok";
    if (statusFilter === "custom") return !s.builtIn;
    return true;
  });

  const errorCount = sources.filter((s) => s.enabled && (s.last_status === "failed" || s.last_status === "degraded")).length;
  const customCount = sources.filter((s) => !s.builtIn).length;

  return (
    <div className="space-y-4">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={t("搜源名称 / 类型…")}
              className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
            />
            {(["all", "ok", "error", "disabled", "custom"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={statusFilter === k}
                onClick={() => setStatusFilter(k)}
                className={
                  "rounded-lg px-2.5 py-1 text-[12px] font-medium transition-colors " +
                  (statusFilter === k ? "border border-brand-border bg-brand-subtle text-accent" : "border border-transparent text-ink-600 hover:bg-ink-100")
                }
              >
                {k === "all"
                  ? t("全部 ({n})", { n: sources.length })
                  : k === "ok"
                    ? t("正常")
                    : k === "error"
                      ? t("异常 ({n})", { n: errorCount })
                      : k === "disabled"
                        ? t("已禁用")
                        : t("自定义 ({n})", { n: customCount })}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowAddRss((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-solid px-3 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
          >
            <Plus size={13} />
            {t("添加 RSS 源")}
          </button>
        </div>

        {showAddRss && (
          <div className="space-y-3 border-b border-ink-200 bg-surface-hover px-4 py-3.5">
            <div className="text-[12px] font-medium text-ink-800">{t("新增自定义 RSS / Atom 数据源")}</div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                value={rssName}
                onChange={(e) => setRssName(e.target.value)}
                placeholder={t("显示名称（如：NodeSeek 优惠）")}
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
              />
              <input
                value={rssUrl}
                onChange={(e) => setRssUrl(e.target.value)}
                placeholder="https://example.com/feed.xml"
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-brand"
              />
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              <select
                value={rssKindHint}
                onChange={(e) => setRssKindHint(e.target.value)}
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
              >
                <option value="">{t("用途：自动识别")}</option>
                {KIND_ORDER.map((key) => (
                  <option key={key} value={key}>{t("用途：{v}", { v: t(KIND_LABEL[key] ?? key) })}</option>
                ))}
              </select>
              <CategoryHintSelect value={rssCategoryHint} onChange={setRssCategoryHint} placeholder={t("分类：自动识别")} />
              <CategoryHintSelect value={rssFixedCategory} onChange={setRssFixedCategory} placeholder={t("固定领域：不锁定")} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] text-ink-500">
                <span>{t("采集周期：")}</span>
                <select
                  value={rssInterval}
                  onChange={(e) => setRssInterval(Number(e.target.value))}
                  className="rounded-lg border border-ink-200 bg-surface px-2 py-1 text-[12px] text-ink-800 outline-none focus:border-brand"
                >
                  {INTERVAL_OPTIONS.map((o) => (
                    <option key={o.sec} value={o.sec}>{t("每 {v}", { v: o.label })}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={!rssName.trim() || !/^https?:\/\//i.test(rssUrl.trim()) || addingRss}
                onClick={async () => {
                  setAddingRss(true);
                  try {
                    await onAddRss(
                      rssName.trim(),
                      rssUrl.trim(),
                      rssInterval,
                      rssKindHint || undefined,
                      rssCategoryHint || undefined,
                      rssFixedCategory || undefined,
                    );
                    setRssName("");
                    setRssUrl("");
                    setRssKindHint("");
                    setRssCategoryHint("");
                    setRssFixedCategory("");
                    setShowAddRss(false);
                  } finally {
                    setAddingRss(false);
                  }
                }}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-solid px-3.5 py-1.5 text-[12px] font-medium text-on-solid transition-colors hover:bg-solid-hover disabled:opacity-40"
              >
                {addingRss ? <Loader2 size={13} className="animate-spin" /> : <Plus size={14} />}
                {t("加入并采集")}
              </button>
            </div>
          </div>
        )}

        {/* 移动端：卡片式源列表 */}
        <div className="divide-y divide-ink-100 sm:hidden">
          {visibleSources.map((s) => {
            const isCustomInterval = !INTERVAL_OPTIONS.some((o) => o.sec === s.interval_sec);
            const failCount = s.consecutive_fails ?? 0;
            const isUnhealthy = s.enabled && (failCount >= 3 || Boolean(s.alerted_at));
            const light = sourceHealthLight(s);
            const hints = sourceHints(s);
            return (
              <div key={s.id} className={"px-4 py-3 " + (isUnhealthy ? "bg-alert-subtle/30" : "")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${light.color}`} title={light.label} aria-label={light.label} />
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-ink-950">{s.name}</div>
                      <div className="truncate font-mono text-[11px] text-ink-400">
                        {s.id} · {s.kind}{s.region ? ` · ${s.region}` : ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    <span
                      className={
                        "rounded-md px-2 py-0.5 text-[11px] font-medium " +
                        (s.last_status === "ok"
                          ? "bg-deal-subtle text-deal"
                          : s.last_status === "failed"
                            ? "bg-alert-subtle text-alert"
                            : s.last_status === "degraded"
                              ? "bg-code-subtle text-code"
                              : "bg-ink-100 text-ink-600")
                      }
                    >
                      {s.last_status ?? t("未运行")}
                    </span>
                    {s.enabled && failCount >= 3 && (
                      <span className="rounded-md bg-alert-subtle px-1.5 py-0.5 text-[11px] font-medium text-alert">
                        {t("连败 {n} 次 · 退避 {interval}", { n: failCount, interval: formatInterval(s.backoff_sec ?? s.interval_sec) })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink-500">
                  <span className="font-mono tabular-nums text-ink-700">{t("{n} 条在库", { n: s.items })}</span>
                  <span className="text-ink-400">{(hints.category || t("分类自动")) + " · " + (hints.kind || t("用途自动"))}</span>
                  <span>{t("{time}采集", { time: timeAgo(s.last_run_at) })}</span>
                </div>

                {s.last_error && <div className="mt-1.5 font-mono text-[11px] text-alert">{s.last_error}</div>}

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.enabled}
                    aria-label={s.enabled ? t("点击禁用") : t("点击启用")}
                    onClick={() => void onToggle(s.id, !s.enabled)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-2.5 text-[12px] text-ink-700"
                  >
                    <span className={"inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors " + (s.enabled ? "bg-solid" : "bg-ink-300")}>
                      <span className={"block h-3 w-3 rounded-full bg-knob transition-transform " + (s.enabled ? "translate-x-3" : "")} />
                    </span>
                    {s.enabled ? t("启用") : t("停用")}
                  </button>
                  <select
                    value={s.interval_sec}
                    onChange={(e) => void onChangeInterval(s.id, Number(e.target.value))}
                    className="rounded-lg border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-800 outline-none focus:border-brand"
                  >
                    {isCustomInterval && <option value={s.interval_sec}>{formatInterval(s.interval_sec)}</option>}
                    {INTERVAL_OPTIONS.map((o) => <option key={o.sec} value={o.sec}>{o.label}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => onEdit(s.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700"
                  >
                    <Pencil size={11} /> {t("编辑")}
                  </button>
                  {s.kind === "ingest" && !cookieStatus?.sites[siteKeyOf(s.id)]?.configured ? (
                    <button
                      type="button"
                      onClick={() => onOpenCookieSite(s.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-subtle px-3 py-1.5 text-[12px] font-medium text-accent"
                    >
                      <KeyRound size={11} /> {t("配 Cookie")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isRunning(s.id)}
                      onClick={() => void onCollect(s.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 disabled:opacity-40"
                    >
                      {isRunning(s.id) ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                      {t("立即采集")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 桌面端：源列表表格 */}
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[780px] text-left text-[13px]">
            <thead className="bg-surface-hover text-[11px] tracking-wide text-ink-500 uppercase">
              <tr className="border-b border-ink-200">
                <th className="px-4 py-2.5 font-medium">{t("数据源")}</th>
                <th className="px-2 py-2.5 font-medium">{t("启用")}</th>
                <th className="px-2 py-2.5 font-medium">{t("周期")}</th>
                <th className="px-2 py-2.5 font-medium">{t("在库")}</th>
                <th className="px-2 py-2.5 font-medium">{t("上次采集")}</th>
                <th className="px-2 py-2.5 font-medium">{t("状态")}</th>
                <th className="px-2 py-2.5 font-medium">{t("错误")}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t("操作")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {visibleSources.map((s) => {
                const isCustomInterval = !INTERVAL_OPTIONS.some((o) => o.sec === s.interval_sec);
                const failCount = s.consecutive_fails ?? 0;
                const isUnhealthy = s.enabled && (failCount >= 3 || Boolean(s.alerted_at));
                const light = sourceHealthLight(s);
                const hints = sourceHints(s);
                return (
                  <tr key={s.id} className={isUnhealthy ? "bg-alert-subtle/30 hover:bg-alert-subtle/50" : "hover:bg-surface-hover"}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${light.color}`} title={light.label} aria-label={light.label} />
                        <div className="min-w-0">
                          <div className="font-medium text-ink-950">{s.name}</div>
                          <div className="font-mono text-[11px] text-ink-400">
                            {s.id} · {s.kind}{s.region ? ` · ${s.region}` : ""}
                            {(hints.category || hints.kind) ? ` · ${hints.category || t("分类自动")} / ${hints.kind || t("用途自动")}` : ""}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={s.enabled}
                        onClick={() => void onToggle(s.id, !s.enabled)}
                        className={"h-5 w-9 rounded-full p-0.5 transition-colors " + (s.enabled ? "bg-solid" : "bg-ink-300")}
                        title={s.enabled ? t("点击禁用") : t("点击启用")}
                      >
                        <span className={"block h-4 w-4 rounded-full bg-knob shadow-sm transition-transform " + (s.enabled ? "translate-x-4" : "")} />
                      </button>
                    </td>
                    <td className="px-2 py-2.5">
                      {s.kind === "ingest" && !cookieStatus?.sites[siteKeyOf(s.id)]?.configured ? (
                        <span className="text-[12px] text-ink-500">{t("待配 Cookie")}</span>
                      ) : (
                        <select
                          value={s.interval_sec}
                          onChange={(e) => void onChangeInterval(s.id, Number(e.target.value))}
                          className="rounded-lg border border-ink-200 bg-surface px-2 py-1 text-[12px] text-ink-800 outline-none focus:border-brand"
                        >
                          {isCustomInterval && <option value={s.interval_sec}>{formatInterval(s.interval_sec)}</option>}
                          {INTERVAL_OPTIONS.map((o) => <option key={o.sec} value={o.sec}>{o.label}</option>)}
                        </select>
                      )}
                    </td>
                    <td className="px-2 py-2.5 font-mono tabular-nums text-ink-700">{s.items}</td>
                    <td className="px-2 py-2.5 font-mono text-[12px] text-ink-500">{timeAgo(s.last_run_at)}</td>
                    <td className="px-2 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          className={
                            "inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium " +
                            (s.last_status === "ok"
                              ? "bg-deal-subtle text-deal"
                              : s.last_status === "failed"
                                ? "bg-alert-subtle text-alert"
                                : s.last_status === "degraded"
                                  ? "bg-code-subtle text-code"
                                  : "bg-ink-100 text-ink-600")
                          }
                        >
                          {s.last_status ?? t("未运行")}
                        </span>
                        {s.enabled && failCount >= 3 && (
                          <span className="inline-flex rounded-md bg-alert-subtle px-1.5 py-0.5 text-[11px] font-medium text-alert" title={s.first_fail_at ? t("首次失败：{time}", { time: timeAgo(s.first_fail_at) }) : undefined}>
                            {t("连败 {n} 次 · 退避 {interval}", { n: failCount, interval: formatInterval(s.backoff_sec ?? s.interval_sec) })}
                          </span>
                        )}
                        {s.enabled && s.alerted_at && (
                          <span className="inline-flex rounded-md border border-alert/40 bg-alert-subtle px-1.5 py-0.5 text-[11px] font-semibold text-alert" title={t("告警时间：{time}", { time: timeAgo(s.alerted_at) })}>
                            {t("已告警")}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="max-w-[200px] truncate px-2 py-2.5 font-mono text-[11px]" title={s.last_error ?? ""}>
                      {s.last_error ? <span className="text-alert">{s.last_error}</span> : <span className="text-ink-300">—</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onEdit(s.id)}
                          className={
                            "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[12px] font-medium transition-colors " +
                            (editingId === s.id
                              ? "border-brand-border bg-brand-subtle text-accent"
                              : "border-ink-200 bg-surface text-ink-600 hover:border-ink-300 hover:text-ink-950")
                          }
                          title={t("编辑名称、RSS 地址、用途频道或 JSON 配置")}
                        >
                          <Pencil size={11} /> {t("编辑")}
                        </button>
                        {s.kind === "ingest" && !cookieStatus?.sites[siteKeyOf(s.id)]?.configured ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenCookieSite(s.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-subtle px-2.5 py-1 text-[12px] font-medium text-accent hover:bg-ink-200/70"
                            >
                              <KeyRound size={11} /> {t("配 Cookie")}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onStartLoopback(s.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2 py-1 text-[12px] text-ink-600 hover:border-brand-border hover:text-accent"
                              title={t("备用：通过本机回环助手扫码登录采集")}
                            >
                              <ExternalLink size={11} />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isRunning(s.id)}
                            onClick={() => void onCollect(s.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:border-brand-border hover:text-accent disabled:opacity-40"
                          >
                            {isRunning(s.id) ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />}
                            {t("立即采集")}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 低频：分类证据校验与历史审计，折叠收拢不抢首屏 */}
      <details className="panel px-4 py-3 text-[13px]">
        <summary className="cursor-pointer select-none font-medium text-ink-800 hover:text-ink-950">
          {t("分类证据校验与历史审计（0 Token）")}
        </summary>
        <div className="pt-3">
          <ClassificationPanel sources={sources} onChanged={onClassificationChanged ?? (() => {})} />
        </div>
      </details>
    </div>
  );
}
