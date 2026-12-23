import { Activity, Check, Filter, Loader2, Sparkles } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { categoryLabel } from "../../lib/sources.ts";
import type { AiSettings, AiSourceMode, AiStats, Source } from "../../types.ts";

/** AI 分类与规则页签：判定分布 + 规则初筛/去重/送审范围 + 自定义噪音词（草稿统一保存）。 */
export function AiRulesTab({
  form,
  stats,
  sources,
  deduping,
  dedupResult,
  onPatchForm,
  onRunDedup,
}: {
  form: AiSettings;
  stats: AiStats;
  sources: Source[];
  deduping: boolean;
  dedupResult: { scanned: number; merged: number; clusters: number; skippedReason?: string } | null;
  onPatchForm: (updater: (prev: AiSettings) => AiSettings) => void;
  onRunDedup: () => Promise<void>;
}) {
  const total = stats.kept + stats.rejected + stats.pending;
  const keptPct = total ? Math.round((stats.kept / total) * 100) : 0;
  const enabledSources = sources.filter((src) => src.enabled);

  const toggleSourceId = (id: string) => {
    onPatchForm((prev) => {
      const exists = prev.sourceIds.includes(id);
      return { ...prev, sourceIds: exists ? prev.sourceIds.filter((x) => x !== id) : [...prev.sourceIds, id] };
    });
  };

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity size={14} className="text-ink-500" />
            <h3 className="text-[14px] font-semibold text-ink-900">{t("判定分布")}</h3>
            <span className="text-[12px] text-ink-500">{t("共 {n} 条待/已审活跃条目", { n: total })}</span>
          </div>
          {(stats.blockedSkipped ?? 0) > 0 && (
            <span className="text-[12px] text-ink-500">
              {t("另有 ")}<span className="font-mono text-ink-700">{stats.blockedSkipped}</span>{t(" 条命中全局屏蔽词，已免送 AI 省额度")}
            </span>
          )}
        </div>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-ink-100">
          <div className="h-full bg-deal transition-[width] duration-500" style={{ width: keptPct + "%" }} />
        </div>
        {stats.byCategory.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {stats.byCategory.map((c) => (
              <span key={c.category} className="rounded-md bg-ink-100 px-2 py-0.5 text-[12px] text-ink-700">
                {t(categoryLabel(c.category))} <span className="font-mono">{c.n}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Filter size={15} className="text-accent" />
            <h3 className="text-[14px] font-semibold text-ink-900">{t("规则初筛与送审范围（省额度 · 提速度）")}</h3>
          </div>
          <span className="text-[12px] text-ink-500">{t("采集入库后，先过规则初筛再决定是否送入 AI")}</span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          {[
            {
              key: "preFilterEnabled" as const,
              label: t("启用入口噪音预拦截（规则初筛）"),
              hint: t("自动跳过求助/问价/游戏更新补丁等明显非福利帖，不送 AI 也不主动直推"),
            },
            {
              key: "skipFreebieSources" as const,
              label: t("纯白嫖专源免送 AI 直通"),
              hint: t("Epic/Steam/GamerPower/CheapShark/ITAD/SharewareOnSale 等纯白嫖源直接判真福利省额度"),
            },
          ].map((sw) => {
            const on = form[sw.key];
            return (
              <button
                key={sw.key}
                type="button"
                role="switch"
                aria-checked={on}
                onClick={() => onPatchForm((prev) => ({ ...prev, [sw.key]: !prev[sw.key] }))}
                className="flex w-full min-w-0 items-center justify-between gap-3 rounded-lg bg-canvas px-3.5 py-2.5 text-left transition-colors hover:bg-surface-hover"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-ink-900">{sw.label}</div>
                  <div className="mt-0.5 text-[11px] leading-snug text-ink-500">{sw.hint}</div>
                </div>
                <span className={"relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors " + (on ? "bg-solid" : "bg-ink-300")}>
                  <span className={"inline-block h-3.5 w-3.5 transform rounded-full bg-knob transition-transform " + (on ? "translate-x-4.5" : "translate-x-0.5")} />
                </span>
              </button>
            );
          })}
        </div>

        <div className="rounded-lg bg-canvas p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-ink-900">{t("AI 语义去重（自动）")}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-ink-500">
                {t("开启后全自动运行：入库审核通过时比对一次，Telegram 推送前再比对一次。")}
                {stats.dedup ? t(" 已合并 {n} 条、{c} 个聚类。", { n: stats.dedup.mergedItems, c: stats.dedup.clusterCount }) : ""}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-[12px] text-ink-600">
                {t("对比窗口")}
                <input
                  type="number"
                  min={6}
                  max={168}
                  value={form.aiDedupWindowHours}
                  onChange={(e) => onPatchForm((prev) => ({ ...prev, aiDedupWindowHours: Number(e.target.value) || 6 }))}
                  className="w-14 rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-center font-mono text-[12px]"
                />
                {t("小时")}
              </label>
              <button
                type="button"
                role="switch"
                aria-checked={form.aiDedupEnabled}
                aria-label={t("AI 语义去重（自动）")}
                onClick={() => onPatchForm((prev) => ({ ...prev, aiDedupEnabled: !prev.aiDedupEnabled }))}
                className={"relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors " + (form.aiDedupEnabled ? "bg-solid" : "bg-ink-300")}
              >
                <span className={"inline-block h-3.5 w-3.5 transform rounded-full bg-knob transition-transform " + (form.aiDedupEnabled ? "translate-x-4.5" : "translate-x-0.5")} />
              </button>
              <button
                type="button"
                onClick={() => void onRunDedup()}
                disabled={deduping || !form.ready}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
              >
                {deduping ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                {t("立即扫描并合并重复")}
              </button>
            </div>
          </div>
          {dedupResult && (
            <div className="mt-2 text-[11px] text-ink-600">
              {dedupResult.skippedReason
                ? dedupResult.skippedReason
                : t("本次扫描 {scanned} 条，新合并 {merged} 条重复（{clusters} 组）", {
                    scanned: dedupResult.scanned,
                    merged: dedupResult.merged,
                    clusters: dedupResult.clusters,
                  })}
            </div>
          )}
        </div>

        <div className="rounded-lg bg-canvas p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-900">{t("哪些数据源送进 AI 审核")}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: "all" as AiSourceMode, label: t("全部启用源") },
                { key: "exclude" as AiSourceMode, label: t("排除以下源") },
                { key: "only" as AiSourceMode, label: t("仅审以下源") },
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => onPatchForm((prev) => ({ ...prev, sourceMode: m.key }))}
                  className={
                    "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors " +
                    (form.sourceMode === m.key
                      ? "border-brand-border bg-brand-subtle text-accent"
                      : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          {form.sourceMode !== "all" && (
            <div className="mt-2 flex max-h-[160px] flex-wrap gap-1.5 overflow-auto rounded-lg bg-surface p-2">
              {enabledSources.map((src) => {
                const active = form.sourceIds.includes(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => toggleSourceId(src.id)}
                    className={
                      "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[12px] transition-colors " +
                      (active ? "border-brand-border bg-brand-subtle font-medium text-accent" : "border-ink-200 bg-surface-hover text-ink-700 hover:bg-ink-100")
                    }
                  >
                    {active && <Check size={11} />}
                    {src.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <details className="rounded-lg bg-canvas px-3.5 py-2.5 text-[12px]">
          <summary className="cursor-pointer select-none font-medium text-ink-700 hover:text-ink-950">
            {t("高级：自定义入口噪音屏蔽词（逗号或换行分隔）")}
          </summary>
          <textarea
            rows={3}
            value={(form.customNoiseKeywords ?? []).join(", ")}
            onChange={(e) => {
              const list = e.target.value.split(/[,，\n]/).map((x) => x.trim()).filter(Boolean);
              onPatchForm((prev) => ({ ...prev, customNoiseKeywords: list }));
            }}
            placeholder={t("例如：求购, 求助, 拼车位, 仅限自提")}
            className="mt-2 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[12px] text-ink-900 outline-none focus:border-brand"
          />
        </details>
      </div>
    </div>
  );
}
