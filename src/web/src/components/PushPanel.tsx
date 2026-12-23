import { useEffect, useState } from "react";
import { Filter, ListOrdered, Moon, Radio } from "lucide-react";
import { t } from "../lib/i18n.ts";
import type { ChannelConfig } from "../lib/sources.ts";
import type { PushLogItem, PushPayload, PushPreview, PushSettings, Source } from "../types.ts";
import { useConfirm } from "./ConfirmDialog.tsx";
import { DraftSaveBar } from "./DraftSaveBar.tsx";
import { PushChannelsTab } from "./push/PushChannelsTab.tsx";
import { PushLogsTab } from "./push/PushLogsTab.tsx";
import { PushQuietTab } from "./push/PushQuietTab.tsx";
import { PushRulesTab } from "./push/PushRulesTab.tsx";

/** 失焦/回车提交数值字段：空串或非法输入返回 null（回填当前值、不提交），避免 Number("") 夹到 min 误存。 */
export function numericFieldOnBlur(raw: string): number | null {
  if (raw.trim() === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 支持拖动滑杆与直接输入精确数值；仅校验合法性并提交到草稿，统一由保存条落库。 */
function NumberField({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  suffix = "",
  onCommit,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const clampAndCommit = (raw: number) => {
    const clamped = Math.min(Math.max(Number.isFinite(raw) ? Math.round(raw) : value, min), max);
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  const commitInput = (raw: string) => {
    const parsed = numericFieldOnBlur(raw);
    if (parsed === null) { setDraft(String(value)); return; }
    clampAndCommit(parsed);
  };
  const parsedDraft = draft.trim() === "" ? Number.NaN : Number(draft);

  return (
    <div className="rounded-lg bg-canvas px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-900">{label}</span>
        <div className="flex items-center gap-1">
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commitInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) commitInput((e.target as HTMLInputElement).value);
            }}
            className="w-16 rounded-md border border-ink-200 bg-surface px-1.5 py-0.5 text-right font-mono text-[12px] font-semibold tabular-nums text-accent outline-none focus:border-brand"
          />
          {suffix && <span className="text-[12px] text-ink-500">{suffix}</span>}
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(parsedDraft) ? Math.min(Math.max(parsedDraft, min), max) : value}
        onChange={(e) => setDraft(e.target.value)}
        onPointerUp={() => commitInput(draft)}
        onKeyUp={() => commitInput(draft)}
        className="mt-2 w-full accent-brand"
      />
      {hint && <div className="mt-1 text-[11px] leading-snug text-ink-500">{hint}</div>}
    </div>
  );
}

type PushSubTab = "channels" | "rules" | "logs" | "quiet";

function diffPushSettings(draft: PushSettings, baseline: PushSettings): Partial<PushSettings> {
  const patch: Partial<PushSettings> = {};
  for (const key of Object.keys(draft) as (keyof PushSettings)[]) {
    if (JSON.stringify(draft[key]) !== JSON.stringify(baseline[key])) {
      (patch as Record<string, unknown>)[key] = draft[key];
    }
  }
  return patch;
}

