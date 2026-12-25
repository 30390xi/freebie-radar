import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { readMeSection, readTab, resolveNavigationRoute } from "../src/web/src/lib/navigation.ts";
import { shouldFallbackPresetToAll } from "../src/web/src/lib/feedQuery.ts";

const repoRoot = resolve(import.meta.dirname, "..");
const readWeb = (rel: string) => readFileSync(join(repoRoot, "src/web/src", rel), "utf8");

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

test("模块 A：管理入口全站唯一化（侧栏/手机/页脚/后台文案）", () => {
  const shell = readWeb("components/AppShell.tsx");
  assert.ok(!shell.includes("(!isPublicSite || me)"), "侧栏底部不再按登录态/站点模式三态显隐");
  assert.ok(shell.includes('t("管理后台")'), "侧栏底部固定渲染「管理后台」");
  assert.ok(shell.includes('data-tour="settings"'), "保留导览目标 data-tour=settings");
  assert.ok(shell.includes("<Shield"), "管理入口图标统一为 Shield");
  assert.ok(shell.includes("setWelcomeOpen(true)"), "侧栏底部保留使用说明入口");
  assert.ok(shell.includes('aria-label={t("使用说明")}'), "使用说明按钮有可访问名称");
  assert.ok(!shell.includes("data-tab=\"me\""), "侧栏底部不再重复放个人中心按钮（上方账号行已有）");

  const mobile = readWeb("components/MobileNav.tsx");
  assert.ok(!mobile.includes("!isPublicSite"), "手机端管理入口不再只在 selfhost 显示");
  assert.ok(!mobile.includes('data-tab="admin"'), "手机主导航行不再硬塞管理按钮挤压「外部检索」");
  assert.ok(shell.includes('handleTab("admin")'), "手机端可通过顶栏「更多工具」菜单或侧栏底部进入管理后台");
  assert.ok(shell.includes('t("管理后台")'), "手机端菜单与侧栏管理入口文案统一为「管理后台」");
  assert.ok(!mobile.includes('data-tour="settings"'), "data-tour=settings 全局唯一（不再与侧栏重复）");

  const app = readWeb("App.tsx");
  assert.ok(!app.includes("footer-admin-link"), "页脚漂移的管理链接已删除");
  assert.ok(app.includes('t("管理后台")'), "面包屑管理区父级统一为「管理后台」");
  assert.ok(app.includes('t("管理导航")'), "管理区导航 aria-label 统一为「管理导航」");
  assert.ok(!app.includes('t("设置导航")'));

  const constants = readWeb("lib/shellConstants.ts");
  assert.ok(constants.includes('label: t("权限与访问")'), "site 子项改名「权限与访问」");
  assert.ok(constants.includes('desc: t("访问权限、用户、公告与版本")'), "site 子项描述保持");

  const overview = readWeb("components/AdminOverview.tsx");
  assert.ok(overview.includes('title={t("管理后台")}'), "概览页 H1 统一为「管理后台」");

  const gate = readWeb("components/AdminGate.tsx");
  assert.ok(gate.includes('t("已登录管理后台")') && gate.includes('t("退出管理后台")'), "状态条文案与退出个人账号区分");
  assert.ok(gate.includes('t("管理后台")') && gate.includes('t("进入管理后台")'), "密码门标题与按钮统一");
  assert.ok(gate.includes('t("输入部署时设置的管理密码（ADMIN_TOKEN）")'), "密码门副标题面向部署者");

  const css = readWeb("styles.css");
  assert.ok(!css.includes(".footer-admin-link"), "CSS 中只被页脚链接引用的规则已清理");
});

