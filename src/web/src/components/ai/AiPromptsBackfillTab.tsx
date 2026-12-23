import { useState } from "react";
import { Check, ChevronDown, ChevronUp, CircleX, ExternalLink, Loader2, Search, Sparkles, Zap } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { KIND_LABEL, OBTAIN_LABEL, categoryLabel, timeAgo } from "../../lib/sources.ts";
import type { AiPayload, AiSettings } from "../../types.ts";

export type BackfillMode = "pending" | "recent" | "rejected";

/** AI 提示词与补审页签：偏好自适应 + 补充审核规则 + 历史补审/重整 + 最近判定样本。 */
export function AiPromptsBackfillTab({
  form,
  data,
  sourceName,
  backfillMode,
  backfillLimit,
  backfilling,
  reclassifying,
  backfill,
  onPatchForm,
  onBackfillMode,
  onBackfillLimit,
  onRunBackfill,
  onRunReclassify,
  onOpenItem,
}: {
  form: AiSettings;
  data: AiPayload;
  sourceName: (id: string) => string;
  backfillMode: BackfillMode;
  backfillLimit: number;
  backfilling: boolean;
  reclassifying: boolean;
  backfill: { reviewed: number; rejected: number; skippedBlocked?: number; scanned: number; mode?: BackfillMode; error?: string } | null;
  onPatchForm: (updater: (prev: AiSettings) => AiSettings) => void;
  onBackfillMode: (m: BackfillMode) => void;
  onBackfillLimit: (n: number) => void;
  onRunBackfill: () => Promise<void>;
  onRunReclassify: () => Promise<void>;
  onOpenItem?: (id: number) => void;
}) {
  const [showSamples, setShowSamples] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [sampleFilter, setSampleFilter] = useState<"all" | "kept" | "rejected">("all");
  const [sampleQuery, setSampleQuery] = useState("");

  const s = data.settings;
  const st = data.stats;

  const recentFiltered = (st.recent ?? []).filter((r) => {
    if (sampleFilter === "kept" && !r.keep) return false;
    if (sampleFilter === "rejected" && r.keep !== false) return false;
    const q = sampleQuery.trim().toLowerCase();
    if (!q) return true;
    const src = r.sourceId ? sourceName(r.sourceId).toLowerCase() : "";
    return r.title.toLowerCase().includes(q) || r.reason.toLowerCase().includes(q) || src.includes(q);
  });

  return (
    <div className="space-y-4">
      <div className="panel space-y-4 p-4">
        <div className="rounded-lg bg-canvas p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[12px] font-medium text-ink-900">{t("从收藏与关闭自动学习偏好")}</div>
              <div className="mt-0.5 text-[11px] text-ink-500">
                {t("自动提取最近收藏（正样本 ")}{data.feedback?.positive ?? 0}{t(" 条）与手动关闭（负样本 ")}{data.feedback?.negative ?? 0}{t(" 条）作为审核参考")}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-[12px] text-ink-600">
                {t("各取最近")}
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={form.feedbackLimit}
                  onChange={(e) => onPatchForm((prev) => ({ ...prev, feedbackLimit: Number(e.target.value) || 1 }))}
                  className="w-12 rounded border border-ink-200 bg-surface px-1.5 py-0.5 text-center font-mono text-[12px]"
                />
                {t("条")}
              </label>
              <button
                type="button"
                onClick={() => setShowSamples((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-700 hover:bg-ink-100"
              >
                {showSamples ? <ChevronUp size={12} /> : <ChevronDown size={12} />}{t(" 查看样本")}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={form.learnFromFeedback}
                onClick={() => onPatchForm((prev) => ({ ...prev, learnFromFeedback: !prev.learnFromFeedback }))}
                className={
                  "rounded-lg border px-3 py-1 text-[12px] font-medium transition-colors " +
                  (form.learnFromFeedback ? "border-deal-border bg-deal-subtle text-deal" : "border-ink-200 bg-ink-100 text-ink-600")
                }
              >
                {form.learnFromFeedback ? t("自动学习中") : t("已关闭")}
              </button>
            </div>
          </div>

          {showSamples && (
            <div className="mt-3 grid gap-2.5 border-t border-ink-200 pt-2.5 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-[11px] font-medium text-deal">{t("注入的正样本（最近收藏）")}</div>
                <ul className="space-y-1 text-[12px] text-ink-700">
                  {(data.feedback?.positiveSamples ?? []).map((sample, idx) => <li key={idx} className="truncate">· {sample}</li>)}
                  {!(data.feedback?.positiveSamples?.length) && <li className="text-ink-400">{t("暂无收藏样本")}</li>}
                </ul>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-alert">{t("注入的负样本（最近关闭）")}</div>
                <ul className="space-y-1 text-[12px] text-ink-700">
                  {(data.feedback?.negativeSamples ?? []).map((sample, idx) => <li key={idx} className="truncate">· {sample}</li>)}
                  {!(data.feedback?.negativeSamples?.length) && <li className="text-ink-400">{t("暂无关闭样本")}</li>}
                </ul>
              </div>
            </div>
          )}
        </div>

        <label className="block">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-800">
              {t("补充审核规则（推荐 · 自动追加在系统默认口径后，不破坏 JSON 格式）")}
            </span>
            <span className="text-[11px] text-ink-500">{t("可随时追加偏好，如「需要绑信用卡的判 false」「AI 模型免费额度一律留」")}</span>
          </div>
          <textarea
            value={form.extraPrompt}
            onChange={(e) => onPatchForm((prev) => ({ ...prev, extraPrompt: e.target.value }))}
            rows={3}
            placeholder={t("例如：1. 需要企业认证/营业执照的活动判 keep=false；2. 开源免费 AI 接口/白嫖算力券优先给 quality=5...")}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 text-[12px] leading-relaxed text-ink-800 outline-none focus:border-brand"
          />
        </label>

        <div>
          <button
            type="button"
            onClick={() => setShowPrompt((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            <Zap size={13} />
            {showPrompt ? t("收起完整主提示词") : t("高级：自定义完整主提示词")}
          </button>
          {showPrompt && (
            <div className="mt-3 border-t border-ink-100 pt-3">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[12px] font-medium text-ink-700">
                  {t("完整系统主提示词")}
                  {s.promptIsDefault ? (
                    <span className="ml-1 font-normal text-ink-500">{t("（当前使用内置默认，留空可随时吃满版本更新）")}</span>
                  ) : (
                    <span className="ml-1 font-normal text-accent">{t("（已完全自定义覆盖）")}</span>
                  )}
                </span>
                {(form.systemPrompt || !s.promptIsDefault) && (
                  <button
                    type="button"
                    onClick={() => onPatchForm((prev) => ({ ...prev, systemPrompt: "" }))}
                    className="text-[12px] font-medium text-accent hover:underline"
                  >
                    {t("恢复默认主提示词")}
                  </button>
                )}
              </div>
              <textarea
                value={form.systemPrompt || (s.promptIsDefault ? s.defaultPrompt : "")}
                onChange={(e) => onPatchForm((prev) => ({ ...prev, systemPrompt: e.target.value }))}
                rows={10}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-2 font-mono text-[12px] leading-relaxed text-ink-800 outline-none focus:border-brand"
              />
            </div>
          )}
        </div>
      </div>

      {/* 历史补审与 0 Token 重整 */}
      <div className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-ink-900">{t("历史补审与 0 Token 重整")}</h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={backfillMode}
              onChange={(e) => onBackfillMode(e.target.value as BackfillMode)}
              className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-800 outline-none focus:border-brand"
            >
              <option value="pending">{t("仅补审未审条目")}</option>
              <option value="recent">{t("重审近期条目")}</option>
              <option value="rejected">{t("复核已拦截条目")}</option>
            </select>
            <select
              value={backfillLimit}
              onChange={(e) => onBackfillLimit(Number(e.target.value))}
              className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-800 outline-none focus:border-brand"
            >
              <option value={50}>{t("50 条")}</option>
              <option value={200}>{t("200 条")}</option>
              <option value={500}>{t("500 条")}</option>
            </select>
            <button
              type="button"
              onClick={() => void onRunBackfill()}
              disabled={backfilling || !s.ready}
              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50"
            >
              {backfilling ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              {t("立即执行")}
            </button>
            <button
              type="button"
              onClick={() => void onRunReclassify()}
              disabled={reclassifying}
              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50"
            >
              {reclassifying ? <Loader2 size={12} className="animate-spin" /> : null}
              {t("重整分类 (0 Token)")}
            </button>
          </div>
        </div>

        {backfill && (
          <div className="rounded-lg bg-canvas p-3 text-[12px] text-ink-700">
            {t("执行完成（")}{backfill.mode ?? "pending"}{t("）：扫描 ")}{backfill.scanned}{t(" 条，判定 ")}{backfill.reviewed}{t(" 条（通过 ")}
            {backfill.reviewed - backfill.rejected}{t(" / 拦掉 ")}{backfill.rejected}{t("）")}
            {backfill.skippedBlocked ? <span className="text-ink-500">{t(" · 已跳过 ")}{backfill.skippedBlocked}{t(" 条命中全局屏蔽词（省额度）")}</span> : null}
            {backfill.error && <span className="text-alert"> · {backfill.error}</span>}
          </div>
        )}
      </div>

      {/* 最近判定样本 */}
      <div className="panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-ink-900">{t("最近判定样本")}</h3>
            <span className="text-[12px] text-ink-500">{t("按实际 AI 判定时间倒序，展示最近 {n} 条", { n: st.recent.length })}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-md bg-canvas p-0.5 text-[12px]">
              {[
                { key: "all" as const, label: t("全部 {n}", { n: st.recent.length }) },
                { key: "kept" as const, label: t("通过 {n}", { n: st.recent.filter((r) => r.keep).length }) },
                { key: "rejected" as const, label: t("拦截 {n}", { n: st.recent.filter((r) => r.keep === false).length }) },
              ].map((tabItem) => (
                <button
                  key={tabItem.key}
                  type="button"
                  aria-pressed={sampleFilter === tabItem.key}
                  onClick={() => setSampleFilter(tabItem.key)}
                  className={
                    "rounded px-2 py-0.5 font-medium transition-colors " +
                    (sampleFilter === tabItem.key ? "bg-surface font-semibold text-accent" : "text-ink-500 hover:text-ink-950")
                  }
                >
                  {tabItem.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-ink-400" />
              <input
                value={sampleQuery}
                onChange={(e) => setSampleQuery(e.target.value)}
                placeholder={t("搜标题 / 理由 / 来源")}
                className="w-40 rounded-md border border-ink-200 bg-surface py-1 pr-2 pl-6 text-[12px] text-ink-800 outline-none focus:border-brand"
              />
            </div>
          </div>
        </div>

        <div className="divide-y divide-ink-100">
          {recentFiltered.map((r) => (
            <div key={r.id} className="py-2.5 first:pt-1 last:pb-1">
              <div className="flex items-start gap-2">
                <span className={"mt-0.5 shrink-0 " + (r.keep ? "text-deal" : "text-alert")}>
                  {r.keep ? <Check size={13} /> : <CircleX size={13} />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    {onOpenItem ? (
                      <button
                        type="button"
                        onClick={() => onOpenItem(r.id)}
                        className="group inline-flex min-w-0 flex-1 items-center gap-1 text-left text-[13px] font-medium text-ink-900 hover:text-accent hover:underline"
                      >
                        <span className="truncate">{r.title}</span>
                        <ExternalLink size={11} className="shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
                      </button>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-900">{r.title}</span>
                    )}
                    <span className="shrink-0 font-mono text-[11px] text-ink-400">{r.reviewedAt ? timeAgo(r.reviewedAt) : ""}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {r.sourceId && <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-600">{sourceName(r.sourceId)}</span>}
                    {r.kind && r.kind !== "noise" && <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-medium text-accent">{t(KIND_LABEL[r.kind] ?? r.kind)}</span>}
                    {r.category && <span className="rounded bg-ink-100 px-1.5 py-0.5 text-ink-600">{t(categoryLabel(r.category))}</span>}
                    {r.obtain && r.obtain !== "free" && <span className="rounded bg-code-subtle px-1.5 py-0.5 text-code">{t(OBTAIN_LABEL[r.obtain] ?? r.obtain)}</span>}
                    {typeof r.quality === "number" && <span className="rounded bg-brand-subtle px-1.5 py-0.5 font-mono text-accent">★{r.quality}</span>}
                    <span className="font-mono text-ink-400">{Math.round(r.score)}{t(" 分")}</span>
                    {r.reason && <span className={"ml-0.5 " + (r.keep ? "text-ink-600" : "text-alert/90")}>· {r.reason}</span>}
                  </div>
                </div>
              </div>
            </div>
          ))}
          {!recentFiltered.length && (
            <div className="py-6 text-center text-[12px] text-ink-500">
              {st.recent.length ? t("没有匹配的样本") : t("还没有判定记录")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
