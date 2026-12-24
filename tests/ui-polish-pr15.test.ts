import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { formatBreadcrumb } from "../src/web/src/lib/navigation.ts";

const repoRoot = resolve(import.meta.dirname, "..");
const readWeb = (rel: string) => readFileSync(join(repoRoot, "src/web/src", rel), "utf8");

test("PR-15 推送提示条：使用低饱和中性样式与 Info 图标，不改动兑换码 CodeChip", () => {
  const pushTab = readWeb("components/push/PushChannelsTab.tsx");
  assert.ok(!pushTab.includes("bg-code-subtle"), "PushChannelsTab 提示条应去除高饱和亮黄底");
  assert.ok(
    pushTab.includes("border-ink-200") && pushTab.includes("bg-canvas-subtle") && pushTab.includes("text-ink-600"),
    "PushChannelsTab 提示条应与 SearchPage SearchGal 中性提示样式一致",
  );
  assert.ok(pushTab.includes("<Info "), "PushChannelsTab 提示条应附带 Info 图标");

  const itemView = readWeb("components/ItemView.tsx");
  assert.ok(
    itemView.includes('bg-code-subtle text-code hover:bg-code-border/70'),
    "真正的兑换码 CodeChip 样式必须保留",
  );
});

test("PR-15 概览推送投递状态卡：none 映射为中文友好文案并保留真实通道名与 i18n 词条", () => {
  const overview = readWeb("components/AdminOverview.tsx");
  assert.ok(overview.includes("export function formatPushChannel"), "AdminOverview 应定义 formatPushChannel 映射函数");
  assert.ok(overview.includes('ch === "none") return t("未配置通道")'), "none 应映射为「未配置通道」");
  assert.ok(overview.includes('ch === "telegram") return "Telegram"'), "telegram 应友好展示为 Telegram");
  assert.ok(overview.includes("return channel!;"), "未知非空通道名应原样保留以免吞掉真实状态");
  assert.ok(overview.includes("ch: formatPushChannel(push.channel)"), "推送卡应调用 formatPushChannel");

  const adminEn = readWeb("lib/i18n/en/admin.ts");
  assert.ok(adminEn.includes('"未配置通道": "No channel configured"'), "en/admin.ts 应补齐「未配置通道」英文翻译");
});

test("PR-15 面包屑：同名父子折叠为单级，其余管理页保持二级", () => {
  assert.deepEqual(formatBreadcrumb("站点设置", "站点设置"), ["站点设置"]);
  assert.deepEqual(formatBreadcrumb("Site settings", "Site settings"), ["Site settings"]);
  assert.deepEqual(formatBreadcrumb("站点设置", "概览"), ["站点设置", "概览"]);
  assert.deepEqual(formatBreadcrumb("站点设置", "订阅与屏蔽"), ["站点设置", "订阅与屏蔽"]);
  assert.deepEqual(formatBreadcrumb("站点设置", "推送规则"), ["站点设置", "推送规则"]);
  assert.deepEqual(formatBreadcrumb("站点设置", "AI 引擎"), ["站点设置", "AI 引擎"]);
  assert.deepEqual(formatBreadcrumb("站点设置", "数据源运维"), ["站点设置", "数据源运维"]);
  assert.deepEqual(formatBreadcrumb("站点设置", "Bot 接入"), ["站点设置", "Bot 接入"]);
  assert.deepEqual(formatBreadcrumb("管理工作台", "站点设置"), ["管理工作台", "站点设置"]);

  const app = readWeb("App.tsx");
  assert.ok(app.includes("formatBreadcrumb(parent, child)"), "App.tsx 面包屑应使用 formatBreadcrumb 折叠重名");
});

test("PR-15 #me 横向子页签：按滚动位置显隐左右渐变遮罩并预留右侧内边距", () => {
  const me = readWeb("components/MePanel.tsx");
  assert.ok(me.includes("subnav-scroll-wrap"), "MePanel 应包裹 subnav-tabs 滚动容器");
  assert.ok(me.includes("onScroll={syncSubnavScroll}"), "MePanel 应监听横向滚动位置");
  assert.ok(me.includes("subnavScroll.left && <span"), "左侧可滚时应显示左渐变遮罩");
  assert.ok(me.includes("subnavScroll.right && <span"), "右侧可滚时应显示右渐变遮罩");
  assert.ok(me.includes("bg-gradient-to-l from-surface to-transparent"), "右侧遮罩应使用 surface 渐变淡出");
  assert.ok(me.includes("pr-6"), "subnav-tabs 应预留适量右内边距避免贴边裁切");
});

test("PR-15 移动端列表行：紧凑网格合并元信息与操作按钮，全部按钮保留 >=44px 热区且不改桌面断点", () => {
  const itemView = readWeb("components/ItemView.tsx");
  assert.ok(itemView.includes("pr-3.5"), "移动端列表行右侧应保留 >=14px 内边距避免贴边");
  assert.ok(itemView.includes("line-clamp-2"), "移动端超长标题应限制两行");
  assert.ok(itemView.includes("sm:line-clamp-none"), "桌面端标题不应受移动端两行截断影响");
  assert.ok(itemView.includes("sm:flex sm:items-center sm:gap-x-3 sm:gap-y-0 sm:py-2.5 sm:pr-5 sm:pl-4"), "桌面端行布局类名应保持不变");

  const css = readWeb("styles.css");
  assert.ok(css.includes('"meta meta actions";'), "移动端 CSS Grid 应把元信息与操作组并入同一行");
  assert.ok(
    css.includes(".resource-row .row-actions button, .resource-row .row-actions a"),
    "移动端热区规则应覆盖嵌套在 span 内的所有操作按钮",
  );
  assert.ok(css.includes("min-width: 44px; min-height: 44px;"), "移动端操作按钮热区应 >=44x44px");
});
