import { useEffect, useRef, useState } from "react";
import { Activity, Database, Globe, Rss } from "lucide-react";
import { t } from "../lib/i18n.ts";
import type { RetentionSettings, Run, Source, SourceQuality } from "../types.ts";
import { OpsCookiesExternalTab } from "./ops/OpsCookiesExternalTab.tsx";
import { OpsRetentionTab } from "./ops/OpsRetentionTab.tsx";
import { OpsRunsTab } from "./ops/OpsRunsTab.tsx";
import { siteKeyOf, type CookieSiteKey, type CookieStatus } from "./ops/OpsShared.tsx";
import { OpsSourcesTab } from "./ops/OpsSourcesTab.tsx";
import { SourceEditorDrawer } from "./ops/SourceEditorDrawer.tsx";

type OpsTab = "sources" | "runs" | "retention" | "external";

/** 本机回环助手探测参数：HTTPS 页面访问本机回环时声明 targetAddressSpace，兼容 Chrome LNA 权限检查（旧浏览器忽略该字段）。 */
export function loopbackStatusFetchInit(base: string, signal: AbortSignal): RequestInit {
  const isLoopback = /^https?:\/\/(?:127\.\d+\.\d+\.\d+|localhost|\[::1\])(?::\d+)?$/i.test(base);
  return isLoopback ? ({ signal, targetAddressSpace: "loopback" } as RequestInit) : { signal };
}

