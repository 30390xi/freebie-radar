import type { ComponentType } from "react";
import { Clock, Moon, Zap } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import type { PushPayload, PushSettings } from "../../types.ts";
import { PushToggleRow, type NumberFieldProps } from "./PushChannelsTab.tsx";

/** 免打扰与高级页签：免打扰/频率控制/阈值 + 折叠消息元素自定义。 */
export function PushQuietTab({
  draft,
  payload,
  NumberField,
  onPatch,
}: {
  draft: PushSettings;
  payload: PushPayload;
  NumberField: ComponentType<NumberFieldProps>;
  onPatch: (patch: Partial<PushSettings>) => void;
}) {
  const [quietFrom = "23:30", quietTo = "08:00"] = (draft.quietHours || "23:30-08:00").split("-");

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* 夜间免打扰与频率限制 */}
      <section className="panel space-y-3 p-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <Clock size={15} className="text-accent" /> {t("频率控制与夜间免打扰")}
        </div>

        <div className="space-y-2.5 rounded-lg bg-canvas p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-900">
              <Moon size={13} className="text-ink-500" /> {t("夜间免打扰时段")}
            </span>
            <div className="flex items-center gap-2">
              <span className={`text-[12px] font-medium ${payload.quiet ? "text-code" : "text-ink-500"}`}>
                {!draft.quietEnabled ? t("未启用") : payload.quiet ? t("免打扰中") : t("正常推送时段")}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={draft.quietEnabled}
                aria-label={t("夜间免打扰时段")}
                onClick={() => onPatch({ quietEnabled: !draft.quietEnabled })}
                className={"relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors " + (draft.quietEnabled ? "bg-solid" : "bg-ink-300")}
              >
                <span className={"inline-block h-3.5 w-3.5 transform rounded-full bg-knob transition-transform " + (draft.quietEnabled ? "translate-x-4.5" : "translate-x-0.5")} />
              </button>
            </div>
          </div>

          {draft.quietEnabled && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="time"
                  value={quietFrom}
                  onChange={(e) => onPatch({ quietHours: `${e.target.value}-${quietTo}` })}
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <span className="text-ink-400">{t("至")}</span>
                <input
                  type="time"
                  value={quietTo}
                  onChange={(e) => onPatch({ quietHours: `${quietFrom}-${e.target.value}` })}
                  className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                <select
                  value={draft.timezone}
                  onChange={(e) => onPatch({ timezone: e.target.value })}
                  className="ml-auto rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-800 outline-none focus:border-brand"
                >
                  <option value="Asia/Shanghai">{t("北京时间 (UTC+8)")}</option>
                  <option value="Asia/Tokyo">{t("东京时间 (UTC+9)")}</option>
                  <option value="UTC">UTC</option>
                  <option value="America/New_York">{t("美东时间")}</option>
                  <option value="Europe/London">{t("伦敦时间")}</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { key: "batch" as const, label: t("转入攒批早上发") },
                  { key: "drop" as const, label: t("静默期直接跳过") },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => onPatch({ quietAction: opt.key })}
                    className={
                      "rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors " +
                      (draft.quietAction === opt.key ? "border-brand-border bg-brand-subtle text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                    }
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <NumberField
          label={t("每小时推送上限")}
          hint={t("含单发与攒批条数总和（1~200）")}
          value={draft.maxPerHour}
          min={1}
          max={200}
          suffix={t(" 条")}
          onCommit={(v) => onPatch({ maxPerHour: v })}
        />

        <div className="grid gap-2 sm:grid-cols-2">
          <NumberField label={t("单轮最多即时发")} value={draft.maxPerInstant} min={1} max={10} suffix={t(" 条")} onCommit={(v) => onPatch({ maxPerInstant: v })} />
          <NumberField label={t("单批最多合并发")} value={draft.maxPerBatch} min={1} max={20} suffix={t(" 条")} onCommit={(v) => onPatch({ maxPerBatch: v })} />
        </div>

        <label className="block rounded-lg bg-canvas px-3.5 py-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-ink-900">{t("攒批周期（保存后重建定时器）")}</span>
            <span className="font-mono text-[12px] text-accent">
              {draft.batchIntervalMin === 0 ? t("已关闭") : t("每 {n} 分钟", { n: draft.batchIntervalMin })}
            </span>
          </div>
          <select
            value={draft.batchIntervalMin}
            onChange={(e) => onPatch({ batchIntervalMin: Number(e.target.value) })}
            className="mt-2 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
          >
            <option value={0}>{t("关闭攒批")}</option>
            <option value={5}>{t("每 5 分钟")}</option>
            <option value={10}>{t("每 10 分钟")}</option>
            <option value={15}>{t("每 15 分钟")}</option>
            <option value={30}>{t("每 30 分钟")}</option>
            <option value={60}>{t("每 1 小时")}</option>
            <option value={120}>{t("每 2 小时")}</option>
          </select>
        </label>
      </section>

      {/* 触发阈值与消息格式 */}
      <section className="panel space-y-3 p-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <Zap size={15} className="text-accent" /> {t("触发阈值与消息格式")}
        </div>

        <NumberField
          label={t("立即单发阈值 ≥")}
          hint={t("达到此分数马上单条发出，不等攒批")}
          value={draft.instantScore}
          min={0}
          max={100}
          step={5}
          suffix={t(" 分")}
          onCommit={(v) => onPatch({ instantScore: v })}
        />
        <NumberField
          label={t("攒批合发阈值 ≥")}
          hint={t("低于立即阈值的先入攒批队列定时合并发（自动 ≤ 立即阈值 {n} 分）", { n: draft.instantScore })}
          value={draft.batchScore}
          min={0}
          max={draft.instantScore}
          step={5}
          suffix={t(" 分")}
          onCommit={(v) => onPatch({ batchScore: v })}
        />

        <div className="grid gap-2 sm:grid-cols-2">
          <PushToggleRow label={t("含兑换码直推")} value={draft.instantOnCodes} onChange={(v) => onPatch({ instantOnCodes: v })} />
          <PushToggleRow label={t("限量/名额直推")} value={draft.instantOnUrgent} onChange={(v) => onPatch({ instantOnUrgent: v })} />
        </div>

        <details className="rounded-lg bg-canvas px-3.5 py-2.5 text-[12px]">
          <summary className="cursor-pointer select-none font-medium text-ink-800 hover:text-ink-950">
            {t("高级：消息内容字段与自定义前缀")}
          </summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <PushToggleRow label={t("带价格")} value={draft.includePrice} onChange={(v) => onPatch({ includePrice: v })} />
              <PushToggleRow label={t("带截止日")} value={draft.includeDeadline} onChange={(v) => onPatch({ includeDeadline: v })} />
              <PushToggleRow label={t("带评分")} value={draft.includeScore} onChange={(v) => onPatch({ includeScore: v })} />
              <PushToggleRow label={t("带获取方式")} value={draft.includeObtain} onChange={(v) => onPatch({ includeObtain: v })} />
              <PushToggleRow label={t("带 AI 理由")} value={draft.includeAiReason} onChange={(v) => onPatch({ includeAiReason: v })} />
              <PushToggleRow label={t("跨源去重")} value={draft.dedupeByTitle} onChange={(v) => onPatch({ dedupeByTitle: v })} />
            </div>
            <label className="block">
              <span className="text-[12px] font-medium text-ink-900">{t("自定义消息头前缀（留空用默认）")}</span>
              <input
                value={draft.customHeader}
                onChange={(e) => onPatch({ customHeader: e.target.value })}
                placeholder={t("例如：🛰 资源雷达 · 精选")}
                maxLength={60}
                className="mt-1.5 w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
              />
            </label>
          </div>
        </details>
      </section>
    </div>
  );
}
