/**
 * 路由鉴权清单：每一条路由按「公开 / 个人会话 / 自建站个人写 / Bot / 管理区」五类登记，
 * 取代过去零散的 PUBLIC_GET_EXACT / PUBLIC_GET_PREFIX 模糊前缀匹配。
 *
 * 判定顺序（`resolveRoute` 取第一条命中的规则）：
 *   1. 自带凭据通道（INGEST_TOKEN / bot token / 登录路由 / App WS）——中间件放行，handler 内校验；
 *   2. 登录墙（LOGIN_REQUIRED=1）——除上一类外，未登录访客一律 401（见 login-wall.ts）；
 *   3. /api/me/*：必须登录且站点未暂停个人功能；
 *   4. 公开只读 GET：白名单精确路径 + 两条收紧正则（条目详情/关联、日报/周报存档）；
 *   5. /api/self/*：自建站个人状态写入口（路由内三道闸，公开站 404）；
 *   6. 其余（含 /api/admin/*）：管理区，仅 ADMIN_TOKEN（OAuth 登录不构成管理权限）。
 *
 * 未登记路径 fail-closed 按管理区处理，绝不默认公开。
 */

export type RouteClass = "public" | "me" | "self" | "bot" | "admin";

export type RouteRule = {
  class: RouteClass;
  /** 缺省 = 任意方法 */
  methods?: readonly string[];
  /** 字符串 = 精确路径；RegExp = 整条路径匹配（不带 query） */
  match: string | RegExp;
  /** true = 在登录墙之前放行（自带凭据或登录自身），不代表公开 */
  loginWallExempt?: true;
  note: string;
};

/**
 * 公开 GET 的条目读路径：只有数字 ID 的详情与关联条目。
 * 旧口径 `/api/items/` 前缀会把 `/api/items/not-a-number`、`/api/items/1/anything` 也当公开读放行，
 * 未命中路由的非法后缀因此绕过管理闸门；收紧为精确形状后非法后缀落回管理区（401/403）。
 */
export const PUBLIC_GET_ITEMS_RE = /^\/api\/items\/\d+(?:\/related)?$/;

/**
 * 公开 GET 的日报/周报存档：日报 key = `YYYY-MM-DD`，周报 key = `YYYY-MM-DD~MM-DD`（见 digest.ts 的 weekKey）。
 * 旧口径 `/api/digests/` 前缀会把任意后缀（含 `../` 之类探测）放行到路由层。
 */
export const PUBLIC_GET_DIGESTS_RE = /^\/api\/digests\/\d{4}-\d{2}-\d{2}(?:~\d{2}-\d{2})?$/;

