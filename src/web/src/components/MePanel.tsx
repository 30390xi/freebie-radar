import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Bell,
  Bot,
  Globe2,
  KeyRound,
  Monitor,
  Moon,
  Palette as PaletteIcon,
  Rss,
  ShieldBan,
  Sparkles,
  Sun,
  Zap,
} from "lucide-react";
import { AccountPanel } from "./AccountPanel.tsx";
import { BotAccessPanel } from "./BotAccessPanel.tsx";
import { PageHeading } from "./PageHeading.tsx";
import { PreferencesPanel } from "./PreferencesPanel.tsx";
import { PushPanel } from "./PushPanel.tsx";
import { RssLinksContent } from "./RssModal.tsx";
import { RulesPanel } from "./RulesPanel.tsx";
import { UserPushPanel } from "./UserPushPanel.tsx";
import { personalPreferencePaths } from "../lib/feedQuery.ts";
import { getLang, LANGS, setLang, t } from "../lib/i18n.ts";
import type { MeSection } from "../lib/navigation.ts";
import type { Bootstrap } from "../lib/session.ts";
import { sourceName } from "../lib/sourceNames.ts";
import type { ChannelConfig } from "../lib/sources.ts";
import {
  getCurrentPalette,
  getCurrentThemeMode,
  setPalette,
  setThemeMode,
  subscribePalette,
  subscribeTheme,
  type ThemeMode,
} from "../lib/theme.ts";
import type {
  BlockPreset,
  BlockRule,
  Item,
  PushLogItem,
  PushPayload,
  PushPreview,
  PushSettings,
  Source,
  Subscription,
} from "../types.ts";

const SECTION_TABS: { key: MeSection; label: string; icon: typeof KeyRound }[] = [
  { key: "account", label: t("账号与密码"), icon: KeyRound },
  { key: "rules", label: t("订阅与屏蔽"), icon: ShieldBan },
  { key: "push", label: t("推送规则"), icon: Zap },
  { key: "bot", label: t("Bot 接入"), icon: Bot },
  { key: "rss", label: t("个人 RSS"), icon: Rss },
  { key: "appearance", label: t("外观设置"), icon: PaletteIcon },
];

const THEME_MODES: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
  { mode: "light", label: t("浅色"), icon: Sun },
  { mode: "dark", label: t("深色"), icon: Moon },
  { mode: "system", label: t("跟随系统"), icon: Monitor },
];

