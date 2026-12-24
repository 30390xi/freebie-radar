import type { ComponentType } from "react";
import { BellRing, Bot, Info, ListOrdered, Loader2, RotateCcw, Send, Settings2 } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import type { AiFallbackMode, PushPayload, PushSettings } from "../../types.ts";

export type NumberFieldProps = {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onCommit: (v: number) => void;
};

export function PushToggleRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="flex w-full items-center justify-between gap-3 rounded-lg bg-canvas px-3.5 py-2.5 text-left transition-colors hover:bg-surface-hover"
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink-900">{label}</div>
        {hint && <div className="mt-0.5 text-[11px] leading-snug text-ink-500">{hint}</div>}
      </div>
      <span className={"relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors " + (value ? "bg-solid" : "bg-ink-300")}>
        <span className={"inline-block h-3.5 w-3.5 transform rounded-full bg-knob transition-transform " + (value ? "translate-x-4.5" : "translate-x-0.5")} />
      </span>
    </button>
  );
}

/** 推送渠道与时机页签：总开关/渠道状态/快捷测试 + AI 协同与推送时机（草稿统一保存）。 */
export function PushChannelsTab({
  draft,
  payload,
  busy,
  NumberField,
  onPatch,
  onResetDefaults,
  onFlush,
  onTest,
}: {
  draft: PushSettings;
  payload: PushPayload;
  busy: string | null;
  NumberField: ComponentType<NumberFieldProps>;
  onPatch: (patch: Partial<PushSettings>) => void;
  onResetDefaults: () => Promise<void>;
  onFlush: () => Promise<void>;
  onTest: () => Promise<void>;
}) {
  const stats = payload.stats;

  return (
    <div className="space-y-4">
      {/* 总开关 + 通道状态条 */}
      <section className="panel flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="flex flex-wrap items-center gap-5">
          <div className="flex items-center gap-3">
            <div className={`grid h-10 w-10 place-items-center rounded-lg ${draft.enabled ? "bg-deal-subtle text-deal" : "bg-ink-100 text-ink-500"}`}>
              <BellRing size={18} />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-ink-950">
                {draft.deliverVia === "webhook" ? "Webhook" : "Telegram"} {t("自动推送")}
              </div>
              <div className="text-[12px] text-ink-500">
                {draft.enabled
                  ? payload.quiet
                    ? t("开启中 · 处于免打扰时段（{action}）", { action: draft.quietAction === "drop" ? t("直接跳过") : t("转攒批队列") })
                    : t("实时监控中 · {mode}", { mode: draft.pushTiming === "wait_ai" ? t("先过 AI 再推") : t("极速抢码先推后审") })
                  : t("已暂停推送，仅本地收集入库")}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-[12px]">
            <div>
              <span className="block font-mono text-[18px] font-semibold tabular-nums text-ink-950">
                {stats?.pushedLastHour ?? 0}/{draft.maxPerHour}
              </span>
              <span className="text-ink-500">{t("本小时额度")}</span>
            </div>
            <div>
              <span className="block font-mono text-[18px] font-semibold tabular-nums text-ink-950">
                {stats?.pushedLast24h ?? 0}
              </span>
              <span className="text-ink-500">{t("24小时已推")}</span>
            </div>
            <div>
              <span className="block font-mono text-[18px] font-semibold tabular-nums text-accent">
                {stats?.queued ?? 0}
              </span>
              <span className="text-ink-500">{t("攒批队列")}</span>
            </div>
            {(stats?.failures ?? 0) > 0 && (
              <div>
                <span className="block font-mono text-[18px] font-semibold tabular-nums text-alert">{stats.failures}</span>
                <span className="text-ink-500">{t("推送失败")}</span>
              </div>
            )}
            {(stats?.givenUp ?? 0) > 0 && (
              <div>
                <span className="block font-mono text-[18px] font-semibold tabular-nums text-alert">{stats.givenUp}</span>
                <span className="text-ink-500">{t("已放弃重试")}</span>
              </div>
            )}
            {(stats?.permanentlyFailed ?? 0) > 0 && (
              <div>
                <span className="block font-mono text-[18px] font-semibold tabular-nums text-alert">{stats.permanentlyFailed}</span>
                <span className="text-ink-500">{t("永久失败")}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void onTest()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            {busy === "test" ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} {t("发测试消息")}
          </button>
          <button
            type="button"
            onClick={() => void onFlush()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
          >
            {busy === "flush" ? <Loader2 size={13} className="animate-spin" /> : <ListOrdered size={13} />} {t("立即发攒批")}
          </button>
          {payload.defaults && (
            <button
              type="button"
              onClick={() => void onResetDefaults()}
              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-600 hover:bg-ink-100"
            >
              <RotateCcw size={13} /> {t("恢复默认")}
            </button>
          )}
          <button
            type="button"
            onClick={() => onPatch({ enabled: !draft.enabled })}
            className={
              "inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-[13px] font-medium transition-colors " +
              (draft.enabled
                ? "border-deal-border bg-deal-subtle text-deal"
                : "border-ink-200 bg-ink-100 text-ink-600 hover:bg-ink-200")
            }
          >
            <Settings2 size={14} /> {draft.enabled ? t("推送已开启（点击暂停）") : t("推送已关闭（点击开启）")}
          </button>
        </div>
      </section>

      {!payload.ready && (
        <div className="flex items-start gap-2 rounded-md border border-ink-200 bg-canvas-subtle px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-600">
          <Info size={14} className="mt-0.5 shrink-0 text-ink-400" aria-hidden="true" />
          <span>{t("当前渠道尚未就绪。个人用户请先在「我的」保存渠道凭据；自建站请检查服务端推送配置。规则可以先保存，但不会发送消息。")}</span>
        </div>
      )}

      {/* 推送时机与 AI 协同 */}
      <section className="panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
            <Bot size={15} className="text-accent" /> {t("推送时机与 AI 协同策略")}
          </div>
          <span className="text-[12px] text-ink-500">{t("模型连接、规则初筛与提示词请在「AI 引擎」页配置")}</span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => onPatch({ pushTiming: "wait_ai" })}
            className={
              "rounded-lg border px-3.5 py-2.5 text-left transition-colors " +
              (draft.pushTiming === "wait_ai"
                ? "border-brand-border bg-brand-subtle text-accent"
                : "border-ink-200 bg-surface-hover text-ink-700 hover:bg-ink-100")
            }
          >
            <div className="text-[13px] font-semibold">{t("推送前先过 AI（推荐）")}</div>
            <div className="mt-0.5 text-[12px] font-normal text-ink-500">
              {t("新条目先同步等待 AI 验真再发 Telegram，多等 1~3 秒，精准拦掉新闻/更新公告")}
            </div>
          </button>
          <button
            type="button"
            onClick={() => onPatch({ pushTiming: "instant_first" })}
            className={
              "rounded-lg border px-3.5 py-2.5 text-left transition-colors " +
              (draft.pushTiming === "instant_first"
                ? "border-brand-border bg-brand-subtle text-accent"
                : "border-ink-200 bg-surface-hover text-ink-700 hover:bg-ink-100")
            }
          >
            <div className="text-[13px] font-semibold">{t("极速抢码先推后审")}</div>
            <div className="mt-0.5 text-[12px] font-normal text-ink-500">
              {t("高分/兑换码 0 延迟立刻发出，AI 随后在后台异步补齐结论与分类")}
            </div>
          </button>
        </div>

        {draft.pushTiming === "wait_ai" && (
          <NumberField
            label={t("推送前同步等待审核条数上限")}
            hint={t("单轮采集最多同步等多少条过 AI 后立刻判定推送；超出条数转入后台队列，审完后按下方开关决定是否补推")}
            value={draft.syncPrePushLimit}
            min={5}
            max={60}
            step={1}
            suffix={t(" 条/轮")}
            onCommit={(v) => onPatch({ syncPrePushLimit: v })}
          />
        )}

        <div>
          <div className="mb-1.5 text-[12px] font-medium text-ink-700">{t("AI 兜底与过滤模式（当某条尚无 AI 结论或被 AI 拒绝时）")}</div>
          <div className="grid gap-2 sm:grid-cols-3">
            {[
              { key: "strict" as AiFallbackMode, title: t("严进模式（宁缺毋滥）"), desc: t("启用 AI 时必须明确判为真福利才推；超时/未审到不推（AI 未启用时按规则放行）") },
              { key: "rule_fallback" as AiFallbackMode, title: t("均衡兜底（推荐）"), desc: t("AI 明确拒绝的拦掉；未出结果时，含兑换码或高分福利信号才放行") },
              { key: "ignore_ai" as AiFallbackMode, title: t("仅用规则（忽略 AI）"), desc: t("不以 AI 结论拦推送，只按屏蔽词、评分、价格与获取方式过滤") },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => onPatch({ aiFallbackMode: opt.key })}
                className={
                  "rounded-lg border px-3 py-2 text-left transition-colors " +
                  (draft.aiFallbackMode === opt.key
                    ? "border-brand-border bg-brand-subtle text-accent"
                    : "border-ink-200 bg-surface-hover text-ink-700 hover:bg-ink-100")
                }
              >
                <div className="text-[12px] font-semibold">{opt.title}</div>
                <div className="mt-0.5 text-[11px] leading-snug text-ink-500">{opt.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-3">
          <PushToggleRow
            label={t("后台补审通过后自动补推")}
            hint={t("超出同步上限或极速模式补审确认真福利时，自动补入推送管道（不会重复推已发条目）")}
            value={draft.pushAfterBackfill}
            onChange={(v) => onPatch({ pushAfterBackfill: v })}
          />
          <PushToggleRow
            label={t("订阅命中优先直推")}
            hint={t("命中「我的订阅」关键词立刻单条直发")}
            value={draft.prioritizeSubscribed}
            onChange={(v) => onPatch({ prioritizeSubscribed: v })}
          />
          <PushToggleRow
            label={t("同步应用到每日精选")}
            hint={t("每日早报也遵守价格、分类、源与 AI 条件")}
            value={draft.applyToDigest}
            onChange={(v) => onPatch({ applyToDigest: v })}
          />
        </div>
      </section>
    </div>
  );
}
