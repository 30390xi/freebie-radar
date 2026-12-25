/**
 * 英文词条：首次部署的聚光灯导览（lib/tour.ts + components/TourOverlay.tsx）。
 * key 必须与源码里的中文原文逐字一致（含标点、空格）；带变量时用 {name} 占位。
 */
export const EN_TOUR: Record<string, string> = {
  "频道切换": "Switch channels",
  "顶部这排是频道：真福利、实物福利、要闻、开源、好价……点一下只看该频道，再点「全部收录」回到全量。":
    "This row is the channel bar: freebie picks, physical perks, news, open source, deals… Pick one to narrow the feed, then “All sources” to see everything again.",
  "排序与视图": "Sort and view",
  "这里切列表 / 双列 / 三列和排序。分数视图下还能打开「个性化排序」，按你自己的收藏与关闭记录重排（只影响你）。":
    "Switch between list, two and three columns, and choose the sort. Under the score sort you can enable personalised ordering, which re-ranks by your own stars and dismissals (only for you).",
  "筛选条": "Filters",
  "分类、时间、价格、获取方式都在这里；手机上点「筛选条件」展开，「高级筛选」里还有最低分、形态与语言。":
    "Category, time range, price and how to obtain live here; on a phone tap the filter button to expand them, and “Advanced filters” adds minimum score, content kind and language.",
  "搜索": "Search",
  "按 / 聚焦搜索框，回车把关键词带进资源流；右边的按钮是去第三方来源检索。":
    "Press / to focus the search box and Enter to apply the keyword to the feed; the button on the right searches third-party sources.",
  "点这里能拿到当前筛选的订阅链接（手机上先展开「更多工具」）；登录后还有套用个人屏蔽规则的专属地址。":
    "Click here for a feed URL matching the current filters (on a phone, open “More tools” first); signed-in users also get a private URL that applies their own block words.",
  "推送与 Bot": "Push and bots",
  "在「我的」里绑定自己的 Telegram Bot 或 Webhook，按个人规则收推送，不会打扰别人。":
    "Bind your own Telegram bot or webhook under “My” to receive pushes by your own rules without bothering anyone else.",
  "登录后可用：绑定自己的 Telegram Bot 或 Webhook，按个人规则收推送。":
    "Available after signing in: bind your own Telegram bot or webhook and receive pushes by your own rules.",
  "设置与后台": "Settings and admin",
  "采集源、分类与频道、屏蔽规则、推送、账号与登录都在这里：「账号与通知」管个人项，「站点管理」下的各页管全站项（要站长密码）。第一次进来先动两处：数据源运维里打开采集源，站点设置里确认访问权限与频道。":
    "Sources, categories and channels, block rules, push, accounts and sign-in all live here: “Account and notifications” is personal, while the pages under “Site admin” are site-wide (they need the admin password). Start with two of them: enable your sources under “Source ops”, then check access and channels under “Site settings”.",
  "采集源、分类与频道、屏蔽规则、推送、账号与登录都在「管理区」里，改它需要站长密码；「账号与通知」里能改个人资料、推送渠道与外观。第一次部署先看「数据源运维」和「站点设置」两页。":
    "Sources, categories and channels, block rules, push, accounts and sign-in all live in “Admin”, which needs the site owner password; “Account and notifications” holds your profile, push channels and appearance. On a first deploy, start with “Source ops” and “Site settings”.",
  "外观与语言": "Appearance and language",
  "这里切浅色 / 深色与界面语言，选择马上生效并记在这台浏览器里。想再看一遍导览：站点设置 →「入站公告与新手引导」→ 查看导览。":
    "Switch light / dark mode and the interface language here; the choice applies immediately and is remembered in this browser. To replay this tour: Site settings → “Welcome notice and onboarding” → View tour.",

  // TourOverlay
  "跳过导览": "Skip the tour",
  "跳过": "Skip",
  "上一步": "Back",
  "下一步": "Next",
  "完成": "Done",
  "第 {n} 步，共 {total} 步：{title}": "Step {n} of {total}: {title}",

  // SetupChecklist (PR-10)
  "快速上手": "Quick start",
  "首次部署清单": "First-deploy checklist",
  "展开清单": "Expand checklist",
  "收起清单": "Collapse checklist",
  "不再显示上手清单": "Hide setup checklist",
  "不再显示": "Dismiss",
  "可选": "Optional",
  "选 2–3 个感兴趣频道": "Pick 2–3 channels you care about",
  "在顶部频道栏点选常用栏目，专注看真福利、好价或开源。": "Choose channels in the top bar to focus on freebies, deals, or open source.",
  "去挑频道": "Browse channels",
  "挑一种提醒方式": "Choose how to get notified",
  "直达个人中心配置 App / RSS 或 Muse Bot 接入指令。": "Jump to your profile to set up App push, RSS, or Muse Bot commands.",
  "App / 推送": "App / Push",
  "收藏或屏蔽 1 条试试": "Star or dismiss 1 item",
  "点条目星标收藏，或点「不想看」快速降噪。": "Star an item to save it, or click “Not interested” to cut noise.",
  "浏览列表": "Browse feed",
  "确认站点模式与 ADMIN_TOKEN": "Verify site mode and ADMIN_TOKEN",
  "自建单人模式建议核对访问权限与管理口令，避免误暴露。": "In self-host mode, double-check access rules and your admin token.",
  "公开多用户模式请确认 ADMIN_TOKEN、注册方式与访问策略。": "In public mode, verify ADMIN_TOKEN, signup rules, and access policy.",
  "前往站点设置": "Open site settings",
  "启用数据源并跑首轮采集": "Enable sources and run the first collect",
  "勾选常用采集源后点立即采集，确认列表有新鲜条目。": "Turn on sources you want and run a collection to populate the feed.",
  "前往数据源运维": "Open source ops",
  "配置 AI": "Configure AI",
  "不配也能跑：纯规则模式同样完成采集、去重与基础筛选。": "Works without AI too: rule-only mode handles collection, dedup, and basic filtering.",
  "前往 AI 设置": "Open AI settings",
  "配置推送方式": "Configure delivery",
  "配置推送与登录方式": "Configure delivery and sign-in",
  "按需接入 Telegram / Webhook 渠道并发送一条测试消息。": "Connect Telegram or Webhook as needed and send a test message.",
  "确认推送渠道与 OAuth / 本地登录开关，方便成员接入。": "Check push channels and OAuth / local sign-in toggles for members.",
  "前往推送规则": "Open push rules",
  "登录与访问": "Sign-in & access",

  // WelcomeModal & empty-state actions (PR-10)
  "常用引导已收拢为页面顶部的可折叠上手清单；需要分步指引可点下方「再看一次」。": "Quick tasks live in the collapsible checklist at the top; click “Replay tour” below for a guided walkthrough.",
  "再看一次": "Replay tour",
  "清除搜索词": "Clear search",
  "去外部检索": "Search external sources",
  "清空关键词": "Clear keyword",
  "重试": "Retry",
  "扩大到 72 小时": "Expand to 72 hours",
  "去配置凭据": "Configure credentials",
  "点下方按钮生成今日精选，会按照你在「推送规则」里设好的价格、分类与 AI 条件汇总。": "Click below to generate today's digest using the price, category, and AI filters from Push rules.",
  "站长尚未生成每日精选，可先回到资源流浏览最新收录。": "No daily digest has been generated yet. Return to the feed to browse recent items.",
  "会员": "membership",
  "开始界面导览": "Start interface tour",
  "需要了解各功能位置？点击下方「开始界面导览」。": "Want to see where each feature lives? Click “Start interface tour” below.",
};
