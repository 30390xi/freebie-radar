import { useEffect, useState } from "react";
import { Activity, Filter, SlidersHorizontal, Sparkles } from "lucide-react";
import { t } from "../lib/i18n.ts";
import type { AiPayload, AiSettings, AiStats, Source } from "../types.ts";
import type { DiscoveredModel } from "./AiModelFields.tsx";
import { DraftSaveBar } from "./DraftSaveBar.tsx";
import { AiAdvancedTab } from "./ai/AiAdvancedTab.tsx";
import { AiPromptsBackfillTab, type BackfillMode } from "./ai/AiPromptsBackfillTab.tsx";
import { AiRulesTab } from "./ai/AiRulesTab.tsx";
import { AiStatusModelTab, type TestResult } from "./ai/AiStatusModelTab.tsx";

type AiSubTab = "status" | "rules" | "prompts" | "advanced";

/** 結合伺服器單調 elapsedMs 與本機同步後增量，避免瀏覽器/伺服器時鐘偏移或輪詢失聯時出現假計時。 */
export function computeJobElapsedMs(
  job: { startedAt: string; elapsedMs?: number },
  syncedClientMs: number,
  nowClientMs: number,
  frozen = false,
): number {
  const delta = frozen ? 0 : Math.max(0, nowClientMs - syncedClientMs);
  if (typeof job.elapsedMs === "number" && Number.isFinite(job.elapsedMs) && job.elapsedMs >= 0) {
    return Math.max(0, job.elapsedMs + delta);
  }
  const startedMs = new Date(job.startedAt).getTime();
  if (Number.isNaN(startedMs)) return 0;
  return Math.max(0, (frozen ? syncedClientMs : nowClientMs) - startedMs);
}

/** 將瀏覽器目前時間校準到伺服器時鐘，避免跨主機時鐘差造成歷史紀錄誤顯示「1 小時前」。 */
export function computeCalibratedNowMs(
  serverNowIso: string | undefined,
  syncedClientMs: number,
  nowClientMs: number,
): number {
  if (!serverNowIso) return nowClientMs;
  const serverMs = Date.parse(serverNowIso);
  if (Number.isNaN(serverMs)) return nowClientMs;
  return serverMs + Math.max(0, nowClientMs - syncedClientMs);
}

function isAiDraftDirty(form: AiSettings, baseline: AiSettings): boolean {
  const rawKey = form.apiKey ?? "";
  const keyDirty = Boolean(rawKey.trim() && !rawKey.startsWith("••••"));
  if (keyDirty) return true;
  return (
    form.enabled !== baseline.enabled ||
    (form.protocol ?? "") !== (baseline.protocol ?? "") ||
    form.baseUrl !== baseline.baseUrl ||
    form.model !== baseline.model ||
    (form.reasoningLevel ?? "") !== (baseline.reasoningLevel ?? "") ||
    JSON.stringify(form.profile ?? {}) !== JSON.stringify(baseline.profile ?? {}) ||
    form.maxItems !== baseline.maxItems ||
    form.batchSize !== baseline.batchSize ||
    form.concurrency !== baseline.concurrency ||
    form.timeoutSec !== baseline.timeoutSec ||
    form.preFilterEnabled !== baseline.preFilterEnabled ||
    form.skipFreebieSources !== baseline.skipFreebieSources ||
    form.aiDedupEnabled !== baseline.aiDedupEnabled ||
    form.aiDedupWindowHours !== baseline.aiDedupWindowHours ||
    form.sourceMode !== baseline.sourceMode ||
    JSON.stringify(form.sourceIds) !== JSON.stringify(baseline.sourceIds) ||
    JSON.stringify(form.customNoiseKeywords ?? []) !== JSON.stringify(baseline.customNoiseKeywords ?? []) ||
    form.learnFromFeedback !== baseline.learnFromFeedback ||
    form.feedbackLimit !== baseline.feedbackLimit ||
    form.extraPrompt !== baseline.extraPrompt ||
    form.systemPrompt !== baseline.systemPrompt
  );
}

