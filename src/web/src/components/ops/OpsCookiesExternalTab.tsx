import { useEffect, useRef } from "react";
import { Copy, ExternalLink, KeyRound, Loader2, Play, ShieldCheck } from "lucide-react";
import { t } from "../../lib/i18n.ts";
import { timeAgo } from "../../lib/sources.ts";
import { ExternalProvidersPanel } from "../ExternalProvidersPanel.tsx";
import type { CookieSiteKey, CookieStatus } from "./OpsShared.tsx";

const COOKIE_SITES: { key: CookieSiteKey; sourceId: string; title: string; hint: string }[] = [
  { key: "zhihu", sourceId: "zhihu-search", title: t("知乎（zhihu.com）"), hint: t("关键字段：z_c0 / d_c0") },
  { key: "xhs", sourceId: "xhs-search", title: t("小红书（xiaohongshu.com）"), hint: t("关键字段：web_session / a1") },
  { key: "xiaoheihe", sourceId: "xiaoheihe-search", title: t("小黑盒（xiaoheihe.cn）"), hint: t("关键字段：user_token / heybox_id") },
  { key: "nga", sourceId: "nga-bbs", title: t("NGA 玩家社区（bbs.nga.cn）"), hint: t("关键字段：ngaPassportUid / ngaPassportCid") },
  { key: "weibo", sourceId: "weibo-search", title: t("微博搜索（s.weibo.com）"), hint: t("关键字段：SUB / SUBP") },
];

