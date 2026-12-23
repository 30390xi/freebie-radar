import { useState } from "react";
import { Activity, Gauge, Loader2 } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import type { Run, SourceQuality } from "../../types.ts";

/** 采集运行记录 + 来源质量榜切换视图。 */
export function OpsRunsTab({
  runs,
  sourceName,
  quality,
  qualityLoading,
  qualityDays,
  onQualityDays,
}: {
  runs: Run[];
  sourceName: (id: string) => string;
  quality: SourceQuality[] | null;
  qualityLoading: boolean;
  qualityDays: number;
  onQualityDays: (d: number) => void;
}) {
  const [view, setView] = useState<"runs" | "quality">("runs");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg bg-canvas p-1 text-[12px]">
          <button
            type="button"
            aria-pressed={view === "runs"}
            onClick={() => setView("runs")}
            className={
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors " +
              (view === "runs" ? "border border-ink-200 bg-surface text-accent" : "border border-transparent text-ink-600 hover:text-ink-950")
            }
          >
            <Activity size={13} /> {t("采集记录 ({n})", { n: runs.length })}
          </button>
          <button
            type="button"
            aria-pressed={view === "quality"}
            onClick={() => setView("quality")}
            className={
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors " +
              (view === "quality" ? "border border-ink-200 bg-surface text-accent" : "border border-transparent text-ink-600 hover:text-ink-950")
            }
          >
            <Gauge size={13} /> {t("来源质量榜")}
          </button>
        </div>

        {view === "quality" && (
          <div className="inline-flex items-center gap-1 rounded-lg bg-canvas p-1 text-[12px]">
            {[
              { d: 1, label: t("24 小时") },
              { d: 7, label: t("7 天") },
              { d: 30, label: t("30 天") },
            ].map((w) => (
              <button
                key={w.d}
                type="button"
                onClick={() => onQualityDays(w.d)}
                className={
                  "rounded-md px-2.5 py-1 font-medium transition-colors " +
                  (qualityDays === w.d ? "bg-surface font-semibold text-accent" : "text-ink-500 hover:text-ink-950")
                }
              >
                {w.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {view === "runs" ? (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="bg-surface-hover text-[11px] tracking-wide text-ink-500 uppercase">
                <tr className="border-b border-ink-200">
                  <th className="px-4 py-2 font-medium">{t("时间")}</th>
                  <th className="px-2 py-2 font-medium">{t("源")}</th>
                  <th className="px-2 py-2 font-medium">{t("抓取")}</th>
                  <th className="px-2 py-2 font-medium">{t("新增")}</th>
                  <th className="px-2 py-2 font-medium">{t("耗时")}</th>
                  <th className="px-4 py-2 font-medium">{t("结果")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {runs.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-hover">
                    <td className="px-4 py-2 font-mono text-[12px] text-ink-500">
                      {r.started_at.replace("T", " ").slice(5, 19)}
                    </td>
                    <td className="px-2 py-2 text-ink-800">{sourceName(r.source_id)}</td>
                    <td className="px-2 py-2 font-mono tabular-nums text-ink-700">{r.fetched}</td>
                    <td className="px-2 py-2 font-mono font-medium tabular-nums text-deal">{r.inserted}</td>
                    <td className="px-2 py-2 font-mono tabular-nums text-ink-500">
                      {r.duration_ms ? (r.duration_ms / 1000).toFixed(1) + "s" : "—"}
                    </td>
                    <td className="max-w-[320px] truncate px-4 py-2 font-mono text-[11px] text-ink-500">
                      {r.error ?? r.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {runs.length === 0 && (
            <div className="px-4 py-10 text-center text-[12px] text-ink-500">{t("暂无采集运行记录")}</div>
          )}
        </div>
      ) : (
        <div className="panel overflow-hidden">
          {qualityLoading && !quality && (
            <div className="flex items-center gap-2 px-4 py-8 text-[13px] text-ink-500">
              <Loader2 size={13} className="animate-spin" /> {t("统计中…")}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[13px]">
              <thead className="bg-surface-hover text-[11px] tracking-wide text-ink-500 uppercase">
                <tr className="border-b border-ink-200">
                  <th className="px-4 py-2 font-medium">{t("源")}</th>
                  <th className="px-2 py-2 text-right font-medium">{t("入库")}</th>
                  <th className="px-2 py-2 text-right font-medium">{t("已审")}</th>
                  <th className="px-2 py-2 text-right font-medium">{t("留存")}</th>
                  <th className="px-2 py-2 font-medium">{t("留存率")}</th>
                  <th className="px-2 py-2 text-right font-medium">{t("平均质量")}</th>
                  <th className="px-2 py-2 text-right font-medium">{t("已推")}</th>
                </tr>
              </thead>
              <tbody>
                {(quality ?? [])
                  .filter((q) => q.total > 0)
                  .sort((a, b) => (a.keepRate ?? 2) - (b.keepRate ?? 2) || b.total - a.total)
                  .map((q) => {
                    const rate = q.keepRate;
                    const pct = rate === null ? null : Math.round(rate * 100);
                    const tone = pct === null ? "text-ink-400" : pct >= 60 ? "text-deal" : pct >= 30 ? "text-ink-700" : "text-alert";
                    return (
                      <tr key={q.id} className="border-b border-ink-100 last:border-0 hover:bg-surface-hover">
                        <td className="px-4 py-2">
                          <div className="text-[12px] font-medium text-ink-900">{q.name}</div>
                          <div className="font-mono text-[11px] text-ink-400">{q.id}</div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-700">{q.total}</td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-500">{q.reviewed}</td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-700">{q.kept}</td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-ink-100">
                              <div
                                className={"h-full rounded-full " + (pct !== null && pct >= 60 ? "bg-deal" : pct !== null && pct >= 30 ? "bg-accent-solid" : "bg-alert-solid")}
                                style={{ width: (pct ?? 0) + "%" }}
                              />
                            </div>
                            <span className={"font-mono text-[12px] tabular-nums " + tone}>
                              {pct === null ? t("未审") : pct + "%"}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-700">
                          {q.avgQuality === null ? "—" : q.avgQuality}
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums text-ink-500">{q.pushed}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {quality && quality.filter((q) => q.total > 0).length === 0 && (
            <div className="px-4 py-10 text-center text-[12px] text-ink-500">{t("这个时间范围内没有采集到条目")}</div>
          )}
        </div>
      )}
    </div>
  );
}
