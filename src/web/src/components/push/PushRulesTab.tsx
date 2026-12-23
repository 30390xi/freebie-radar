import { useState } from "react";
import { Check, Eye, Languages, Loader2, SlidersHorizontal, Sparkles } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import {
  CATEGORY_DESC,
  CATEGORY_GROUPS,
  CATEGORY_LABEL,
  KIND_LABEL,
  KIND_ORDER,
  OBTAIN_LABEL,
  categoriesForPreset,
  type ChannelConfig,
} from "../../lib/sources.ts";
import type { PushPreview, PushSettings, PushSourceMode, Source } from "../../types.ts";
import { PushRoutesSection } from "./PushRoutesSection.tsx";

const PRICE_CAPS: { label: string; value: number | null }[] = [
  { label: t("不限价格"), value: null },
  { label: t("只推白嫖"), value: 0 },
  { label: t("≤ 5 元"), value: 5 },
  { label: t("≤ 10 元"), value: 10 },
  { label: t("≤ 30 元"), value: 30 },
  { label: t("≤ 100 元"), value: 100 },
];

const AGE_OPTIONS: { label: string; hours: number }[] = [
  { label: t("24 小时内"), hours: 24 },
  { label: t("72 小时内（默认）"), hours: 72 },
  { label: t("7 天内"), hours: 168 },
  { label: t("30 天内"), hours: 720 },
  { label: t("不限时间"), hours: 0 },
];

const REJECT_LABELS: { key: string; label: string }[] = [
  { key: "hidden", label: t("个人已关闭") },
  { key: "blocked", label: t("屏蔽词") },
  { key: "duplicate", label: t("跨源去重") },
  { key: "stale", label: t("超新帖时效") },
  { key: "source", label: t("数据源限制") },
  { key: "lang", label: t("语言不符") },
  { key: "kind", label: t("内容形态") },
  { key: "category", label: t("分类不符") },
  { key: "price", label: t("超价格上限") },
  { key: "ai", label: t("AI 审核拦截") },
  { key: "obtain", label: t("获取方式") },
  { key: "route", label: t("未命中路由") },
  { key: "lowScore", label: t("低于推送分") },
];

