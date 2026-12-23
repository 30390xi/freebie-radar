import { useState } from "react";
import { Check, Loader2, Plus, Trash2, X } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { KIND_LABEL, KIND_ORDER } from "../../lib/sources.ts";
import { DEFAULT_FIXED_CATEGORIES } from "../../../../shared/source-classification.ts";
import type { Source } from "../../types.ts";
import { Dialog } from "../Dialog.tsx";
import {
  CategoryHintSelect,
  EMPTY_FEED_ROW,
  INTERVAL_OPTIONS,
  KIND_HINT_OPTIONS,
  feedToRow,
  splitKeywords,
  type FeedRow,
} from "./OpsShared.tsx";

/** 数据源右侧编辑抽屉：高频名称/周期/分类放首屏，低频多 Feed 过滤与原始 JSON 折叠进高级区。 */
export function SourceEditorDrawer({
  source,
  onSave,
  onDelete,
  onCancel,
}: {
  source: Source;
  onSave: (patch: { name: string; interval_sec: number; config: Record<string, unknown> }) => Promise<boolean>;
  onDelete?: () => Promise<boolean>;
  onCancel: () => void;
}) {
  const cfg = source.config ?? {};
  const feeds = Array.isArray(cfg.feeds) ? (cfg.feeds as Array<Record<string, unknown>>) : [];
  const channels = Array.isArray(cfg.channels) ? (cfg.channels as unknown[]).filter((c) => typeof c === "string") : [];

  const [name, setName] = useState(source.name);
  const [intervalSec, setIntervalSec] = useState(source.interval_sec);
  const [kindHint, setKindHint] = useState(typeof cfg.kindHint === "string" ? cfg.kindHint : "");
  const [categoryHint, setCategoryHint] = useState(typeof cfg.categoryHint === "string" ? cfg.categoryHint : "");
  const [fixedCategory, setFixedCategory] = useState(
    typeof cfg.fixedCategory === "string" ? cfg.fixedCategory : DEFAULT_FIXED_CATEGORIES[source.id] ?? "",
  );
  const [feedRows, setFeedRows] = useState<FeedRow[]>(() =>
    feeds.length ? feeds.map(feedToRow) : [{ ...EMPTY_FEED_ROW }],
  );
  const [tgChannels, setTgChannels] = useState(channels.join(", "));
  const [showJson, setShowJson] = useState(source.kind !== "rss" && source.kind !== "telegram" && source.kind !== "linuxdo");
  const [rawJson, setRawJson] = useState(() => JSON.stringify(cfg, null, 2));
  const [jsonErr, setJsonErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  const buildNextConfig = (): Record<string, unknown> | null => {
    setJsonErr(null);
    let base: Record<string, unknown>;
    if (showJson) {
      try {
        const parsed = JSON.parse(rawJson);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setJsonErr(t("JSON 必须是对象 {}"));
          return null;
        }
        base = parsed as Record<string, unknown>;
      } catch (e) {
        setJsonErr(e instanceof Error ? e.message : t("JSON 语法错误"));
        return null;
      }
    } else {
      base = { ...cfg };
    }

    if (kindHint.trim()) base.kindHint = kindHint.trim();
    else delete base.kindHint;

    if (categoryHint.trim()) base.categoryHint = categoryHint.trim();
    else delete base.categoryHint;
    base.fixedCategory = fixedCategory.trim();

    if (!showJson && source.kind === "rss") {
      base.feeds = feedRows.map((row, i) => {
        const prev = feeds[i] ?? {};
        const fallbackId = i === 0 ? source.id.replace(/^rss-/, "") : `${source.id.replace(/^rss-/, "")}-${i + 1}`;
        const next: Record<string, unknown> = {
          ...prev,
          id: typeof prev.id === "string" && prev.id ? prev.id : fallbackId,
          url: row.url.trim(),
          limit: Math.max(1, Math.min(100, Number(row.limit) || 30)),
        };
        if (row.categoryHint.trim()) next.categoryHint = row.categoryHint.trim();
        else delete next.categoryHint;
        if (row.kindHint.trim()) next.kindHint = row.kindHint.trim();
        else delete next.kindHint;
        for (const key of ["titleKeywords", "excludeTitleKeywords", "includeCategories", "excludeCategories"] as const) {
          const values = splitKeywords(row[key]);
          if (values.length) next[key] = values;
          else delete next[key];
        }
        return next;
      });
    }

    if (!showJson && source.kind === "telegram") {
      base.channels = tgChannels
        .split(/[,，\s]+/)
        .map((s) => s.replace(/^@/, "").trim())
        .filter(Boolean);
    }

    return base;
  };

  const updateFeed = (index: number, patch: Partial<FeedRow>) => {
    setFeedRows((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const handleSave = async () => {
    const nextConfig = buildNextConfig();
    if (!nextConfig || !name.trim()) return;
    setSaving(true);
    try {
      const ok = await onSave({ name: name.trim(), interval_sec: intervalSec, config: nextConfig });
      if (ok) onCancel();
    } finally {
      setSaving(false);
    }
  };

  const toggleMode = () => {
    if (!showJson) {
      const built = buildNextConfig();
      if (built) setRawJson(JSON.stringify(built, null, 2));
      setShowJson(true);
      return;
    }
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const c = parsed as Record<string, unknown>;
        setKindHint(typeof c.kindHint === "string" ? c.kindHint : "");
        setCategoryHint(typeof c.categoryHint === "string" ? c.categoryHint : "");
        setFixedCategory(typeof c.fixedCategory === "string" ? c.fixedCategory : "");
        if (Array.isArray(c.feeds)) setFeedRows((c.feeds as Array<Record<string, unknown>>).map(feedToRow));
        if (Array.isArray(c.channels)) setTgChannels((c.channels as unknown[]).filter((x) => typeof x === "string").join(", "));
        setJsonErr(null);
        setShowJson(false);
      } else {
        setJsonErr(t("JSON 必须是对象 {}"));
      }
    } catch (e) {
      setJsonErr(e instanceof Error ? e.message : t("JSON 语法错误"));
    }
  };

  const invalidRss = !showJson && source.kind === "rss" && feedRows.some((row) => !/^https?:\/\//i.test(row.url.trim()));

  return (
    <Dialog label={t("编辑数据源：{name}", { name: source.name })} onClose={onCancel} className="admin-drawer-dialog">
      <div className="drawer-panel flex h-full flex-col bg-surface text-ink-900">
        <div className="flex items-center justify-between gap-2 border-b border-ink-200 px-5 py-4">
          <div className="min-w-0">
            <h3 className="truncate text-[17px] font-semibold text-ink-950">{source.name}</h3>
            <p className="truncate font-mono text-[11px] text-ink-400">
              {source.id} · {source.kind}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("关闭")}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-500 hover:bg-canvas-subtle hover:text-ink-950"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[12px] text-ink-600">{t("显示名称")}</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-600">{t("采集周期")}</span>
              <select
                value={intervalSec}
                onChange={(e) => setIntervalSec(Number(e.target.value))}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
              >
                {!INTERVAL_OPTIONS.some((o) => o.sec === intervalSec) && (
                  <option value={intervalSec}>{intervalSec}s</option>
                )}
                {INTERVAL_OPTIONS.map((o) => (
                  <option key={o.sec} value={o.sec}>{o.label}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[12px] text-ink-600">{t("默认分类（可被标题关键词覆写）")}</span>
              <CategoryHintSelect value={categoryHint} onChange={setCategoryHint} placeholder={t("分类：自动识别")} />
            </label>
            <label className="space-y-1">
              <span className="text-[12px] text-ink-600">{t("默认用途（对应顶栏频道）")}</span>
              <select
                value={kindHint}
                onChange={(e) => setKindHint(e.target.value)}
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
              >
                {KIND_HINT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] text-ink-600">{t("固定所属领域（所有该源内容强制归入该分类，不覆盖 AI 拒绝）")}</span>
            <CategoryHintSelect value={fixedCategory} onChange={setFixedCategory} placeholder={t("不锁定领域")} />
          </label>

          {!showJson && source.kind === "telegram" && (
            <label className="block space-y-1">
              <span className="text-[12px] text-ink-600">{t("Telegram 公开频道名（逗号或空格分隔）")}</span>
              <input
                value={tgChannels}
                onChange={(e) => setTgChannels(e.target.value)}
                placeholder="zaihuapd, vps_offers"
                className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-brand"
              />
            </label>
          )}

          {!showJson && source.kind === "rss" && (
            <div className="space-y-2.5">
              {feedRows.map((row, i) => (
                <div key={i} className="space-y-2 rounded-lg bg-canvas p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-ink-700">
                      {feedRows.length > 1 ? t("RSS 栏目 #{n}", { n: i + 1 }) : t("RSS 地址")}
                    </span>
                    <div className="flex items-center gap-2">
                      {i === 0 && (
                        <button
                          type="button"
                          onClick={() => setFeedRows((rows) => [...rows, { ...EMPTY_FEED_ROW }])}
                          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent hover:underline"
                        >
                          <Plus size={11} /> {t("加一行栏目")}
                        </button>
                      )}
                      {feedRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setFeedRows((rows) => rows.filter((_, j) => j !== i))}
                          className="text-[11px] text-alert hover:underline"
                        >
                          {t("删除此行")}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-12">
                    <input
                      value={row.url}
                      onChange={(e) => updateFeed(i, { url: e.target.value })}
                      placeholder="https://example.com/feed.xml"
                      className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-950 outline-none focus:border-brand sm:col-span-9"
                    />
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={row.limit}
                      onChange={(e) => updateFeed(i, { limit: e.target.value })}
                      title={t("单次最多抓取条数")}
                      className="rounded-lg border border-ink-200 bg-surface px-2 py-1.5 text-center font-mono text-[12px] text-ink-950 outline-none focus:border-brand sm:col-span-3"
                    />
                  </div>
                  <details className="pt-1 text-[12px]">
                    <summary className="cursor-pointer select-none text-[11px] font-medium text-ink-500 hover:text-ink-800">
                      {t("高级：栏目分类与关键词过滤")}
                    </summary>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <CategoryHintSelect value={row.categoryHint} onChange={(v) => updateFeed(i, { categoryHint: v })} placeholder={t("随源默认")} />
                      <select
                        value={row.kindHint}
                        onChange={(e) => updateFeed(i, { kindHint: e.target.value })}
                        className="rounded-lg border border-ink-200 bg-surface px-2 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
                      >
                        <option value="">{t("随源默认")}</option>
                        {KIND_ORDER.map((key) => <option key={key} value={key}>{t(KIND_LABEL[key] ?? key)}</option>)}
                      </select>
                      <input
                        value={row.includeCategories}
                        onChange={(e) => updateFeed(i, { includeCategories: e.target.value })}
                        placeholder={t("只收 RSS 栏目（逗号分隔）")}
                        className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
                      />
                      <input
                        value={row.excludeCategories}
                        onChange={(e) => updateFeed(i, { excludeCategories: e.target.value })}
                        placeholder={t("排除 RSS 栏目（逗号分隔）")}
                        className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
                      />
                      <input
                        value={row.titleKeywords}
                        onChange={(e) => updateFeed(i, { titleKeywords: e.target.value })}
                        placeholder={t("标题必含词")}
                        className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
                      />
                      <input
                        value={row.excludeTitleKeywords}
                        onChange={(e) => updateFeed(i, { excludeTitleKeywords: e.target.value })}
                        placeholder={t("标题排除词")}
                        className="rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 text-[12px] text-ink-950 outline-none focus:border-brand"
                      />
                    </div>
                  </details>
                </div>
              ))}
            </div>
          )}

          <details open={showJson} className="rounded-lg bg-canvas p-3 text-[12px]">
            <summary
              onClick={(e) => {
                e.preventDefault();
                toggleMode();
              }}
              className="cursor-pointer select-none font-medium text-ink-700 hover:text-ink-950"
            >
              {showJson ? t("收起原始 JSON（切换回表单）") : t("高级：编辑原始 config JSON")}
            </summary>
            {showJson && (
              <div className="mt-2 space-y-1.5">
                <textarea
                  rows={8}
                  value={rawJson}
                  onChange={(e) => setRawJson(e.target.value)}
                  className="w-full rounded-lg border border-ink-200 bg-surface p-2 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
                {jsonErr && <div className="text-[12px] text-alert">{jsonErr}</div>}
              </div>
            )}
          </details>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 px-5 py-3">
          <div>
            {!source.builtIn && onDelete && (
              <button
                type="button"
                onClick={async () => {
                  if (!confirmDel) {
                    setConfirmDel(true);
                    return;
                  }
                  const ok = await onDelete();
                  if (ok) onCancel();
                }}
                className={
                  "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors " +
                  (confirmDel
                    ? "border-alert bg-alert-solid text-on-solid"
                    : "border-ink-200 bg-surface text-alert hover:bg-alert-subtle")
                }
              >
                <Trash2 size={12} /> {confirmDel ? t("再点一次确认删除") : t("删除自定义源")}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-3 py-1.5 text-[12px] text-ink-600 hover:bg-ink-100"
            >
              {t("取消")}
            </button>
            <button
              type="button"
              disabled={saving || !name.trim() || invalidRss}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded-lg bg-solid px-3.5 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-40"
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} {t("保存配置")}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
