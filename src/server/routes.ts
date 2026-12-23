/**
 * 路由入口（PR-06 按域拆解后保留此文件作为稳定导入路径）。
 * 实现见 src/server/routes/：index.ts（鉴权中间件与装配）、manifest.ts（显式鉴权清单）、
 * shared.ts（共享查询/状态助手）、items.ts / me.ts / admin.ts / bot.ts / rss.ts / external.ts。
 */
export * from "./routes/index.ts";
