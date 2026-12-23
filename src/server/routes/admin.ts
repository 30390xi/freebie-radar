import type { Hono } from "hono";
import {
  adminAlias,
  BACKOFF_THRESHOLD_FAILS,
  BUILTIN_SOURCE_IDS,
  DEFAULT_CHANNELS,
  DEFAULT_SETTINGS,
  PASSWORD_USERNAME_CONFLICT,
  PRESET_NOISE_PATTERNS,
  SOURCE_REGION_BY_ID,
  addCustomRssSource,
  aiStats,
  all,
  backfillAi,
  blockRebuildInFlight,
  blockRuleStats,
  blockedItemCount,
  checkForUpdate,
  checkSourceHints,
  classificationAuditState,
  config,
  contentSignals,
  countUsers,
  createBotToken,
  createInviteCodes,
  createLocalUser,
  deleteCustomSource,
  deleteInviteCode,
  deleteUser,
  effectiveIntervalSec,
  enrichItem,
  feedbackStats,
  flushBatch,
  generateInitialPassword,
  get,
  getAccessControl,
  getAiSettings,
  getAllSourceHealth,
  getBuildInfo,
  getClassificationSettings,
  getCookieSettings,
  getManualClassification,
  getOnboarding,
  getPushSettings,
  getRetention,
  getSiteFeedToken,
  getSourceHints,
  getUpdateJob,
  guessObtain,
  hashPassword,
  hostUpdateCommand,
  identityOf,
  ingestItems,
  isCategory,
  isContentKind,
  isPasswordUsernameConflict,
  isQuietNow,
  itemCounts,
  itemStateFlags,
  jsonObject,
  listAvailableModels,
  listBotTokens,
  listInviteCodes,
  listUsers,
  loginWallActive,
  markSourceFailure,
  previewPush,
  promptSyncConfigured,
  publicAiSettings,
  pushEnabled,
  pushStats,
  queueSize,
  readClassificationAudit,
  readJsonObject,
  readSyncState,
  rebuildRegexBlocked,
  recentPushLog,
  reclassifyStoredItems,
  reconcileSourceCategory,
  resetChannels,
  resetSiteFeedToken,
  resetSourceBackoff,
  resolveKind,
  resyncBlockedForItem,
  revokeBotToken,
  revokeUserSessions,
  rotateBotToken,
  run,
  runAiDedupBackfill,
  runClassificationAudit,
  runCleanup,
  runSource,
  runUpdate,
  safeRegex,
  saveAccessControl,
  saveAiSettings,
  saveChannels,
  saveClassificationSettings,
  saveOnboarding,
  savePushSettings,
  saveRetention,
  sendTelegram,
  setUserDisabled,
  setUserPassword,
  shape,
  siteFeedTokenSource,
  siteMode,
  syncPromptsNow,
  testAiConnection,
  timingSafeEqualStr,
  toPublicCookieStatus,
  toggleInviteCode,
  tx,
  updateBotTokenUser,
  updateCookieSettings,
  usernameTaken,
  validateLocalUsername,
  validatePassword,
  viewerOf,
} from "./shared.ts";
import type {
  AiSettings,
  BackfillMode,
  CookieSiteKey,
  ItemRow,
  PushSettings,
  RawItem,
  RetentionSettings,
  RunDrops,
  SqlValue,
} from "./shared.ts";

