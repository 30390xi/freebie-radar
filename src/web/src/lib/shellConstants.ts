import { Bot, Code, Globe2, ShieldBan, Wrench, Zap } from "lucide-react";
import { t } from "./i18n.ts";
import type { Tab } from "./navigation.ts";

export const REPO_URL = "https://github.com/ZiChuanLan/freebie-radar";
// 侧栏与移动端顶栏图标按钮统一尺寸（移动端在 CSS 中放宽到 44px 触控热区）
export const ICON_BTN =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent bg-transparent text-ink-600 transition-colors hover:bg-canvas-subtle hover:text-ink-950";
export const ADMIN_TABS = new Set<Tab>(["rules", "push", "ai", "ops", "site", "bot"]);
export const ADMIN_ENTRIES = [
  { key: "rules" as const, label: t("订阅与屏蔽"), desc: t("关键词订阅、屏蔽词防火墙"), icon: ShieldBan },
  { key: "push" as const, label: t("推送规则"), desc: t("推送时机、阈值、格式与免打扰"), icon: Zap },
  { key: "ai" as const, label: t("AI 引擎"), desc: t("规则初筛、审核模型、提示词与补审"), icon: Bot },
  { key: "ops" as const, label: t("数据源运维"), desc: t("采集开关、间隔、数据清理"), icon: Wrench },
  { key: "site" as const, label: t("权限与访问"), desc: t("访问权限、用户、公告与版本"), icon: Globe2 },
  { key: "bot" as const, label: t("Bot 接入"), desc: t("生成 token、选渠道与复制接入提示词"), icon: Code },
];

export const TOUR_TARGET_WAIT_MS = 3000;

/** 隐私模式下连 window.localStorage 都取不到：返回 null，由 tourSeen 按「已看过」处理 */
export function readTourStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