test("模块 B：首次打开不自动弹窗/聚光灯，手动入口保留", () => {
  const controller = readWeb("hooks/useFeedController.ts");
  assert.ok(controller.includes("const [welcomeOpen, setWelcomeOpen] = useState(false);"), "welcomeOpen 初始恒为 false");
  assert.ok(controller.includes("const [tourOpen, setTourOpen] = useState(false);"), "tourOpen 初始恒为 false");
  assert.ok(!controller.includes("shouldAutoStartTour"), "不再按 localStorage 自动开始导览");
  assert.ok(!controller.includes("TOUR_VERSION"), "不再按版本号自动重弹说明");
  assert.ok(!controller.includes("radar_onboarding_seen"), "不再写首访公告已读标记");
  assert.ok(!controller.includes("firstVisitNotice"), "清理仅横幅使用的死代码");
  assert.ok(controller.includes("radar-start-tour"), "手动开始导览的事件入口保留");

  const feed = readWeb("components/FeedWorkspace.tsx");
  assert.ok(!feed.includes("first-visit-notice"), "顶部首访公告横幅已删除");
  assert.ok(feed.includes("<SelfhostAdminHint"), "自建站未解锁管理区时显示单行站长提示");
  assert.ok(feed.includes('!isPublicSite && !adminReady && !me && !bootData.loginEnabled && <SelfhostAdminHint'), "站长提示只在自建站全新未配置初始态显示（登录个人账号或已开放登录后不再显示）");
  assert.ok(feed.includes("isPublicSite && checklistRole === \"reader\""), "读者清单只在公开站非站长身份显示");

  const welcome = readWeb("components/WelcomeModal.tsx");
  assert.ok(welcome.includes('t("开始界面导览")'), "WelcomeModal 保留手动开始界面导览入口");
  assert.ok(welcome.includes("radar-start-tour"), "开始界面导览触发 TourOverlay");
  assert.ok(welcome.includes("需要了解各功能位置？点击下方「开始界面导览」。"), "WelcomeModal 引导文案更顺口");
  assert.ok(!welcome.includes("需要分步指引可点下方"), "旧引导文案已清理");
});

test("模块 B：读者清单按用户隔离、默认折叠；站长部署清单进管理后台概览", async () => {
  const checklist = readWeb("components/SetupChecklist.tsx");
  assert.ok(checklist.includes("radar_setup_checklist_v2_${userKey}_${role}"), "localStorage key 含用户隔离段");
  assert.ok(checklist.includes("collapsed: true"), "读者清单默认折叠为单行");
  assert.ok(checklist.includes("export function SelfhostAdminHint"), "自建站轻量提示条独立导出");

  const overview = readWeb("components/AdminOverview.tsx");
  assert.ok(overview.includes("<AdminDeployChecklist"), "管理后台概览顶部渲染首次部署清单");
  assert.ok(overview.includes("adminConfigured={adminConfigured}"));

  const app = readWeb("App.tsx");
  assert.ok(app.includes("adminConfigured={bootData?.adminConfigured !== false}"), "管理密码完成条件来自 bootData.adminConfigured");

  const mod = (await tsImport("../src/web/src/components/AdminDeployChecklist.tsx", import.meta.url)) as typeof import("../src/web/src/components/AdminDeployChecklist.tsx");
  const steps = mod.adminDeploySteps({ adminConfigured: true, hasEnabledSource: false, aiEnabled: false, pushConfigured: false });
  assert.equal(steps.length, 4);
  const aiStep = steps.find((s) => s.id === "ai");
  const pushStep = steps.find((s) => s.id === "push");
  assert.ok(aiStep && pushStep, "包含 AI 与推送可选步骤");
  assert.ok(!aiStep.title.includes("（可选）") && !aiStep.title.includes("(可选)"), "AI 步骤标题不再重复「可选」");
  assert.ok(!pushStep.title.includes("（可选）") && !pushStep.title.includes("(可选)"), "推送步骤标题不再重复「可选」");
  assert.equal(aiStep.title, "配置 AI 审核");
  assert.equal(pushStep.title, "配置推送通道");
  assert.equal(aiStep.optional, true);
  assert.equal(pushStep.optional, true);
  assert.equal(steps.find((s) => s.id === "admin-password")?.done, true);
  assert.equal(steps.find((s) => s.id === "ai")?.optional, true);
  assert.equal(steps.find((s) => s.id === "push")?.optional, true);
  const emptyState = mod.EMPTY_ADMIN_DEPLOY_STATE;
  assert.equal(mod.isAdminDeployComplete(steps, emptyState), false);
  const skipped = { ...emptyState, skipped: ["ai", "push"] };
  assert.equal(mod.isAdminDeployComplete(steps, skipped), false, "数据源未启用时不能算完成");
  const withSources = mod.adminDeploySteps({ adminConfigured: true, hasEnabledSource: true, aiEnabled: false, pushConfigured: false });
  assert.equal(mod.isAdminDeployComplete(withSources, skipped), true, "可选步骤跳过后视同完成");
  const storage = makeMemoryStorage();
  mod.writeAdminDeployState(storage, { skipped: ["ai"], collapsed: true });
  assert.deepEqual(mod.readAdminDeployState(storage), { skipped: ["ai"], collapsed: true });
  assert.equal(storage.map.has("radar_admin_deploy_checklist_v1"), true);
});

