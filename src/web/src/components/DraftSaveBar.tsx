import { Loader2, RotateCcw, Save } from "lucide-react";
import { t } from "../lib/i18n.ts";

/** 显式草稿保存/取消条：避免高频设置误触即写库，脏状态时集中提示保存或放弃修改。 */
export function DraftSaveBar({
  dirty,
  saving = false,
  error = null,
  onSave,
  onCancel,
  label,
}: {
  dirty: boolean;
  saving?: boolean;
  error?: string | null;
  onSave: () => void | Promise<void>;
  onCancel: () => void;
  label?: string;
}) {
  if (!dirty && !error) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-brand-border bg-brand-subtle px-4 py-2.5 text-[12px]"
    >
      <div className="min-w-0 flex-1">
        <span className="font-medium text-accent">{label ?? t("有未保存的修改")}</span>
        {error && <span className="ml-2 text-alert">{error}</span>}
      </div>
      {dirty && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-ink-200 bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-50 sm:min-h-0"
          >
            <RotateCcw size={12} />
            {t("取消修改")}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void onSave()}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-md bg-solid px-3.5 py-1.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-50 sm:min-h-0"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            {t("保存修改")}
          </button>
        </div>
      )}
    </div>
  );
}