/** Cookie 托管采集 + 本机回环助手 + 外部检索源 + 外部工具入口。 */
export function OpsCookiesExternalTab({
  externalTools,
  cookieStatus,
  cookieInputs,
  setCookieInputs,
  runnerUrlInput,
  setRunnerUrlInput,
  xhsProxyInput,
  setXhsProxyInput,
  cookieBusy,
  runnerTest,
  helperUrl,
  onHelperUrlChange,
  ingestTokenInput,
  setIngestTokenInput,
  focusSite,
  highlightSite,
  isRunning,
  onSaveCookiePatch,
  onTestRunner,
  onRunSource,
  onStartLoopback,
  userscriptText,
  onNotify,
}: {
  externalTools: { epicClaimer: { url: string } | null } | null;
  cookieStatus: CookieStatus | null;
  cookieInputs: Record<CookieSiteKey, string>;
  setCookieInputs: React.Dispatch<React.SetStateAction<Record<CookieSiteKey, string>>>;
  runnerUrlInput: string;
  setRunnerUrlInput: (v: string) => void;
  xhsProxyInput: string;
  setXhsProxyInput: (v: string) => void;
  cookieBusy: string | null;
  runnerTest: { ok?: boolean; busy?: boolean; chrome?: boolean; error?: string } | null;
  helperUrl: string;
  onHelperUrlChange: (v: string) => void;
  ingestTokenInput: string;
  setIngestTokenInput: (v: string) => void;
  focusSite: { key: CookieSiteKey; nonce: number } | null;
  highlightSite: string | null;
  isRunning: (id: string) => boolean;
  onSaveCookiePatch: (patch: { runnerUrl?: string; xhsProxy?: string; cookies?: Partial<Record<CookieSiteKey, string>> }, busyKey: string, clearKey?: CookieSiteKey) => Promise<boolean>;
  onTestRunner: () => Promise<void>;
  onRunSource: (id: string) => Promise<void>;
  onStartLoopback: (id: string) => Promise<void>;
  userscriptText: string;
  onNotify?: (msg: string) => void;
}) {
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    if (!focusSite) return;
    cardRefs.current[focusSite.key]?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusSite]);

  return (
    <div className="space-y-4">
      {externalTools?.epicClaimer && (
        <div className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-900">
            <ExternalLink size={14} className="text-accent" />
            <span className="font-semibold">{t("外部工具")}</span>
            <span className="text-[12px] text-ink-500">{t("Epic 喜加一领取器 · 独立项目（自带面板，领取与验证都在那边）")}</span>
          </div>
          <a
            href={externalTools.epicClaimer.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-subtle px-3 py-1.5 text-[12px] font-medium text-accent hover:bg-ink-200/70"
          >
            {t("打开领取器")} <ExternalLink size={11} />
          </a>
        </div>
      )}

      <div className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
            <KeyRound size={15} className="text-accent" />
            {t("VPS Cookie 托管采集（按需拉起无头 Chrome，抓完立即释放，平时 0 MB 内存）")}
          </div>
          {runnerTest && (
            <span className={"rounded px-2 py-0.5 text-[11px] font-medium " + (runnerTest.ok ? "bg-deal-subtle text-deal" : "bg-alert-subtle text-alert")}>
              {runnerTest.ok ? t("执行器在线") + (runnerTest.chrome ? t(" · Chrome 就绪") : "") : t("未连通：") + (runnerTest.error ?? t("离线"))}
            </span>
          )}
        </div>

        <div className="grid gap-2 sm:grid-cols-12">
          <label className="space-y-1 sm:col-span-5">
            <span className="text-[11px] text-ink-500">{t("VPS 执行器地址（仅内网/Docker 网桥监听）")}</span>
            <input
              value={runnerUrlInput}
              onChange={(e) => setRunnerUrlInput(e.target.value)}
              placeholder="http://172.17.0.1:18790"
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <label className="space-y-1 sm:col-span-4">
            <span className="text-[11px] text-ink-500">{t("小红书国内代理出口（海外 VPS 必填，如 http://47.110.65.20:8888）")}</span>
            <input
              value={xhsProxyInput}
              onChange={(e) => setXhsProxyInput(e.target.value)}
              placeholder="http://47.110.65.20:8888"
              className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
            />
          </label>
          <div className="flex items-end gap-1.5 sm:col-span-3">
            <button
              type="button"
              disabled={cookieBusy !== null}
              onClick={() => void onSaveCookiePatch({ runnerUrl: runnerUrlInput, xhsProxy: xhsProxyInput }, "save-net")}
              className="inline-flex h-8 flex-1 items-center justify-center rounded-lg bg-solid px-2.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-40"
            >
              {cookieBusy === "save-net" ? <Loader2 size={12} className="animate-spin" /> : t("保存线路")}
            </button>
            <button
              type="button"
              disabled={cookieBusy !== null}
              onClick={() => void onTestRunner()}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-ink-200 bg-surface px-2.5 text-[12px] font-medium text-ink-700 hover:border-brand-border hover:text-accent disabled:opacity-40"
            >
              {cookieBusy === "test-runner" ? <Loader2 size={12} className="animate-spin" /> : t("测连通")}
            </button>
          </div>
        </div>

        <div className="grid gap-2.5 lg:grid-cols-2">
          {COOKIE_SITES.map((site) => {
            const st = cookieStatus?.sites[site.key];
            const draft = cookieInputs[site.key];
            const focused = highlightSite === site.key;
            return (
              <div
                key={site.key}
                ref={(el) => { cardRefs.current[site.key] = el; }}
                className={"space-y-2 rounded-lg p-3 transition-colors " + (focused ? "bg-brand-subtle ring-2 ring-accent/40" : "bg-canvas")}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-900">
                    <ShieldCheck size={13} className={st?.configured ? "text-deal" : "text-ink-400"} />
                    {site.title}
                  </div>
                  <span className={"rounded px-1.5 py-0.5 text-[11px] font-medium " + (st?.configured ? "bg-deal-subtle text-deal" : "bg-ink-100 text-ink-500")}>
                    {st?.configured ? t("已配置（{n} 个字段）", { n: st.count }) : t("未配置")}
                  </span>
                </div>
                <div className="text-[11px] text-ink-500">
                  {st?.configured && st.updatedAt
                    ? t("更新于 {when} · {fields}", { when: timeAgo(st.updatedAt), fields: st.keyNames.slice(0, 4).join(", ") })
                    : site.hint}
                </div>
                <textarea
                  rows={2}
                  value={draft}
                  onChange={(e) => setCookieInputs((prev) => ({ ...prev, [site.key]: e.target.value }))}
                  placeholder={t("粘贴 Request Cookie 字符串（a=1; b=2）或 Cookie-Editor 导出的 JSON 数组（保存后不回显明文）")}
                  className="w-full rounded-md border border-ink-200 bg-surface p-2 font-mono text-[11px] text-ink-900 outline-none focus:border-brand"
                />
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!draft.trim() || cookieBusy !== null}
                      onClick={() => void onSaveCookiePatch({ cookies: { [site.key]: draft } }, `save-${site.key}`, site.key)}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-solid px-2.5 text-[12px] font-medium text-on-solid hover:bg-solid-hover disabled:opacity-40"
                    >
                      {cookieBusy === `save-${site.key}` ? <Loader2 size={11} className="animate-spin" /> : t("保存")}
                    </button>
                    <button
                      type="button"
                      disabled={(!draft.trim() && !st?.configured) || cookieBusy !== null || isRunning(site.sourceId)}
                      onClick={async () => {
                        if (draft.trim()) {
                          const ok = await onSaveCookiePatch({ cookies: { [site.key]: draft } }, `run-${site.key}`, site.key);
                          if (!ok) return;
                        }
                        await onRunSource(site.sourceId);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-ink-200 bg-surface px-2.5 text-[12px] font-medium text-ink-800 hover:border-brand-border hover:text-accent disabled:opacity-40"
                    >
                      {isRunning(site.sourceId) ? <Loader2 size={11} className="animate-spin" /> : <Play size={10} />}
                      {t("立即采集")}
                    </button>
                  </div>
                  {st?.configured && (
                    <button
                      type="button"
                      disabled={cookieBusy !== null}
                      onClick={() => void onSaveCookiePatch({ cookies: { [site.key]: "" } }, `del-${site.key}`, site.key)}
                      className="text-[11px] text-alert hover:underline"
                    >
                      {t("清空")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <details className="rounded-lg bg-canvas px-3 py-2 text-[12px] text-ink-600">
          <summary className="cursor-pointer font-medium text-ink-700">
            {t("备用：本机回环助手 / 油猴脚本（Cookie 留在本机时使用）")}
          </summary>
          <div className="mt-2 space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[12px] text-ink-500">{t("本机回环助手地址")}</span>
                <input
                  value={helperUrl}
                  onChange={(e) => onHelperUrlChange(e.target.value)}
                  className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[12px] text-ink-500">{t("油猴脚本里的 INGEST_TOKEN（可选，仅填进生成代码里）")}</span>
                <input
                  type="password"
                  value={ingestTokenInput}
                  onChange={(e) => setIngestTokenInput(e.target.value)}
                  placeholder={t("留空则需要复制后手动填")}
                  className="w-full rounded-lg border border-ink-200 bg-surface px-2.5 py-1 font-mono text-[12px] text-ink-900 outline-none focus:border-brand"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(userscriptText);
                    onNotify?.(t("油猴脚本已复制，去 Tampermonkey 里新建脚本粘贴保存即可"));
                  } catch {
                    onNotify?.(t("复制失败，请手动复制下方脚本"));
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-brand-border bg-brand-subtle px-2.5 py-1 text-[12px] font-medium text-accent hover:bg-ink-200/70"
              >
                <Copy size={12} /> {t("复制油猴脚本")}
              </button>
              <button
                type="button"
                onClick={() => void onStartLoopback("xhs-search")}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-surface px-2.5 py-1 text-[12px] text-ink-700 hover:border-brand-border hover:text-accent"
              >
                <ExternalLink size={12} /> {t("本机回环登录小红书")}
              </button>
            </div>
          </div>
        </details>
      </div>

      <ExternalProvidersPanel />
    </div>
  );
}
