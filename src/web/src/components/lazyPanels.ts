import { lazy } from "react";

// 管理区 / 次要 Tab 的大面板按需加载：首屏只发资源流真正要用的代码
export const DigestPanel = lazy(async () => ({ default: (await import("./DigestPanel.tsx")).DigestPanel }));
export const HotPanel = lazy(async () => ({ default: (await import("./HotPanel.tsx")).HotPanel }));
export const RulesPanel = lazy(async () => ({ default: (await import("./RulesPanel.tsx")).RulesPanel }));
export const PushPanel = lazy(async () => ({ default: (await import("./PushPanel.tsx")).PushPanel }));
export const AiPanel = lazy(async () => ({ default: (await import("./AiPanel.tsx")).AiPanel }));
export const OpsPanel = lazy(async () => ({ default: (await import("./OpsPanel.tsx")).OpsPanel }));
export const SiteAdminPanel = lazy(async () => ({ default: (await import("./SiteAdminPanel.tsx")).SiteAdminPanel }));
export const UserPushPanel = lazy(async () => ({ default: (await import("./UserPushPanel.tsx")).UserPushPanel }));
export const BotAccessPanel = lazy(async () => ({ default: (await import("./BotAccessPanel.tsx")).BotAccessPanel }));
export const ChannelsPanel = lazy(async () => ({ default: (await import("./ChannelsPanel.tsx")).ChannelsPanel }));
export const PreferencesPanel = lazy(async () => ({ default: (await import("./PreferencesPanel.tsx")).PreferencesPanel }));
export const MePanel = lazy(async () => ({ default: (await import("./MePanel.tsx")).MePanel }));
export const AdminOverview = lazy(async () => ({ default: (await import("./AdminOverview.tsx")).AdminOverview }));
