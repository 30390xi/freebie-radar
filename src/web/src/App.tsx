import { Suspense } from "react";
import { ChevronRight, Github, Loader2, RefreshCw } from "lucide-react";
import { AdminGate, AdminStatusBar } from "./components/AdminGate.tsx";
import { AppShell } from "./components/AppShell.tsx";
import { FeedWorkspace } from "./components/FeedWorkspace.tsx";
import { PanelHost } from "./components/PanelHost.tsx";
import { ModalHost } from "./components/ModalHost.tsx";
import { GlassEffects } from "./components/GlassEffects.tsx";
import { LoginWall } from "./components/LoginWall.tsx";
import { WorkspaceScopeBar } from "./components/WorkspaceScope.tsx";
import { t } from "./lib/i18n.ts";
import { ADMIN_ENTRIES, ADMIN_TABS, REPO_URL } from "./lib/shellConstants.ts";
import { useFeedController } from "./hooks/useFeedController.ts";

/**
 * 应用装配层：只保留登录墙短路、主画布骨架与面板挂载。
 * 状态与副作用在 hooks/useFeedController.ts；侧栏、资源流、面板、模态层分别在
 * components/AppShell.tsx、FeedWorkspace.tsx、PanelHost.tsx、ModalHost.tsx。
 */
export function App() {
  const controller = useFeedController();
  const {
    tab, bootData, wallScreen, authHash, handleTab, refreshAll, items, stats,
    effectiveScope, isPublicSite, me, adminReady, protectedMode, adminAuthed, setAdminAuthed,
    adminEntryAllowed, authChecked, configurationError, configurationLoading, canConfigure,
    subs, blockRules, push, changeWorkspace, setWorkspaceScope, tabs,
  } = controller;

  // 登录墙：未登录访客只看得到登录页，工作台一个节点都不渲染（首屏就是登录）
  if (wallScreen && bootData) return <LoginWall boot={bootData} initialHash={authHash} onAdmin={() => handleTab("admin")} />;
  return (
    <div className="workspace-shell flex min-h-screen flex-col bg-surface lg:flex-row">
      <GlassEffects routeKey={tab} />
      <AppShell controller={controller} />

      {/* 右侧纯白主工作区 */}
      <div className="glass-main flex min-w-0 flex-1 flex-col bg-surface">
        {/* 桌面 48px 顶栏（仅非 feed 页显示，feed 页已并入频道栏以消除双重 sticky 叠加） */}
        {tab !== "feed" && (
        <header className="sticky top-0 z-20 hidden h-12 items-center justify-between gap-4 border-b border-ink-200 bg-surface px-6 lg:flex">
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <span className="text-ink-500">{tab === "me" || ((tab === "rules" || tab === "push") && effectiveScope === "personal") ? t("个人空间") : ADMIN_TABS.has(tab) || tab === "admin" ? t("管理工作台") : t("公开内容")}</span>
            <ChevronRight size={12} className="text-ink-300" />
            <span className="font-medium text-ink-900">{tabs.find((t) => t.key === tab)?.label ?? t("管理区")}</span>
          </div>

          <div className="flex shrink-0 items-center gap-3 text-[12px] text-ink-500">
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950"
              title={t("刷新数据")}
            >
              <RefreshCw size={13} className={items.loading ? "animate-spin" : ""} />
            </button>
          </div>
        </header>
        )}

        {/* 主内容区 */}
        <main className={tab === "feed" ? "workspace-content min-w-0 flex-1" : "workspace-content min-w-0 flex-1 px-3.5 py-3.5 sm:px-6 sm:py-5"}>
          {/* 懒加载的面板首次进入时给一个轻量占位，避免整页闪白 */}
          {(ADMIN_TABS.has(tab) || tab === "admin") && protectedMode && adminReady && (
            <AdminStatusBar onLogout={() => setAdminAuthed(false)} />
          )}
          {(ADMIN_TABS.has(tab) || tab === "admin") && <WorkspaceScopeBar
            scope={tab === "rules" || tab === "push" ? effectiveScope : "site"}
            subject={tab === "rules" ? "rules" : tab === "push" ? "push" : "admin"}
            canSwitch={Boolean(isPublicSite && me && (tab === "rules" || tab === "push"))}
            siteAllowed={adminReady} onChange={changeWorkspace} onOpenProfile={() => handleTab("me")}
          />}
          {configurationError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-alert-subtle p-3 text-[13px] text-alert">
            <span>{t("配置加载失败：")}{configurationError}</span>
            <button type="button" className="font-medium underline" onClick={() => { subs.reload(); blockRules.reload(); push.reload(); }}>{t("重新加载")}</button>
          </div>}
          {canConfigure && configurationLoading && <div role="status" aria-label={t("配置加载中")} className="space-y-4 py-6">
            <div className="h-4 w-40 rounded bg-ink-100" /><div className="h-24 rounded bg-surface-muted" /><div className="h-24 rounded bg-surface-muted" />
          </div>}
          <Suspense
            fallback={
              <div className="flex items-center justify-center gap-1.5 px-6 py-10 text-[12px] text-ink-400">
                <Loader2 size={13} className="animate-spin" /> {t("载入中…")}
              </div>
            }
          >
          {(tab === "admin" || (ADMIN_TABS.has(tab) && !((tab === "rules" || tab === "push") ? canConfigure : adminReady))) && (
            <AdminGate protectedMode={protectedMode} authChecked={authChecked} entryAllowed={adminEntryAllowed} onAuthChange={setAdminAuthed}>
              <div className="admin-entries grid gap-x-8 sm:grid-cols-2">
                {ADMIN_ENTRIES.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => { setWorkspaceScope("site"); handleTab(entry.key); }}
                    className="admin-entry flex flex-col items-start gap-1.5 py-4 text-left transition-colors hover:border-ink-400"
                  >
                    <entry.icon size={16} className="text-accent" />
                    <span className="text-[14px] font-semibold text-ink-950">{entry.label}</span>
                    <span className="text-[12px] leading-relaxed text-ink-500">{entry.desc}</span>
                  </button>
                ))}
              </div>
            </AdminGate>
          )}
          <FeedWorkspace controller={controller} />
          <PanelHost controller={controller} />
          </Suspense>
        </main>

        <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-ink-200 px-3.5 py-3 text-[12px] text-ink-400 sm:px-6">
          <span>{t("资源雷达 · 多源聚合 · 浏览筛选与通知配置独立")}</span>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink-500 hover:text-accent" aria-label={t("GitHub 主仓库")}><Github size={12} /> GitHub</a>
          <span className="font-mono tabular-nums">
            {t("{active} 条在库 · {unread} 条未读", { active: stats.data?.totals.active ?? 0, unread: stats.data?.totals.unread ?? 0 })}
          </span>
          <span className="w-full text-[11px] leading-relaxed text-ink-400">
            {t("本站仅聚合公开渠道的资源标题与原始链接，不存储、不代理、不转存任何文件。如权利人认为内容侵权，请联系删除，本站将在收到通知后第一时间下架。")}
          </span>
        </footer>
      </div>

      <ModalHost controller={controller} />
    </div>
  );
}