/** 推送规则与试算页签：价格/语言/时效/形态/分类/获取方式/专题路由 + 源范围折叠 + 实时预览。 */
export function PushRulesTab({
  draft,
  sources,
  channels,
  preview,
  busy,
  onPatch,
  onPreview,
  onConfirm,
}: {
  draft: PushSettings;
  sources: Source[];
  channels: ChannelConfig[];
  preview: PushPreview | null;
  busy: string | null;
  onPatch: (patch: Partial<PushSettings>) => void;
  onPreview: () => Promise<void>;
  onConfirm: (msg: string) => Promise<boolean>;
}) {
  const [customPriceDraft, setCustomPriceDraft] = useState(
    draft.maxPrice !== null && ![0, 5, 10, 30, 100].includes(draft.maxPrice) ? String(draft.maxPrice) : "",
  );

  const enabledSources = sources.filter((src) => src.enabled);

  const toggleCategory = (cat: string) => {
    const exists = draft.categories.includes(cat);
    onPatch({ categories: exists ? draft.categories.filter((c) => c !== cat) : [...draft.categories, cat] });
  };

  const toggleSourceId = (id: string) => {
    const exists = draft.sourceIds.includes(id);
    onPatch({ sourceIds: exists ? draft.sourceIds.filter((x) => x !== id) : [...draft.sourceIds, id] });
  };

  return (
    <div className="space-y-4">
      <section className="panel space-y-4 p-5">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <SlidersHorizontal size={15} className="text-accent" /> {t("推送内容筛选条件")}
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-lg bg-canvas p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-ink-900">{t("最高推送价格")}</span>
              <span className="font-mono text-[12px] text-accent">
                {draft.maxPrice === null ? t("不限") : draft.maxPrice === 0 ? t("完全白嫖") : t("≤ {n} 元", { n: draft.maxPrice })}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {PRICE_CAPS.map((p) => {
                const active = draft.maxPrice === p.value;
                return (
                  <button
                    key={String(p.value)}
                    type="button"
                    onClick={() => onPatch({ maxPrice: p.value })}
                    className={
                      "rounded-lg border px-2 py-1.5 text-[12px] font-medium transition-colors " +
                      (active ? "border-brand-border bg-brand-subtle text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                    }
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                max={10000}
                step={1}
                value={customPriceDraft}
                onChange={(e) => setCustomPriceDraft(e.target.value)}
                placeholder={t("自定义金额(元)")}
                className="min-w-0 flex-1 rounded-lg border border-ink-200 bg-surface px-2 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
              />
              <button
                type="button"
                onClick={() => {
                  const n = Number(customPriceDraft);
                  if (customPriceDraft.trim() !== "" && Number.isFinite(n) && n >= 0) onPatch({ maxPrice: n });
                }}
                className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
              >
                {t("应用")}
              </button>
            </div>
          </div>

          <div className="rounded-lg bg-canvas p-3.5">
            <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-ink-900">
              <Languages size={14} className="text-ink-500" /> {t("语言过滤")}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { key: "all" as const, label: t("中英都推") },
                { key: "zh" as const, label: t("仅中文源") },
                { key: "en" as const, label: t("仅英文源") },
              ].map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => onPatch({ langMode: o.key })}
                  className={
                    "rounded-lg border px-2 py-1.5 text-[12px] font-medium transition-colors " +
                    (draft.langMode === o.key ? "border-brand-border bg-brand-subtle text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {o.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-snug text-ink-500">
              {t("自动按标题中文占比识别；英文条目可附带 EN 标签并折算人民币价格。")}
            </p>
          </div>

          <div className="rounded-lg bg-canvas p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-ink-900">{t("新帖时效闸门")}</span>
              <span className="font-mono text-[12px] text-accent">{draft.maxAgeHours <= 0 ? t("不限") : `${draft.maxAgeHours}h`}</span>
            </div>
            <select
              value={AGE_OPTIONS.some((o) => o.hours === draft.maxAgeHours) ? draft.maxAgeHours : "custom"}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) onPatch({ maxAgeHours: v });
              }}
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-900 outline-none focus:border-brand"
            >
              {AGE_OPTIONS.map((o) => <option key={o.hours} value={o.hours}>{o.label}</option>)}
              {!AGE_OPTIONS.some((o) => o.hours === draft.maxAgeHours) && (
                <option value="custom">{t("自定义：{h} 小时内", { h: draft.maxAgeHours })}</option>
              )}
            </select>
            <p className="mt-2 text-[11px] leading-snug text-ink-500">
              {t("拦截发布时间过久的老帖重复当新羊毛推，避免老论坛顶帖刷屏。")}
            </p>
          </div>
        </div>

        {/* 内容形态 */}
        <div className="rounded-lg bg-canvas p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-ink-900">{t("只推哪些内容形态（不勾选表示全部有效形态）")}</span>
            {(draft.kinds?.length ?? 0) > 0 && (
              <button type="button" onClick={() => onPatch({ kinds: [] })} className="text-[12px] font-medium text-accent hover:underline">
                {t("恢复全部形态")}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {KIND_ORDER.map((key) => {
              const checked = (draft.kinds ?? []).includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onPatch({ kinds: checked ? (draft.kinds ?? []).filter((x) => x !== key) : [...(draft.kinds ?? []), key] })}
                  className={
                    "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] transition-colors " +
                    (checked ? "border-brand-border bg-brand-subtle font-medium text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {checked && <Check size={12} />} {t(KIND_LABEL[key] ?? key)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 分类白名单 */}
        <div className="rounded-lg bg-canvas p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-ink-900">{t("只推哪些分类（不勾选表示全部分类都推）")}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-ink-500">{t("套用主页频道：")}</span>
              {channels.map((ch) => {
                const applied = categoriesForPreset(ch.key, channels);
                const same = draft.categories.length === applied.length && applied.every((c) => draft.categories.includes(c));
                return (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => onPatch({ categories: applied })}
                    className={
                      "rounded border px-2 py-0.5 text-[12px] transition-colors " +
                      (same ? "border-brand-border bg-brand-subtle font-medium text-accent" : "border-ink-200 bg-surface text-ink-600 hover:border-brand-border hover:text-accent")
                    }
                  >
                    {t(ch.label)}
                  </button>
                );
              })}
              {draft.categories.length > 0 && (
                <button type="button" onClick={() => onPatch({ categories: [] })} className="text-[12px] font-medium text-accent hover:underline">
                  {t("恢复全部分类")}
                </button>
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            {CATEGORY_GROUPS.map((group) => (
              <div key={group.key} className="flex flex-wrap items-center gap-1.5">
                <span className="w-[62px] shrink-0 text-[11px] text-ink-400">{t(group.label)}</span>
                {group.categories.map((key) => {
                  const checked = draft.categories.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      title={CATEGORY_DESC[key]}
                      onClick={() => toggleCategory(key)}
                      className={
                        "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] transition-colors " +
                        (checked ? "border-brand-border bg-brand-subtle font-medium text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                      }
                    >
                      {checked && <Check size={12} />} {t(CATEGORY_LABEL[key] ?? key)}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* 获取方式 */}
        <div className="rounded-lg bg-canvas p-3.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-ink-900">{t("只推这些获取方式（都不选表示不限制）")}</span>
            {draft.obtainModes.length > 0 && (
              <button type="button" onClick={() => onPatch({ obtainModes: [] })} className="text-[12px] font-medium text-accent hover:underline">
                {t("不限获取方式")}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(["free", "conditional", "paid", "lottery", "trial", "promo"] as const).map((key) => {
              const checked = draft.obtainModes.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onPatch({ obtainModes: checked ? draft.obtainModes.filter((x) => x !== key) : [...draft.obtainModes, key] })}
                  className={
                    "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] transition-colors " +
                    (checked ? "border-brand-border bg-brand-subtle font-medium text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {checked && <Check size={12} />} {t(OBTAIN_LABEL[key] ?? key)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 多频道专题路由 */}
        <PushRoutesSection draft={draft} onPatch={onPatch} onConfirm={onConfirm} />

        {/* 低频：数据源推送范围折叠 */}
        <details className="rounded-lg bg-canvas px-3.5 py-2.5 text-[12px]">
          <summary className="cursor-pointer select-none font-medium text-ink-800 hover:text-ink-950">
            {t("高级：数据源推送范围（{mode}）", {
              mode: draft.sourceMode === "all" ? t("全部启用源") : draft.sourceMode === "include" ? t("仅推指定源") : t("排除指定源"),
            })}
          </summary>
          <div className="mt-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: "all" as PushSourceMode, label: t("全部启用源") },
                { key: "include" as PushSourceMode, label: t("仅推指定源") },
                { key: "exclude" as PushSourceMode, label: t("排除指定源") },
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => onPatch({ sourceMode: m.key })}
                  className={
                    "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors " +
                    (draft.sourceMode === m.key ? "border-brand-border bg-brand-subtle text-accent" : "border-ink-200 bg-surface text-ink-700 hover:bg-ink-100")
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>
            {draft.sourceMode !== "all" && (
              <div className="flex max-h-[160px] flex-wrap gap-1.5 overflow-auto rounded-lg bg-surface p-2">
                {enabledSources.map((src) => {
                  const active = draft.sourceIds.includes(src.id);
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
                      {active && <Check size={11} />} {src.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </details>
      </section>

      {/* 实时效果试算预览 */}
      <section className="panel space-y-3.5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
              <Sparkles size={15} className="text-accent" /> {t("实时效果预览（不会真正发出）")}
            </div>
            <p className="mt-0.5 text-[12px] text-ink-500">
              {t("用数据库里未推送的最新 180 条按当前已保存的筛选条件试算，立刻检查命中和被拦截原因分布。")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onPreview()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3.5 py-2 text-[12px] font-medium text-on-solid hover:bg-solid-hover"
          >
            {busy === "preview" ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />} {t("试算推送预览")}
          </button>
        </div>

        {preview && (
          <div className="space-y-3 pt-1">
            {preview.rejectedBy && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-canvas px-3 py-2 text-[12px]">
                <span className="font-medium text-ink-700">
                  {t("扫描 {scanned} 条 · 通过筛选 {matched} 条 · 拦截分布：", { scanned: preview.scanned, matched: preview.matched })}
                </span>
                {REJECT_LABELS.filter((r) => (preview.rejectedBy?.[r.key] ?? 0) > 0).map((r) => (
                  <span key={r.key} className="rounded bg-ink-100 px-2 py-0.5 text-ink-600">
                    {r.label} <span className="font-mono font-medium">{preview.rejectedBy?.[r.key]}</span>
                  </span>
                ))}
              </div>
            )}
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="rounded-lg bg-canvas p-3">
                <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-deal">
                  <span>{t("⚡ 立即推送（够格 {n}）", { n: preview.instantTotal ?? preview.instant.length })}</span>
                  <span className="font-mono text-[11px] text-ink-500">
                    {t("本轮实发 {n} 条", { n: preview.sendableInstant ?? preview.instant.length })}
                  </span>
                </div>
                <pre className="max-h-[220px] overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-700">
                  {preview.instant.length ? preview.instant.join("\n\n") : t("（当前条件下没有触发立即推送的条目）")}
                </pre>
              </div>
              <div className="rounded-lg bg-canvas p-3">
                <div className="mb-1.5 text-[12px] font-medium text-accent">
                  {t("📦 攒批队列（够格 {qualified}，内存中已排队 {queued}）", { qualified: preview.batchTotal ?? preview.batch.length, queued: preview.queued })}
                </div>
                <pre className="max-h-[220px] overflow-auto font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-700">
                  {preview.batch.length ? preview.batch.join("\n\n") : t("（当前条件下没有达到攒批阈值的条目）")}
                </pre>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