/** 个人中心：统一收拢账号与密码、订阅与屏蔽、推送规则、Bot 接入、个人 RSS 与外观设置 6 个子页签。 */
export function MePanel({
  section,
  onSectionChange,
  boot,
  currentQuery,
  channels,
  sources,
  personalSuspended,
  onNotify,
  onLogin,
  onOpenFeed,
  onOpenSiteSettings,
  onOpenItem,
  onFeedChanged,
}: {
  section: MeSection;
  onSectionChange: (next: MeSection) => void;
  boot: Bootstrap;
  currentQuery: string;
  channels: ChannelConfig[];
  sources: Source[];
  personalSuspended: boolean;
  onNotify: (msg: string) => void;
  onLogin: () => void;
  onOpenFeed: () => void;
  onOpenSiteSettings?: () => void;
  onOpenItem?: () => void;
  onFeedChanged: () => void;
}) {
  const me = boot.user;
  const isPublicSite = boot.siteMode === "public";
  const themeMode = useSyncExternalStore(subscribeTheme, getCurrentThemeMode, getCurrentThemeMode);
  const palette = useSyncExternalStore(subscribePalette, getCurrentPalette, getCurrentPalette);
  const currentLang = getLang();
  const experimentalOn = palette === "liquid-glass";

  // 个人订阅与屏蔽规则状态（仅切到 rules 页签且已登录时加载）
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [rules, setRules] = useState<BlockRule[]>([]);
  const [presets, setPresets] = useState<BlockPreset[]>([]);
  const [totalBlocked, setTotalBlocked] = useState(0);
  const [blockedPreview, setBlockedPreview] = useState<Item[] | null>(null);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);

  // 个人推送页签内部切换：渠道与节奏（UserPushPanel） vs 分类/价格/路由规则（PushPanel）
  const [pushView, setPushView] = useState<"channel" | "rules">("channel");
  const [pushData, setPushData] = useState<PushPayload | null>(null);
  const [pushLogs, setPushLogs] = useState<PushLogItem[]>([]);
  const [pushPreview, setPushPreview] = useState<PushPreview | null>(null);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  const loadPersonalRules = useCallback(async () => {
    if (!me) return;
    setRulesLoading(true);
    setRulesError(null);
    try {
      const [subRes, ruleRes] = await Promise.all([
        fetch("/api/me/subscriptions"),
        fetch("/api/me/block-rules"),
      ]);
      if (!subRes.ok || !ruleRes.ok) {
        const body = (await (subRes.ok ? ruleRes : subRes).json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? t("配置加载失败："));
      }
      const subJson = (await subRes.json()) as { subscriptions: Subscription[] };
      const ruleJson = (await ruleRes.json()) as { rules: BlockRule[]; totalBlocked: number; presets: BlockPreset[] };
      setSubs(subJson.subscriptions ?? []);
      setRules(ruleJson.rules ?? []);
      setTotalBlocked(ruleJson.totalBlocked ?? 0);
      setPresets(ruleJson.presets ?? []);
    } catch (e: unknown) {
      setRulesError(e instanceof Error ? e.message : t("无法连接服务端"));
    } finally {
      setRulesLoading(false);
    }
  }, [me]);

  const loadPersonalPushRules = useCallback(async () => {
    if (!me) return;
    setPushLoading(true);
    setPushError(null);
    try {
      const [pRes, lRes] = await Promise.all([
        fetch("/api/me/push"),
        fetch("/api/me/push/log?limit=30"),
      ]);
      if (!pRes.ok) {
        const body = (await pRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? t("配置加载失败："));
      }
      setPushData((await pRes.json()) as PushPayload);
      if (lRes.ok) {
        const logsJson = (await lRes.json()) as { logs?: PushLogItem[] };
        setPushLogs(logsJson.logs ?? []);
      }
    } catch (e: unknown) {
      setPushError(e instanceof Error ? e.message : t("无法连接服务端"));
    } finally {
      setPushLoading(false);
    }
  }, [me]);

  useEffect(() => {
    if (section === "rules" && me) void loadPersonalRules();
  }, [section, me, loadPersonalRules]);

  useEffect(() => {
    if (section === "push" && pushView === "rules" && me) void loadPersonalPushRules();
  }, [section, pushView, me, loadPersonalPushRules]);

  const renderLoginEmptyState = () => (
    <div className="panel me-panel space-y-3 p-6">
      <h3 className="text-[17px] font-semibold text-ink-950">
        {isPublicSite ? t("登录后管理个人中心") : t("当前为自建站单人模式")}
      </h3>
      <p className="max-w-lg text-[13px] leading-relaxed text-ink-500">
        {isPublicSite
          ? t("未登录时，收藏和屏蔽保存在当前浏览器中。登录后可同步订阅词、推送规则与个人 Bot。")
          : t("站点级订阅屏蔽、推送规则与 Bot 接入请在侧栏底部的「设置」中配置；外观与公开 RSS 可直接在当前页面切换。")}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        {isPublicSite && boot.loginEnabled && (
          <button
            type="button"
            onClick={onLogin}
            className="inline-flex min-h-[44px] items-center rounded-lg bg-solid px-4 py-2 text-[13px] font-medium text-on-solid hover:bg-solid-hover sm:min-h-0"
          >
            {t("登录")}
          </button>
        )}
        {!isPublicSite && onOpenSiteSettings && (
          <button
            type="button"
            onClick={onOpenSiteSettings}
            className="inline-flex min-h-[44px] items-center rounded-lg bg-solid px-4 py-2 text-[13px] font-medium text-on-solid hover:bg-solid-hover sm:min-h-0"
          >
            {t("前往站点设置")}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenFeed}
          className="inline-flex min-h-[44px] items-center rounded-lg border border-ink-200 bg-surface px-4 py-2 text-[13px] font-medium text-ink-700 hover:bg-ink-100 sm:min-h-0"
        >
          {t("回到资源流")}
        </button>
      </div>
    </div>
  );

  const subnavRef = useRef<HTMLElement | null>(null);
  const [subnavScroll, setSubnavScroll] = useState({ left: false, right: false });
  const syncSubnavScroll = useCallback(() => {
    const el = subnavRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setSubnavScroll((cur) => (cur.left === left && cur.right === right ? cur : { left, right }));
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(syncSubnavScroll);
    window.addEventListener("resize", syncSubnavScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", syncSubnavScroll);
    };
  }, [section, me, syncSubnavScroll]);
  return (
    <div className="me-panel mx-auto max-w-[1040px] space-y-5">
      <PageHeading
        eyebrow={me ? `@${me.username}` : undefined}
        title={t("个人中心")}
        description={
          me
            ? t("管理你的账号密码、订阅屏蔽、推送规则、Bot 接入、个人 RSS 与界面外观。")
            : t("查看外观设置与公开 RSS；登录账号后可配置个人订阅、推送与 Bot。")
        }
      />

      <div className="subnav-scroll-wrap relative min-w-0">
        <nav
          ref={subnavRef}
          onScroll={syncSubnavScroll}
          className="subnav-tabs no-scrollbar pr-6"
          role="tablist"
          aria-label={t("个人中心导航")}
        >
          {SECTION_TABS.map((item) => {
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSectionChange(item.key)}
              >
                <item.icon size={14} className={active ? "text-accent" : "text-ink-400"} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        {subnavScroll.left && <span className="pointer-events-none absolute top-0 bottom-px left-0 w-6 bg-gradient-to-r from-surface to-transparent" aria-hidden="true" />}
        {subnavScroll.right && <span className="pointer-events-none absolute top-0 right-0 bottom-px w-8 bg-gradient-to-l from-surface to-transparent" aria-hidden="true" />}
      </div>

      {personalSuspended && me && (
        <div role="status" className="rounded-lg border border-code-border bg-code-subtle px-4 py-2.5 text-[12px] text-code">
          {t("站点当前处于维护模式，个人订阅、偏好画像与 Bot 功能暂不可修改。")}
        </div>
      )}

      {section === "account" && (
        !me ? (
          renderLoginEmptyState()
        ) : (
          <div className="space-y-4">
            <AccountPanel boot={boot} />
            {!personalSuspended && (
              <PreferencesPanel
                key={`prefs-${me.id}`}
                endpoint={personalPreferencePaths(true).preferences}
                onSaved={() => {
                  onFeedChanged();
                  onOpenItem?.();
                }}
              />
            )}
          </div>
        )
      )}

      {section === "rules" && (
        !me ? (
          renderLoginEmptyState()
        ) : rulesLoading ? (
          <div role="status" className="space-y-3 py-4">
            <div className="h-24 rounded-lg bg-surface-muted" />
            <div className="h-32 rounded-lg bg-surface-muted" />
          </div>
        ) : rulesError ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-alert-subtle p-4 text-[13px] text-alert">
            <span>{rulesError}</span>
            <button type="button" className="font-medium underline" onClick={() => void loadPersonalRules()}>
              {t("重新加载")}
            </button>
          </div>
        ) : (
          <RulesPanel
            allowRegex={false}
            subscriptions={subs}
            rules={rules}
            presets={presets}
            totalBlocked={totalBlocked}
            sources={sources}
            blockedPreview={blockedPreview}
            sourceName={sourceName}
            onJumpToSubscribed={() => onOpenFeed()}
            onAddSub={async (kw) => {
              const res = await fetch("/api/me/subscriptions", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ keyword: kw }),
              });
              if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                const msg = body.error ?? t("订阅失败");
                onNotify(msg);
                throw new Error(msg);
              }
              onNotify(t("已订阅「{kw}」", { kw }));
              await loadPersonalRules();
              onFeedChanged();
            }}
            onRemoveSub={async (id) => {
              const res = await fetch("/api/me/subscriptions/" + id, { method: "DELETE" });
              if (!res.ok) {
                onNotify(t("删除关注词失败"));
                return;
              }
              await loadPersonalRules();
              onFeedChanged();
            }}
            onAddRule={async (pattern, mode, scope) => {
              const res = await fetch("/api/me/block-rules", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ pattern, mode, scope }),
              });
              if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                const msg = body.error ?? t("添加失败");
                onNotify(msg);
                throw new Error(msg);
              }
              onNotify(t("已屏蔽「{pattern}」", { pattern }));
              setBlockedPreview(null);
              await loadPersonalRules();
              onFeedChanged();
            }}
            onImportPresets={async () => {
              const res = await fetch("/api/me/block-rules", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ presets: true }),
              });
              if (!res.ok) {
                onNotify(t("导入屏蔽词失败"));
                return;
              }
              onNotify(t("已导入常见噪音屏蔽词"));
              await loadPersonalRules();
              onFeedChanged();
            }}
            onToggleRule={async (id, enabled) => {
              const res = await fetch("/api/me/block-rules/" + id, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ enabled }),
              });
              if (!res.ok) {
                const msg = t("修改规则失败");
                onNotify(msg);
                throw new Error(msg);
              }
              setBlockedPreview(null);
              await loadPersonalRules();
              onFeedChanged();
            }}
            onDeleteRule={async (id) => {
              const res = await fetch("/api/me/block-rules/" + id, { method: "DELETE" });
              if (!res.ok) {
                const msg = t("删除规则失败");
                onNotify(msg);
                throw new Error(msg);
              }
              setBlockedPreview(null);
              onNotify(t("规则已删除，相关条目已恢复显示"));
              await loadPersonalRules();
              onFeedChanged();
            }}
            onLoadBlockedPreview={async () => {
              const res = await fetch("/api/items?includeBlocked=1&limit=80&sort=newest");
              const data = (await res.json()) as { items: Item[] };
              setBlockedPreview(data.items);
            }}
          />
        )
      )}

      {section === "push" && (
        !me ? (
          renderLoginEmptyState()
        ) : (
          <div className="space-y-4">
            <div className="inline-flex rounded-lg border border-ink-200 bg-canvas p-1">
              <button
                type="button"
                aria-pressed={pushView === "channel"}
                onClick={() => setPushView("channel")}
                className={
                  "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors " +
                  (pushView === "channel" ? "bg-surface font-semibold text-accent" : "text-ink-600 hover:text-ink-950")
                }
              >
                <span className="inline-flex items-center gap-1.5"><Bell size={12} /> {t("推送渠道与节奏")}</span>
              </button>
              <button
                type="button"
                aria-pressed={pushView === "rules"}
                onClick={() => setPushView("rules")}
                className={
                  "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors " +
                  (pushView === "rules" ? "bg-surface font-semibold text-accent" : "text-ink-600 hover:text-ink-950")
                }
              >
                <span className="inline-flex items-center gap-1.5"><Zap size={12} /> {t("分类、价格与路由规则")}</span>
              </button>
            </div>

            {pushView === "channel" ? (
              <UserPushPanel
                key={me.id}
                boot={boot}
                channels={channels}
                onOpenPushRules={() => setPushView("rules")}
                onOpenRules={() => onSectionChange("rules")}
              />
            ) : pushLoading ? (
              <div role="status" className="h-40 rounded-lg bg-surface-muted" />
            ) : pushError ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-alert-subtle p-4 text-[13px] text-alert">
                <span>{pushError}</span>
                <button type="button" className="font-medium underline" onClick={() => void loadPersonalPushRules()}>
                  {t("重新加载")}
                </button>
              </div>
            ) : (
              <PushPanel
                payload={pushData}
                preview={pushPreview}
                logs={pushLogs}
                sources={sources}
                channels={channels}
                onSave={async (p: Partial<PushSettings>) => {
                  const res = await fetch("/api/me/push", {
                    method: "PATCH",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(p),
                  });
                  if (!res.ok) {
                    const body = (await res.json().catch(() => ({}))) as { error?: string };
                    const err = body.error ?? t("保存失败");
                    onNotify(err);
                    throw new Error(err);
                  }
                  setPushPreview(null);
                  onNotify(t("推送规则已保存"));
                  await loadPersonalPushRules();
                }}
                onPreview={async () => {
                  const res = await fetch("/api/me/push/preview?limit=6");
                  if (!res.ok) {
                    onNotify(t("试算失败，请稍后重试"));
                    return;
                  }
                  setPushPreview((await res.json()) as PushPreview);
                }}
                onFlush={async () => {
                  const res = await fetch("/api/me/push/flush", { method: "POST" });
                  const data = (await res.json().catch(() => ({}))) as { sent?: number; queued?: number; error?: string };
                  if (!res.ok) {
                    onNotify(data.error ?? t("发送失败"));
                    return;
                  }
                  onNotify(t("已发送 {sent} 条，队列剩 {queued} 条", { sent: data.sent ?? 0, queued: data.queued ?? 0 }));
                  setPushPreview(null);
                  await loadPersonalPushRules();
                }}
                onTest={async () => {
                  const res = await fetch("/api/me/push/test", { method: "POST" });
                  const data = (await res.json().catch(() => ({}))) as { error?: string };
                  onNotify(res.ok ? t("测试消息已发送到当前渠道") : data.error ?? t("推送未启用或缺少凭据"));
                  await loadPersonalPushRules();
                }}
              />
            )}
          </div>
        )
      )}

      {section === "bot" && (
        !me ? (
          renderLoginEmptyState()
        ) : personalSuspended ? (
          <div className="panel p-6 text-[13px] text-ink-500">{t("站点维护模式已暂停个人 Bot 接入。")}</div>
        ) : (
          <BotAccessPanel key={`bot-${me.id}`} mode="personal" />
        )
      )}

      {section === "rss" && (
        <section className="panel space-y-3 p-5">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
            <Globe2 size={15} className="text-accent" />
            <span>{t("个人 RSS")}</span>
          </div>
          <p className="text-[12px] leading-relaxed text-ink-500">
            {t("丢进任意阅读器即可，公开源不需要登录；登录账号后可获得同步个人屏蔽词与推送规则的专属链接。")}
          </p>
          <RssLinksContent boot={boot} currentQuery={currentQuery} channels={channels} />
        </section>
      )}

      {section === "appearance" && (
        <div className="space-y-4">
          <section className="panel space-y-3 p-5">
            <div className="text-[14px] font-semibold text-ink-950">{t("明暗模式")}</div>
            <p className="text-[12px] text-ink-500">{t("默认使用经典极简冷灰与柔和曜石深色，静态面板零阴影。")}</p>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("明暗模式")}>
              {THEME_MODES.map((opt) => {
                const active = themeMode === opt.mode;
                return (
                  <button
                    key={opt.mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setThemeMode(opt.mode)}
                    className={
                      "flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-[13px] font-medium transition-colors sm:min-h-0 " +
                      (active
                        ? "border-brand-border bg-brand-subtle text-accent"
                        : "border-ink-200 bg-surface text-ink-700 hover:bg-surface-hover")
                    }
                  >
                    <opt.icon size={14} aria-hidden="true" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="panel space-y-3 p-5">
            <div className="text-[14px] font-semibold text-ink-950">{t("界面语言")}</div>
            <div className="flex flex-wrap gap-2">
              {LANGS.map((item) => {
                const active = currentLang === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setLang(item.key)}
                    className={
                      "min-h-[44px] rounded-lg border px-4 py-2 text-[13px] font-medium transition-colors sm:min-h-0 " +
                      (active
                        ? "border-brand-border bg-brand-subtle text-accent"
                        : "border-ink-200 bg-surface text-ink-700 hover:bg-surface-hover")
                    }
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="panel space-y-3 p-5">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
                  <Sparkles size={15} className="text-accent" aria-hidden="true" />
                  <span>{t("实验视觉")}</span>
                </div>
                <p className="text-[12px] leading-relaxed text-ink-500">
                  {t("启用液态玻璃（WebGL2 Shader 动态流光背景与磨砂质感）。默认关闭以减少动画与 GPU 开销。")}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={experimentalOn}
                aria-label={t("液态玻璃（WebGL2）")}
                onClick={() => setPalette(experimentalOn ? "classic" : "liquid-glass")}
                className={
                  "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors " +
                  (experimentalOn ? "bg-accent-solid" : "bg-ink-300")
                }
              >
                <span
                  className={
                    "inline-block h-4.5 w-4.5 rounded-full bg-knob transition-transform " +
                    (experimentalOn ? "translate-x-5.5" : "translate-x-1")
                  }
                />
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
