import { useState } from "react";
import {
  BookOpen,
  Download,
  Github,
  Globe,
  Globe2,
  LogOut,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  User,
  X,
} from "lucide-react";
import { t } from "../lib/i18n.ts";
import { ADMIN_TABS, ICON_BTN, REPO_URL } from "../lib/shellConstants.ts";
import { SECONDARY_VIEWS } from "../lib/channels.ts";
import { importGuestToAccount } from "../lib/session.ts";
import { DEFAULT_FEED_STATE } from "../lib/feedQuery.ts";
import { searchUrl } from "../lib/navigation.ts";
import { sourceName } from "../lib/sourceNames.ts";
import { LangSwitch } from "./LangSwitch.tsx";
import { ThemeSwitch } from "./ThemeSwitch.tsx";
import { SourcePanel } from "./SourcePanel.tsx";
import { MobileNav } from "./MobileNav.tsx";
import type { FeedController } from "../hooks/useFeedController.ts";

/** 左侧连续导轨（移动端为顶部收拢区）：品牌行、搜索、3 个一级入口、已选数据源指示与模式底栏。 */
export function AppShell({ controller }: { controller: FeedController }) {
  const { tab, setTab, bootData, me, isPublicSite, setAuthOpen, setAuthHash, setWelcomeOpen, setRssOpen, guest, syncGuest, logout, search, setSearch, debounced, setDebounced, preset, source, setSource, setSourceDrawerOpen, searchRef, setSearchSeed, notify, stats, items, closedTotal, enabledSources, blockRules, refreshAll, handleTab, exportUrl } = controller;
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const showMobileSearch = mobileSearchOpen || search.trim().length > 0;

  const activeSecondaryView = SECONDARY_VIEWS.find((v) => v.key === preset);
  const sourceIndicator = source
    ? sourceName(source)
    : activeSecondaryView
      ? activeSecondaryView.label
      : t("全部来源 ({n})", { n: enabledSources.length });

  // 说明/RSS 入口：桌面侧栏共用
  const helpRssNode = (
    <>
      <button
        type="button"
        onClick={() => setWelcomeOpen(true)}
        className={ICON_BTN}
        title={t("站点说明与使用提示")}
        aria-label={t("站点说明与使用提示")}
      >
        <BookOpen size={14} />
      </button>
      <button
        type="button"
        onClick={() => setRssOpen(true)}
        data-tour="rss"
        className={ICON_BTN}
        title={t("RSS 订阅地址")}
        aria-label={t("RSS 订阅地址")}
      >
        <Globe2 size={14} />
      </button>
    </>
  );

  // 主仓库入口：GitHub 图标
  const githubNode = (
    <a
      href={REPO_URL}
      target="_blank"
      rel="noreferrer"
      className={ICON_BTN + " repo-link"}
      title={t("主仓库 · GitHub")}
      aria-label={t("GitHub 主仓库")}
    >
      <Github size={14} />
    </a>
  );

  const langNode = <LangSwitch className={ICON_BTN} />;
  const themeNode = <ThemeSwitch className={ICON_BTN} />;

  // 账号态：移动端放进导航行右侧，桌面端留在侧栏第二行
  const accountNode = me ? (
    <div className="flex min-w-0 items-center gap-1 lg:flex-1 lg:justify-between">
      <button type="button" onClick={() => handleTab("me")} aria-label={t("打开个人中心")} title={t("个人中心")} className="flex min-w-0 items-center gap-1 rounded px-1 py-0.5 hover:bg-canvas-subtle">
      {me.avatarUrl ? (
        <img src={me.avatarUrl} alt="" width={24} height={24} referrerPolicy="no-referrer" className="h-6 w-6 shrink-0 rounded-full border border-ink-200" />
      ) : (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink-100 text-[11px] font-semibold text-ink-600">
          {(me.name ?? me.username).slice(0, 1).toUpperCase()}
        </span>
      )}
      <span
        className="hidden min-w-0 truncate text-[12px] font-medium text-ink-800 sm:inline"
        title={`${me.name ?? me.username} · ${me.linuxdoId === null ? t("本地账号") : me.linuxdoId < 0 ? "GitHub" : t("LINUX DO 信任等级 {level}", { level: me.trustLevel })}`}
      >
        {me.name ?? me.username}
      </span>
      </button>
      <button
        type="button"
        onClick={() => void logout()}
        className="shrink-0 rounded p-1 text-ink-400 hover:bg-canvas-subtle hover:text-ink-900"
        title={t("退出登录")}
        aria-label={t("退出登录")}
      >
        <LogOut size={12} />
      </button>
    </div>
  ) : bootData?.loginEnabled ? (
    <button
      type="button"
      onClick={() => {
        setAuthHash(null);
        setAuthOpen(true);
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-on-solid hover:bg-solid-hover lg:w-full lg:justify-center lg:py-1.5"
      title={t("登录")}
    >
      <User size={12} /> {t("登录")}
    </button>
  ) : null;

  return (
      <aside className="workspace-rail w-full shrink-0 border-b border-ink-200 bg-canvas px-3.5 py-2 lg:flex lg:w-[232px] lg:flex-col lg:gap-4 lg:border-r lg:border-b-0 lg:px-3 lg:py-4">
        {/* 品牌行 */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-accent-solid" aria-hidden="true" />
            <h1 className="shrink-0 whitespace-nowrap text-[14px] font-semibold tracking-tight text-ink-950">{t("资源雷达")}</h1>
          </div>
          <span className="hidden font-mono text-[11px] tabular-nums text-ink-400 lg:inline">
            {stats.data?.totals.aiKept ?? "—"} {t("精选")}
          </span>
          <div className="mobile-toolbar flex items-center gap-0.5 lg:hidden">
            <button
              type="button"
              onClick={() => {
                setMobileSearchOpen((open) => {
                  const next = !open;
                  if (next) requestAnimationFrame(() => searchRef.current?.focus());
                  return next;
                });
              }}
              aria-expanded={showMobileSearch}
              aria-label={showMobileSearch ? t("收起搜索") : t("展开搜索")}
              title={showMobileSearch ? t("收起搜索") : t("展开搜索")}
              className={ICON_BTN + (showMobileSearch ? " text-accent bg-brand-subtle" : "")}
            >
              <Search size={14} />
            </button>
            <span className="flex items-center gap-0.5" data-tour="appearance">
              {themeNode}
              {langNode}
            </span>
            <details className="feed-more">
              <summary aria-label={t("更多工具")} title={t("更多工具")} data-tour="rss"><MoreHorizontal size={16} aria-hidden="true" /></summary>
              <div className="feed-more-menu">
                <button type="button" onClick={() => setWelcomeOpen(true)}><BookOpen size={14} /> {t("站点说明与使用提示")}</button>
                <button type="button" onClick={() => setRssOpen(true)}><Globe2 size={14} /> {t("RSS 订阅")}</button>
                <a href={REPO_URL} target="_blank" rel="noreferrer"><Github size={14} /> GitHub</a>
                {tab === "feed" && exportUrl && <a href={exportUrl}><Download size={14} /> {t("导出 Markdown")}</a>}
              </div>
            </details>
            <button type="button" onClick={refreshAll} className={ICON_BTN} title={t("刷新数据")} aria-label={t("刷新数据")}>
              <RefreshCw size={14} className={items.loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {/* 桌面侧栏第二行：说明/RSS/仓库 + 外观/语言 */}
        <div className="mt-2 hidden items-center justify-between gap-1 px-1 lg:mt-0 lg:flex">
          <div className="flex items-center gap-0.5">
            {helpRssNode}
            {githubNode}
          </div>
          <span className="flex items-center gap-0.5" data-tour="appearance">
            {themeNode}
            {langNode}
          </span>
        </div>

        {/* 桌面侧栏账号行：独立成行，避免与图标栏挤压裁剪用户名或登录按钮 */}
        {accountNode && (
          <div className="hidden items-center justify-between px-1 lg:flex" data-tour="account">
            {accountNode}
          </div>
        )}

        {isPublicSite && (guest.hidden.length > 0 || guest.starred.length > 0 || guest.read.length > 0 || guest.blocked.length > 0) && (
          <div className="mt-2 rounded-md border border-ink-200 bg-surface px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-600">
            {t("本机偏好：收藏 {starred} · 已读 {read} · 已关闭 {hidden}", { starred: guest.starred.length, read: guest.read.length, hidden: closedTotal })}
            {bootData?.loginEnabled && (
              <button
                type="button"
                onClick={async () => {
                  if (!me) { setAuthOpen(true); return; }
                  const r = await importGuestToAccount(guest);
                  if (r.ok) {
                    notify(t("已合并 {n} 条偏好到账号", { n: r.imported }));
                    syncGuest();
                    items.reload();
                    stats.reload();
                    blockRules.reload();
                  } else {
                    notify(r.error ?? t("合并失败"));
                  }
                }}
                className="ml-1 font-medium text-accent hover:underline"
              >
                {me ? t("合并到当前账号") : t("登录后合并")}
              </button>
            )}
          </div>
        )}

        {/* 搜索框（/ 快捷键聚焦） */}
        <div className={(showMobileSearch ? "mt-2.5 flex" : "hidden") + " items-center gap-1.5 lg:mt-0 lg:flex"} data-tour="search">
          <div className="relative min-w-0 flex-1">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-400" />
          <input
            ref={searchRef}
            maxLength={300}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { handleTab("feed", tab === "feed" ? { search: e.currentTarget.value.trim() } : { ...DEFAULT_FEED_STATE, search: e.currentTarget.value.trim() }); return; }
              if (e.key === "Escape") {
                if (search) {
                  setSearch("");
                  setDebounced("");
                } else {
                  e.currentTarget.blur();
                }
              }
            }}
            placeholder={t("搜索资源")}
            className="h-11 w-full rounded-md border border-ink-200 bg-surface pr-9 pl-8 text-[12px] text-ink-950 transition-colors outline-none placeholder:text-ink-400 focus:border-accent sm:h-8 sm:pr-9 lg:pr-10"
          />
          {search ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setDebounced("");
              }}
              className="search-clear-btn absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
              title={t("清空搜索")}
              aria-label={t("清空搜索")}
            >
              <X size={12} />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-ink-200 bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink-400 lg:inline">
              /
            </kbd>
          )}
          </div>
          <button
            type="button"
            onClick={() => {
              const word = debounced.trim();
              history.replaceState(null, "", searchUrl(location.pathname, location.search, word, []));
              setSearchSeed({ q: word, sources: [] });
              setTab("search");
            }}
            disabled={!debounced.trim()}
            title={t("外部资源检索（第三方来源，未经验证）")}
            aria-label={t("外部资源检索")}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-ink-200 bg-surface text-ink-400 transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:w-8"
          >
            <Globe size={14} />
          </button>
        </div>

        {/* 3 个一级导航入口 */}
        <MobileNav controller={controller} accountNode={accountNode} />

        {/* 已选数据源与快捷视图常驻指示 + 一键打开筛选抽屉 */}
        <div className="hidden border-t border-ink-200 pt-3 lg:block">
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="rail-section-label">{t("筛选与视图")}</span>
            {source && (
              <button
                type="button"
                onClick={() => setSource("")}
                className="text-[11px] text-accent hover:underline"
                title={t("清除数据源筛选")}
              >
                {t("清除")}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (tab !== "feed") handleTab("feed");
              setSourceDrawerOpen(true);
            }}
            className={
              "flex min-h-9 w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-[12px] transition-colors " +
              (source || activeSecondaryView
                ? "border-brand-border bg-brand-subtle font-medium text-accent"
                : "border-ink-200 bg-surface text-ink-700 hover:bg-surface-hover")
            }
          >
            <span className="flex min-w-0 items-center gap-2">
              <SlidersHorizontal size={13} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{sourceIndicator}</span>
            </span>
          </button>
        </div>

        {/* 侧栏底部：selfhost 直达「设置」，public 登录用户进「个人中心」，public 访客保持留白 */}
        {(!isPublicSite || me) && (
          <div className="mt-auto hidden border-t border-ink-200 pt-3 lg:block">
            {!isPublicSite ? (
              <button
                type="button"
                data-tab="admin"
                data-tour="settings"
                aria-current={tab === "admin" || ADMIN_TABS.has(tab) ? "page" : undefined}
                onClick={() => handleTab("admin")}
                className={
                  "flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors " +
                  (tab === "admin" || ADMIN_TABS.has(tab)
                    ? "bg-canvas-subtle font-semibold text-ink-950"
                    : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
                }
              >
                <Settings size={14} className={tab === "admin" || ADMIN_TABS.has(tab) ? "text-accent" : "text-ink-400"} />
                <span>{t("设置")}</span>
              </button>
            ) : me ? (
              <button
                type="button"
                data-tab="me"
                aria-current={tab === "me" ? "page" : undefined}
                onClick={() => handleTab("me")}
                className={
                  "flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors " +
                  (tab === "me"
                    ? "bg-canvas-subtle font-semibold text-ink-950"
                    : "text-ink-600 hover:bg-canvas-subtle/70 hover:text-ink-950")
                }
              >
                <User size={14} className={tab === "me" ? "text-accent" : "text-ink-400"} />
                <span className="truncate">{t("个人中心")}</span>
              </button>
            ) : null}
          </div>
        )}
      </aside>
  );
}

/** 快捷视图 + 数据源树：统一收进筛选抽屉中按需展开。 */
export function FeedSourcePanel({ controller, onPicked }: { controller: FeedController; onPicked?: () => void }) {
  const { adminReady, source, setSource, preset, collapsedGroups, setCollapsedGroups, showAllSources, setShowAllSources, switchPreset, grouped } = controller;
  return (
    <SourcePanel
      views={SECONDARY_VIEWS.filter((view) => view.key !== "review" || adminReady)}
      preset={preset}
      onPickPreset={(key) => {
        switchPreset(key);
        onPicked?.();
      }}
      grouped={grouped}
      source={source}
      onPickSource={(id) => {
        setSource(id);
        onPicked?.();
      }}
      showAllSources={showAllSources}
      onToggleShowAll={() => setShowAllSources((v) => !v)}
      collapsedGroups={collapsedGroups}
      onToggleGroup={(key) => setCollapsedGroups((m) => ({ ...m, [key]: !m[key] }))}
    />
  );
}
