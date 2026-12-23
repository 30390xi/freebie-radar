import type { Hono } from "hono";
import {
  MIN_EXPOSURE_ITEMS,
  MIN_TOTAL_ACTIVITY,
  PERSONALIZE_BOUNDS,
  SELFHOST_USER_ID,
  authenticateBot,
  buildPreferenceProfile,
  get,
  guestHiddenClause,
  identityOf,
  jsonObject,
  limitUserAction,
  listBotItems,
  parseExposureRequest,
  recordUserExposure,
  resolveBotTargetUserId,
  resyncBlockedForItem,
  serializePreferenceProfile,
  siteMode,
  upsertUserState,
  writeItemsState,
  writePersonalVisibility,
} from "./shared.ts";
import type {
  BotTargetResolution,
  Context,
} from "./shared.ts";

/** 个人 Bot 专用接入（出站拉取，独立 bot token 鉴权）。 */
export function registerBotRoutes(app: Hono) {
  /* ---- 个人 Bot 专用接入（出站拉取） ---- */
  /**
   * GET /api/bot/items：给没有公网 IP 的个人 bot 出站拉条目。
   * 只认独立 bot token（Authorization: Bearer frbot_...）：登录会话、ADMIN_TOKEN、
   * INGEST_TOKEN、RSS token 全都不认。筛选口径与站点推送完全一致（见 bot-items.ts）。
   */
  function botTargetErrorResponse(
    c: Context,
    reason: "unbound" | "user_missing" | "user_disabled",
    actionLabel: string,
  ) {
    if (reason === "user_disabled") return c.json({ error: "该 Bot 绑定的用户已被禁用" }, 403);
    if (reason === "user_missing") return c.json({ error: "该 Bot 绑定的用户已不存在" }, 403);
    return c.json({ error: `该 Bot token 未绑定用户，无法${actionLabel}（请在管理区绑定 userId）` }, 400);
  }

  /** 绑定用户的 bot token 按 userId 共享频率配额（与网页限流同一个 WindowLimiter），防单个 Bot 拖垮公开站 */
  const BOT_USER_REQUESTS_PER_MINUTE = 120;
  function botUserQuotaReject(c: Context, target: BotTargetResolution): Response | null {
    if (!target.ok || target.userId <= 0) return null;
    return limitUserAction(c, target.userId, "bot-api", BOT_USER_REQUESTS_PER_MINUTE, 60_000);
  }

  app.get("/api/bot/items", (c) => {
    const bot = authenticateBot(c);
    if (!bot) return c.json({ error: "bot token 无效或已撤销" }, 401);
    const target = resolveBotTargetUserId(bot, siteMode);
    if (!target.ok && (target.reason === "user_disabled" || target.reason === "user_missing")) {
      return botTargetErrorResponse(c, target.reason, "拉取条目");
    }
    const quota = botUserQuotaReject(c, target);
    if (quota) return quota;
    const limit = c.req.query("limit");
    const after = c.req.query("after");
    const offset = c.req.query("offset");
    const rawSort = c.req.query("sort");
    if (rawSort !== undefined && rawSort !== "" && rawSort !== "id" && rawSort !== "score") {
      return c.json({ error: `不支持的 sort：${rawSort}（可选 id / score）` }, 400);
    }
    const sort = rawSort === "score" ? "score" : "id";
    if (sort === "score" && after !== undefined && after !== "") {
      return c.json({ error: "sort=score 不支持 id 游标 after，请改用 offset 翻页（或切回 sort=id）" }, 400);
    }
    if (sort === "id" && offset !== undefined && offset !== "") {
      return c.json({ error: "sort=id 使用 id 游标 after 翻页，不支持 offset（按分数翻页请传 sort=score）" }, 400);
    }
    const personal = c.req.query("personal") === "1" || c.req.query("personal") === "true";
    const personalSuspendedForTarget = target.ok && target.userId > 0 && identityOf(c).personalSuspended;
    const personalUserId = personal && target.ok && !personalSuspendedForTarget ? target.userId : null;
    // 公开站未绑定用户的 bot token 没有登录身份，按游客口径过滤隐藏分类；
    // 绑定到具体用户的 token 按账号口径（与 /api/items 登录态一致），自建站没有游客概念。
    const guestHidden = guestHiddenClause({ publicMode: siteMode === "public", userId: target.ok ? target.userId : null });
    const result = listBotItems({
      limit: limit === undefined ? undefined : Number(limit),
      since: c.req.query("since") || undefined,
      after: after === undefined ? undefined : Number(after),
      offset: offset === undefined ? undefined : Number(offset),
      sort,
      personal,
      personalUserId,
      allowDigestFallback: siteMode === "selfhost",
      guestHidden,
    });
    return c.json(result);
  });

  /**
   * POST /api/bot/exposures：个人 Bot 发完日报或即时推送后上报曝光的条目 ID。
   * 写入独立表 `user_exposures`，绝不污染 `user_push_logs` 和每小时推送频控。
   */
  app.post("/api/bot/exposures", async (c) => {
    const bot = authenticateBot(c);
    if (!bot) return c.json({ error: "bot token 无效或已撤销" }, 401);
    const target = resolveBotTargetUserId(bot, siteMode);
    if (!target.ok) return botTargetErrorResponse(c, target.reason, "记录个人曝光");
    const quota = botUserQuotaReject(c, target);
    if (quota) return quota;
    if (target.userId > 0 && identityOf(c).personalSuspended) {
      return c.json({ error: "站点已暂停个人功能" }, 403);
    }
    const body = await jsonObject<{ itemIds?: unknown; item_ids?: unknown; source?: unknown; kind?: unknown }>(c);
    const parsed = parseExposureRequest(body, "bot");
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    const res = recordUserExposure(target.userId, parsed.source, parsed.itemIds, { activeOnly: siteMode === "public" });
    return c.json({ ok: true, recorded: res.recorded, skipped: res.skipped, userId: target.userId });
  });

  /** GET /api/bot/preferences：供个人 Bot 查询当前绑定用户的个性化画像与手动微调倍率。 */
  app.get("/api/bot/preferences", (c) => {
    const bot = authenticateBot(c);
    if (!bot) return c.json({ error: "bot token 无效或已撤销" }, 401);
    const target = resolveBotTargetUserId(bot, siteMode);
    if (!target.ok) {
      if (target.reason === "user_disabled" || target.reason === "user_missing") {
        return botTargetErrorResponse(c, target.reason, "查询偏好画像");
      }
      return c.json({
        bound: false,
        userId: null,
        active: false,
        bayesianActive: false,
        reason: "unbound",
        exposureCount: 0,
        minExposures: MIN_EXPOSURE_ITEMS,
        totalActivity: 0,
        minActivity: MIN_TOTAL_ACTIVITY,
        bounds: { ...PERSONALIZE_BOUNDS },
        categories: [],
        manualOverrides: {},
        sourceClusterGates: [],
      });
    }
    const quota = botUserQuotaReject(c, target);
    if (quota) return quota;
    if (target.userId > 0 && identityOf(c).personalSuspended) {
      return c.json({ error: "站点已暂停个人功能" }, 403);
    }
    const profile = buildPreferenceProfile(target.userId, Date.now(), siteMode === "selfhost");
    return c.json({
      bound: true,
      userId: target.userId,
      ...serializePreferenceProfile(profile),
    });
  });

  /**
   * POST /api/bot/feedback：个人 Bot 把用户在聊天里的收藏 / 点赞 / 点开 / 不想看同步回雷达，
   * 与网页和 Telegram Bot 共用同一套行为口径。
   */
  app.post("/api/bot/feedback", async (c) => {
    const bot = authenticateBot(c);
    if (!bot) return c.json({ error: "bot token 无效或已撤销" }, 401);
    const target = resolveBotTargetUserId(bot, siteMode);
    if (!target.ok) return botTargetErrorResponse(c, target.reason, "写入个人反馈");
    const quota = botUserQuotaReject(c, target);
    if (quota) return quota;
    const targetUserId = target.userId;
    if (targetUserId > 0 && identityOf(c).personalSuspended) {
      return c.json({ error: "站点已暂停个人功能" }, 403);
    }
    const body = await jsonObject<{ itemId?: unknown; item_id?: unknown; action?: unknown }>(c);
    const rawId = body.itemId ?? body.item_id;
    const itemId =
      typeof rawId === "number"
        ? rawId
        : typeof rawId === "string" && /^\d+$/.test(rawId.trim())
          ? Number(rawId.trim())
          : NaN;
    if (!Number.isSafeInteger(itemId) || itemId < 1) {
      return c.json({ error: "itemId 必须是正整数" }, 400);
    }
    const action = typeof body.action === "string" ? body.action.trim() : "";
    const ALLOWED = ["star", "unstar", "like", "unlike", "open", "hide", "restore"] as const;
    if (!(ALLOWED as readonly string[]).includes(action)) {
      return c.json({ error: `不支持的 action：${action}（可选 star/unstar/like/unlike/open/hide/restore）` }, 400);
    }
    if (!get("SELECT id FROM items WHERE id = ?", itemId)) {
      return c.json({ error: "not found" }, 404);
    }

    if (targetUserId === SELFHOST_USER_ID) {
      if (action === "hide" || action === "restore") {
        const result = writePersonalVisibility(itemId, action === "hide" ? "ignored" : "active");
        if (result === "ai-closed") {
          return c.json({ error: "这条是 AI 判定关闭的，不能从个人通道恢复" }, 400);
        }
        if (result !== "ok") {
          return c.json({ error: "这条当前的状态是 expired 或 review，不能从个人通道改" }, 400);
        }
        resyncBlockedForItem(itemId);
      } else if (action === "star" || action === "unstar") {
        writeItemsState(itemId, { starred: action === "star" });
      } else if (action === "like" || action === "unlike") {
        writeItemsState(itemId, { liked: action === "like" });
      } else if (action === "open") {
        writeItemsState(itemId, { opened: true, read: true });
      }
      return c.json({ ok: true, itemId, action, userId: targetUserId });
    }

    if (action === "star" || action === "unstar") upsertUserState(targetUserId, itemId, { starred: action === "star" });
    else if (action === "like" || action === "unlike") upsertUserState(targetUserId, itemId, { liked: action === "like" });
    else if (action === "open") upsertUserState(targetUserId, itemId, { opened: true, read: true });
    else if (action === "hide" || action === "restore") upsertUserState(targetUserId, itemId, { hidden: action === "hide" });
    return c.json({ ok: true, itemId, action, userId: targetUserId });
  });
}