export const ROUTE_MANIFEST: readonly RouteRule[] = [
  // ---- 1. 自带凭据通道（登录墙之前放行，handler 内校验）----
  { class: "public", match: /^\/api\/ingest(?:\/|$)/, loginWallExempt: true, note: "采集回传：INGEST_TOKEN 在 handler 内校验（POST /api/ingest、/api/ingest/failed、GET /api/ingest/keywords）" },
  { class: "bot", match: /^\/api\/bot\//, loginWallExempt: true, note: "个人 Bot 通道：bot token 在 handler 内 authenticateBot() 校验" },
  { class: "public", match: /^\/api\/auth\//, loginWallExempt: true, note: "登录/登出/会话路由（registerAuthRoutes）" },
  { class: "public", match: "/api/site/bootstrap", loginWallExempt: true, note: "站点元信息（auth.ts）" },
  { class: "public", match: "/api/push/ws", loginWallExempt: true, note: "App 推送 WebSocket（push-ws.ts，握手自校验会话）" },

  // ---- 2. /api/me/*：必须登录 ----
  { class: "me", match: /^\/api\/me\//, note: "当前登录用户自己的数据（含 auth.ts 的 /api/me/rss-token/reset）" },

  // ---- 3. 公开只读 GET（登录墙之后生效）----
  { class: "public", methods: ["GET"], match: "/api/auth/check", note: "鉴权状态探测" },
  { class: "public", methods: ["GET"], match: "/api/items", note: "条目列表（公开 GET；PATCH/POST 属管理区）" },
  { class: "public", methods: ["GET"], match: "/api/stats", note: "站点统计" },
  { class: "public", methods: ["GET"], match: "/api/sources", note: "数据源列表（GET 公开；写操作属管理区）" },
  { class: "public", methods: ["GET"], match: "/api/digests", note: "日报/周报归档列表" },
  { class: "public", methods: ["GET"], match: "/api/export", note: "导出" },
  { class: "public", methods: ["GET"], match: "/api/hot", note: "热点" },
  { class: "public", methods: ["GET"], match: "/api/taxonomy", note: "分类与频道口径" },
  { class: "public", methods: ["GET"], match: "/api/source-quality", note: "来源质量" },
  { class: "public", methods: ["GET"], match: "/api/rss", note: "RSS（登录墙 token 校验在 handler 内）" },
  { class: "public", methods: ["GET"], match: "/api/external/providers", note: "外部检索源简表" },
  { class: "public", methods: ["GET"], match: "/api/external/search", note: "外部检索（handler 内滑动窗口限流）" },
  { class: "public", methods: ["GET"], match: PUBLIC_GET_ITEMS_RE, note: "条目详情 / 关联条目" },
  { class: "public", methods: ["GET"], match: PUBLIC_GET_DIGESTS_RE, note: "日报 / 周报存档" },

  // ---- 4. /api/self/*：自建站个人状态写入口（路由内三道闸）----
  { class: "self", match: /^\/api\/self\//, note: "自建站个人状态写入口；公开站 404，路由内自带 token / 身份 / 状态白名单校验" },

  // ---- 5. 管理区：规范前缀 ----
  { class: "admin", match: /^\/api\/admin\//, note: "规范管理入口（/api/admin/* 全部需 ADMIN_TOKEN）" },

  // ---- 6. 管理区：历史路径（兼容期保留，等价别名见 docs/security.md）----
  { class: "admin", methods: ["PATCH"], match: /^\/api\/items\/\d+$/, note: "站点条目状态写入（管理凭据）" },
  { class: "admin", methods: ["POST"], match: "/api/items/batch", note: "站点条目批量写入（管理凭据）" },
  { class: "admin", methods: ["PUT"], match: "/api/channels", note: "频道配置写入" },
  { class: "admin", methods: ["POST"], match: "/api/channels/reset", note: "频道配置恢复出厂" },
  { class: "admin", methods: ["GET", "POST"], match: "/api/block-rules", note: "屏蔽词管理" },
  { class: "admin", methods: ["PATCH", "DELETE"], match: /^\/api\/block-rules\/\d+$/, note: "屏蔽词单条" },
  { class: "admin", methods: ["POST"], match: "/api/sources", note: "新增数据源" },
  { class: "admin", methods: ["PATCH", "DELETE"], match: /^\/api\/sources\/[^/]+$/, note: "修改/删除数据源" },
  { class: "admin", methods: ["POST"], match: /^\/api\/sources\/[^/]+\/collect$/, note: "手动触发采集" },
  { class: "admin", methods: ["GET", "PATCH"], match: "/api/cookies", note: "VPS Cookie 托管" },
  { class: "admin", methods: ["POST"], match: "/api/cookies/test-runner", note: "执行器状态" },
  { class: "admin", methods: ["GET"], match: "/api/external-tools", note: "外部工具入口" },
  { class: "admin", methods: ["GET"], match: "/api/runs", note: "采集运行记录" },
  { class: "admin", methods: ["GET", "POST"], match: "/api/subscriptions", note: "站长订阅词" },
  { class: "admin", methods: ["DELETE"], match: /^\/api\/subscriptions\/\d+$/, note: "删除站长订阅词" },
  { class: "admin", methods: ["GET", "PATCH"], match: "/api/push", note: "推送设置" },
  { class: "admin", methods: ["GET"], match: "/api/push/preview", note: "推送预览" },
  { class: "admin", methods: ["GET"], match: "/api/push/log", note: "推送记录" },
  { class: "admin", methods: ["POST"], match: "/api/push/flush", note: "手动刷新推送队列" },
  { class: "admin", methods: ["POST"], match: "/api/push/test", note: "测试推送" },
  { class: "admin", methods: ["GET", "PATCH"], match: "/api/ai", note: "AI 设置" },
  { class: "admin", methods: ["GET"], match: "/api/ai/live", note: "AI 实时状态" },
  { class: "admin", methods: ["POST"], match: "/api/ai/test", note: "AI 连通测试" },
  { class: "admin", methods: ["POST"], match: "/api/ai/models", note: "AI 模型列表" },
  { class: "admin", methods: ["POST"], match: "/api/ai/backfill", note: "AI 回填" },
  { class: "admin", methods: ["POST"], match: "/api/ai/reclassify", note: "AI 重分类" },
  { class: "admin", methods: ["POST"], match: "/api/ai/dedup", note: "AI 去重回填" },
  { class: "admin", methods: ["GET", "POST"], match: "/api/ai/prompt-sync", note: "云端提示词同步" },
  { class: "admin", methods: ["GET", "PATCH"], match: "/api/retention", note: "清理策略" },
  { class: "admin", methods: ["POST"], match: "/api/retention/preview", note: "清理预览" },
  { class: "admin", methods: ["POST"], match: "/api/retention/run", note: "执行清理" },
  { class: "admin", methods: ["GET"], match: "/api/retention/soft-deleted", note: "软删条目列表" },
  { class: "admin", methods: ["POST"], match: "/api/retention/restore", note: "恢复软删条目" },
  { class: "admin", methods: ["POST"], match: "/api/digests/weekly", note: "生成周报" },
  { class: "admin", methods: ["POST"], match: "/api/digests/run", note: "生成日报" },
  { class: "admin", methods: ["GET"], match: "/api/external/providers/config", note: "外部源完整配置" },
  { class: "admin", methods: ["GET"], match: "/api/external/catalog", note: "插件商店目录" },
  { class: "admin", methods: ["POST"], match: /^\/api\/external\/catalog\/[^/]+\/install$/, note: "安装插件" },
  { class: "admin", methods: ["POST"], match: /^\/api\/external\/providers\/[^/]+\/test$/, note: "连通自检" },
  { class: "admin", methods: ["GET"], match: "/api/external/providers/export", note: "导出全部外部源" },
  { class: "admin", methods: ["GET"], match: /^\/api\/external\/providers\/[^/]+\/export$/, note: "导出单个外部源" },
  { class: "admin", methods: ["POST"], match: "/api/external/providers/import", note: "导入外部源" },
  { class: "admin", methods: ["PUT", "DELETE"], match: /^\/api\/external\/providers\/[^/]+$/, note: "保存/删除外部源" },
];

/** 未登记路径的默认规则：fail-closed，按管理区处理。 */
export const DEFAULT_ROUTE_RULE: RouteRule = { class: "admin", match: /^/, note: "未登记路径：fail-closed 按管理区处理" };

/** 取第一条命中的规则；method 不区分大小写，path 为不含 query 的路径。 */
export function resolveRoute(method: string, path: string): RouteRule {
  const upper = method.toUpperCase();
  for (const rule of ROUTE_MANIFEST) {
    if (rule.methods && !rule.methods.includes(upper)) continue;
    const hit = typeof rule.match === "string" ? path === rule.match : rule.match.test(path);
    if (hit) return rule;
  }
  return DEFAULT_ROUTE_RULE;
}

export function classifyRoute(method: string, path: string): RouteClass {
  return resolveRoute(method, path).class;
}
