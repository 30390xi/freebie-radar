import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const repoRoot = resolve(import.meta.dirname, "..");
const readWeb = (rel: string) => readFileSync(join(repoRoot, "src/web/src", rel), "utf8");

test("PR-14 侧栏搜索框：精简 placeholder 并留出 / 角标右侧空间，移动端默认收拢为工具栏入口", () => {
  const src = readWeb("components/AppShell.tsx");
  assert.ok(src.includes('placeholder={t("搜索资源")}'), "侧栏搜索框 placeholder 应精简为「搜索资源」避免被 / 角标遮挡");
  assert.ok(src.includes("lg:pr-10"), "桌面端输入框应预留足够右侧 padding 避免贴压 / 角标");
  assert.ok(src.includes("mobileSearchOpen"), "移动端搜索栏应支持按需展开收拢");
  assert.ok(src.includes('aria-expanded={showMobileSearch}'), "移动端搜索开关应声明 aria-expanded");
});

test("PR-14 每日精选空态：仅保留空态卡一处黑色主按钮", () => {
  const src = readWeb("components/DigestPanel.tsx");
  assert.ok(src.includes("{digests.length > 0 && ("), "顶栏主生成按钮应在空态下隐藏以免与空态卡主按钮重复");
  assert.ok(src.includes("立即生成今日精选"), "空态主按钮文案应保持不变");
});

test("PR-14 频道栏右缘：补渐变遮罩与右侧内边距避免轻微裁切", () => {
  const ws = readWeb("components/FeedWorkspace.tsx");
  const css = readWeb("styles.css");
  assert.ok(ws.includes("channelScroll.right && <span"), "频道栏溢出右侧时应显示渐变遮罩");
  assert.ok(css.includes("padding: 0 28px 0 16px;"), "桌面频道栏右侧应留足内边距避免贴近滚动箭头");
});

test("PR-14 外部检索提示条低饱和中性化与 WelcomeModal 可读性精修", () => {
  const search = readWeb("components/SearchPage.tsx");
  assert.ok(!search.includes("bg-code-subtle"), "SearchGal 提示条应去除高饱和黄色底");
  assert.ok(search.includes("bg-canvas-subtle") && search.includes("text-ink-600"), "SearchGal 提示条应采用与灰白基调协调的中性低饱和样式");

  const welcome = readWeb("components/WelcomeModal.tsx");
  assert.ok(welcome.includes("max-w-[520px]"), "WelcomeModal 宽度应适度放宽以减少碎换行");
  assert.ok(welcome.includes("renderOnboardingBlocks"), "WelcomeModal 应按段落/列表重组正文排版");
  assert.ok(welcome.includes("radar-start-tour"), "WelcomeModal 必须保留 TourOverlay 重放入口");
  assert.ok(welcome.includes("开始使用"), "WelcomeModal 必须保留开始使用按钮");
});

test("PR-14 卡片视图：无封面图时不渲染 16:9 空白占位，且兑换码不重复渲染", () => {
  const itemView = readWeb("components/ItemView.tsx");
  const cardStart = itemView.indexOf("export function ItemCard(");
  assert.ok(cardStart >= 0, "应存在 ItemCard 组件");
  const cardEnd = itemView.indexOf("export function ", cardStart + 1);
  const cardSrc = itemView.slice(cardStart, cardEnd > cardStart ? cardEnd : undefined);

  assert.ok(cardSrc.includes("{hasImage && ("), "仅在存在封面图时渲染 16:9 媒体容器");
  assert.ok(!cardSrc.includes("{codes[0]}"), "无图占位区不得再重复渲染 codes[0]");
  assert.equal((cardSrc.match(/<CodeChip\b/g) ?? []).length, 1, "卡片内 CodeChip 只应渲染一次");
  const ws = readWeb("components/FeedWorkspace.tsx");
  assert.ok(ws.includes("grid-cols-1 items-start"), "卡片网格应使用 items-start 防止无图卡被有图卡拉成大白块");
});
