import { useEffect, useState } from "react";
import { Loader2, Search, Trash2 } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import type { RetentionSettings } from "../../types.ts";
import { DraftSaveBar } from "../DraftSaveBar.tsx";

const CORE_RETENTION_FIELDS: { key: keyof Omit<RetentionSettings, "auto">; label: string }[] = [
  { key: "itemDays", label: t("非福利条目") },
  { key: "keptDays", label: t("AI 判福利") },
  { key: "ignoredDays", label: t("手动关闭") },
  { key: "pushLogDays", label: t("推送日志") },
];

const ADVANCED_RETENTION_FIELDS: { key: keyof Omit<RetentionSettings, "auto">; label: string }[] = [
  { key: "exposureDays", label: t("个性化曝光") },
  { key: "digestDays", label: t("每日精选") },
  { key: "runDays", label: t("运行记录") },
  { key: "cacheDays", label: t("外部检索缓存") },
];

/** 数据保留策略与手动清理：采用显式草稿 + 保存/取消条，避免失焦误写库。 */
export function OpsRetentionTab({
  retention,
  retCounts,
  cleaning,
  cleanPreview,
  onSave,
  onPreview,
  onCleanup,
}: {
  retention: RetentionSettings | null;
  retCounts: { total: number; active: number; ignored: number; starred: number; softDeleted: number } | null;
  cleaning: boolean;
  cleanPreview: Record<string, number> | null;
  onSave: (next: RetentionSettings) => Promise<boolean>;
  onPreview: () => Promise<void>;
  onCleanup: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<RetentionSettings | null>(retention);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(retention);
  }, [retention]);

  const dirty = Boolean(
    retention &&
      draft &&
      (draft.auto !== retention.auto ||
        CORE_RETENTION_FIELDS.some((f) => draft[f.key] !== retention[f.key]) ||
        ADVANCED_RETENTION_FIELDS.some((f) => draft[f.key] !== retention[f.key])),
  );

  const clampDays = (raw: number) => Math.min(Math.max(Number.isFinite(raw) ? Math.round(raw) : 1, 1), 3650);

  const commitSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const normalized: RetentionSettings = {
        ...draft,
        itemDays: clampDays(draft.itemDays),
        keptDays: clampDays(draft.keptDays),
        ignoredDays: clampDays(draft.ignoredDays),
        pushLogDays: clampDays(draft.pushLogDays),
        exposureDays: clampDays(draft.exposureDays),
        digestDays: clampDays(draft.digestDays),
        runDays: clampDays(draft.runDays),
        cacheDays: clampDays(draft.cacheDays),
      };
      const ok = await onSave(normalized);
      if (ok) setDraft(normalized);
    } finally {
      setSaving(false);
    }
  };

  const renderField = (f: { key: keyof Omit<RetentionSettings, "auto">; label: string }) => {
    if (!draft) return null;
    return (
      <label key={f.key} className="block rounded-lg bg-canvas p-3">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-700">{f.label}</span>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={1}
            max={3650}
            value={draft[f.key]}
            onChange={(e) => {
              const v = Number(e.target.value);
              setDraft({ ...draft, [f.key]: Number.isFinite(v) ? v : 1 });
            }}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[13px] text-ink-900 outline-none focus:border-brand"
          />
          <span className="text-[12px] text-ink-500">{t("天")}</span>
        </div>
      </label>
    );
  };

  return (
    <div className="space-y-4">
      <DraftSaveBar
        dirty={dirty}
        saving={saving}
        onSave={commitSave}
        onCancel={() => setDraft(retention)}
      />

      <div className="panel space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
              <Trash2 size={15} className="text-accent" /> {t("数据保留与自动清理")}
            </div>
            <p className="mt-0.5 text-[12px] text-ink-500">
              {t("修改后需点击保存生效；收藏条目永久保留，手动关闭的条目到期后只做软删（可恢复）。")}
            </p>
          </div>
          {retCounts && (
            <span className="text-[12px] text-ink-500">
              {t("在库")} <span className="font-mono font-medium text-ink-800">{retCounts.total}</span>
              {t(" · 收藏")} <span className="font-mono font-medium text-code">{retCounts.starred}</span>
              {t(" · 已关闭")} <span className="font-mono font-medium">{retCounts.ignored}</span>
              {retCounts.softDeleted > 0 && (
                <>
                  {t(" · 已软删")} <span className="font-mono font-medium">{retCounts.softDeleted}</span>
                </>
              )}
            </span>
          )}
        </div>

        {draft && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {CORE_RETENTION_FIELDS.map(renderField)}
            </div>

            <details className="rounded-lg bg-canvas px-3.5 py-2.5 text-[12px]">
              <summary className="cursor-pointer select-none font-medium text-ink-700 hover:text-ink-950">
                {t("高级：次要日志与缓存保留天数")}
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {ADVANCED_RETENTION_FIELDS.map((f) => (
                  <label key={f.key} className="block rounded-lg bg-surface p-3">
                    <span className="mb-1.5 block text-[12px] font-medium text-ink-700">{f.label}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={draft[f.key]}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setDraft({ ...draft, [f.key]: Number.isFinite(v) ? v : 1 });
                        }}
                        className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[13px] text-ink-900 outline-none focus:border-brand"
                      />
                      <span className="text-[12px] text-ink-500">{t("天")}</span>
                    </div>
                  </label>
                ))}
              </div>
            </details>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="flex items-center gap-2 text-[12px] text-ink-700">
                <input
                  type="checkbox"
                  checked={draft.auto}
                  onChange={(e) => setDraft({ ...draft, auto: e.target.checked })}
                  className="h-4 w-4 accent-brand"
                />
                {t("每天自动清理过期数据")}
              </label>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onPreview()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-surface px-3.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100"
                >
                  <Search size={13} /> {t("预演清理量")}
                </button>
                <button
                  type="button"
                  disabled={cleaning}
                  onClick={() => void onCleanup()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-alert-border bg-alert-subtle px-3.5 py-1.5 text-[12px] font-medium text-alert hover:bg-alert-subtle/80 disabled:opacity-60"
                >
                  {cleaning ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} {t("立即清理")}
                </button>
              </div>
            </div>
          </>
        )}

        {cleanPreview && (
          <div className="rounded-lg bg-canvas p-3 text-[12px] text-ink-700">
            {t("将清理：")}
            {Object.entries(cleanPreview)
              .filter(([, n]) => n > 0)
              .map(([k, n]) => `${k} ${t("{n} 条", { n })}`)
              .join(" · ") || t("没有需要清理的条目")}
          </div>
        )}
      </div>
    </div>
  );
}