export function PushPanel({
  payload,
  preview,
  logs,
  sources,
  channels,
  onSave,
  onPreview,
  onFlush,
  onTest,
}: {
  payload: PushPayload | null;
  preview: PushPreview | null;
  logs: PushLogItem[];
  sources: Source[];
  channels: ChannelConfig[];
  onSave: (patch: Partial<PushSettings>) => Promise<void>;
  onPreview: () => Promise<void>;
  onFlush: () => Promise<void>;
  onTest: () => Promise<void>;
}) {
  const { confirm, confirmDialog } = useConfirm();
  const [subTab, setSubTab] = useState<PushSubTab>("channels");
  const [busy, setBusy] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const s = payload?.settings;
  const [draft, setDraft] = useState<PushSettings | null>(s ? { ...s } : null);
  const [resetNonce, setResetNonce] = useState(0);

  useEffect(() => {
    if (s) setDraft({ ...s });
  }, [s]);

  if (!s || !draft || !payload) {
    return <div className="panel p-6 text-[13px] text-ink-500">{t("正在加载推送规则…")}</div>;
  }

  const dirtyPatch = diffPushSettings(draft, s);
  const dirty = Object.keys(dirtyPatch).length > 0;

  const commitSave = async (patch: Partial<PushSettings>) => {
    setBusy("save");
    setOperationError(null);
    try {
      await onSave(patch);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : t("保存失败，请重试"));
    } finally {
      setBusy(null);
    }
  };

  const patchDraft = (patch: Partial<PushSettings>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  return (
    <>
      <fieldset disabled={busy !== null} className="admin-panel min-w-0 space-y-4">
        <nav className="subnav-tabs no-scrollbar" role="tablist" aria-label={t("推送规则导航")}>
          {[
            { key: "channels" as PushSubTab, label: t("渠道与时机"), icon: Radio },
            { key: "rules" as PushSubTab, label: t("规则与试算"), icon: Filter },
            { key: "logs" as PushSubTab, label: t("投递日志 ({n})", { n: logs.length }), icon: ListOrdered },
            { key: "quiet" as PushSubTab, label: t("免打扰与高级"), icon: Moon },
          ].map((tabItem) => (
            <button
              key={tabItem.key}
              type="button"
              role="tab"
              aria-selected={subTab === tabItem.key}
              onClick={() => setSubTab(tabItem.key)}
            >
              <tabItem.icon size={13} className={subTab === tabItem.key ? "text-accent" : "text-ink-400"} aria-hidden="true" />
              <span>{tabItem.label}</span>
            </button>
          ))}
        </nav>

        <DraftSaveBar
          dirty={dirty}
          saving={busy === "save"}
          error={operationError}
          onSave={() => commitSave(dirtyPatch)}
          onCancel={() => {
            setDraft({ ...s });
            setOperationError(null);
            setResetNonce((n) => n + 1);
          }}
        />

        {subTab === "channels" && (
          <PushChannelsTab
            key={resetNonce}
            draft={draft}
            payload={payload}
            busy={busy}
            NumberField={NumberField}
            onPatch={patchDraft}
            onResetDefaults={async () => {
              if (!payload.defaults) return;
              if (await confirm(t("恢复默认会重置全部推送规则并关闭推送，继续吗？"))) {
                await commitSave({ ...payload.defaults, enabled: false });
              }
            }}
            onFlush={async () => {
              setBusy("flush");
              setOperationError(null);
              try {
                if (payload.quiet && !(await confirm(t("当前处于免打扰时段，仍要手动发送攒批吗？")))) return;
                await onFlush();
              } catch {
                setOperationError(t("网络异常，无法确认发送结果，请查看记录"));
              } finally {
                setBusy(null);
              }
            }}
            onTest={async () => {
              setBusy("test");
              setOperationError(null);
              try {
                await onTest();
              } catch {
                setOperationError(t("网络异常，无法确认测试结果，请查看记录"));
              } finally {
                setBusy(null);
              }
            }}
          />
        )}

        {subTab === "rules" && (
          <PushRulesTab
            key={resetNonce}
            draft={draft}
            sources={sources}
            channels={channels}
            preview={preview}
            busy={busy}
            onPatch={patchDraft}
            onPreview={async () => {
              setBusy("preview");
              setOperationError(null);
              try {
                await onPreview();
              } catch {
                setOperationError(t("网络异常，试算失败，请重试"));
              } finally {
                setBusy(null);
              }
            }}
            onConfirm={confirm}
          />
        )}

        {subTab === "logs" && <PushLogsTab logs={logs} />}

        {subTab === "quiet" && (
          <PushQuietTab
            key={resetNonce}
            draft={draft}
            payload={payload}
            NumberField={NumberField}
            onPatch={patchDraft}
          />
        )}
      </fieldset>
      {confirmDialog}
    </>
  );
}