test("模块 B：库内有数据但当前筛选为 0 时「浏览全部收录」排第一位", () => {
  const feed = readWeb("components/FeedWorkspace.tsx");
  assert.ok(feed.includes("const libraryHasItems = (stats.data?.totals.active ?? 0) > 0;"));
  assert.ok(feed.includes("{libraryHasItems && browseAllButton}"));
  assert.ok(feed.indexOf("{libraryHasItems && browseAllButton}") < feed.indexOf("{search.trim() && ("), "主 CTA 排在空态动作第一位");
  assert.ok(feed.includes('setPreset("all")'), "全部收录 preset key 为 all");
});

test("模块 C：键盘守卫、路由恢复、网络异常与 Back 单次回退", () => {
  const controller = readWeb("hooks/useFeedController.ts");
  assert.ok(controller.includes("if (authOpen || rssOpen || welcomeOpen || quickBlock || tourOpen || sourceDrawerOpen || prefsOpen) return;"), "⌘K 守卫拦 sourceDrawerOpen/prefsOpen");
  assert.ok(controller.includes("if (cmdOpen || shortcutsOpen || detail || quickBlock || welcomeOpen || authOpen || rssOpen || tourOpen || sourceDrawerOpen || prefsOpen) return;"), "主键盘守卫拦 sourceDrawerOpen/prefsOpen");
  assert.match(controller, /if \(cmdOpen \|\| shortcutsOpen \|\| detail \|\| quickBlock \|\| welcomeOpen \|\| authOpen \|\| rssOpen \|\| tourOpen \|\| sourceDrawerOpen \|\| prefsOpen\) return;/, "/ 快捷键守卫覆盖全部弹层");
  assert.match(controller, /\}, \[authOpen, cmdOpen, detail, prefsOpen, quickBlock, rssOpen, shortcutsOpen, sourceDrawerOpen, tourOpen, welcomeOpen\]\);/, "onSlash 依赖数组写全");
  assert.match(controller, /\[activeIndex, authOpen, canLike, cmdOpen, copyCode, detail, patch, prefsOpen, quickBlock, rssOpen, shortcutsOpen, sourceDrawerOpen, tab, tourOpen, viewMode, visible, wallScreen, welcomeOpen\]/, "onKey 依赖数组包含抽屉与偏好弹窗");
  assert.ok(controller.includes("setSearchSeed(readSearchState(location.hash));"), "restore 恢复 searchSeed");
  assert.equal((controller.match(/t\("网络异常，操作未完成"\)/g) ?? []).length, 2, "patch 与 addRule 均有网络异常提示");

  const feed = readWeb("components/FeedWorkspace.tsx");
  assert.ok(!/handleMeSection\("(push|rss|bot)"\);\s*handleTab\("me"\)/.test(feed), "不再连推两条 history");
  assert.ok(feed.includes('handleMeSection("push"); return;'));
  assert.ok(feed.includes('handleMeSection("rss"); return;'));
  assert.ok(feed.includes('handleMeSection("bot"); return;'));
});

