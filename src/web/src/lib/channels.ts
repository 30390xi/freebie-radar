import {
  AlignJustify,
  Bell,
  Check,
  Code,
  CreditCard,
  EyeOff,
  Flag,
  Flame,
  FolderOpen,
  LayoutGrid,
  MapPin,
  Newspaper,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";
import { t } from "./i18n.ts";
import type { ChannelConfig } from "./sources.ts";

export type ChannelsPayload = { channels: ChannelConfig[]; defaultChannels: ChannelConfig[] | null; version: number; error: string | null };

/**
 * 读运行时频道配置。HTTP 失败、结构不对、被 abort 都返回 null：
 * 调用方据此进入 error 态并禁用编辑，而不是拿出厂频道冒充运行时配置。
 */
export async function fetchChannels(signal?: AbortSignal): Promise<ChannelsPayload | null> {
  try {
    const response = await fetch("/api/taxonomy", { signal, headers: { accept: "application/json" }, cache: "no-cache" });
    if (!response.ok) return null;
    const data = (await response.json()) as { channels?: ChannelConfig[]; defaultChannels?: ChannelConfig[]; channelsVersion?: number; channelsError?: string | null };
    if (!Array.isArray(data.channels) || data.channels.length === 0) return null;
    return {
      channels: data.channels,
      defaultChannels: Array.isArray(data.defaultChannels) && data.defaultChannels.length ? data.defaultChannels : null,
      version: typeof data.channelsVersion === "number" ? data.channelsVersion : 0,
      // 只有管理员会拿到这个串；普通用户/游客拿到 null，界面按出厂频道静默渲染
      error: typeof data.channelsError === "string" && data.channelsError ? data.channelsError : null,
    };
  } catch {
    return null;
  }
}
/** 取配置的超时：卡住的请求必须能落到 error（`loading` 是死路的话前台会永远转圈，只有整页刷新能救）。 */
export const CHANNELS_TIMEOUT_MS = 8000;

/** 带超时的取配置；超时/失败/被 abort 一律返回 null，由调用方落到 error 态并给重试入口。 */
export async function fetchChannelsBounded(signal?: AbortSignal, timeoutMs = CHANNELS_TIMEOUT_MS): Promise<ChannelsPayload | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const relay = () => ac.abort();
  signal?.addEventListener("abort", relay, { once: true });
  try {
    return await fetchChannels(ac.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", relay);
  }
}

export type Preset = { key: string; label: string; icon: typeof Sparkles };

/**
 * 频道图标：图标是组件，没法跟着频道配置存进 settings，所以这里按 key 查表。
 * 自定义频道（key 不在表里）用通用网格图标。
 */
export const CHANNEL_ICONS: Record<string, typeof Sparkles> = {
  verified: Sparkles,
  free: AlignJustify,
  offline: MapPin,
  news: Newspaper,
  opensource: Code,
  deal: Flame,
  info: TrendingUp,
  pan: FolderOpen,
  bankcard: CreditCard,
};

export function iconFor(key: string): typeof Sparkles {
  // 不能写成 `CHANNEL_ICONS[key] ?? 兜底`：key 是站点可配置的，`constructor`/`toString` 这类原型属性
  // 会取到 Object.prototype 上的函数，返回的就不是图标组件，React 渲染会直接抛错。
  return Object.hasOwn(CHANNEL_ICONS, key) ? CHANNEL_ICONS[key]! : LayoutGrid;
}


export const SECONDARY_VIEWS: Preset[] = [
  { key: "codes", label: t("含兑换码"), icon: Zap },
  { key: "urgent", label: t("今日截止"), icon: Bell },
  { key: "starred", label: t("我的收藏"), icon: Check },
  { key: "all", label: t("全部收录"), icon: AlignJustify },
  { key: "hidden", label: t("已关闭"), icon: EyeOff },
  // 待复核：AI 判成福利但证据里没有可领取对象，公开站看不到，只有管理员能处理
  { key: "review", label: t("待复核"), icon: Flag },
];
