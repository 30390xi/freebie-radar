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
  User,
  X,
} from "lucide-react";
import { t } from "../lib/i18n.ts";
import { ICON_BTN, REPO_URL } from "../lib/shellConstants.ts";
import { SECONDARY_VIEWS } from "../lib/channels.ts";
import { importGuestToAccount } from "../lib/session.ts";
import { DEFAULT_FEED_STATE } from "../lib/feedQuery.ts";
import { searchUrl } from "../lib/navigation.ts";
import { LangSwitch } from "./LangSwitch.tsx";
import { ThemeSwitch } from "./ThemeSwitch.tsx";
import { SourcePanel } from "./SourcePanel.tsx";
import { MobileNav } from "./MobileNav.tsx";
import type { FeedController } from "../hooks/useFeedController.ts";

/** 左侧连续导轨（移动端为顶部收拢区）：品牌行、搜索、导航、数据源树。 */
export function AppShell({ controller }: { controller: FeedController }) {
  const { tab, setTab, bootData, me, isPublicSite, setAuthOpen, setAuthHash, setWelcomeOpen, setRssOpen, guest, syncGuest, logout, search, setSearch, debounced, setDebounced, preset, searchRef, setSearchSeed, notify, stats, items, closedTotal, sources, blockRules, refreshAll, handleTab, exportUrl } = controller;

  // 说明/RSS 入口：桌面侧栏与移动端品牌行共用同一份按钮，避免复制两份标记
  const helpRssNode = (
    <>
      <button
        type="button"
        onClick={() => setWelcomeOpen(true)}
        className={ICON_BTN}
        title={t("站点说明与使用提示")}
      >
        <BookOpen size={14} />
      </button>
      <button
        type="button"
        onClick={() => setRssOpen(true)}
        data-tour="rss"
        className={ICON_BTN}
        title={t("RSS 订阅地址")}
      >
        <Globe2 size={14} />
      </button>
    </>
  );

  // 主仓库入口：GitHub 图标，移动端品牌行与桌面侧栏都用它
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

  // 界面语言与主题：桌面侧栏第二行与移动端品牌行各放一个
  const langNode = <LangSwitch className={ICON_BTN} />;
  const themeNode = <ThemeSwitch className={ICON_BTN} />;

  // 账号态：移动端放进导航行右侧，桌面端留在侧栏第二行
  const accountNode = me ? (
    <div className="flex min-w-0 items-center gap-1">
      <button type="button" onClick={() => handleTab("me")} aria-label={t("打开个人中心")} title={t("个人中心与推送渠道")} className="flex min-w-0 items-center gap-1 rounded hover:bg-ink-100">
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
        className="shrink-0 rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-900"
        title={t("退出登录")}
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
      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-solid px-2 py-1 text-[12px] font-medium whitespace-nowrap text-on-solid hover:bg-solid-hover"
      title={t("用 LINUX DO 登录")}
    >
      <User size={12} /> {t("登录")}
    </button>
  ) : null;

  // 快捷视图 + 数据源树：桌面在侧栏常驻，移动端折进「筛选」面板里


  return (
      <aside className="workspace-rail w-full shrink-0 border-b border-ink-200 bg-canvas px-3.5 py-2 lg:flex lg:w-[240px] lg:flex-col lg:gap-4 lg:border-r lg:border-b-0 lg:px-3 lg:py-4">
        {/* 品牌行：说明/RSS/GitHub/导出/刷新 全部收进这一行，省掉整条第二栏 */}
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent-solid" aria-hidden="true" />
            <h1 className="shrink-0 whitespace-nowrap text-[14px] font-semibold tracking-tight text-ink-950">{t("资源雷达")}</h1>
          </div>
          <span className="hidden font-mono text-[11px] tabular-nums text-ink-400 lg:inline">
            {stats.data?.totals.aiKept ?? "—"} {t("精选")}
          </span>
          <div className="mobile-toolbar flex items-center gap-1 lg:hidden">
            <button type="button" onClick={() => setWelcomeOpen(true)} className={ICON_BTN} title={t("站点说明与使用提示")}>
              <BookOpen size={14} />
            </button>
            <span className="flex items-center gap-1" data-tour="appearance">
              {themeNode}
              {langNode}
            </span>
            <details className="feed-more">
              <summary aria-label={t("更多工具")} title={t("更多工具")} data-tour="rss"><MoreHorizontal size={16} aria-hidden="true" /></summary>
              <div className="feed-more-menu">
                <button type="button" onClick={() => setRssOpen(true)}><Globe2 size={14} /> {t("RSS 订阅")}</button>
                <a href={REPO_URL} target="_blank" rel="noreferrer"><Github size={14} /> GitHub</a>
                {tab === "feed" && exportUrl && <a href={exportUrl}><Download size={14} /> {t("导出 Markdown")}</a>}
              </div>
            </details>
            <button type="button" onClick={refreshAll} className={ICON_BTN} title={t("刷新数据")}>
              <RefreshCw size={14} className={items.loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {/* 桌面侧栏第二行：说明/RSS + 账号；移动端这两个入口已分别并入品牌行与导航行 */}
        <div className="mt-2 hidden items-center gap-1 px-1 lg:mt-0 lg:flex">
          {helpRssNode}
          {githubNode}
          <span className="flex items-center gap-1" data-tour="appearance">
            {themeNode}
            {langNode}
          </span>
          <div className="ml-auto min-w-0" data-tour="account">{accountNode}</div>
        </div>

        {isPublicSite && (guest.hidden.length > 0 || guest.starred.length > 0 || guest.read.length > 0 || guest.blocked.length > 0) && (
          <div className="mt-2 rounded-md border border-ink-200 bg-surface-hover px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-600">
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
        <div className="mt-2.5 flex items-center gap-1.5 lg:mt-0" data-tour="search">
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
            placeholder={t("搜索资源、兑换码…")}
            className="h-8 w-full rounded-md border border-ink-200 bg-surface pr-8 pl-8 text-[12px] text-ink-950 transition-colors outline-none placeholder:text-ink-400 focus:border-accent"
          />
          {search ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setDebounced("");
              }}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700"
              title={t("清空搜索")}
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
              // 不再开抽屉：外部检索有自己的页面，这里只把当前关键词带过去
              const word = debounced.trim();
              history.replaceState(null, "", searchUrl(location.pathname, location.search, word, []));
              setSearchSeed({ q: word, sources: [] });
              setTab("search");
            }}
            disabled={!debounced.trim()}
            title={t("外部资源检索（第三方来源，未经验证）")}
            aria-label={t("外部资源检索")}
            className="shrink-0 rounded-md border border-ink-200 bg-surface p-1.5 text-ink-400 transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Globe size={14} />
          </button>
        </div>

        {/* 导航：手机横向可滚 + 右侧账号，桌面纵列无边框 */}
        <MobileNav controller={controller} accountNode={accountNode} />
        {tab !== "feed" && <nav className="mt-3 hidden border-t border-ink-200 pt-3 lg:block" aria-label={t("个人快捷入口")}>
          <div className="rail-section-label px-2.5 pb-1">{t("我的")}</div>
          {SECONDARY_VIEWS.filter((view) => view.key === "starred" || view.key === "hidden").map((view) => <button key={view.key} type="button"
            className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-ink-600 hover:bg-canvas-subtle"
            onClick={() => handleTab("feed", { ...DEFAULT_FEED_STATE, preset: view.key })}><view.icon size={14} />{view.label}</button>)}
        </nav>}
        {/* 场景预设 & 数据源：桌面侧栏常驻，移动端折进主区「筛选」面板 */}
        {tab === "feed" && (
          <div className="mt-3 hidden lg:mt-0 lg:block">
            <div className="space-y-4"><FeedSourcePanel controller={controller} /></div>
          </div>
        )}
      </aside>
  );
}

/** 快捷视图 + 数据源树：桌面侧栏常驻，移动端折进「筛选」面板里。 */
export function FeedSourcePanel({ controller }: { controller: FeedController }) {
  const { adminReady, source, setSource, preset, collapsedGroups, setCollapsedGroups, showAllSources, setShowAllSources, switchPreset, grouped } = controller;
  return (
    <SourcePanel
      views={SECONDARY_VIEWS.filter((view) => view.key !== "review" || adminReady)}
      preset={preset}
      onPickPreset={switchPreset}
      grouped={grouped}
      source={source}
      onPickSource={setSource}
      showAllSources={showAllSources}
      onToggleShowAll={() => setShowAllSources((v) => !v)}
      collapsedGroups={collapsedGroups}
      onToggleGroup={(key) => setCollapsedGroups((m) => ({ ...m, [key]: !m[key] }))}
    />
  );
}
