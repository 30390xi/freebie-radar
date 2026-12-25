export const TABS = ["feed", "hot", "digest", "search", "me", "rules", "push", "ai", "ops", "site", "bot", "admin"] as const;
export type Tab = typeof TABS[number];
export type WorkspaceScope = "personal" | "site";

/** 一级主导航仅保留 3 项：资源流 / 热点·精选 / 外部检索。 */
export const PRIMARY_NAV_TABS = ["feed", "hot", "search"] as const;
export const HIGHLIGHT_TABS = ["hot", "digest"] as const;

export function isHighlightTab(tab: Tab): boolean {
  return tab === "hot" || tab === "digest";
}

export const ME_SECTIONS = ["account", "rules", "push", "bot", "rss", "appearance"] as const;
export type MeSection = typeof ME_SECTIONS[number];

function rawHashSlug(hash: string): string {
  return hash.replace(/^#/, "").replace(/^\//, "").split("?")[0] ?? "";
}

export function readTab(hash: string): Tab {
  // #search?q=xxx / #me?tab=rules 这种带参数的 tab 也要认得，问号后是页面自己的状态
  const slug = rawHashSlug(hash);
  if (slug.startsWith("me/")) return "me";
  if (slug === "highlights") return "hot";
  return TABS.includes(slug as Tab) ? (slug as Tab) : "feed";
}

export function readMeSection(hash: string): MeSection {
  const clean = hash.replace(/^#/, "").replace(/^\//, "");
  const slug = clean.split("?")[0] ?? "";
  if (slug.startsWith("me/")) {
    const sub = slug.slice(3);
    if (ME_SECTIONS.includes(sub as MeSection)) return sub as MeSection;
  }
  const query = clean.includes("?") ? clean.slice(clean.indexOf("?") + 1) : "";
  const candidate = new URLSearchParams(query).get("tab");
  if (candidate && ME_SECTIONS.includes(candidate as MeSection)) return candidate as MeSection;
  return "account";
}

export function tabUrl(pathname: string, search: string, tab: Tab): string {
  return pathname + search + (tab === "feed" ? "" : "#" + tab);
}

export function meUrl(pathname: string, search: string, section: MeSection = "account"): string {
  return pathname + search + "#me" + (section === "account" ? "" : `?tab=${section}`);
}

/** 搜索页的 URL 状态：?q=关键词&sources=a,b，刷新和分享都要能还原。 */
export function readSearchState(hash: string): { q: string; sources: string[] } {
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  const params = new URLSearchParams(query);
  return {
    q: params.get("q") ?? "",
    sources: (params.get("sources") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

export function searchUrl(pathname: string, search: string, q: string, sources: string[]): string {
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (sources.length) params.set("sources", sources.join(","));
  const tail = params.toString();
  return pathname + search + "#search" + (tail ? `?${tail}` : "");
}

export function readWorkspaceScope(search: string): WorkspaceScope {
  return new URLSearchParams(search).get("workspace") === "site" ? "site" : "personal";
}

export function configurationScope(requested: WorkspaceScope, publicSite: boolean, signedIn: boolean): WorkspaceScope {
  return publicSite && signedIn ? requested : "site";
}

/** Admin credentials do not silently replace a signed-in user's personal workspace. */
export function configurationBase(requested: WorkspaceScope, publicSite: boolean, signedIn: boolean, adminReady: boolean): "/api" | "/api/me" | null {
  const scope = configurationScope(requested, publicSite, signedIn);
  return scope === "site" ? adminReady ? "/api" : null : signedIn ? "/api/me" : null;
}

const LEGACY_ME_HASH: Record<string, MeSection> = {
  account: "account",
  profile: "account",
  "me/account": "account",
  "me/rules": "rules",
  "me/push": "push",
  "me/bot": "bot",
  rss: "rss",
  "me/rss": "rss",
  appearance: "appearance",
  theme: "appearance",
  "me/appearance": "appearance",
};

// 自建站「用户」页签已开放（本地账号由站长创建），只有公开站专用的邀请码仍收敛回 #site
const SITE_ONLY_SECTIONS = new Set(["invites"]);

/**
 * 统一路由守卫与旧 hash 映射（需在 siteMode 与 authChecked 就绪后执行）：
 * - #me 收拢 6 个子页签后，旧 #account / #rss / #appearance / #rules / #push / #bot 映射到对应子页签；
 * - selfhost 下直达 #users / #invites / #site?section=users|invites 重定向到 #site；#settings 重定向到 #admin；
 * - public 下普通用户/访客直达管理/旧设置（#ops/#ai/#site/#users/#invites 或 ?workspace=site）收敛到 #admin，
 *   非管理态下的 #rules/#push/#bot 收敛到 #me?tab=...。
 */
export function resolveNavigationRoute(input: {
  hash: string;
  search: string;
  siteMode: "selfhost" | "public";
  adminReady: boolean;
  workspaceScope: WorkspaceScope;
}): { tab: Tab; meSection?: MeSection; workspaceScope?: WorkspaceScope; redirectUrl?: string } | null {
  const clean = input.hash.replace(/^#/, "").replace(/^\//, "");
  const slug = clean.split("?")[0] ?? "";
  const query = clean.includes("?") ? clean.slice(clean.indexOf("?") + 1) : "";
  const hashParams = new URLSearchParams(query);
  const searchParams = new URLSearchParams(input.search);

  if (slug === "highlights") {
    return { tab: "hot", redirectUrl: tabUrl("", input.search, "hot") };
  }

  // 旧独立个人入口映射到 #me
  const legacyMe = LEGACY_ME_HASH[slug];
  if (legacyMe) {
    searchParams.delete("workspace");
    const nextSearch = searchParams.toString() ? "?" + searchParams.toString() : "";
    return { tab: "me", meSection: legacyMe, workspaceScope: "personal", redirectUrl: meUrl("", nextSearch, legacyMe) };
  }

  // #settings 兜底：selfhost 去 #admin，public 管理员去 #site，public 普通用户/访客去 #me
  if (slug === "settings") {
    if (input.siteMode === "selfhost") {
      return { tab: "admin", workspaceScope: "site", redirectUrl: tabUrl("", input.search, "admin") };
    }
    const target: Tab = input.adminReady ? "site" : "me";
    return {
      tab: target,
      ...(target === "me" ? { meSection: "account" as const } : {}),
      redirectUrl: tabUrl("", input.search, target),
    };
  }

  // #users / #invites / #admin/users / #admin/invites
  if (slug === "users" || slug === "invites" || slug === "admin/users" || slug === "admin/invites") {
    if (input.siteMode === "selfhost") {
      return { tab: "site", workspaceScope: "site", redirectUrl: tabUrl("", input.search, "site") };
    }
    const target: Tab = input.adminReady ? "site" : "admin";
    return { tab: target, workspaceScope: "site", redirectUrl: tabUrl("", input.search, target) };
  }

  // selfhost 下 #site?section=users|invites 清理无效段
  if (input.siteMode === "selfhost" && slug === "site") {
    const section = hashParams.get("section");
    if (section && SITE_ONLY_SECTIONS.has(section)) {
      return { tab: "site", workspaceScope: "site", redirectUrl: tabUrl("", input.search, "site") };
    }
  }

  // public 非管理态：旧 #rules/#push/#bot 收拢到 #me，直接访问站点管理路径（#ops/#ai/#site）收敛到 #admin
  if (input.siteMode === "public" && !input.adminReady) {
    if ((slug === "rules" || slug === "push" || slug === "bot") && input.workspaceScope !== "site") {
      searchParams.delete("workspace");
      const nextSearch = searchParams.toString() ? "?" + searchParams.toString() : "";
      const section = slug as MeSection;
      return { tab: "me", meSection: section, workspaceScope: "personal", redirectUrl: meUrl("", nextSearch, section) };
    }
    if (slug === "ops" || slug === "ai" || slug === "site" || ((slug === "rules" || slug === "push" || slug === "bot") && input.workspaceScope === "site")) {
      searchParams.set("workspace", "site");
      const nextSearch = "?" + searchParams.toString();
      return { tab: "admin", workspaceScope: "site", redirectUrl: tabUrl("", nextSearch, "admin") };
    }
  }

  return null;
}

export function formatBreadcrumb(parent: string, child: string): [string] | [string, string] {
  return !child || child === parent ? [parent] : [parent, child];
}
