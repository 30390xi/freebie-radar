import type { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { resolveRoute } from "./manifest.ts";
import { adminHostAllowed, config, globalStateHidden, identityOf, loginWallReject, registerAuthRoutes, registerPublicCache, registerPushWebSocket, registerSecurity, resolveIdentity, siteMode } from "./shared.ts";
import { registerItemsRoutes } from "./items.ts";
import { registerMeRoutes } from "./me.ts";
import { registerAdminRoutes } from "./admin.ts";
import { registerBotRoutes } from "./bot.ts";
import { registerRssRoutes } from "./rss.ts";
import { registerExternalRoutes } from "./external.ts";

export * from "./shared.ts";

let warnedNoAdminToken = false;
let warnedAdminLocked = false;

export function registerApi(app: Hono, options: { upgradeWebSocket?: UpgradeWebSocket } = {}) {
  registerSecurity(app);
  /**
   * 鉴权分层（顺序即优先级，逐条对应 routes/manifest.ts 的清单）：
   *   1. 自带凭据通道：采集回传（INGEST_TOKEN）/ 个人 Bot（bot token）/ 登录路由 / App WS
   *      —— 中间件放行，handler 内自校验；放行到这里不等于公开。
   *   2. 登录墙（LOGIN_REQUIRED=1）：除上一类外，未登录访客一律 401，
   *      放行清单见 login-wall.ts 的 loginWallExemptPath——少一个出口就是后门。
   *   3. /api/me/*：必须登录，且站点没暂停个人功能
   *   4. 公开只读 GET：manifest 里的精确路径与收紧正则（条目详情/关联、日报/周报存档）
   *   5. /api/self/*：自建站个人状态写入口（路由内三道闸）
   *   6. 其余（含 /api/admin/*）：仅 ADMIN_TOKEN（OAuth 登录不构成管理权限）
   */
  app.use("/api/*", async (c, next) => {
    const identity = resolveIdentity(c);
    c.set("identity" as never, identity as never);
    const path = c.req.path;
    const method = c.req.method;
    const rule = resolveRoute(method, path);

    // 自带凭据通道 / 登录自身：登录墙之前放行。Bot 接入尤其不能挪到闸门之后 ——
    // 个人 bot 没有会话，落在那儿会被 401/403 挡死；放行到这里不等于公开，handler 内 authenticateBot() 才是门禁。
    if (rule.loginWallExempt) return next();

    // 登录墙：未登录访客连读接口都拿不到（管理员用 ADMIN_TOKEN 时不受影响）
    const wall = loginWallReject(c, identity);
    if (wall) return wall;

    if (rule.class === "me") {
      if (!identity.user) return c.json({ error: "需要登录", needLogin: true }, 401);
      if (identity.personalSuspended) return c.json({ error: "站点已暂停个人功能" }, 403);
      return next();
    }

    if (rule.class === "public") return next();

    // 自建站的个人状态写入口（/api/self/*）：与 /api/items/* 是两件事。
    // 本分支让自建站的点赞/收藏/标已读按钮恒显示，但那批动作以前写 /api/items/*，
    // 而后者在 Docker 默认的 production 部署下属于「管理写入口」（未配 ADMIN_TOKEN 时整个管理区锁死）
    // ——结果就是按钮点了必然 403/401。这里给自建站开一条只写个人状态列的通道。
    //
    // 三道闸，缺一条就是审查 R2-P0-1：
    //   1. 个人列走 SELF_WRITABLE_KEYS 白名单（starred / liked / read）；status 是**站点内容列**，
    //      只允许 active<->ignored 的受限往返（writePersonalVisibility），且请求体必须先过
    //      pickPersonalColumns 再交给共用的写入片段——否则「先写后校验」会让限制失效（审查 R3-P0-1）；
    //   2. 站点配了 ADMIN_TOKEN 就要求 ADMIN_TOKEN（与 /api/items 的向后兼容口径一致：
    //      没设密码的自建站保持开放）。Docker 默认模板就是配了 ADMIN_TOKEN 的；
    //   3. 登录墙照旧生效：注意自建站 loginWallActive() 恒为 false，
    //      「上面的 loginWallReject 会挡住匿名者」这句在 selfhost 上不成立，别指望它。
    // 公开站一律 404（不是 403）：不暴露这条路径存在，也不提供跨站写个人状态的入口。
    if (rule.class === "self") {
      if (siteMode !== "selfhost") return c.json({ error: "not found" }, 404);
      if (!(method === "PATCH" || method === "POST" || (method === "GET" && path === "/api/self/preferences"))) {
        return c.json({ error: "not found" }, 404);
      }
      // 开了登录的自建站：已登录成员的状态在 user_item_states，items 全局列是「未登录的站长本人」。
      // 前端 personalStateWritePath(Boolean(me)) 对已登录用户走 /api/me/*，这里挡住手工调用，
      // 否则「站点配了 ADMIN_TOKEN 时成员改不了 items 全局列」这条管理边界会被这条新通道绕开。
      if (identity.user) return c.json({ error: "已登录用户请用 /api/me/items/:id" }, 400);
      // 必改第 6 条：写和读必须是同一个身份。
      // 开了登录的自建站上，匿名访客不是站长本人 —— 读侧（globalStateHidden）把他的 items 全局个人列
      // 整体清零，于是这里的写入虽然返回 200，刷新后一律消失（收藏 / 点赞 / 标已读「点了没反应」）。
      // 二选一的取舍：这里选「匿名不可写」，因为它同时挡住了「任何人改站长的全局状态」这条路；
      // 想用个人状态请登录（/api/me/*），或者把站点的登录开关关掉。
      if (globalStateHidden(identity)) {
        return c.json({ error: "本站已开启登录：个人状态需要登录后使用 /api/me/*", needLogin: true }, 401);
      }
      // 与 /api/items 同一条向后兼容口径：没设密码的自建站保持开放，设了就必须带密码。
      // 刻意不判 identity.adminLocked：production 且没配 ADMIN_TOKEN 的自建站仍然要能点收藏
      // （P1-1 的原始诉求），这条通道只写个人列，status 已经不在这里了。
      if (config.adminToken && !identity.isAdmin) {
        return c.json({ error: "个人状态写入口需要管理密码（ADMIN_TOKEN）", needAuth: true }, 401);
      }
      return next();
    }

    if (!adminHostAllowed(c)) return c.json({ error: "请从专用管理入口访问", needAuth: true }, 403);
    if (identity.isAdmin) return next();

    if (identity.adminLocked) {
      if (!warnedAdminLocked) {
        console.warn("[auth] 公开站未设置 ADMIN_TOKEN，管理接口已锁定");
        warnedAdminLocked = true;
      }
      return c.json({ error: "站点未配置 ADMIN_TOKEN，管理区已锁定", needAuth: true, adminLocked: true }, 403);
    }
    if (!config.adminToken) {
      if (!warnedNoAdminToken) {
        console.warn("[auth] 未设置 ADMIN_TOKEN，管理接口对所有访问者开放");
        warnedNoAdminToken = true;
      }
      return next();
    }
    return c.json({ error: "需要管理密码", needAuth: true }, 401);
  });


  registerPublicCache(app);

  app.get("/api/auth/check", (c) => {
    const id = identityOf(c);
    return c.json({ ok: true, protected: Boolean(config.adminToken) || id.adminLocked, isAdmin: id.isAdmin, adminLocked: id.adminLocked, adminHostAllowed: adminHostAllowed(c) });
  });

  registerAuthRoutes(app);
  registerItemsRoutes(app);
  registerMeRoutes(app);
  registerAdminRoutes(app);
  registerRssRoutes(app);
  registerExternalRoutes(app);
  registerBotRoutes(app);

  // App 长连接：只有传入了 WebSocket 适配器才挂载（index.ts 传，纯 HTTP 测试不传）。
  if (options.upgradeWebSocket) registerPushWebSocket(app, options.upgradeWebSocket);

  // 未命中的 /api/* 直接返回 404 JSON，避免掉进 index.ts 的 SPA HTML 兜底返回假 200
  app.all("/api/*", (c) => c.json({ error: "接口不存在" }, 404));
}

