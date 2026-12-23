import { useState } from "react";
import { Check, ChevronDown, ChevronUp, CircleCheck, CircleX, Clock, FlaskConical, Loader2, RefreshCw } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { KIND_LABEL, OBTAIN_LABEL, categoryLabel, timeAgo } from "../../lib/sources.ts";
import type { AiSettings, AiStage, AiStats } from "../../types.ts";
import { AiProtocolField } from "../AiProtocolField.tsx";
import { FetchModelsButton, ModelPicker, type DiscoveredModel } from "../AiModelFields.tsx";

export type TestResult = {
  ok: boolean;
  ms: number;
  model: string;
  results: {
    title: string;
    keep: boolean;
    category: string;
    kind?: string;
    obtain?: string;
    quality?: number | null;
    reason: string;
  }[];
  error?: string;
};

function stageMeta(stage: AiStage): { label: string; cls: string } {
  switch (stage) {
    case "sync":
      return { label: t("推送前同步"), cls: "bg-brand-subtle text-accent border-brand-border" };
    case "queue":
      return { label: t("异步队列"), cls: "bg-ink-100 text-ink-700 border-ink-200" };
    case "backfill":
      return { label: t("历史补审"), cls: "bg-code-subtle text-code border-code-border" };
    case "test":
      return { label: t("连通测试"), cls: "bg-deal-subtle text-deal border-deal-border" };
  }
}

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** AI 状态与模型：精简状态条 + 实时审核监控 + 模型连接与连通测试。 */
export function AiStatusModelTab({
  form,
  savedSettings,
  stats,
  sourceName,
  liveSyncedAt,
  nowTick,
  pollStale,
  isLiveActive,
  discovering,
  discovered,
  testing,
  test,
  computeElapsed,
  computeNow,
  onPatchForm,
  onFetchModels,
  onCloseModels,
  onRunTest,
  onReload,
}: {
  form: AiSettings;
  savedSettings: AiSettings;
  stats: AiStats;
  sourceName: (id: string) => string;
  liveSyncedAt: number;
  nowTick: number;
  pollStale: boolean;
  isLiveActive: boolean;
  discovering: boolean;
  discovered: { models: DiscoveredModel[]; error?: string } | null;
  testing: boolean;
  test: TestResult | null;
  computeElapsed: (job: { startedAt: string; elapsedMs?: number }, synced: number, now: number, frozen?: boolean) => number;
  computeNow: (serverNow: string | undefined, synced: number, now: number) => number;
  onPatchForm: (updater: (prev: AiSettings) => AiSettings) => void;
  onFetchModels: () => Promise<void>;
  onCloseModels: () => void;
  onRunTest: () => Promise<void>;
  onReload: () => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const activeJobs = stats.telemetry?.active ?? [];

  return (
    <div className="space-y-4">
      {/* 精简状态指标条 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="panel p-3.5">
          <div className="font-mono text-[18px] font-semibold tabular-nums text-deal">{stats.kept}</div>
          <div className="mt-0.5 text-[12px] text-ink-500">{t("判定有效")}</div>
        </div>
        <div className="panel p-3.5">
          <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-700">{stats.rejected}</div>
          <div className="mt-0.5 text-[12px] text-ink-500">{t("判定噪音")}</div>
        </div>
        <div className="panel p-3.5">
          <div className="font-mono text-[18px] font-semibold tabular-nums text-ink-900">{stats.pending}</div>
          <div className="mt-0.5 text-[12px] text-ink-500">{t("真正待送审")}</div>
        </div>
        <div className="panel p-3.5">
          <div className="font-mono text-[18px] font-semibold tabular-nums text-accent">
            {(stats.queue?.queued ?? 0) + activeJobs.length}
          </div>
          <div className="mt-0.5 text-[12px] text-ink-500">{t("异步队列")}</div>
        </div>
      </div>

      {/* 实时审核监控 */}
      <div className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isLiveActive ? (
              <span className="relative flex h-2.5 w-2.5 items-center justify-center">
                <span className="ai-pulse-ring absolute inline-flex h-full w-full rounded-full bg-accent-solid" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-accent-solid" />
              </span>
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-deal" />
            )}
            <h3 className="text-[14px] font-semibold text-ink-900">
              {isLiveActive ? t("AI 实时审核进行中") : t("AI 执行监控")}
            </h3>
            <span className="text-[12px] text-ink-500">
              {pollStale
                ? t("实时同步中断，进度已暂停更新")
                : isLiveActive
                  ? t("每完成一批请求自动刷新结论与进度")
                  : stats.telemetry?.history?.length
                    ? t("最近记录 {n} 轮执行", { n: stats.telemetry.history.length })
                    : t("等待下次采集或手动补审触发")}
            </span>
          </div>
          {(stats.telemetry?.history?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-600 hover:bg-ink-100"
            >
              {showHistory ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              {showHistory ? t("收起全部流水") : t("最近执行流水 ({n})", { n: stats.telemetry?.history?.length ?? 0 })}
            </button>
          )}
        </div>

        {activeJobs.length > 0 && (
          <div className="space-y-3">
            {activeJobs.map((job) => {
              const pct = job.total > 0 ? Math.min(100, Math.round(((job.done + job.failed) / job.total) * 100)) : 0;
              const elapsed = computeElapsed(job, liveSyncedAt, nowTick, pollStale);
              const meta = stageMeta(job.stage);
              return (
                <div key={job.id} className="ai-enter space-y-2.5 rounded-lg bg-brand-subtle/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={"rounded border px-1.5 py-0.5 text-[11px] font-medium " + meta.cls}>
                        {meta.label}
                      </span>
                      <span className="text-[13px] font-medium text-ink-950">
                        {job.sourceId ? `${sourceName(job.sourceId)} · ${job.label.replace(job.sourceId + " · ", "")}` : job.label}
                      </span>
                      <span className="font-mono text-[11px] text-ink-500">{job.model}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums text-ink-600">
                      <span>{t("第 ")}{Math.min(job.completedBatches + 1, job.totalBatches)}/{job.totalBatches}{t(" 批")}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1"><Clock size={11} /> {fmtDuration(elapsed)}</span>
                    </div>
                  </div>
                  <div className="relative h-2 overflow-hidden rounded-full bg-ink-100">
                    <div className="relative h-full overflow-hidden rounded-full bg-accent-solid transition-[width] duration-300 ease-out" style={{ width: Math.max(6, pct) + "%" }}>
                      <span className="ai-shimmer absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/45 to-transparent" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[12px] tabular-nums">
                    <span className="text-ink-900">{t("进度 ")}{job.done}/{job.total}{t("（")}{pct}%{t("）")}</span>
                    <span className="text-deal">{t("通过 ")}{job.kept}</span>
                    <span className="text-alert">{t("拦截 ")}{job.rejected}</span>
                    {job.failed > 0 && <span className="text-code">{t("失败 ")}{job.failed}</span>}
                  </div>
                  {job.recentEvents.length > 0 && (
                    <div className="space-y-1 border-t border-brand-border/40 pt-2">
                      <div className="text-[11px] font-medium text-ink-500">{t("刚落库的判定")}</div>
                      {job.recentEvents.slice(0, 4).map((ev, idx) => (
                        <div key={ev.title + idx} className="ai-enter flex items-center gap-2 rounded bg-surface-muted px-2.5 py-1 text-[12px]">
                          <span className={"shrink-0 " + (ev.keep ? "text-deal" : "text-alert")}>
                            {ev.keep ? <Check size={12} /> : <CircleX size={12} />}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium text-ink-800">{ev.title}</span>
                          {typeof ev.quality === "number" && (
                            <span className="shrink-0 rounded bg-brand-subtle px-1 py-0.5 font-mono text-[11px] text-accent">★{ev.quality}</span>
                          )}
                          <span className="max-w-[220px] shrink-0 truncate text-[11px] text-ink-500">{ev.reason}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {(stats.telemetry?.history?.length ?? 0) > 0 && (
          <div className="divide-y divide-ink-100 rounded-lg bg-canvas">
            {(stats.telemetry?.history ?? []).slice(0, showHistory ? 25 : 4).map((run) => {
              const meta = stageMeta(run.stage);
              const calibratedNow = computeNow(stats.telemetry?.serverNow, liveSyncedAt, nowTick);
              const passRatio = run.reviewed > 0 ? Math.round((run.kept / run.reviewed) * 100) : 0;
              return (
                <div key={run.id} className="flex flex-wrap items-center gap-2.5 px-3 py-2 text-[12px]">
                  <span className={"shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium " + meta.cls}>{meta.label}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-800">
                    {run.sourceId ? sourceName(run.sourceId) : run.label}
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-14 overflow-hidden rounded-full bg-ink-200">
                      <div className="h-full bg-deal" style={{ width: passRatio + "%" }} />
                    </div>
                    <span className="font-mono text-[12px] tabular-nums text-ink-700">
                      {run.reviewed}{t(" 条（")}<span className="text-deal">{run.kept}</span>/<span className="text-ink-500">{run.rejected}</span>{t("）")}
                    </span>
                  </div>
                  {run.error ? (
                    <span className="max-w-[180px] truncate rounded bg-alert-subtle px-1.5 py-0.5 text-[11px] text-alert">{run.error}</span>
                  ) : (
                    <span className="font-mono text-[11px] tabular-nums text-ink-500">{fmtDuration(run.durationMs)}</span>
                  )}
                  <span className="font-mono text-[11px] text-ink-400">{timeAgo(run.finishedAt, calibratedNow)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 模型连接与连通测试 */}
      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-ink-900">{t("模型连接与连通测试")}</h3>
          <label className="flex items-center gap-2 text-[12px] font-medium text-ink-800">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => onPatchForm((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="h-3.5 w-3.5 accent-brand"
            />
            {t("启用 AI 语义审核")}
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 flex min-h-6 items-center text-[12px] font-medium text-ink-700">{t("API 端点")}</span>
            <input
              value={form.baseUrl}
              onChange={(e) => onPatchForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
              placeholder="https://api.openai.com/v1"
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <div className="block min-w-0">
            <span className="mb-1 flex min-h-6 items-center justify-between gap-2">
              <label htmlFor="ai-model-name" className="truncate text-[12px] font-medium text-ink-700">{t("模型名")}</label>
              <FetchModelsButton busy={discovering} disabled={!form.baseUrl.trim()} onClick={() => void onFetchModels()} />
            </span>
            <input
              id="ai-model-name"
              value={form.model}
              onChange={(e) => onPatchForm((prev) => ({ ...prev, model: e.target.value }))}
              placeholder="mercury-3"
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
            {discovered && (
              <ModelPicker
                models={discovered.models}
                busy={discovering}
                error={discovered.error}
                onClose={onCloseModels}
                onPick={(m) => {
                  onPatchForm((prev) => {
                    const profile = m.profile;
                    const stillThere = (profile.reasoningEfforts ?? []).some((r) => r.level === (prev.reasoningLevel ?? ""));
                    return { ...prev, model: m.id, profile, reasoningLevel: stillThere ? prev.reasoningLevel : "" };
                  });
                  onCloseModels();
                }}
              />
            )}
          </div>
          <label className="block">
            <span className="mb-1 flex min-h-6 items-center text-[12px] font-medium text-ink-700">
              API Key {savedSettings.hasKey && <span className="font-normal text-ink-500">{t("（当前 ")}{savedSettings.keyHint}{t("）")}</span>}
            </span>
            <input
              type="password"
              value={(form.apiKey ?? "").startsWith("••••") ? "" : (form.apiKey ?? "")}
              onChange={(e) => onPatchForm((prev) => ({ ...prev, apiKey: e.target.value }))}
              placeholder={savedSettings.hasKey ? t("已配置，留空保持不变") : "sk-..."}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <AiProtocolField value={form.protocol} onChange={(protocol) => onPatchForm((prev) => ({ ...prev, protocol }))} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onRunTest()}
            disabled={testing || !form.baseUrl || !form.model || (!form.apiKey && !savedSettings.hasKey)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
          >
            {testing ? <Loader2 size={12} className="animate-spin" /> : <FlaskConical size={12} />}
            {t("测试连通与判定")}
          </button>
          <button
            type="button"
            onClick={onReload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            <RefreshCw size={12} /> {t("刷新状态")}
          </button>
        </div>

        {test && (
          <div className={"rounded-lg p-3 text-[12px] " + (test.ok ? "bg-deal-subtle" : "bg-alert-subtle")}>
            <div className="mb-2 flex items-center gap-2 font-medium">
              {test.ok ? <CircleCheck size={13} className="text-deal" /> : <CircleX size={13} className="text-alert" />}
              {test.ok ? t("连通正常") : t("调用失败")} · {test.model} · {test.ms} ms
              {test.error && <span className="font-normal text-alert">{test.error}</span>}
            </div>
            {test.results.map((r) => (
              <div key={r.title} className="flex flex-wrap items-center gap-2 py-1 text-[12px]">
                <span className={"shrink-0 " + (r.keep ? "text-deal" : "text-alert")}>{r.keep ? <Check size={12} /> : <CircleX size={12} />}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink-800">{r.title}</span>
                {r.kind && r.kind !== "noise" && <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] font-medium text-accent">{t(KIND_LABEL[r.kind] ?? r.kind)}</span>}
                <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-600">{t(categoryLabel(r.category))}</span>
                {r.obtain && <span className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-600">{t(OBTAIN_LABEL[r.obtain] ?? r.obtain)}</span>}
                {typeof r.quality === "number" && <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-accent">★{r.quality}</span>}
                <span className="shrink-0 text-ink-500">{r.reason}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