/** 管理区：AI / 推送 / 数据源 / 频道 / 屏蔽词 / 清理 / Cookie / 运行记录 / 外部源管理 / 账号与站点设置 / Bot token 管理。 */
export function registerAdminRoutes(app: Hono) {
  app.patch("/api/admin/items/:id/classification", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id) || id < 1) return c.json({ error: "条目 ID 无效" }, 400);
    if (!get("SELECT id FROM items WHERE id=?", id)) return c.json({ error: "资源不存在" }, 404);
    const body = await c.req.json().catch(() => null) as { category?: unknown; kind?: unknown; note?: unknown; clear?: unknown } | null;
    if (!body) return c.json({ error: "请求体无效" }, 400);
    if (body.clear !== true) {
      if (body.category !== null && !isCategory(body.category)) return c.json({ error: "分类必须是合法分类或 null（保持自动）" }, 400);
      if (body.kind !== null && !isContentKind(body.kind)) return c.json({ error: "内容形态必须是合法频道形态或 null（保持自动）" }, 400);
      if (body.category === null && body.kind === null) return c.json({ error: "至少选择分类或内容形态；取消人工设置请恢复自动" }, 400);
      if (body.note !== undefined && (typeof body.note !== "string" || body.note.length > 200)) return c.json({ error: "备注最多 200 字" }, 400);
    }
    tx(() => {
      run("DELETE FROM item_classification_overrides WHERE item_id=?", id);
      // First recompute automatic fields (including expired/hidden rows); then apply selected manual fields.
      reclassifyStoredItems("all", { itemId: id, forceAutomatic: true });
      if (body.clear !== true) {
        run("INSERT INTO item_classification_overrides(item_id,category,kind,note,updated_at) VALUES(?,?,?,?,?)",
          id, body.category as string | null, body.kind as string | null, typeof body.note === "string" ? body.note.trim() : "", new Date().toISOString());
        reclassifyStoredItems("all", { itemId: id });
      }
    });
    return c.json({ ok: true, item: shape(get<ItemRow>("SELECT * FROM items WHERE id=?", id)!, [], null, viewerOf(c)), manualClassification: getManualClassification(id) });
  });

  /**
   * 从自建站切到公开站的数据清理通道（P2-5）。
   *
   * 背景：items 上的 starred/liked/read_at/starred_at/liked_at/ignored_at 本来是自建站的「站长个人状态」。
   * 公开站把这些列判为「站长的历史个人状态」——不对任何非管理员展示（见 itemStateFlags），
   * 同时也禁止管理员用 PATCH /api/items/:id 改 starred/liked（P2-4，那会被误当成管理动作写错语义）。
   * 两条规则叠加的结果：从自建站切过来的人手里有一批 items.starred=1/liked=1 的历史数据，
   * 却**没有任何合法接口能清掉它**（审查实测：DB 仍为 1）。
   *
   * 这条接口就是那个缺口：一次性把六列全部归零，返回受影响行数，供迁移后手动调用。
   * - 仅管理员（现有管理区门禁：ADMIN_TOKEN；公开站未配 ADMIN_TOKEN 时管理区整体锁定）。
   * - 仅公开站：自建站的 items 这几列就是「用户自己的状态」，清空等于删个人数据，
   *   自建站要改状态请走管理入口 /api/items/* 或 /api/items/batch，所以这里 400 拒绝。
   * - 只动这 6 个个人状态列与（可选的）status，条目的 category/score/内容一律不碰。
   *
   * R7 的缺口（审查 R2-P1-3）：只清 6 列不清 status 时，从自建站带过来的
   * 「用户自己关掉」的条目 status 仍是 'ignored' —— 迁移后依然不可见，
   * 而且 retention 对 status='ignored' 用 ignoredDays（默认 14 天）**物理删除**，
   * 比正常条目（itemDays=60）和 AI 判定福利（keptDays=180）都早得多。
   * 所以这里默认把「用户关闭过」的条目恢复成 active：判据是 ignored_at 非空
   * （用户关闭写 ignored_at，AI 审核置 ignored 不写，与 personalize 的口径完全一致）。
   * 恢复放在清列**之前**——清完 ignored_at 就分不出哪些是用户关的了。
   * 传 { restoreIgnored: false } 可以只清列并保留 status（返回里仍会报 ignoredKept 供对账）。
   * 幂等：没有历史数据时 cleared = 0，不会报错。
   */
  app.post("/api/admin/items/purge-global-state", async (c) => {
    const id = identityOf(c);
    // 管理区门禁已在中间件按 isAdmin 生效；这里再判一次是防「路由被挂到别的 app 实例上」时门禁缺失。
    if (!id.isAdmin) return c.json({ error: "需要管理权限" }, 403);
    if (siteMode !== "public") {
      return c.json({ error: "自建站的 items 全局个人状态就是用户本人的状态，不能清空；请用 /api/items/* 修改" }, 400);
    }
    const body = await jsonObject<{ restoreIgnored?: unknown }>(c);
    const restoreIgnored = body.restoreIgnored !== false;
    // 统计不受本接口影响的「AI 判定关闭」条目：它们不是用户痕迹，恢复上线会放出被 AI 判为噪音的内容。
    // 判据用溯源列 ignored_by（审查必改第 1 条）：只有能证明是 AI 关的才算，
    // 老库里 ignored_at 为空的「不想看」历史行是**人工**关闭，不能计进这里、更不能被当成噪音。
    const aiIgnored = get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM items WHERE status = 'ignored' AND ignored_by = 'ai'",
    )?.n ?? 0;
    const result = tx(() => {
      let restored = 0;
      if (restoreIgnored) {
        // 同理清软删标记：被 retention 软删的用户关闭条目也要能被这条迁移通道放回列表（R3-P1-1）。
        // 判据同样是「不是 AI 关的」：AI 判噪的行不在这里恢复（恢复上线等于放出机器判噪内容）。
        const restoredRows = run(
          "UPDATE items SET status = 'active', deleted_at = NULL, ignored_at = NULL, ignored_by = NULL WHERE status = 'ignored' AND ignored_by IS NOT 'ai'",
        );
        restored = Number(restoredRows.changes ?? 0);
      }
      // 只更新确实有值的行：不写全表，避免无意义的写放大和缓存失效。
      // 刻意**不动** ignored_by：它不是「站长的个人状态」，而是「这条是谁关的」的溯源（审查必改第 1、2 条）。
      // 一起清掉的话，AI 判噪的条目会变成「来源不明」，既不会被硬删也不会被恢复，
      // 而人工关闭的条目会丢掉 provenance —— 两种都是静默错数据。
      const cleared = run(
        `UPDATE items
            SET starred = 0, liked = 0, read_at = NULL, opened_at = NULL, starred_at = NULL, liked_at = NULL, ignored_at = NULL
          WHERE starred != 0 OR liked != 0 OR read_at IS NOT NULL OR opened_at IS NOT NULL
             OR starred_at IS NOT NULL OR liked_at IS NOT NULL OR ignored_at IS NOT NULL`,
      );
      return { cleared: Number(cleared.changes ?? 0), restoredIgnored: restored };
    });
    console.info("[admin] 已清理 items 全局个人状态：" + result.cleared + " 行；恢复用户关闭的条目：" + result.restoredIgnored + " 行");
    return c.json({
      ok: true,
      cleared: result.cleared,
      restoredIgnored: result.restoredIgnored,
      // 仍处于 ignored 的 AI 判定条目数：不在本接口范围内，需要的话请用管理接口逐条处理。
      ignoredKept: aiIgnored,
    });
  });

  // ---- 频道配置（写接口需管理权限；读走公开的 /api/taxonomy）----
  adminAlias(app, "put", "/api/channels", async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = saveChannels(body);
    if (!result.ok) return c.json({ error: result.error, ...(result.version === undefined ? {} : { version: result.version }) }, result.conflict ? 409 : 400);
    return c.json({ channels: result.channels, defaultChannels: DEFAULT_CHANNELS, version: result.version });
  });
  adminAlias(app, "post", "/api/channels/reset", async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = resetChannels(body);
    if (!result.ok) return c.json({ error: result.error, ...(result.version === undefined ? {} : { version: result.version }) }, result.conflict ? 409 : 400);
    return c.json({ channels: result.channels, defaultChannels: DEFAULT_CHANNELS, version: result.version });
  });
  // ---- 屏蔽词管理 ----
  /**
   * 规则变动后重建正则命中集合（见 enrich/blocked-store.ts）。
   *
   * 以前是纯后台（void）跑：规则保存接口立刻返回 `ok`，哪怕这一轮重建因为「连续 3 轮仍有新请求」
   * 被放弃，调用方也看不出来——规则实际没生效却报成功（S3）。
   * 现在等这一轮结果再回包，并把状态显式带给调用方：
   * - `done`：这一轮覆盖了保存后的最新规则集合；
   * - `incomplete`：重建排队太频繁、达到轮数上限被放弃，新规则要等下次变更/重启才全量生效。
   * 代价是保存接口多等一次重建（本机 6000 条约 60ms，分批不长时间持锁）。
   */
  const rebuildBlockedNow = async (reason: string) => {
    try {
      const result = await rebuildRegexBlocked();
      console.log(`[blocklist] ${reason}后重建命中 ${result.blocked}/${result.scanned} 条，用时 ${result.tookMs}ms`);
      if (result.incomplete) {
        return {
          state: "incomplete" as const,
          message: "规则已保存，但屏蔽集合重建未完成（规则被持续修改，达到轮数上限），将在下次规则变更或重启时重试",
          blocked: result.blocked,
          scanned: result.scanned,
          patched: result.patched ?? 0,
        };
      }
      return {
        state: "done" as const,
        blocked: result.blocked,
        scanned: result.scanned,
        patched: result.patched ?? 0,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[blocklist] ${reason}后重建失败，沿用旧集合:`, message);
      return { state: "failed" as const, message: `规则已保存，但屏蔽集合重建失败：${message}` };
    }
  };

  adminAlias(app, "get", "/api/block-rules", (c) => {
    return c.json({ ...blockRuleStats(), blockedItems: blockedItemCount(), rebuilding: blockRebuildInFlight() });
  });

  adminAlias(app, "post", "/api/block-rules", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      pattern?: string;
      mode?: string;
      scope?: string;
      presets?: boolean;
    } | null;

    const now = new Date().toISOString();
    if (body?.presets) {
      for (const p of PRESET_NOISE_PATTERNS) {
        run(
          "INSERT INTO block_rules (pattern, mode, scope, enabled, created_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(pattern, scope) DO UPDATE SET enabled = 1",
          p.pattern,
          p.mode,
          p.scope,
          now,
        );
      }
      const blocklistRebuild = await rebuildBlockedNow("导入预设规则");
      return c.json({ ok: true, added: PRESET_NOISE_PATTERNS.length, blocklistRebuild });
    }

    const pattern = (body?.pattern ?? "").trim();
    if (!pattern || pattern.length > 80) return c.json({ error: "pattern 必填且不超过 80 字" }, 400);
    const mode = body?.mode === "regex" ? "regex" : "keyword";
    if (mode === "regex" && !safeRegex(pattern)) return c.json({ error: "正则无效或复杂度过高；不支持回溯引用、前后查找和重复分组" }, 400);
    const scope = (body?.scope ?? "all").trim() || "all";
    run(
      "INSERT INTO block_rules (pattern, mode, scope, enabled, created_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(pattern, scope) DO UPDATE SET mode = excluded.mode, enabled = 1",
      pattern,
      mode,
      scope,
      now,
    );
    const blocklistRebuild = await rebuildBlockedNow("新增/修改规则");
    return c.json({ ok: true, blocklistRebuild });
  });

  adminAlias(app, "patch", "/api/block-rules/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    if (typeof body.enabled !== "boolean") return c.json({ error: "enabled required" }, 400);
    run("UPDATE block_rules SET enabled = ? WHERE id = ?", body.enabled ? 1 : 0, id);
    const blocklistRebuild = await rebuildBlockedNow("启停规则");
    return c.json({ ok: true, blocklistRebuild });
  });

  adminAlias(app, "delete", "/api/block-rules/:id", async (c) => {
    run("DELETE FROM block_rules WHERE id = ?", Number(c.req.param("id")));
    const blocklistRebuild = await rebuildBlockedNow("删除规则");
    return c.json({ ok: true, blocklistRebuild });
  });

  // ---- 数据源管理与手动触发 ----
  adminAlias(app, "get", "/api/sources", (c) => {
    const isAdmin = identityOf(c).isAdmin;
    const sourceRows = all<Record<string, unknown>>("SELECT * FROM sources ORDER BY id");
    const stats = all<{ source_id: string; n: number; last_published: string | null }>(
      "SELECT source_id, COUNT(*) AS n, MAX(COALESCE(published_at, first_seen_at)) AS last_published FROM items GROUP BY source_id",
    );
    const byId = new Map(stats.map((s) => [s.source_id, s]));
    const healthById = isAdmin ? getAllSourceHealth() : null;
    return c.json({
      sources: sourceRows.map((s) => {
        const id = String(s.id);
        const h = healthById?.get(id);
        const consecutiveFails = h?.consecutive_fails ?? 0;
        const intervalSec = Number(s.interval_sec ?? 10800);
        return {
          ...(isAdmin ? {
            ...s,
            consecutive_fails: consecutiveFails,
            first_fail_at: h?.first_fail_at ?? null,
            alerted_at: h?.alerted_at ?? null,
            backoff_sec: consecutiveFails >= BACKOFF_THRESHOLD_FAILS ? effectiveIntervalSec(intervalSec, consecutiveFails) : null,
          } : {
            id: s.id, name: s.name, kind: s.kind, interval_sec: s.interval_sec,
            last_run_at: s.last_run_at, last_status: s.last_status,
          }),
          enabled: s.enabled === 1,
          builtIn: BUILTIN_SOURCE_IDS.has(id),
          region: SOURCE_REGION_BY_ID.get(id) ?? null,
          config: isAdmin ? JSON.parse(String(s.config ?? "{}")) : {},
          items: byId.get(id)?.n ?? 0,
          latest_item_at: byId.get(id)?.last_published ?? null,
        };
      }),
    });
  });

  adminAlias(app, "post", "/api/sources", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      url?: string;
      intervalSec?: number;
      kindHint?: string;
      categoryHint?: string;
      fixedCategory?: string;
    } | null;
    const name = (body?.name ?? "").trim();
    const url = (body?.url ?? "").trim();
    if (!name || !/^https?:\/\//i.test(url)) return c.json({ error: "名称与合法的 http(s) RSS 地址必填" }, 400);
    const hintErr = checkSourceHints(body?.kindHint, body?.categoryHint, body?.fixedCategory);
    if (hintErr) return c.json({ error: hintErr }, 400);
    const id = addCustomRssSource({
      name,
      url,
      intervalSec: body?.intervalSec,
      kindHint: body?.kindHint,
      categoryHint: body?.categoryHint,
      fixedCategory: body?.fixedCategory,
    });
    const summary = await runSource(id).catch((err) => ({
      sourceId: id,
      status: "failed" as const,
      fetched: 0,
      inserted: 0,
      skipped: 0,
      durationMs: 0,
      error: err instanceof Error ? err.message : String(err),
      cursor: null,
    }));
    return c.json({ ok: true, id, summary });
  });

  adminAlias(app, "patch", "/api/sources/:id", async (c) => {
    const id = c.req.param("id");
    const existing = get<{ id: string; kind: string; config: string }>("SELECT id, kind, config FROM sources WHERE id = ?", id);
    if (!existing) return c.json({ error: "source not found" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as {
      enabled?: boolean;
      interval_sec?: number;
      name?: string;
      config?: Record<string, unknown>;
    };
    const sets: string[] = [];
    const params: SqlValue[] = [];
    if (typeof body.enabled === "boolean") {
      sets.push("enabled = ?");
      params.push(body.enabled ? 1 : 0);
    }
    if (typeof body.interval_sec === "number" && Number.isFinite(body.interval_sec) && body.interval_sec >= 60) {
      sets.push("interval_sec = ?");
      params.push(Math.round(body.interval_sec));
    }
    if (typeof body.name === "string") {
      const nextName = body.name.trim();
      if (!nextName || nextName.length > 80) return c.json({ error: "名称长度需在 1-80 字之间" }, 400);
      sets.push("name = ?");
      params.push(nextName);
    }
    if (body.config !== undefined) {
      if (!body.config || typeof body.config !== "object" || Array.isArray(body.config)) {
        return c.json({ error: "config 必须为 JSON 对象" }, 400);
      }
      const cfg = body.config as Record<string, unknown>;
      const hintErr = checkSourceHints(cfg.kindHint, cfg.categoryHint, cfg.fixedCategory);
      if (hintErr) return c.json({ error: hintErr }, 400);
      if (existing.kind === "rss") {
        const feeds = (body.config as { feeds?: unknown }).feeds;
        if (!Array.isArray(feeds) || feeds.length === 0) {
          return c.json({ error: "RSS 源 config.feeds 必须至少包含一条订阅地址" }, 400);
        }
        if (feeds.length > 30) return c.json({ error: "每个源最多 30 条 RSS 地址" }, 400);
        for (const f of feeds) {
          if (!f || typeof f !== "object" || Array.isArray(f)) return c.json({ error: "每条 RSS 配置必须是对象" }, 400);
          const url = typeof (f as { url?: unknown })?.url === "string" ? (f as { url: string }).url.trim() : "";
          if (!/^https?:\/\//i.test(url)) {
            return c.json({ error: "RSS 订阅地址必须是合法的 http(s):// URL" }, 400);
          }
          const feedHintErr = checkSourceHints(
            (f as { kindHint?: unknown })?.kindHint,
            (f as { categoryHint?: unknown })?.categoryHint,
          );
          if (feedHintErr) return c.json({ error: `feeds 里的 ${feedHintErr}` }, 400);
          for (const key of ["titleKeywords", "excludeTitleKeywords", "includeCategories", "excludeCategories"] as const) {
            const values = (f as Record<string, unknown>)[key];
            if (values !== undefined && (!Array.isArray(values) || values.length > 50 || values.some((value) => typeof value !== "string" || !value.trim() || value.length > 80))) {
              return c.json({ error: `${key} 必须是最多 50 个非空字符串的数组，每个不超过 80 字` }, 400);
            }
          }
        }
      } else if (existing.kind === "itad") {
        if (cfg.mode !== undefined && cfg.mode !== "giveaways" && cfg.mode !== "bundles" && cfg.mode !== "deals") {
          return c.json({ error: "ITAD mode 仅支持 giveaways / bundles / deals" }, 400);
        }
        if (cfg.fallbackRssUrl !== undefined && cfg.fallbackRssUrl !== "") {
          if (typeof cfg.fallbackRssUrl !== "string" || !/^https?:\/\//i.test(cfg.fallbackRssUrl.trim())) {
            return c.json({ error: "ITAD fallbackRssUrl 必须是合法的 http(s):// URL" }, 400);
          }
        }
        if (cfg.country !== undefined && cfg.country !== "") {
          if (typeof cfg.country !== "string" || !/^[a-z]{2}$/i.test(cfg.country.trim())) {
            return c.json({ error: "ITAD country 必须是 2 位国家代码（如 US）" }, 400);
          }
        }
        if (cfg.apiKey !== undefined && (typeof cfg.apiKey !== "string" || /[\r\n]/.test(cfg.apiKey))) {
          return c.json({ error: "ITAD apiKey 必须是单行字符串" }, 400);
        }
      } else if (existing.kind === "smzdm-deals") {
        if (cfg.channels !== undefined) {
          if (!Array.isArray(cfg.channels) || cfg.channels.length === 0 || cfg.channels.length > 10) {
            return c.json({ error: "SMZDM channels 必须是 1-10 项的数组" }, 400);
          }
          const bad = cfg.channels.find((ch) => {
            const s = String(ch ?? "").trim();
            return !/^\d+$/.test(s) || s === "11";
          });
          if (bad !== undefined) {
            return c.json({ error: "SMZDM channels 仅支持数字频道 ID，且不允许包含文章频道 11" }, 400);
          }
        }
        if (cfg.keywords !== undefined) {
          if (!Array.isArray(cfg.keywords) || cfg.keywords.length > 5 || cfg.keywords.some((k) => typeof k !== "string" || !k.trim() || k.length > 40)) {
            return c.json({ error: "SMZDM keywords 必须是最多 5 个非空字符串的数组（每个不超过 40 字）" }, 400);
          }
        }
      }
      sets.push("config = ?");
      params.push(JSON.stringify(body.config));
    }
    if (!sets.length) return c.json({ error: "nothing to update" }, 400);
    params.push(id);
    const shouldResetBackoff = body.config !== undefined || body.interval_sec !== undefined || body.enabled === true;
    const reclassified = tx(() => {
      run(`UPDATE sources SET ${sets.join(", ")} WHERE id = ?`, ...params);
      if (shouldResetBackoff) resetSourceBackoff(id);
      return body.config === undefined ? 0 : reconcileSourceCategory(id);
    });
    return c.json({ ok: true, reclassified });
  });

  adminAlias(app, "delete", "/api/sources/:id", (c) => {
    const id = c.req.param("id");
    const res = deleteCustomSource(id);
    if (!res.ok) return c.json({ error: res.error }, 400);
    return c.json({ ok: true });
  });

  adminAlias(app, "post", "/api/sources/:id/collect", async (c) => {
    const id = c.req.param("id");
    const src = get<{ id: string; kind: string }>("SELECT id, kind FROM sources WHERE id = ?", id);
    if (!src) return c.json({ error: "source not found" }, 404);
    try {
      resetSourceBackoff(id);
      const summary = await runSource(id);
      return c.json({ ok: summary.status !== "failed", summary, error: summary.error });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // ---- VPS Cookie 托管与执行器状态（受 ADMIN_TOKEN 保护，不返回明文 Cookie）----
  adminAlias(app, "get", "/api/cookies", (c) => {
    return c.json(toPublicCookieStatus());
  });

  adminAlias(app, "patch", "/api/cookies", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      runnerUrl?: string;
      xhsProxy?: string;
      cookies?: Partial<Record<CookieSiteKey, string>>;
    } | null;
    if (!body) return c.json({ error: "invalid json" }, 400);
    try {
      return c.json(updateCookieSettings(body));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  adminAlias(app, "post", "/api/cookies/test-runner", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { runnerUrl?: string };
    const url = (body.runnerUrl ?? getCookieSettings().runnerUrl).replace(/\/+$/, "");
    if (!url) return c.json({ ok: false, error: "未配置执行器地址" }, 400);
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; busy?: boolean; chrome?: boolean };
      return c.json({ ok: res.ok && Boolean(data.ok), ...data });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  /* ---- 外部工具入口（独立项目，雷达只做链接，不参与其逻辑） ---- */
  adminAlias(app, "get", "/api/external-tools", (c) =>
    c.json({ epicClaimer: config.epicClaimerUrl ? { url: config.epicClaimerUrl } : null }),
  );


  /**
   * runs.drops 是 JSON 文本（见 collectors/index.ts 的 RunDrops）。读侧就地解析成对象，
   * 看板与 CI 不必再 JSON.parse 一遍。老库这一列是 NULL、或被人手工改坏时回落 null ——
   * 一条观测字段不该让列表接口 500。
   */
  const parseDrops = (raw: unknown): RunDrops | null => {
    if (typeof raw !== "string" || raw.length === 0) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as RunDrops) : null;
    } catch {
      return null;
    }
  };

  adminAlias(app, "get", "/api/runs", (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50), 1), 200);
    const runs = all<Record<string, unknown>>("SELECT * FROM runs ORDER BY id DESC LIMIT ?", limit).map((row) => ({
      ...row,
      drops: parseDrops(row.drops),
    }));
    return c.json({ runs });
  });

  // ---- 订阅 ----
  adminAlias(app, "get", "/api/subscriptions", (c) => {
    const rows = all<{ id: number; keyword: string; created_at: string; last_hit_at: string | null }>(
      "SELECT id, keyword, created_at, last_hit_at FROM subscriptions ORDER BY keyword",
    );
    const hits = all<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE status = 'active'").at(0)?.n ?? 0;
    return c.json({ subscriptions: rows, activeItems: hits });
  });

  adminAlias(app, "post", "/api/subscriptions", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { keyword?: string } | null;
    const keyword = (body?.keyword ?? "").trim();
    if (!keyword || keyword.length > 40) return c.json({ error: "keyword 必填且不超过 40 字" }, 400);
    run(
      "INSERT INTO subscriptions (keyword, created_at) VALUES (?, ?) ON CONFLICT(keyword) DO NOTHING",
      keyword,
      new Date().toISOString(),
    );
    const rows = all<{ id: number; keyword: string; created_at: string; last_hit_at: string | null }>(
      "SELECT id, keyword, created_at, last_hit_at FROM subscriptions ORDER BY keyword",
    );
    return c.json({ subscriptions: rows });
  });

  adminAlias(app, "delete", "/api/subscriptions/:id", (c) => {
    run("DELETE FROM subscriptions WHERE id = ?", Number(c.req.param("id")));
    const rows = all<{ id: number; keyword: string; created_at: string; last_hit_at: string | null }>(
      "SELECT id, keyword, created_at, last_hit_at FROM subscriptions ORDER BY keyword",
    );
    return c.json({ subscriptions: rows });
  });

  // ---- 推送设置 / 预览 / 记录 ----
  adminAlias(app, "get", "/api/push", (c) => {
    const s = getPushSettings();
    return c.json({
      settings: s,
      defaults: DEFAULT_SETTINGS,
      stats: pushStats(),
      channel: config.pushChannel,
      ready: pushEnabled,
      quiet: isQuietNow(s),
    });
  });

  adminAlias(app, "patch", "/api/push", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<PushSettings> | null;
    if (!body) return c.json({ error: "无效的请求体" }, 400);
    const settings = savePushSettings(body);
    return c.json({ settings, stats: pushStats(), quiet: isQuietNow(settings) });
  });

  /* ---------------------------------------------------------------- *
   * AI 语义审核配置：开关/规则初筛/送审范围/连接与性能/提示词/测试/补审
   * ---------------------------------------------------------------- */

  // 云端提示词：配置与最近一次同步状态；POST 立即拉取一次
  adminAlias(app, "get", "/api/ai/prompt-sync", (c) =>
    c.json({
      configured: promptSyncConfigured(),
      urls: { system: config.promptUrl ? "set" : "", extra: config.promptExtraUrl ? "set" : "" },
      intervalMinutes: config.promptSyncMinutes,
      state: readSyncState(),
    }),
  );
  adminAlias(app, "post", "/api/ai/prompt-sync", async (c) => c.json(await syncPromptsNow()));

  adminAlias(app, "get", "/api/ai", (c) => {
    const aiS = getAiSettings();
    const pushS = getPushSettings();
    return c.json({
      settings: {
        ...publicAiSettings(aiS),
        reviewBeforePush: pushS.pushTiming === "wait_ai",
        syncPrePushLimit: pushS.syncPrePushLimit,
      },
      stats: aiStats(),
      feedback: feedbackStats(aiS.feedbackLimit),
    });
  });

  adminAlias(app, "get", "/api/ai/live", (c) => {
    return c.json({ stats: aiStats({ live: true }) });
  });
  adminAlias(app, "patch", "/api/ai", async (c) => {
    const body = (await c.req.json().catch(() => null)) as (Partial<AiSettings> & { reviewBeforePush?: boolean }) | null;
    if (!body) return c.json({ error: "无效的请求体" }, 400);
    if (typeof body.reviewBeforePush === "boolean") {
      savePushSettings({ pushTiming: body.reviewBeforePush ? "wait_ai" : "instant_first" });
    }
    const saved = saveAiSettings(body);
    const pushS = getPushSettings();
    return c.json({
      settings: { ...publicAiSettings(saved), reviewBeforePush: pushS.pushTiming === "wait_ai", syncPrePushLimit: pushS.syncPrePushLimit },
      stats: aiStats(),
      feedback: feedbackStats(saved.feedbackLimit),
    });
  });

  adminAlias(app, "post", "/api/ai/test", async (c) => {
    // 不传 body 表示「用已保存的配置测一下」；传了却不是对象是调用方写错了。
    const body = await readJsonObject(c);
    if (body === null) return c.json({ error: "无效的请求体" }, 400);
    return c.json(await testAiConnection(body as Partial<AiSettings>));
  });

  adminAlias(app, "post", "/api/ai/models", async (c) => {
    // 探测必须由调用方显式给出目标地址：非对象乃至空 body 都回 400，
    // 而不是当成空配置去外呼已保存的端点。
    const body = await readJsonObject(c, { allowEmpty: false });
    if (body === null) return c.json({ error: "无效的请求体" }, 400);
    return c.json(await listAvailableModels(body as Partial<AiSettings>));
  });

  adminAlias(app, "post", "/api/ai/backfill", async (c) => {
    const body = await readJsonObject(c);
    if (body === null) return c.json({ error: "无效的请求体" }, 400);
    const limit = Math.min(Math.max(Number(body.limit ?? 200), 1), 2000);
    const mode: BackfillMode =
      body.mode === "recent" || body.mode === "rejected" ? body.mode : "pending";
    const result = await backfillAi(limit, mode);
    if (result.alreadyRunning) return c.json(result, 409);
    return c.json(result);
  });

  adminAlias(app, "post", "/api/ai/reclassify", async (c) => {
    const body = await readJsonObject(c);
    if (body === null) return c.json({ error: "无效的请求体" }, 400);
    const scope = body.scope === "all" ? "all" : "other";
    // 分批接口 + 旧的「一次跑完」语义：这个按钮本来就同步阻塞，这里按游标续跑到没有剩余，
    // 最多 40 批（20000 行）兜底，避免历史库异常大时把请求挂死。
    let afterId: number | undefined;
    let scanned = 0;
    let updated = 0;
    let movedFromOther = 0;
    let rerouted = 0;
    const samples: ReturnType<typeof reclassifyStoredItems>["samples"] = [];
    for (let index = 0; index < 40; index += 1) {
      const batch = reclassifyStoredItems(scope, { afterId });
      scanned += batch.scanned;
      updated += batch.updated;
      movedFromOther += batch.movedFromOther;
      rerouted += batch.rerouted;
      for (const sample of batch.samples) if (samples.length < 30) samples.push(sample);
      if (!batch.hasMore || batch.nextAfterId === null) break;
      afterId = batch.nextAfterId;
    }
    return c.json({ scanned, updated, movedFromOther, rerouted, scope, dryRun: false, samples });
  });

  // 只读快照：绝不在这里跑全量重算（6000 行同步循环会把事件循环占满，同机所有请求排队）。
  // 需要新数据就 POST /api/admin/classification/audit 起后台任务，再轮询这个接口看进度与结果。
  app.get("/api/admin/classification", (c) => {
    const audit = readClassificationAudit();
    return c.json({
      settings: getClassificationSettings(),
      audit: audit.snapshot,
      auditState: audit.state,
      auditAgeMs: audit.ageMs,
      auditRunning: classificationAuditState(),
    });
  });
  app.post("/api/admin/classification/audit", (c) => {
    const running = classificationAuditState();
    if (running) return c.json({ started: false, error: "审计正在进行", auditRunning: running }, 409);
    // 不 await：接口立刻返回，后台按批扫描（每批 500 行，批间让出事件循环）
    void runClassificationAudit();
    return c.json({ started: true, auditRunning: classificationAuditState() });
  });
  app.patch("/api/admin/classification", async (c) => {
    const body = await c.req.json().catch(() => null) as { guardEnabled?: unknown } | null;
    if (typeof body?.guardEnabled !== "boolean") return c.json({ error: "guardEnabled 必须是布尔值" }, 400);
    return c.json({ settings: saveClassificationSettings(body.guardEnabled) });
  });
  app.post("/api/admin/classification/preview", async (c) => {
    const body = await c.req.json().catch(() => null) as { title?: unknown; summary?: unknown; sourceId?: unknown; aiKind?: unknown } | null;
    if (typeof body?.title !== "string" || !body.title.trim() || body.title.length > 200) return c.json({ error: "标题必填，最多 200 字" }, 400);
    const sourceId = typeof body.sourceId === "string" ? body.sourceId : "";
    const summary = typeof body.summary === "string" ? body.summary.slice(0, 2000) : "";
    const hints = getSourceHints(sourceId);
    const item = enrichItem({ externalId: "preview", title: body.title, summary, url: "https://example.com/classification-preview" }, sourceId, hints);
    if (!item) return c.json({ error: "无法识别标题" }, 400);
    const kind = resolveKind(body.aiKind, true, { title: item.title, summary, sourceId, category: item.category, obtain: guessObtain(item.title, summary), isFree: item.isFree, price: item.price, ...hints });
    return c.json({ category: item.category, ruleKind: item.kind, finalKind: kind, signals: contentSignals(item.title, summary), hints, note: "规则试算，不调用 AI；AI kind 仅用于模拟误判后的校验结果" });
  });
  app.post("/api/admin/classification/reclassify", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { sourceId?: unknown; afterId?: unknown; batchSize?: unknown };
    const sourceId = typeof body.sourceId === "string" && body.sourceId ? body.sourceId : undefined;
    if (sourceId && !get("SELECT id FROM sources WHERE id = ?", sourceId)) return c.json({ error: "数据源不存在" }, 400);
    const afterId = typeof body.afterId === "number" && Number.isFinite(body.afterId) ? Math.floor(body.afterId) : undefined;
    const batchSize = typeof body.batchSize === "number" && Number.isFinite(body.batchSize) ? Math.floor(body.batchSize) : undefined;
    // 一次一批，事务由 reclassifyStoredItems 自己按批开启：不再在外面套跨全表的长事务（会一直握着写锁）
    return c.json(reclassifyStoredItems("all", { sourceId, afterId, batchSize }));
  });

  adminAlias(app, "post", "/api/ai/dedup", async (c) => {
    const body = await readJsonObject(c);
    if (body === null) return c.json({ error: "无效的请求体" }, 400);
    const limit = Math.min(Math.max(Number(body.limit ?? 80), 10), 200);
    return c.json(await runAiDedupBackfill(limit));
  });
  /* ---------------------------------------------------------------- *
   * 数据保留：过期条目、推送日志、日报的自动清理
   * ---------------------------------------------------------------- */

  adminAlias(app, "get", "/api/retention", (c) => {
    return c.json({ settings: getRetention(), counts: itemCounts() });
  });

  adminAlias(app, "patch", "/api/retention", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Partial<RetentionSettings> | null;
    if (!body) return c.json({ error: "无效的请求体" }, 400);
    return c.json({ settings: saveRetention(body), counts: itemCounts() });
  });

  adminAlias(app, "post", "/api/retention/preview", (c) => {
    // 只统计不删，让用户先看清会清掉多少
    return c.json(runCleanup(getRetention(), true));
  });

  adminAlias(app, "post", "/api/retention/run", (c) => {
    const report = runCleanup(getRetention(), false);
    return c.json({ ...report, counts: itemCounts() });
  });

  /* ---- 软删条目的找回（审查 R3-P1-1：ignoredDays 现在是软删，必须给出恢复通道） ---- */
  /**
   * 列出被 retention 软删的条目。
   *
   * 软删取代物理删除的前提是「能恢复」——没有这条查询，deleted_at 非空的行就是既
   * 看不见也找不回的垃圾。列表按软删时间倒序，只给摘要字段（正文/原帖链接走详情）。
   */
  adminAlias(app, "get", "/api/retention/soft-deleted", (c) => {
    const limit = Math.min(Math.max(Math.floor(Number(c.req.query("limit") ?? 50)), 1), 200);
    const offset = Math.max(Math.floor(Number(c.req.query("offset") ?? 0)), 0);
    const total = get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE deleted_at IS NOT NULL")?.n ?? 0;
    const items = all<{ id: number; title: string; category: string | null; source_id: string; deleted_at: string; published_at: string | null; first_seen_at: string }>(
      `SELECT id, title, category, source_id, deleted_at, published_at, first_seen_at
         FROM items WHERE deleted_at IS NOT NULL
        ORDER BY deleted_at DESC, id DESC LIMIT ? OFFSET ?`,
      limit,
      offset,
    );
    return c.json({ total, limit, offset, items });
  });

  /**
   * 恢复被软删的条目：清 deleted_at 并把 status 拉回 active。
   *
   * 为什么必须同时改 status：软删的对象是「用户亲手关闭」的条目（status='ignored'），
   * 只清 deleted_at 会让它立刻以 ignored 的身份回到「已关闭」视图——对用户来说等于没恢复。
   * 恢复是管理动作（需要管理员），与「用户自己点恢复」的 /api/items 路径语义一致。
   */
  adminAlias(app, "post", "/api/retention/restore", async (c) => {
    const body = await jsonObject<{ ids?: unknown }>(c);
    if (!Array.isArray(body.ids) || !body.ids.length) return c.json({ error: "ids 必填" }, 400);
    if (body.ids.length > 200) return c.json({ error: "单次最多 200 条" }, 400);
    const ids = [...new Set(body.ids.filter((n): n is number => Number.isInteger(n) && (n as number) > 0))];
    if (!ids.length) return c.json({ updated: 0 });
    const known = new Set(
      all<{ id: number }>(`SELECT id FROM items WHERE id IN (${ids.map(() => "?").join(",")}) AND deleted_at IS NOT NULL`, ...ids).map((r) => r.id),
    );
    const missing = ids.filter((itemId) => !known.has(itemId));
    if (missing.length) {
      return c.json({ error: `${missing.length} 条不在软删列表中（可能已被恢复或从未软删）`, missing: missing.slice(0, 5) }, 404);
    }
    const info = run(
      `UPDATE items SET deleted_at = NULL, status = 'active', ignored_at = NULL
        WHERE id IN (${ids.map(() => "?").join(",")}) AND deleted_at IS NOT NULL`,
      ...ids,
    );
    for (const itemId of ids) resyncBlockedForItem(itemId);
    return c.json({ ok: true, restored: Number(info.changes ?? 0), counts: itemCounts() });
  });

  adminAlias(app, "get", "/api/push/preview", (c) => {
    return c.json(previewPush(Math.min(Math.max(Number(c.req.query("limit") ?? 6), 1), 12)));
  });

  adminAlias(app, "get", "/api/push/log", (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 30), 1), 100);
    return c.json({ logs: recentPushLog(limit) });
  });

  adminAlias(app, "post", "/api/push/flush", async (c) => {
    const sent = await flushBatch(true);
    return c.json({ ok: true, sent, queued: queueSize() });
  });

  adminAlias(app, "post", "/api/push/test", async (c) => {
    if (!pushEnabled || config.pushChannel !== "telegram" || !config.telegramBotToken || !config.telegramChatId) {
      return c.json({ error: "Telegram 推送未启用或缺少凭据" }, 400);
    }
    await sendTelegram("🛰 资源雷达测试消息 · " + new Date().toLocaleString("zh-CN"));
    return c.json({ ok: true });
  });

  app.post("/api/ingest", async (c) => {
    if (!config.ingestToken) return c.json({ error: "INGEST_TOKEN 未配置，拒绝写入" }, 403);
    const auth = c.req.header("authorization") ?? "";
    if (!timingSafeEqualStr(auth, "Bearer " + config.ingestToken)) return c.json({ error: "unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as { sourceId?: string; items?: unknown[] } | null;
    if (!body?.sourceId || !Array.isArray(body.items)) return c.json({ error: "sourceId 与 items 必填" }, 400);
    if (body.items.length > 500) return c.json({ error: "每次最多回传 500 条" }, 400);
    const items = body.items
      .filter((i): i is RawItem => {
        const r = i as RawItem | null;
        return Boolean(r && typeof r.title === "string" && typeof r.url === "string");
      })
      // 外部脚本（油猴 / 本地 Playwright）不一定给 externalId，缺了就退回 URL，
      // 否则会带着 undefined 绑到 SQLite 参数上直接 500
      .map((r) => ({ ...r, externalId: r.externalId || r.url }));
    const saved = ingestItems(body.sourceId, items);
    return c.json({ ok: true, received: body.items.length, ...saved });
  });

  app.post("/api/ingest/failed", async (c) => {
    if (!config.ingestToken) return c.json({ error: "INGEST_TOKEN 未配置" }, 403);
    const auth = c.req.header("authorization") ?? "";
    if (!timingSafeEqualStr(auth, "Bearer " + config.ingestToken)) return c.json({ error: "unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as { sourceId?: string; reason?: string; status?: string } | null;
    if (!body?.sourceId || !body.reason) return c.json({ error: "sourceId 与 reason 必填" }, 400);
    const status = body.status === "failed" ? "failed" : "degraded";
    return c.json(markSourceFailure(body.sourceId, body.reason, status));
  });

  /** 供本地/远端 Playwright 采集器同步「我的订阅」关键词，主动去知乎/小红书/小黑盒定向搜索 */
  app.get("/api/ingest/keywords", (c) => {
    if (!config.ingestToken) return c.json({ error: "INGEST_TOKEN 未配置" }, 403);
    const auth = c.req.header("authorization") ?? "";
    if (!timingSafeEqualStr(auth, "Bearer " + config.ingestToken)) return c.json({ error: "unauthorized" }, 401);
    const rows = all<{ keyword: string }>("SELECT keyword FROM subscriptions ORDER BY id DESC LIMIT 20");
    return c.json({ keywords: rows.map((r) => r.keyword) });
  });

  /* ================================================================== *
   * 站长管理：访问控制 / 邀请码 / 用户 / 公告 / 版本更新
   * 全部要求 isAdmin（ADMIN_TOKEN），OAuth 登录不构成管理权限
   * ================================================================== */

  app.get("/api/admin/overview", async (c) => {
    const info = await getBuildInfo();
    return c.json({
      siteMode,
      build: info,
      access: getAccessControl(),
      onboarding: getOnboarding(),
      users: countUsers(),
      invites: listInviteCodes().codes.length,
      hostUpdateCommand: hostUpdateCommand(),
    });
  });

  app.get("/api/admin/access", (c) => c.json({ access: getAccessControl() }));

  app.patch("/api/admin/access", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "无效的请求体" }, 400);
    return c.json({ access: saveAccessControl(body as never) });
  });

  app.get("/api/admin/invites", (c) => c.json(listInviteCodes()));

  app.post("/api/admin/invites", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      count?: number;
      maxUses?: number;
      note?: string;
      expiresDays?: number;
      customCode?: string;
    };
    const created = createInviteCodes({
      count: Number(body.count ?? 1),
      maxUses: Number(body.maxUses ?? 1),
      note: body.note,
      expiresDays: Number(body.expiresDays ?? 0),
      customCode: body.customCode,
    });
    return c.json({ ok: true, created, ...listInviteCodes() });
  });

  app.patch("/api/admin/invites/:id", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { disabled?: boolean };
    if (typeof body.disabled !== "boolean") return c.json({ error: "disabled required" }, 400);
    const ok = toggleInviteCode(Number(c.req.param("id")), body.disabled);
    return c.json({ ok, ...listInviteCodes() });
  });

  app.delete("/api/admin/invites/:id", (c) => {
    const ok = deleteInviteCode(Number(c.req.param("id")));
    return c.json({ ok, ...listInviteCodes() });
  });

  app.get("/api/admin/users", (c) => {
    const q = c.req.query("q") ?? "";
    const providerRaw = (c.req.query("provider") ?? "").trim();
    if (providerRaw && providerRaw !== "local" && providerRaw !== "github" && providerRaw !== "linuxdo") {
      return c.json({ error: "provider 无效" }, 400);
    }
    const disabledRaw = (c.req.query("disabled") ?? "").trim();
    let disabled: boolean | undefined;
    if (disabledRaw === "1" || disabledRaw === "true") disabled = true;
    else if (disabledRaw === "0" || disabledRaw === "false") disabled = false;
    return c.json(
      listUsers({
        q,
        provider: (providerRaw || undefined) as "local" | "github" | "linuxdo" | undefined,
        disabled,
        limit: c.req.query("limit") === undefined ? undefined : Number(c.req.query("limit")),
        offset: c.req.query("offset") === undefined ? undefined : Number(c.req.query("offset")),
      }),
    );
  });

  /* 本地账号（账号密码登录）：站点不开放自助注册，账号只能由管理员在这里创建。 */
  app.post("/api/admin/users/local", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { username?: string; password?: string } | null;
    const username = (body?.username ?? "").trim();
    const badName = validateLocalUsername(username);
    if (badName) return c.json({ error: badName }, 400);
    const badPassword = validatePassword(body?.password);
    if (badPassword) return c.json({ error: badPassword }, 400);
    if (usernameTaken(username)) return c.json({ error: "该用户名已被占用（OAuth 账号或本地账号）" }, 409);
    let user;
    try {
      user = createLocalUser(username, await hashPassword(body!.password!));
    } catch (err) {
      // usernameTaken 拦的是全部用户名，这里兜住并发：两个人同时建同名账号时只有一个能成功
      if (isPasswordUsernameConflict(err)) return c.json({ error: PASSWORD_USERNAME_CONFLICT }, 409);
      throw err;
    }
    return c.json({ ok: true, user: { id: user.id, username: user.username } });
  });

  /**
   * 管理员重置密码：带 password 就直接设成它；不带就生成一次性初始密码并**只回这一次**。
   * 重置后该用户的旧密码立即失效（哈希被覆盖）；默认同时踢掉其全部活跃会话（revokeSessions: false 可保留）。
   */
  app.post("/api/admin/users/:id/password", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "用户 ID 无效" }, 400);
    const body = (await c.req.json().catch(() => ({}))) as { password?: string; revokeSessions?: boolean } | null;
    const given = (body?.password ?? "").trim();
    if (given) {
      const bad = validatePassword(given);
      if (bad) return c.json({ error: bad }, 400);
    }
    const generated = given ? "" : generateInitialPassword(12);
    const password = given || generated;
    try {
      if (!setUserPassword(id, await hashPassword(password))) return c.json({ error: "用户不存在" }, 404);
    } catch (err) {
      // 给 OAuth 账号设密码时，用户名可能已经被另一个「能密码登录」的账号占用
      if (isPasswordUsernameConflict(err)) return c.json({ error: PASSWORD_USERNAME_CONFLICT }, 409);
      throw err;
    }
    const revokedSessions = body?.revokeSessions === false ? 0 : revokeUserSessions(id);
    return c.json({ ok: true, password: given ? undefined : password, revokedSessions });
  });

  app.patch("/api/admin/users/:id", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { disabled?: boolean };
    if (typeof body.disabled !== "boolean") return c.json({ error: "disabled required" }, 400);
    const ok = setUserDisabled(Number(c.req.param("id")), body.disabled);
    return c.json({ ok });
  });

  app.post("/api/admin/users/:id/revoke-sessions", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "用户 ID 无效" }, 400);
    if (!get<{ id: number }>("SELECT id FROM users WHERE id = ?", id)) return c.json({ error: "用户不存在" }, 404);
    return c.json({ ok: true, revokedSessions: revokeUserSessions(id) });
  });

  app.delete("/api/admin/users/:id", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "用户 ID 无效" }, 400);
    if (!deleteUser(id)) return c.json({ error: "用户不存在" }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/admin/onboarding", (c) => c.json({ onboarding: getOnboarding() }));

  app.patch("/api/admin/onboarding", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "无效的请求体" }, 400);
    return c.json({ onboarding: saveOnboarding(body as never) });
  });

  /* 登录墙的站点级 Feed Token：读一次拿链接，POST 重置后旧链接立即失效。 */
  app.get("/api/admin/site-feed-token", (c) => {
    const token = getSiteFeedToken();
    const origin = (config.publicBaseUrl || new URL(c.req.url).origin).replace(/\/+$/, "");
    return c.json({
      token,
      source: siteFeedTokenSource(),
      loginRequired: loginWallActive(),
      url: `${origin}/rss.xml?token=${encodeURIComponent(token)}`,
    });
  });

  app.post("/api/admin/site-feed-token", (c) => {
    // 环境变量是站长显式配置的凭据：面板重置不了，也不要假装能重置
    if (siteFeedTokenSource() === "env") {
      return c.json({ error: "SITE_FEED_TOKEN 由环境变量管理，请在部署配置里修改", source: "env" }, 409);
    }
    const token = resetSiteFeedToken();
    const origin = (config.publicBaseUrl || new URL(c.req.url).origin).replace(/\/+$/, "");
    return c.json({ token, source: "settings", loginRequired: loginWallActive(), url: `${origin}/rss.xml?token=${encodeURIComponent(token)}` });
  });

  app.get("/api/admin/update/check", async (c) => {
    try {
      return c.json(await checkForUpdate());
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get("/api/admin/update/status", (c) => c.json({ job: getUpdateJob() }));

  app.post("/api/admin/update/run", async (c) => {
    try {
      return c.json({ job: await runUpdate() });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  /* ---- Bot token 管理：留在管理区，沿用 ADMIN_TOKEN 闸门 ---- */
  app.get("/api/admin/bot-tokens", (c) => {
    const raw = c.req.query("userId");
    if (raw !== undefined && raw !== "") {
      const uid = Number(raw);
      if (!Number.isSafeInteger(uid) || uid <= 0) return c.json({ error: "userId 必须是正整数" }, 400);
      return c.json({ tokens: listBotTokens(uid) });
    }
    return c.json({ tokens: listBotTokens() });
  });

  app.post("/api/admin/bot-tokens", async (c) => {
    const body = await jsonObject<{ name?: string; userId?: number | null }>(c);
    const rawUid = body.userId === undefined ? null : body.userId;
    if (rawUid !== null && (typeof rawUid !== "number" || !Number.isSafeInteger(rawUid) || rawUid <= 0)) {
      return c.json({ error: "userId 必须是正整数或 null" }, 400);
    }
    try {
      const created = createBotToken(typeof body.name === "string" ? body.name : "", rawUid);
      // 明文只在这一次响应里出现；之后列表只能看到掩码。
      return c.json({ token: created.token, view: created.view }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "创建凭证失败" }, 400);
    }
  });

  app.patch("/api/admin/bot-tokens/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "凭证 id 无效" }, 400);
    const body = await jsonObject<{ userId?: number | null }>(c);
    if (!("userId" in body)) return c.json({ error: "缺少 userId 字段" }, 400);
    const rawUid = body.userId ?? null;
    if (rawUid !== null && (typeof rawUid !== "number" || !Number.isSafeInteger(rawUid) || rawUid <= 0)) {
      return c.json({ error: "userId 必须是正整数或 null" }, 400);
    }
    try {
      const updated = updateBotTokenUser(id, rawUid);
      if (!updated) return c.json({ error: "凭证不存在或已撤销" }, 404);
      return c.json({ view: updated });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "更新凭证失败" }, 400);
    }
  });

  app.post("/api/admin/bot-tokens/:id/revoke", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "凭证 id 无效" }, 400);
    if (!revokeBotToken(id)) return c.json({ error: "凭证不存在或已撤销" }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/admin/bot-tokens/:id/rotate", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "凭证 id 无效" }, 400);
    const rotated = rotateBotToken(id);
    if (!rotated) return c.json({ error: "凭证不存在或已撤销（已撤销请新建）" }, 404);
    return c.json({ token: rotated.token, view: rotated.view });
  });
}
