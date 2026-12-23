import { t } from "../../lib/i18n.ts";
import type { AiSettings } from "../../types.ts";
import { ModelProfileFields } from "../AiModelFields.tsx";

/** AI 高级参数页签：并发性能参数 + 模型容量/思考档位档案。 */
export function AiAdvancedTab({
  form,
  savedSettings,
  onPatchForm,
}: {
  form: AiSettings;
  savedSettings: AiSettings;
  onPatchForm: (updater: (prev: AiSettings) => AiSettings) => void;
}) {
  return (
    <div className="panel space-y-4 p-4">
      <h3 className="text-[14px] font-semibold text-ink-900">{t("并发性能与模型容量档案")}</h3>

      <ModelProfileFields
        profile={form.profile ?? {}}
        reasoningLevel={form.reasoningLevel ?? ""}
        onReasoningLevel={(reasoningLevel) => onPatchForm((prev) => ({ ...prev, reasoningLevel }))}
        onChange={(profile) => onPatchForm((prev) => ({ ...prev, profile }))}
        showThinking={form.protocol === "anthropic"}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block rounded-lg bg-canvas p-3">
          <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("单次调用上限 (20~500)")}</span>
          <input
            type="number"
            min={20}
            max={500}
            step={10}
            value={form.maxItems}
            onChange={(e) => onPatchForm((prev) => ({ ...prev, maxItems: Number(e.target.value) || 20 }))}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
          />
        </label>
        <label className="block rounded-lg bg-canvas p-3">
          <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("每批条数 (2~20)")}</span>
          <input
            type="number"
            min={2}
            max={20}
            value={form.batchSize}
            onChange={(e) => onPatchForm((prev) => ({ ...prev, batchSize: Number(e.target.value) || 2 }))}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
          />
        </label>
        <label className="block rounded-lg bg-canvas p-3">
          <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("并发批数 (1~8)")}</span>
          <input
            type="number"
            min={1}
            max={8}
            value={form.concurrency}
            onChange={(e) => onPatchForm((prev) => ({ ...prev, concurrency: Number(e.target.value) || 1 }))}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
          />
        </label>
        <label className="block rounded-lg bg-canvas p-3">
          <span className="mb-1 block text-[12px] font-medium text-ink-700">{t("单批超时秒数 (5~60)")}</span>
          <input
            type="number"
            min={5}
            max={60}
            value={form.timeoutSec}
            onChange={(e) => onPatchForm((prev) => ({ ...prev, timeoutSec: Number(e.target.value) || 5 }))}
            className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
          />
        </label>
      </div>

      <div className="rounded-lg bg-canvas px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-600">
        {t("当前分波节奏：每次 HTTP 请求打包 ")}<span className="font-mono font-medium text-ink-900">{form.batchSize}</span>{t(" 条 ×")}{" "}
        <span className="font-mono font-medium text-ink-900">{form.concurrency}</span>{t(" 并发 = 每波")}{" "}
        <span className="font-mono font-medium text-ink-900">{form.batchSize * form.concurrency}</span>{t(" 条 · 采集后先同步审核前")}{" "}
        <span className="font-mono font-medium text-ink-900">{savedSettings.syncPrePushLimit ?? 20}</span>{t(" 条再推（可在「推送规则」调整），超出部分进异步队列每波最多")}{" "}
        <span className="font-mono font-medium text-ink-900">{Math.min(Math.max(form.batchSize * form.concurrency, 12), 48)}</span>{t(" 条")}
      </div>
    </div>
  );
}
