import { t } from "../../lib/i18n.ts";
import type { PushLogItem } from "../../types.ts";

/** 投递日志页签：最近推送记录与失败状态排查。 */
export function PushLogsTab({ logs }: { logs: PushLogItem[] }) {
  return (
    <section className="panel overflow-hidden">
      <div className="border-b border-ink-100 px-5 py-3.5 text-[14px] font-semibold text-ink-950">
        {t("最近推送记录（{n}）", { n: logs.length })}
      </div>
      <div className="max-h-[520px] divide-y divide-ink-100 overflow-auto">
        {logs.length === 0 && (
          <div className="px-5 py-10 text-center text-[12px] text-ink-500">{t("还没有历史推送记录")}</div>
        )}
        {logs.map((l) => (
          <div key={l.id} className="px-5 py-3">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px]">
              <span
                className={
                  "rounded-md px-2 py-0.5 font-medium " +
                  (l.kind === "instant"
                    ? "bg-code-subtle text-code"
                    : l.kind === "batch"
                      ? "bg-brand-subtle text-accent"
                      : "bg-ink-100 text-ink-700")
                }
              >
                {l.kind === "instant" ? t("即时推送") : l.kind === "batch" ? t("攒批推送") : l.kind}
              </span>
              <span className="font-mono text-ink-500">{l.created_at.replace("T", " ").slice(5, 19)}</span>
              <span className="text-ink-600">{t("{n} 条", { n: l.count })}</span>
              {l.ok === 0 && <span className="rounded bg-alert-subtle px-1.5 py-0.5 text-alert">{t("发送失败")}</span>}
              {l.reason && <span className="truncate text-ink-500">{t("· 因为 {reason}", { reason: l.reason })}</span>}
            </div>
            <pre className="max-h-[72px] overflow-hidden font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-600">
              {(l.text ?? "").slice(0, 240)}
              {(l.text ?? "").length > 240 ? "…" : ""}
            </pre>
            {l.error && <div className="mt-1 font-mono text-[11px] text-alert">{l.error}</div>}
          </div>
        ))}
      </div>
    </section>
  );
}