test("模块 B：首次自然访问默认频道无结果时自动回落「全部收录」", () => {
  const base = {
    explicitPreset: false,
    tab: "feed",
    preset: "verified",
    defaultPreset: "verified",
    feedReady: true,
    loading: false,
    error: null as string | null,
    feedTotal: 0,
    libraryHasItems: true,
    alreadyTried: false,
  };
  assert.equal(shouldFallbackPresetToAll(base), true, "无 preset + 默认频道 0 条 + 库有数据 → 回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, explicitPreset: true }), false, "URL 显式带 preset 时不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, libraryHasItems: false }), false, "库本身为空不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, preset: "all" }), false, "已是全部收录不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, preset: "opensource" }), false, "用户手动切到其他频道不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, loading: true }), false, "首次加载中不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, error: "boom" }), false, "加载失败不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, feedTotal: 3 }), false, "当前频道有结果不回落");
  assert.equal(shouldFallbackPresetToAll({ ...base, alreadyTried: true }), false, "每页最多触发一次");
  assert.equal(shouldFallbackPresetToAll({ ...base, tab: "hot" }), false, "非资源流 tab 不回落");

  const controller = readWeb("hooks/useFeedController.ts");
  assert.ok(controller.includes("new URLSearchParams(location.search).has(\"preset\")"), "初始 URL 显式 preset 判据");
  assert.ok(controller.includes("const fallbackPresetTriedRef = useRef(false)"), "每页最多执行一次 ref 守卫");
  assert.ok(controller.includes("shouldFallbackPresetToAll({"), "调用纯函数判据");
  assert.ok(controller.includes('switchPreset("all", { keepFilters: true })'), "回落到全部收录真实 key 并同步 URL/feedState");
  assert.ok(controller.includes("libraryHasItems: (stats.data?.totals.active ?? 0) > 0"), "与空态主按钮共用库内有数据判据");
});
test("模块 C：navigation 支持 #/admin 与 #/me 前导斜杠兼容", () => {
  assert.equal(readTab("#/admin"), "admin");
  assert.equal(readTab("#admin"), "admin");
  assert.equal(readTab("#/me"), "me");
  assert.equal(readTab("#me"), "me");
  assert.equal(readMeSection("#/me/rules"), "rules");
  assert.equal(readMeSection("#/me/push"), "push");
  assert.equal(readMeSection("#/me"), "account");
  const selfhost = resolveNavigationRoute({ hash: "#/settings", search: "", siteMode: "selfhost", adminReady: false, workspaceScope: "personal" });
  assert.equal(selfhost?.tab, "admin");
  const publicOld = resolveNavigationRoute({ hash: "#/ops", search: "", siteMode: "public", adminReady: false, workspaceScope: "personal" });
  assert.equal(publicOld?.tab, "admin");
});

test("模块 D：自建站登录入口固定、未开启登录只显示说明卡、用户管理不再被 isPublicSite 锁死", () => {
  const shell = readWeb("components/AppShell.tsx");
  assert.ok(!shell.includes(") : null;"), "未登录分支不得再返回 null（左上角「登录」入口固定渲染）");
  assert.ok(shell.includes("border border-ink-200 bg-surface text-ink-700 hover:bg-ink-100"), "未开启登录时使用描边次要按钮");
  assert.ok(shell.includes("bootData?.loginEnabled"), "已开启登录时仍使用实心主按钮");

  const auth = readWeb("components/AuthModal.tsx");
  assert.ok(auth.includes("当前未开启个人账号登录"), "未开启登录时展示状态说明卡标题");
  assert.ok(auth.includes("我是站长，前往管理后台"), "未开启登录时提供站长跳转管理后台按钮");
  assert.ok(auth.includes("前往开启登录"), "管理员已解锁时提供直达开启登录按钮");
  assert.ok(auth.includes("onGoAdmin"), "跳转回调由 ModalHost 注入");

  const panel = readWeb("components/SiteAdminPanel.tsx");
  assert.ok(!panel.includes("if (!isPublicSite) return;"), "用户列表拉取不再被 isPublicSite 拦截");
  assert.ok(!panel.includes('subTab === "users" && isPublicSite'), "用户页签渲染不再限定 public");
  assert.ok(panel.includes('{ key: "users", label: t("用户 ({n})", { n: userTotal }), icon: Users }'), "用户页签无条件包含");
  assert.ok(panel.includes('{ key: "invites" as const'), "邀请码页签保留");
  assert.ok(panel.includes("...(isPublicSite"), "邀请码页签仍仅公开站显示");

  const accessTab = readWeb("components/site/SiteAccessTab.tsx");
  assert.ok(accessTab.includes("onOpenUsers"), "访问控制页签支持一键直达用户管理");

  assert.equal(
    resolveNavigationRoute({ hash: "#site?section=users", search: "", siteMode: "selfhost", adminReady: true, workspaceScope: "site" }),
    null,
    "自建站 #site?section=users 不得再被收敛丢弃 section",
  );
});