/** 检测 Chrome 本地网络权限是否已被拒绝，避免把浏览器拦截误报成未启动助手。 */
export async function loopbackPermissionDenied(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: "loopback-network" } as unknown as PermissionDescriptor);
    return status?.state === "denied";
  } catch {
    return false;
  }
}
/** 采集源、运行记录、数据保留清理与 Cookie/外部检索运维台。 */
export function OpsPanel({
  sources,
  runs,
  sourceName,
  onCollectSource,
  onToggleSource,
  onChangeInterval,
  onAddRss,
  onClassificationChanged,
  onUpdateSource,
  onDeleteSource,
  onNotify,
}: {
  sources: Source[];
  runs: Run[];
  sourceName: (id: string) => string;
  onCollectSource: (id: string) => Promise<void>;
  onToggleSource: (id: string, enabled: boolean) => Promise<void>;
  onChangeInterval: (id: string, sec: number) => Promise<void>;
  onAddRss: (name: string, url: string, intervalSec: number, kindHint?: string, categoryHint?: string, fixedCategory?: string) => Promise<void>;
  onClassificationChanged?: () => void;
  onUpdateSource: (id: string, patch: { name?: string; interval_sec?: number; config?: Record<string, unknown> }) => Promise<boolean>;
  onDeleteSource: (id: string) => Promise<boolean>;
  onNotify?: (msg: string) => void;
}) {
  const [subTab, setSubTab] = useState<OpsTab>("sources");
  const [externalTools, setExternalTools] = useState<{ epicClaimer: { url: string } | null } | null>(null);
  const [runningIds, setRunningIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusSite, setFocusSite] = useState<{ key: CookieSiteKey; nonce: number } | null>(null);
  const [highlightSite, setHighlightSite] = useState<string | null>(null);
  const focusNonce = useRef(0);

  const [cookieStatus, setCookieStatus] = useState<CookieStatus | null>(null);
  const [cookieInputs, setCookieInputs] = useState<Record<CookieSiteKey, string>>({ zhihu: "", xhs: "", xiaoheihe: "", nga: "", weibo: "" });
  const [runnerUrlInput, setRunnerUrlInput] = useState("http://172.17.0.1:18790");
  const [xhsProxyInput, setXhsProxyInput] = useState("");
  const [cookieBusy, setCookieBusy] = useState<string | null>(null);
  const [runnerTest, setRunnerTest] = useState<{ ok?: boolean; busy?: boolean; chrome?: boolean; error?: string } | null>(null);
  const [helperUrl, setHelperUrl] = useState(() => {
    try { return localStorage.getItem("radar_loopback_helper") || "http://127.0.0.1:18789"; } catch { return "http://127.0.0.1:18789"; }
  });
  const [ingestTokenInput, setIngestTokenInput] = useState("");

  const [retention, setRetention] = useState<RetentionSettings | null>(null);
  const [retCounts, setRetCounts] = useState<{ total: number; active: number; ignored: number; starred: number; softDeleted: number } | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [cleanPreview, setCleanPreview] = useState<Record<string, number> | null>(null);
  const [qualityDays, setQualityDays] = useState(7);
  const [quality, setQuality] = useState<SourceQuality[] | null>(null);
  const [qualityLoading, setQualityLoading] = useState(false);

  const isRunning = (id: string) => runningIds.includes(id);
  const runSourceWithLock = async (id: string) => {
    setRunningIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    try { await onCollectSource(id); } finally { setRunningIds((prev) => prev.filter((x) => x !== id)); }
  };

  useEffect(() => {
    fetch("/api/cookies").then((r) => (r.ok ? r.json() : null)).then((d: CookieStatus | null) => {
      if (!d) return;
      setCookieStatus(d);
      setRunnerUrlInput(d.runnerUrl || "http://172.17.0.1:18790");
      setXhsProxyInput(d.xhsProxy || "");
    }).catch(() => {});
    fetch("/api/external-tools").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setExternalTools(d as typeof externalTools); }).catch(() => {});
    fetch("/api/retention").then((r) => (r.ok ? r.json() : null)).then((j: { settings: RetentionSettings; counts: typeof retCounts } | null) => {
      if (!j) return;
      setRetention(j.settings);
      setRetCounts(j.counts);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    setQualityLoading(true);
    fetch("/api/source-quality?days=" + qualityDays)
      .then((r) => r.json())
      .then((j: { sources: SourceQuality[] }) => setQuality(j.sources))
      .catch(() => setQuality(null))
      .finally(() => setQualityLoading(false));
  }, [qualityDays, sources]);

  useEffect(() => {
    if (!focusSite) return;
    setHighlightSite(focusSite.key);
    const timer = window.setTimeout(() => setHighlightSite(null), 2200);
    return () => window.clearTimeout(timer);
  }, [focusSite]);

  const saveCookiePatch = async (
    patch: { runnerUrl?: string; xhsProxy?: string; cookies?: Partial<Record<CookieSiteKey, string>> },
    busyKey: string,
    clearKey?: CookieSiteKey,
  ): Promise<boolean> => {
    setCookieBusy(busyKey);
    try {
      const r = await fetch("/api/cookies", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) });
      const d = (await r.json().catch(() => ({}))) as CookieStatus & { error?: string };
      if (!r.ok) { onNotify?.(d.error ?? t("保存失败")); return false; }
      setCookieStatus(d);
      setRunnerUrlInput(d.runnerUrl || "");
      setXhsProxyInput(d.xhsProxy || "");
      if (clearKey) setCookieInputs((prev) => ({ ...prev, [clearKey]: "" }));
      onNotify?.(t("Cookie 托管配置已保存"));
      return true;
    } finally { setCookieBusy(null); }
  };

  const testCookieRunner = async () => {
    setCookieBusy("test-runner");
    try {
      const r = await fetch("/api/cookies/test-runner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runnerUrl: runnerUrlInput }) });
      const d = (await r.json().catch(() => ({}))) as NonNullable<typeof runnerTest>;
      setRunnerTest(d);
      onNotify?.(d.ok ? t("VPS Cookie 执行器在线且已就绪") : t("执行器未连接：") + (d.error ?? t("检查端口/服务")));
    } finally { setCookieBusy(null); }
  };


  const startLoopbackLogin = async (sourceId: string) => {
    const base = helperUrl.replace(/\/+$/, "");
    const site = siteKeyOf(sourceId);
    try {
      const probe = await fetch(base + "/status", loopbackStatusFetchInit(base, AbortSignal.timeout(1500)));
      if (!probe.ok) throw new Error("not ok");
    } catch {
      setSubTab("external");
      const denied = await loopbackPermissionDenied();
      onNotify?.(denied ? t("浏览器已拒绝访问本机回环网络，请在站点权限里允许「本地网络访问」后重试（Cookie 绝不上传）") : t("未检测到本机回环助手（请按下方指引先启动，Cookie 绝不上传）"));
      return;
    }
    const target = new URL(base + "/login");
    target.searchParams.set("site", site);
    target.searchParams.set("return_to", window.location.href.split("#")[0] ?? window.location.origin);
    window.open(target.toString(), "_blank", "noopener");
  };

  const buildUserscript = () => {
    const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8788";
    const tok = ingestTokenInput.trim() || t("请替换为你的 INGEST_TOKEN");
    return `// ==UserScript==
// @name         Freebie Radar 零 Cookie 上传采集助手
// @namespace    https://github.com/ZiChuanLan/freebie-radar
// @version      0.1.0
// @description  仅读取当前搜索页公开帖子标题与链接发送到你自己的 Freebie Radar，Cookie 绝不离开浏览器
// @match        https://www.xiaohongshu.com/search_result*
// @match        https://www.zhihu.com/search*
// @match        https://www.xiaoheihe.cn/app/bbs/*
// @grant        GM_xmlhttpRequest
// ==/UserScript==
(function () {
  const SERVER = ${JSON.stringify(origin)};
  const TOKEN = ${JSON.stringify(tok)};
  function push(sourceId, items) {
    if (!items.length) return;
    GM_xmlhttpRequest({
      method: "POST",
      url: SERVER + "/api/ingest",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + TOKEN },
      data: JSON.stringify({ sourceId, items }),
      onload: (r) => console.log("[FreebieRadar]", sourceId, r.status, r.responseText),
    });
  }
  setTimeout(() => {
    const h = location.hostname;
    if (h.includes("xiaohongshu")) {
      const items = [...document.querySelectorAll("section.note-item")].map((c) => {
        const a = c.querySelector('a.cover, a[href*="/explore/"], a[href*="/search_result/"]');
        const t = c.querySelector(".title span, .footer .title, .title");
        const img = c.querySelector("img");
        return a && t ? { externalId: a.href, url: a.href, title: t.textContent.trim(), summary: "", imageUrl: img?.src || "" } : null;
      }).filter((x) => x && x.title && x.url);
      push("xhs-search", items);
    } else if (h.includes("zhihu")) {
      const items = [...document.querySelectorAll(".SearchResult-Card, .List-item")].map((c) => {
        const a = c.querySelector("h2 a, .ContentItem-title a");
        const t = c.querySelector(".RichText");
        const img = c.querySelector("img");
        return a ? { externalId: a.href, url: a.href, title: a.textContent.trim(), summary: (t?.textContent || "").trim().slice(0, 300), imageUrl: img?.getAttribute("data-original") || img?.src || "" } : null;
      }).filter((x) => x && x.title && x.url);
      push("zhihu-search", items);
    }
  }, 3500);
})();`;
  };

  const saveRetention = async (next: RetentionSettings): Promise<boolean> => {
    const r = await fetch("/api/retention", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
    if (!r.ok) { onNotify?.(t("保存失败")); return false; }
    const j = (await r.json()) as { settings: RetentionSettings; counts: typeof retCounts };
    setRetention(j.settings);
    setRetCounts(j.counts);
    onNotify?.(t("保留策略已保存"));
    return true;
  };

  const previewCleanup = async () => {
    const r = await fetch("/api/retention/preview", { method: "POST" });
    if (r.ok) setCleanPreview(((await r.json()) as { deleted: Record<string, number> }).deleted);
  };

  const doCleanup = async () => {
    setCleaning(true);
    try {
      const r = await fetch("/api/retention/run", { method: "POST" });
      if (r.ok) {
        const j = (await r.json()) as { deleted: Record<string, number>; counts: typeof retCounts };
        setCleanPreview(j.deleted);
        setRetCounts(j.counts);
        onNotify?.(t("清理完成"));
      }
    } finally { setCleaning(false); }
  };

  const enabledCount = sources.filter((s) => s.enabled).length;
  const errorCount = sources.filter((s) => s.enabled && (s.last_status === "failed" || s.last_status === "degraded")).length;
  const editingSource = sources.find((s) => s.id === editingId) ?? null;

  return (
    <div className="admin-panel space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav className="subnav-tabs no-scrollbar min-w-0 flex-1" role="tablist" aria-label={t("数据源运维导航")}>
          {[
            { key: "sources" as OpsTab, label: t("源列表 ({n}/{total})", { n: enabledCount, total: sources.length }), icon: Rss },
            { key: "runs" as OpsTab, label: t("运行记录 ({n})", { n: runs.length }), icon: Activity },
            { key: "retention" as OpsTab, label: t("留存清理"), icon: Database },
            { key: "external" as OpsTab, label: t("Cookie 与外部工具"), icon: Globe },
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
        <div className="flex shrink-0 items-center gap-3 text-[12px] text-ink-500">
          <span>
            {t("异常源")} <span className={`font-mono font-semibold ${errorCount > 0 ? "text-alert" : "text-deal"}`}>{errorCount}</span>
          </span>
          {retCounts && (
            <span>
              {t("在库")} <span className="font-mono font-semibold text-ink-800">{retCounts.total}</span>
            </span>
          )}
        </div>
      </div>

      {subTab === "sources" && (
        <OpsSourcesTab
          sources={sources}
          cookieStatus={cookieStatus}
          editingId={editingId}
          isRunning={isRunning}
          onEdit={(id) => setEditingId(id)}
          onCollect={runSourceWithLock}
          onToggle={onToggleSource}
          onChangeInterval={onChangeInterval}
          onAddRss={onAddRss}
          onOpenCookieSite={(id) => {
            focusNonce.current += 1;
            setFocusSite({ key: siteKeyOf(id), nonce: focusNonce.current });
            setSubTab("external");
          }}
          onStartLoopback={startLoopbackLogin}
          onClassificationChanged={onClassificationChanged}
        />
      )}

      {subTab === "runs" && (
        <OpsRunsTab
          runs={runs}
          sourceName={sourceName}
          quality={quality}
          qualityLoading={qualityLoading}
          qualityDays={qualityDays}
          onQualityDays={setQualityDays}
        />
      )}

      {subTab === "retention" && (
        <OpsRetentionTab
          retention={retention}
          retCounts={retCounts}
          cleaning={cleaning}
          cleanPreview={cleanPreview}
          onSave={saveRetention}
          onPreview={previewCleanup}
          onCleanup={doCleanup}
        />
      )}

      {subTab === "external" && (
        <OpsCookiesExternalTab
          externalTools={externalTools}
          cookieStatus={cookieStatus}
          cookieInputs={cookieInputs}
          setCookieInputs={setCookieInputs}
          runnerUrlInput={runnerUrlInput}
          setRunnerUrlInput={setRunnerUrlInput}
          xhsProxyInput={xhsProxyInput}
          setXhsProxyInput={setXhsProxyInput}
          cookieBusy={cookieBusy}
          runnerTest={runnerTest}
          helperUrl={helperUrl}
          onHelperUrlChange={(v) => {
            setHelperUrl(v);
            try { localStorage.setItem("radar_loopback_helper", v); } catch { /* ignore */ }
          }}
          ingestTokenInput={ingestTokenInput}
          setIngestTokenInput={setIngestTokenInput}
          focusSite={focusSite}
          highlightSite={highlightSite}
          isRunning={isRunning}
          onSaveCookiePatch={saveCookiePatch}
          onTestRunner={testCookieRunner}
          onRunSource={runSourceWithLock}
          onStartLoopback={startLoopbackLogin}
          userscriptText={buildUserscript()}
          onNotify={onNotify}
        />
      )}

      {editingSource && (
        <SourceEditorDrawer
          key={editingSource.id}
          source={editingSource}
          onSave={(patch) => onUpdateSource(editingSource.id, patch)}
          onDelete={!editingSource.builtIn ? () => onDeleteSource(editingSource.id) : undefined}
          onCancel={() => setEditingId(null)}
        />
      )}
    </div>
  );
}
