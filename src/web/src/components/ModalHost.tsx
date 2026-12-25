import { Suspense } from "react";
import { ItemDetailDrawer, QuickBlockModal } from "./ItemView.tsx";
import { Toast } from "./Toast.tsx";
import { WelcomeModal } from "./WelcomeModal.tsx";
import { AuthModal } from "./AuthModal.tsx";
import { RssModal } from "./RssModal.tsx";
import { Dialog } from "./Dialog.tsx";
import { CommandPalette, ShortcutsDialog } from "./CommandPalette.tsx";
import { TourOverlay } from "./TourOverlay.tsx";
import { PreferencesPanel } from "./lazyPanels.ts";
import { adminAuthHeaders } from "../lib/auth.ts";
import { t } from "../lib/i18n.ts";
import { personalPreferencePaths } from "../lib/feedQuery.ts";
import { sourceName } from "../lib/sourceNames.ts";
import type { Item } from "../types.ts";
import type { FeedController } from "../hooks/useFeedController.ts";
import { X } from "lucide-react";
import { FeedSourcePanel } from "./AppShell.tsx";

/** 模态层：详情抽屉、快捷屏蔽、数据源抽屉、欢迎/登录/RSS/偏好弹窗、命令面板、快捷键与导览。 */
export function ModalHost({ controller }: { controller: FeedController }) {
  const { channels, detail, setDetail, quickBlock, setQuickBlock, cmdOpen, setCmdOpen, shortcutsOpen, setShortcutsOpen, toast, adminReady, boot, bootData, me, authOpen, setAuthOpen, authHash, setAuthHash, welcomeOpen, rssOpen, setRssOpen, tourOpen, sourceDrawerOpen, setSourceDrawerOpen, personalSuspended, canLike, canPersonalize, closeWelcome, closeTour, tourStepList, prefsOpen, setPrefsOpen, copyCode, query, stats, items, hot, digestDetail, detailLoading, detailError, setDetailNonce, detailPersonalSuffix, patch, quickBlockAdd, refreshAll, visible, currentIndex, commandList, handleTab } = controller;
  // 自建站未开启登录时，从登录弹窗直达管理后台：已解锁管理区直接落「权限与访问」，未解锁走管理密码门
  const openAdminSection = (section?: "access" | "users") => {
    setAuthOpen(false);
    if (adminReady && section) {
      handleTab("site", {}, "site");
      window.history.replaceState(window.history.state, "", `${location.pathname}${location.search}#site?section=${section}`);
      window.dispatchEvent(new CustomEvent("radar-site-section", { detail: section }));
      return;
    }
    handleTab("admin");
  };
  return (
    <>
      {detail && (
        <ItemDetailDrawer
          canLike={canLike}
          item={detail}
          loading={detailLoading}
          error={detailError}
          onRetry={() => setDetailNonce((n) => n + 1)}
          sourceName={sourceName}
          hasPrev={currentIndex > 0}
          hasNext={currentIndex >= 0 && currentIndex < visible.length - 1}
          onPrev={() => currentIndex > 0 && setDetail(visible[currentIndex - 1] ?? null)}
          onNext={() => currentIndex >= 0 && currentIndex < visible.length - 1 && setDetail(visible[currentIndex + 1] ?? null)}
          onClose={() => setDetail(null)}
          onPatch={patch}
          onClassificationSave={adminReady ? async (id, update) => {
            const response = await fetch(`/api/admin/items/${id}/classification`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(update) });
            const result = await response.json() as { error?: string };
            if (!response.ok) throw new Error(result.error ?? t("保存分类失败"));
            // A fresh detail carries personal state and manual metadata without crossing user/admin scopes.
            const fullResponse = await fetch(`/api/items/${id}${detailPersonalSuffix}`, adminReady ? { headers: adminAuthHeaders() } : undefined);
            if (fullResponse.ok) {
              const full = await fullResponse.json() as Item;
              setDetail((current) => current?.id === id ? full : current);
            }
            refreshAll(); hot.reload(); digestDetail.reload();
          } : undefined}
          onQuickBlock={setQuickBlock}
          onCopyCode={copyCode}
        />
      )}

      {quickBlock && (
        <QuickBlockModal
          item={quickBlock}
          sourceName={sourceName}
          onClose={() => setQuickBlock(null)}
          onIgnoreOne={(id) => patch(id, { status: "ignored" })}
          onAddRule={quickBlockAdd}
        />
      )}

      <Toast message={toast} />

      {welcomeOpen && bootData && (
        <WelcomeModal
          boot={bootData}
          onClose={closeWelcome}
          onLogin={() => {
            closeWelcome();
            setAuthHash(null);
            setAuthOpen(true);
          }}
        />
      )}

      {authOpen && bootData && (
        <AuthModal
          boot={bootData}
          adminReady={adminReady}
          onGoAdmin={openAdminSection}
          initialHash={authHash}
          onClose={() => setAuthOpen(false)}
          onDone={() => {
            setAuthOpen(false);
            boot.reload();
            setTimeout(() => {
              items.reload();
              stats.reload();
            }, 300);
          }}
        />
      )}

      {rssOpen && bootData && <RssModal boot={bootData} currentQuery={query} channels={channels} onClose={() => setRssOpen(false)} />}

      {sourceDrawerOpen && (
        <Dialog label={t("快捷视图与数据源")} onClose={() => setSourceDrawerOpen(false)} className="source-drawer-dialog">
          <div className="panel flex h-full flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3">
              <span className="text-[14px] font-semibold text-ink-950">{t("快捷视图与数据源")}</span>
              <button
                type="button"
                onClick={() => setSourceDrawerOpen(false)}
                aria-label={t("关闭")}
                title={t("关闭")}
                className="rounded p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-900"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
              <FeedSourcePanel controller={controller} onPicked={() => setSourceDrawerOpen(false)} />
            </div>
          </div>
        </Dialog>
      )}

      {prefsOpen && canPersonalize && !personalSuspended && (
        <Dialog label={t("个性化偏好与权重微调")} onClose={() => setPrefsOpen(false)} className="prefs-dialog w-full max-w-[600px] rounded-xl border border-ink-200 bg-surface p-0 text-left shadow-xl">
          <Suspense fallback={<div className="p-6 text-[12px] text-ink-500">{t("加载中…")}</div>}>
            <PreferencesPanel
              compact
              endpoint={personalPreferencePaths(Boolean(me)).preferences}
              onSaved={() => { items.reload(); setDetailNonce((n) => n + 1); }}
              onClose={() => setPrefsOpen(false)}
            />
          </Suspense>
        </Dialog>
      )}

      {cmdOpen && <CommandPalette commands={commandList} onClose={() => setCmdOpen(false)} />}

      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}

      {/* 聚光灯导览：目标位置靠 data-tour 属性找，不侵入业务组件 */}
      {bootData && <TourOverlay open={tourOpen} steps={tourStepList} onClose={closeTour} />}
    </>
  );
}
