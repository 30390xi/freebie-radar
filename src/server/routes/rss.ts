import type { Hono } from "hono";
import {
  adminAlias,
  all,
  applyUserStates,
  blockRulesFor,
  buildItemsQuery,
  buildRssXml,
  config,
  digestItemIds,
  feedTokenAccepted,
  formatDigestText,
  get,
  getUserPushConfig,
  globalStateHidden,
  guestHiddenClause,
  identityOf,
  lastDigests,
  LIST_COLUMNS,
  loadActiveBlockRules,
  loadUserBlockRules,
  loadUserSubscriptions,
  loginWallActive,
  passesPushFilters,
  rssEtag,
  runDaily,
  runWeekly,
  scopeHideGlobalState,
  shape,
  siteMode,
  subKeywordsFor,
  userByRssToken,
  viewerOf,
  visibleItemsWhere,
} from "./shared.ts";
import type {
  BlockRule,
  ItemRow,
  QueryScope,
  RssItem,
} from "./shared.ts";

/** RSS 输出（/rss.xml、/api/rss、/rss/u/:file）与日报/周报读取/生成。 */
export function registerRssRoutes(app: Hono) {
  app.get("/api/digests", (c) => {
    // 归档列表以前把 digests.item_ids 原样吐给所有人（审查必改第 4 条）：软删的、非 active 的、
    // 隐藏分类的条目 ID 都能被游客直接拿到，再拿去 /api/items/:id 逐条试探。
    // 现在按当前访问者可见的条目过滤一遍，count 跟着重算 —— 与 /api/digests/:date 同一套判据。
    const id = identityOf(c);
    // 口径与默认列表完全一致：身份（hideGlobalState）+ 已启用屏蔽规则（复验第 4 条）。
    const visible = visibleItemsWhere(
      {
        userId: id.user?.id ?? null,
        publicMode: id.siteMode === "public",
        adminView: id.isAdmin && id.adminVerified,
        hideGlobalState: globalStateHidden(id),
      },
      blockRulesFor(id),
    );
    const rows = lastDigests(30);
    const allIds = [...new Set(rows.flatMap((row) => digestItemIds(row.item_ids)))];
    const visibleIds = allIds.length
      ? new Set(
          all<{ id: number }>(
            `SELECT items.id AS id FROM items WHERE items.id IN (${allIds.map(() => "?").join(",")}) AND ${visible.where.join(" AND ")}`,
            ...allIds,
            ...visible.params,
          ).map((r) => r.id),
        )
      : new Set<number>();
    return c.json({
      digests: rows.map((row) => {
        const ids = digestItemIds(row.item_ids).filter((itemId) => visibleIds.has(itemId));
        return { ...row, item_ids: JSON.stringify(ids), count: ids.length };
      }),
    });
  });

  adminAlias(app, "post", "/api/digests/weekly", async (c) => {
    try {
      const result = await runWeekly({ dryRun: false });
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  adminAlias(app, "post", "/api/digests/run", async (c) => {
    try {
      const result = await runDaily({ dryRun: false });
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.get("/api/digests/:date", (c) => {
    const date = c.req.param("date");
    const row = get<{ date: string; item_ids: string; payload: string; created_at: string; pushed_at: string | null; kind: string | null }>(
      "SELECT date, item_ids, payload, created_at, pushed_at, kind FROM digests WHERE date = ?",
      date,
    );
    if (!row) return c.json({ error: "not found" }, 404);
    const ids = digestItemIds(row.item_ids);
    let text = "";
    let archiveRange: string | undefined;
    let archiveHotWords: string[] | undefined;
    try {
      const payload = JSON.parse(row.payload) as { text?: string; range?: unknown; hotWords?: unknown };
      text = String(payload.text ?? "");
      if (typeof payload.range === "string") archiveRange = payload.range;
      if (Array.isArray(payload.hotWords)) archiveHotWords = payload.hotWords.filter((w): w is string => typeof w === "string");
    } catch {
      text = "";
    }
    const id = identityOf(c);
    // 日报的读路径必须和列表同一套身份 + 可见性判据（审查必改第 4 条）：
    //   - 游客不能靠「按日期取日报」拿到隐藏分类，也不能看到非 active 的条目；
    //   - 登录成员看不到自己关掉的条目；软删的条目对任何人都不出现。
    // 判据只有 visibleItemsWhere 一份，别在这里再手写一段 WHERE（历史漂移就是这么来的）。
    const scope: QueryScope = {
      userId: id.user?.id ?? null,
      publicMode: id.siteMode === "public",
      adminView: id.isAdmin && id.adminVerified,
      hideGlobalState: globalStateHidden(id),
    };
    // 屏蔽规则一并下推（复验第 4 条）：列表里被屏蔽词挡掉的条目，归档正文与 ID 里也不能有。
    const visible = visibleItemsWhere(scope, blockRulesFor(id));
    const guestHidden = guestHiddenClause(scope);
    const rawItems = ids.length
      ? all<ItemRow>(
          `SELECT ${guestHidden ? LIST_COLUMNS : "*"} FROM items WHERE items.id IN (${ids.map(() => "?").join(",")})` +
            ` AND ${visible.where.join(" AND ")}`,
          ...ids,
          ...visible.params,
        )
      : [];
    const orderMap = new Map(ids.map((id, i) => [id, i]));
    const items = [...rawItems].sort((a, b) => (orderMap.get(a.id) ?? 9999) - (orderMap.get(b.id) ?? 9999));
    // 只要这批 id 里有**任何一条**现在看不见（软删 / 失活 / 隐藏分类 / 用户自己关掉），
    // 冻结的 text 就必须按当前可见条目重拼 —— 否则正文里仍能读到已软删条目的标题与链接
    // （审查必改第 4 条：id 可枚举，正文是最值得薅的部分）。
    // 两个触发条件：
    //   1. 有实质过滤（items.length !== ids.length）—— 冻结的 text 里还留着看不见条目的标题与链接；
    //   2. 游客口径（guestHidden 非空）—— 即使这批 id 恰好全都可见，游客版也照旧按当前可见条目
    //      重拼（与改动前一致，且正文只带列表列，不回放生成时的全文）。
    if (guestHidden || items.length !== ids.length) {
      text = formatDigestText(
        items.map((r) => ({
          id: r.id,
          source_id: r.source_id,
          title: r.title,
          url: r.url,
          category: r.category,
          kind: r.kind,
          score: r.score,
          expires_at: r.expires_at,
          published_at: r.published_at,
          price: r.price,
          is_free: r.is_free,
          obtain: r.obtain,
          ai: r.ai,
          codes: r.codes,
        })),
        row.kind,
        row.date,
        { range: archiveRange, hotWords: archiveHotWords },
      );
    }
    const subKeywords = subKeywordsFor({ userId: scope.userId, hideGlobalState: scopeHideGlobalState(scope) });
    return c.json({
      date: row.date,
      created_at: row.created_at,
      pushed_at: row.pushed_at,
      text,
      count: items.length,
      items: applyUserStates(
        items.map((r) => shape(r, subKeywords, null, viewerOf(c))),
        id.user?.id ?? null,
      ),
    });
  });

  /* ================================================================== *
   * 项目自身 RSS 2.0 输出
   *   /rss.xml            公开 Feed（可带筛选参数）
   *   /api/rss            同上，给不方便走根路径的客户端
   *   /rss/u/:token.xml   个人专属 Feed（自动套用个人隐藏与个人屏蔽词）
   * ================================================================== */

  function rssQuery(
    q: Record<string, string | undefined>,
    rules: BlockRule[],
    scope: QueryScope,
    limit: number,
  ): RssItem[] {
    const { where, params } = buildItemsQuery({ ...q, status: q.status ?? "active" }, rules, false, scope);
    const clause = where.length ? "WHERE " + where.join(" AND ") : "";
    // 不选 content：RSS 的 description 只用 summary（见 rss.ts 的 describe），
    // 整篇正文（最多 12KB/条 × 200 条）既进了 ETag 的 SHA-256，也是纯浪费的 IO。
    return all<RssItem>(
      "SELECT id, source_id, title, url, summary, category, kind, score, price, is_free, obtain, codes, " +
        "published_at, first_seen_at, expires_at, image_url, ai FROM items " + clause +
        " ORDER BY COALESCE(published_at, first_seen_at) DESC LIMIT ?",
      ...params,
      limit,
    );
  }

  function codesOf(raw: string): string[] {
    try {
      const arr = JSON.parse(raw || "[]") as unknown;
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  function aiKeepOf(raw: string | null): boolean | null {
    if (!raw) return null;
    try {
      const o = JSON.parse(raw) as { keep?: unknown };
      return typeof o.keep === "boolean" ? o.keep : null;
    } catch {
      return null;
    }
  }

  function baseUrl(c: any): string {
    const configured = config.publicBaseUrl;
    if (configured) return configured.replace(/\/+$/, "");
    try {
      return new URL(c.req.url).origin;
    } catch {
      return "";
    }
  }

/** RFC 9110 弱比较：If-None-Match 可能是逗号分隔多值、带 W/ 弱前缀或 *；忽略 W/ 后逐项比对当前 ETag。 */
function ifNoneMatchHit(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const strip = (value: string) => value.trim().replace(/^W\//i, "");
  const current = strip(etag);
  return header.split(",").some((part) => {
    const tag = part.trim();
    return tag === "*" || strip(tag) === current;
  });
}
  function sendFeed(c: any, items: RssItem[], title: string, description: string, selfPath: string, salt: string) {
    const etag = rssEtag(items, salt);
    if (ifNoneMatchHit(c.req.header("if-none-match"), etag)) return c.body(null, 304);
    const xml = buildRssXml(items, {
      title,
      link: baseUrl(c) + "/",
      description,
      selfUrl: baseUrl(c) + selfPath,
      limit: items.length,
    });
    c.header("Content-Type", "application/rss+xml; charset=utf-8");
    c.header(
      "Cache-Control",
      salt.startsWith("user-") || loginWallActive() ? "private, no-store" : "public, max-age=300",
    );
    c.header("ETag", etag);
    return c.body(xml);
  }

  const publicFeed = (c: any) => {
    const q = c.req.query();
    // 登录墙开启时站点级 Feed 只认 ?token=；已登录成员照常可读（站内 RSS 弹窗发的是无 token 链接）。
    // 这里的判断和 /api/rss 共用：两个路由是同一个 handler，别只在一处加校验。
    if (!feedTokenAccepted(c, { user: identityOf(c).user })) {
      return c.json({ error: "login_required", loginRequired: true }, 401);
    }
    // token 是凭据，不进 selfUrl（否则订阅回显里会带出站点级 token）
    const { token: _feedToken, ...feedQuery } = q;
    const limit = Math.min(Math.max(Number(feedQuery.limit ?? 50), 1), 100);
    const rules = loadActiveBlockRules();
    // 公开 Feed 一律按**游客**口径取数：公开站隐藏版权敏感分类（guestHiddenClause），
    // 自建站没有游客概念，同一行代码自动退化成原来的行为。ETag/缓存头也按公开内容缓存。
    const items = rssQuery(feedQuery, rules, { userId: null, publicMode: siteMode === "public" }, limit);
    const qs = new URLSearchParams(feedQuery as Record<string, string>).toString();
    return sendFeed(
      c,
      items,
      "资源雷达 · 福利订阅",
      "全网福利、黑五好价、拼车交易、开源项目与新闻资讯的聚合订阅",
      "/rss.xml" + (qs ? "?" + qs : ""),
      "public",
    );
  };
  app.get("/rss.xml", publicFeed);
  app.get("/api/rss", publicFeed);

  app.get("/rss/u/:file", (c) => {
    const file = c.req.param("file");
    const token = file.replace(/\.xml$/i, "");
    const user = userByRssToken(token);
    if (!user) return c.text("RSS 链接无效或已被重置", 404);
    const q = c.req.query();
    const mode = q.mode === "push" || q.mode === "subs" ? q.mode : "feed";
    const limit = Math.min(Math.max(Number(q.limit ?? 50), 1), 100);
    const cfg = getUserPushConfig(user.id);
    const rules = loadUserBlockRules(user.id, cfg.useGlobalBlocks);
    // 个人 token 是「这个账号」的视角，不是游客：GUEST_HIDDEN_CATEGORIES 只拦未登录访客，
    // 所以这里 userId = 用户 → guestHiddenClause 返回 null，与登录态 /api/items 的可见范围一致
    // （个人稿/推送也可能引用 pan/course 的条目，登录用户看得到）。
    let items = rssQuery(q, rules, { userId: user.id, publicMode: true }, mode === "feed" ? limit : 200);

    if (mode === "push") {
      items = items.filter((it) =>
        passesPushFilters(
          {
            sourceId: it.source_id,
            title: it.title,
            summary: it.summary,
            score: it.score,
            codes: codesOf(it.codes),
            price: it.price,
            isFree: it.is_free === 1,
            aiKeep: aiKeepOf(it.ai),
            kind: it.kind,
            category: it.category,
            obtain: it.obtain,
            publishedAt: it.published_at,
          },
          cfg.settings,
        ),
      );
    } else if (mode === "subs") {
      const subs = loadUserSubscriptions(user.id).map((k) => k.toLowerCase());
      items = items.filter((it) => {
        const hay = (it.title + " " + (it.summary ?? "")).toLowerCase();
        return subs.some((k) => hay.includes(k));
      });
    }

    return sendFeed(
      c,
      items.slice(0, limit),
      "资源雷达 · " + (user.name ?? user.username) + " 的订阅",
      mode === "push" ? "按我的推送规则输出" : mode === "subs" ? "只包含我关注的关键词" : "我的个人订阅（已排除我关掉的条目）",
      "/rss/u/" + token + ".xml" + (mode !== "feed" ? "?mode=" + mode : ""),
      "user-" + user.id + "-" + mode,
    );
  });
}