export function AiPanel({
  data,
  sources,
  reload,
  onNotify,
  sourceName = (id: string) => id,
  onOpenItem,
}: {
  data: AiPayload | null;
  sources: Source[];
  reload: () => void;
  onNotify?: (msg: string) => void;
  sourceName?: (id: string) => string;
  onOpenItem?: (id: number) => void;
}) {
  const [subTab, setSubTab] = useState<AiSubTab>("status");
  const [form, setForm] = useState<AiSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [backfilling, setBackfilling] = useState(false);
  const [reclassifying, setReclassifying] = useState(false);
  const [deduping, setDeduping] = useState(false);
  const [dedupResult, setDedupResult] = useState<{ scanned: number; merged: number; clusters: number; skippedReason?: string } | null>(null);
  const [backfillMode, setBackfillMode] = useState<BackfillMode>("pending");
  const [backfillLimit, setBackfillLimit] = useState(200);
  const [backfill, setBackfill] = useState<{ reviewed: number; rejected: number; skippedBlocked?: number; scanned: number; mode?: BackfillMode; error?: string } | null>(null);
  const [liveStats, setLiveStats] = useState<AiStats | null>(null);
  const [liveSyncedAt, setLiveSyncedAt] = useState(() => Date.now());
  const [pollFailCount, setPollFailCount] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<{ models: DiscoveredModel[]; error?: string } | null>(null);

  useEffect(() => {
    if (data?.settings && !form) setForm({ ...data.settings });
  }, [data, form]);

  useEffect(() => {
    if (data?.stats) {
      setLiveStats(data.stats);
      setLiveSyncedAt(Date.now());
      setPollFailCount(0);
    }
  }, [data?.stats]);

  const st = liveStats ?? data?.stats;
  const activeJobs = st?.telemetry?.active ?? [];
  const isLiveActive = activeJobs.length > 0 || Boolean(st?.queue?.running);
  const pollStale = pollFailCount >= 3;

  useEffect(() => {
    if (!data) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/ai/telemetry");
        if (!alive) return;
        if (!res.ok) { setPollFailCount((c) => c + 1); return; }
        const snap = (await res.json()) as { stats?: AiStats };
        if (!alive) return;
        setPollFailCount(0);
        if (snap.stats) {
          setLiveStats(snap.stats);
          setLiveSyncedAt(Date.now());
        }
      } catch {
        if (alive) setPollFailCount((c) => c + 1);
      }
    };
    if (isLiveActive) void poll();
    const timer = window.setInterval(() => void poll(), isLiveActive ? 750 : 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [Boolean(data), isLiveActive]);

  useEffect(() => {
    if (!isLiveActive || pollStale) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [isLiveActive, pollStale]);

  if (!data || !form || !st) {
    return <div className="panel p-6 text-[13px] text-ink-500">{t("正在读取 AI 配置…")}</div>;
  }

  const s = data.settings;
  const dirty = isAiDraftDirty(form, s);

  const patchForm = (updater: (prev: AiSettings) => AiSettings) => {
    setForm((prev) => (prev ? updater(prev) : prev));
  };

  async function saveDraft() {
    if (!form) return;
    setSaving(true);
    try {
      const patch: Partial<AiSettings> = {
        enabled: form.enabled,
        protocol: form.protocol,
        baseUrl: form.baseUrl,
        model: form.model,
        profile: form.profile,
        reasoningLevel: form.reasoningLevel ?? "",
        apiKey: (form.apiKey ?? "").startsWith("••••") ? "" : (form.apiKey ?? ""),
        maxItems: form.maxItems,
        batchSize: form.batchSize,
        concurrency: form.concurrency,
        timeoutSec: form.timeoutSec,
        preFilterEnabled: form.preFilterEnabled,
        skipFreebieSources: form.skipFreebieSources,
        aiDedupEnabled: form.aiDedupEnabled,
        aiDedupWindowHours: form.aiDedupWindowHours,
        sourceMode: form.sourceMode,
        sourceIds: form.sourceIds,
        customNoiseKeywords: form.customNoiseKeywords,
        learnFromFeedback: form.learnFromFeedback,
        feedbackLimit: form.feedbackLimit,
        extraPrompt: form.extraPrompt,
        systemPrompt: form.systemPrompt,
      };
      const r = await fetch("/api/ai", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (r.ok) {
        const j = (await r.json()) as AiPayload;
        setForm({ ...j.settings, apiKey: "" });
        reload();
        onNotify?.(t("AI 配置已保存"));
      } else {
        onNotify?.(t("保存失败"));
      }
    } finally {
      setSaving(false);
    }
  }

  async function fetchModels() {
    setDiscovering(true);
    setDiscovered({ models: [] });
    try {
      const r = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocol: form?.protocol,
          baseUrl: form?.baseUrl ?? "",
          apiKey: (form?.apiKey ?? "").startsWith("••••") ? "" : (form?.apiKey ?? ""),
        }),
      });
      const j = (await r.json()) as { ok: boolean; models: DiscoveredModel[]; error?: string };
      setDiscovered({ models: j.models ?? [], error: j.ok ? undefined : (j.error ?? t("获取失败")) });
    } catch (err) {
      setDiscovered({ models: [], error: err instanceof Error ? err.message : String(err) });
    } finally {
      setDiscovering(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setTest(null);
    try {
      const r = await fetch("/api/ai/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocol: form?.protocol,
          baseUrl: form?.baseUrl ?? "",
          model: form?.model ?? "",
          profile: form?.profile,
          reasoningLevel: form?.reasoningLevel ?? "",
          apiKey: (form?.apiKey ?? "").startsWith("••••") ? "" : (form?.apiKey ?? ""),
          extraPrompt: form?.extraPrompt ?? "",
          systemPrompt: form?.systemPrompt ?? "",
        }),
      });
      setTest((await r.json()) as TestResult);
    } catch (e) {
      setTest({ ok: false, ms: 0, model: form?.model ?? "", results: [], error: String(e) });
    } finally {
      setTesting(false);
    }
  }

  async function runBackfill() {
    setBackfilling(true);
    setBackfill(null);
    try {
      const r = await fetch("/api/ai/backfill", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ limit: backfillLimit, mode: backfillMode }),
      });
      const j = (await r.json()) as { reviewed?: number; rejected?: number; skippedBlocked?: number; scanned?: number; mode?: BackfillMode; error?: string };
      setBackfill({ reviewed: j.reviewed ?? 0, rejected: j.rejected ?? 0, skippedBlocked: j.skippedBlocked ?? 0, scanned: j.scanned ?? 0, mode: j.mode ?? backfillMode, error: j.error });
      reload();
      if (j.error) onNotify?.(j.error);
      else onNotify?.(t("AI 补审完成：通过 {kept}，拦掉 {rej}", { kept: (j.reviewed ?? 0) - (j.rejected ?? 0), rej: j.rejected ?? 0 }));
    } finally {
      setBackfilling(false);
    }
  }

  async function runReclassify() {
    setReclassifying(true);
    try {
      const r = await fetch("/api/ai/reclassify", { method: "POST" });
      const j = (await r.json()) as { changed?: number; ruleKept?: number; ruleRejected?: number };
      reload();
      onNotify?.(t("0 Token 重整完成：改分类 {c} 条，规则直判 {k} 留 / {r} 拦", { c: j.changed ?? 0, k: j.ruleKept ?? 0, r: j.ruleRejected ?? 0 }));
    } finally {
      setReclassifying(false);
    }
  }

  async function runDedup() {
    setDeduping(true);
    setDedupResult(null);
    try {
      const r = await fetch("/api/ai/dedup", { method: "POST" });
      const j = (await r.json()) as { scanned?: number; merged?: number; clusters?: number; skippedReason?: string; error?: string };
      if (j.error) onNotify?.(j.error);
      else {
        setDedupResult({ scanned: j.scanned ?? 0, merged: j.merged ?? 0, clusters: j.clusters ?? 0, skippedReason: j.skippedReason });
        onNotify?.(j.merged ? t("AI 语义去重完成：新合并 {n} 条重复", { n: j.merged }) : t("AI 语义去重完成：当前窗口内没有发现新增重复"));
      }
      reload();
    } finally {
      setDeduping(false);
    }
  }

  return (
    <div className="admin-panel space-y-4">
      <nav className="subnav-tabs no-scrollbar" role="tablist" aria-label={t("AI 引擎导航")}>
        {[
          { key: "status" as AiSubTab, label: t("状态与模型"), icon: Activity },
          { key: "rules" as AiSubTab, label: t("分类与规则"), icon: Filter },
          { key: "prompts" as AiSubTab, label: t("提示词与补审"), icon: Sparkles },
          { key: "advanced" as AiSubTab, label: t("高级参数"), icon: SlidersHorizontal },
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
        saving={saving}
        onSave={saveDraft}
        onCancel={() => setForm({ ...s })}
      />

      {subTab === "status" && (
        <AiStatusModelTab
          form={form}
          savedSettings={s}
          stats={st}
          sourceName={sourceName}
          liveSyncedAt={liveSyncedAt}
          nowTick={nowTick}
          pollStale={pollStale}
          isLiveActive={isLiveActive}
          discovering={discovering}
          discovered={discovered}
          testing={testing}
          test={test}
          computeElapsed={computeJobElapsedMs}
          computeNow={computeCalibratedNowMs}
          onPatchForm={patchForm}
          onFetchModels={fetchModels}
          onCloseModels={() => setDiscovered(null)}
          onRunTest={runTest}
          onReload={reload}
        />
      )}

      {subTab === "rules" && (
        <AiRulesTab
          form={form}
          stats={st}
          sources={sources}
          deduping={deduping}
          dedupResult={dedupResult}
          onPatchForm={patchForm}
          onRunDedup={runDedup}
        />
      )}

      {subTab === "prompts" && (
        <AiPromptsBackfillTab
          form={form}
          data={data}
          sourceName={sourceName}
          backfillMode={backfillMode}
          backfillLimit={backfillLimit}
          backfilling={backfilling}
          reclassifying={reclassifying}
          backfill={backfill}
          onPatchForm={patchForm}
          onBackfillMode={setBackfillMode}
          onBackfillLimit={setBackfillLimit}
          onRunBackfill={runBackfill}
          onRunReclassify={runReclassify}
          onOpenItem={onOpenItem}
        />
      )}

      {subTab === "advanced" && (
        <AiAdvancedTab
          form={form}
          savedSettings={s}
          onPatchForm={patchForm}
        />
      )}
    </div>
  );
}
