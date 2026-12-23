import { Fragment, type ReactNode } from "react";
import { t } from "../lib/i18n.ts";
import type { FeedController } from "../hooks/useFeedController.ts";

/** 导航行：手机横向可滚 + 右侧账号，桌面纵列无边框。 */
export function MobileNav({ controller, accountNode }: { controller: FeedController; accountNode: ReactNode }) {
  const { tab, mobileNavRef, adminReady, stats, items, visible, tabs, navigationGroup, handleTab } = controller;
  return (
        <div className="-mx-3.5 mt-2.5 flex items-center gap-1.5 px-3.5 pb-0.5 lg:mx-0 lg:mt-0 lg:block lg:px-0 lg:pb-0">
          <nav ref={mobileNavRef} aria-label={t("页面导航")} className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto lg:block lg:flex-none lg:space-y-0.5 lg:overflow-visible">
          {tabs.slice(0, 4).map((t) => (
            <button
              key={t.key}
              type="button"
              data-tab={t.key}
              aria-label={t.label}
              aria-current={tab === t.key ? "page" : undefined}
              onClick={() => handleTab(t.key)}
              className={
                "flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors lg:w-full " +
                (tab === t.key
                  ? "bg-brand-subtle font-semibold text-accent lg:bg-canvas-subtle lg:text-ink-950"
                  : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
              }
            >
              <span className="flex items-center gap-2">
                <t.icon size={14} className={tab === t.key ? "lg:text-accent" : "text-ink-400"} />
                {t.label}
              </span>
              {t.key === "feed" && (stats.data?.totals.unread ?? 0) > 0 && (
                <span
                  className={
                    "hidden font-mono text-[11px] tabular-nums lg:inline " +
                    (tab === t.key ? "text-ink-600" : "text-ink-400")
                  }
                >
                  {stats.data?.totals.unread}
                </span>
              )}
            </button>
          ))}
          <div className="mx-1 h-4 w-px shrink-0 self-center bg-ink-200 lg:hidden" />
          {tabs.slice(4).map((t, index) => {
            const previous = tabs[index + 3];
            const group = navigationGroup(t.key);
            return <Fragment key={t.key}>
              {(index === 0 || !previous || group !== navigationGroup(previous.key)) && <div className="hidden px-2.5 pt-3 pb-1 text-[12px] font-medium text-ink-500 lg:block">{group}</div>}
            <button
              key={t.key}
              type="button"
              data-tab={t.key}
              data-tour={t.key === (adminReady ? "site" : "admin") ? "settings" : undefined}
              aria-label={t.label}
              aria-current={tab === t.key ? "page" : undefined}
              onClick={() => handleTab(t.key)}
              className={
                "flex shrink-0 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors lg:w-full " +
                (tab === t.key
                  ? "bg-brand-subtle font-semibold text-accent lg:bg-canvas-subtle lg:text-ink-950"
                  : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
              }
            >
              <span className="flex items-center gap-2">
                <t.icon size={14} className={tab === t.key ? "lg:text-accent" : "text-ink-400"} />
                {t.label}
              </span>
              {typeof t.badge === "number" && t.badge > 0 && (
                <span
                  className={
                    "rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums " +
                    (tab === t.key
                      ? "bg-surface text-accent lg:text-ink-700"
                      : "bg-ink-200/80 text-ink-600")
                  }
                >
                  {t.badge}
                </span>
              )}
            </button>
            </Fragment>;
          })}
          </nav>
          {/* 移动端账号入口：贴着导航右侧，不单独占一行 */}
          <div className="shrink-0 lg:hidden" data-tour="account">{accountNode}</div>
        </div>
  );
}
