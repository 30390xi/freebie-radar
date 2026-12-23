import { type ReactNode } from "react";
import { Settings } from "lucide-react";
import { ADMIN_TABS } from "../lib/shellConstants.ts";
import { t } from "../lib/i18n.ts";
import type { FeedController } from "../hooks/useFeedController.ts";

/** 导航行：仅保留 3 个一级入口（资源流 / 热点·精选 / 外部检索），手机横向可滚，桌面纵列无边框。 */
export function MobileNav({ controller, accountNode }: { controller: FeedController; accountNode: ReactNode }) {
  const { tab, mobileNavRef, isPublicSite, stats, primaryTabs, handleTab } = controller;
  return (
    <div className="-mx-3.5 mt-2.5 flex items-center gap-1.5 px-3.5 pb-0.5 lg:mx-0 lg:mt-0 lg:block lg:px-0 lg:pb-0">
      <nav ref={mobileNavRef} aria-label={t("页面导航")} className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto lg:block lg:flex-none lg:space-y-0.5 lg:overflow-visible">
        {primaryTabs.map((item) => {
          const active = item.match ? item.match(tab) : tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              data-tab={item.key}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              onClick={() => handleTab(item.key)}
              className={
                "flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors lg:w-full " +
                (active
                  ? "bg-brand-subtle font-semibold text-accent lg:bg-canvas-subtle lg:text-ink-950"
                  : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
              }
            >
              <span className="flex items-center gap-2">
                <item.icon size={14} className={active ? "lg:text-accent" : "text-ink-400"} />
                {item.label}
              </span>
              {item.key === "feed" && (stats.data?.totals.unread ?? 0) > 0 && (
                <span
                  className={
                    "hidden font-mono text-[11px] tabular-nums lg:inline " +
                    (active ? "text-ink-600" : "text-ink-400")
                  }
                >
                  {stats.data?.totals.unread}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      {/* 移动端右侧入口：selfhost 直达设置，public 放账号/登录 */}
      <div className="flex shrink-0 items-center gap-1 lg:hidden" data-tour="account">
        {!isPublicSite && (
          <button
            type="button"
            data-tab="admin"
            data-tour="settings"
            aria-label={t("设置")}
            aria-current={tab === "admin" || ADMIN_TABS.has(tab) ? "page" : undefined}
            onClick={() => handleTab("admin")}
            className={
              "inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors " +
              (tab === "admin" || ADMIN_TABS.has(tab)
                ? "bg-brand-subtle font-semibold text-accent"
                : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
            }
          >
            <Settings size={14} />
            <span>{t("设置")}</span>
          </button>
        )}
        {accountNode}
      </div>
    </div>
  );
}
