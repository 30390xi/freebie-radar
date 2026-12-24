import { Flame, Radar } from "lucide-react";
import { SearchPage } from "./SearchPage.tsx";
import { AiPanel, BotAccessPanel, ChannelsPanel, DigestPanel, HotPanel, MePanel, OpsPanel, PushPanel, RulesPanel, SiteAdminPanel } from "./lazyPanels.ts";
import { adminAuthHeaders } from "../lib/auth.ts";
import { t } from "../lib/i18n.ts";
import { isHighlightTab } from "../lib/navigation.ts";
import { formatInterval } from "../lib/sources.ts";
import { DEFAULT_FEED_STATE } from "../lib/feedQuery.ts";
import { sourceName } from "../lib/sourceNames.ts";
import type { Item, PushPreview, PushSettings } from "../types.ts";
import type { FeedController } from "../hooks/useFeedController.ts";

/** 资源流之外的面板挂载：外部检索、热点·精选、个人中心、管理台各面板。 */
export function PanelHost({ controller }: { controller: FeedController }) {
  const { tab, meSection, handleMeSection, channels, defaultChannels, channelsVersion, channelsConfigError, channelsStatus, detail, setDetail, setQuickBlock, adminReady, reloadChannels, boot, bootData, me, presets, isPublicSite, guestHidden, setAuthOpen, setAuthHash, personalSuspended, canLike, search, source, categories, sort, preset, searchSeed, notify, copyCode, resolveChannelKey, stats, items, effectiveScope, rulesBase, pushBase, canConfigure, configScopeKey, subs, sources, runs, blockRules, digests, hotHours, setHotHours, hotScope, setHotScope, hot, push, ai, pushLogs, configurationError, configurationLoading, pushPreview, setPushPreview, pickedDate, setPickedDate, digestDetail, blockedPreview, setBlockedPreview, setDetailNonce, overlayEpoch, detailPersonalSuffix, patch, addRule, addSubscription, removeSubscription, refreshAll, handleTab, handleChannelsSaved, query } = controller;
  return (
    <>
          {tab === "search" && (
            <SearchPage
              key={`${searchSeed.q}|${searchSeed.sources.join(",")}`}
              initialQuery={searchSeed.q}
              initialSources={searchSeed.sources}
              onBackToFeed={() => handleTab("feed")}
              onOpenOps={adminReady ? () => handleTab("ops") : undefined}
            />
          )}
          {isHighlightTab(tab) && (
            <div className="highlights-panel mx-auto max-w-[1160px] space-y-4">
              <div className="subnav-tabs no-scrollbar" role="tablist" aria-label={t("热点与精选切换")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "hot"}
                  onClick={() => handleTab("hot")}
                >
                  <Flame size={14} className={tab === "hot" ? "text-accent" : "text-ink-400"} aria-hidden="true" />
                  <span>{t("今日热点")}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "digest"}
                  onClick={() => handleTab("digest")}
                >
                  <Radar size={14} className={tab === "digest" ? "text-accent" : "text-ink-400"} aria-hidden="true" />
                  <span>{t("每日精选")}</span>
                </button>
              </div>
            </div>
          )}
          {tab === "hot" && (
            <HotPanel
              report={hot.data}
              loading={hot.loading}
              error={hot.error}
              hours={hotHours}
              scope={hotScope}
              onHours={setHotHours}
              onScope={setHotScope}
              onReload={hot.reload}
              onSearchWord={(w) => handleTab("feed", { ...DEFAULT_FEED_STATE, search: w, preset: resolveChannelKey(hotScope === "news" ? "news" : hotScope === "info" ? "info" : hotScope === "deals" ? "verified" : "all") })}
              onJumpCategory={(cat) => {
                const targetPreset =
                  hotScope === "news" || cat === "news"
                    ? "news"
                    : hotScope === "info" || cat === "stock" || cat === "tech" || cat === "finance"
                      ? "info"
                      : "all";
                handleTab("feed", { ...DEFAULT_FEED_STATE, preset: resolveChannelKey(targetPreset), categories: [cat] });
              }}
              onOpenItem={async (id) => {
                const epoch = overlayEpoch.current;
                const found = items.data?.items?.find((it) => it.id === id);
                if (found) {
                  setDetail(found);
                  return;
                }
                try {
                  const res = await fetch(`/api/items/${id}${detailPersonalSuffix}`, adminReady ? { headers: adminAuthHeaders() } : undefined);
                  if (res.ok) {
                    const item = (await res.json()) as Item;
                    if (epoch !== overlayEpoch.current) return;
                    setDetail(item);
                    return;
                  }
                } catch {
                  /* 回退到资源流 */
                }
                if (epoch === overlayEpoch.current) handleTab("feed");
              }}
              sourceName={sourceName}
            />
          )}

          {tab === "digest" && (
            <DigestPanel
              digests={digests.data?.digests ?? []}
              detail={digestDetail}
              pickedDate={pickedDate}
              onPickDate={setPickedDate}
              canAdmin={adminReady}
              canLike={canLike}
              onBackToFeed={() => handleTab("feed")}
              onRunDaily={async () => {
                notify(t("正在生成今日精选…"));
                const res = await fetch("/api/digests/run", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { date?: string; count?: number; error?: string };
                if (!res.ok) notify(data.error ?? t("生成失败"));
                else notify(t("已生成 {n} 条精选", { n: data.count ?? 0 }));
                digests.reload();
                setPickedDate(res.ok && data.date ? data.date : null);
                digestDetail.reload();
              }}
              sourceName={sourceName}
              onPatch={patch}
              onOpen={setDetail}
              onQuickBlock={setQuickBlock}
              onCopyCode={copyCode}
              onRunWeekly={async () => {
                notify(t("正在汇总本周精选…"));
                const res = await fetch("/api/digests/weekly", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { date?: string; count?: number; error?: string; pushed?: boolean };
                if (!res.ok) notify(data.error ?? t("生成失败"));
                else notify(t("周报已生成 {n} 条{suffix}", { n: data.count ?? 0, suffix: data.pushed ? t("，已发 Telegram") : "" }));
                digests.reload();
                setPickedDate(res.ok && data.date ? data.date : null);
                digestDetail.reload();
              }}
            />
          )}

          {adminReady && canConfigure && !configurationLoading && !configurationError && tab === "rules" && (
            <RulesPanel
              key={configScopeKey}
              allowRegex={effectiveScope === "site" && adminReady}
              subscriptions={subs.data?.subscriptions ?? []}
              rules={blockRules.data?.rules ?? []}
              presets={blockRules.data?.presets ?? []}
              totalBlocked={blockRules.data?.totalBlocked ?? 0}
              sources={sources.data?.sources ?? []}
              blockedPreview={blockedPreview}
              sourceName={sourceName}
              onAddSub={addSubscription}
              onRemoveSub={removeSubscription}
              onJumpToSubscribed={(kw) => handleTab("feed", { ...DEFAULT_FEED_STATE, preset: "all", search: kw })}
              onAddRule={addRule}
              onImportPresets={async () => {
                const res = await fetch(rulesBase + "/block-rules", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ presets: true }),
                });
                if (!res.ok) { notify(t("导入屏蔽词失败")); return; }
                blockRules.reload();
                items.reload();
                stats.reload();
                notify(t("已导入常见噪音屏蔽词"));
              }}
              onToggleRule={async (id, enabled) => {
                const res = await fetch(rulesBase + "/block-rules/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ enabled }),
                });
                if (!res.ok) {
                  const msg = t("修改规则失败");
                  notify(msg);
                  throw new Error(msg);
                }
                blockRules.reload();
                items.reload();
                setBlockedPreview(null);
              }}
              onDeleteRule={async (id) => {
                const res = await fetch(rulesBase + "/block-rules/" + id, { method: "DELETE" });
                if (!res.ok) {
                  const msg = t("删除规则失败");
                  notify(msg);
                  throw new Error(msg);
                }
                blockRules.reload();
                items.reload();
                stats.reload();
                setBlockedPreview(null);
                notify(t("规则已删除，相关条目已恢复显示"));
              }}
              onLoadBlockedPreview={async () => {
                const res = await fetch("/api/items?includeBlocked=1&limit=80&sort=newest");
                const data = (await res.json()) as { items: Item[] };
                setBlockedPreview(data.items);
              }}
            />
          )}

          {adminReady && pushBase && !configurationLoading && !configurationError && tab === "push" && (
            <PushPanel
              key={configScopeKey}
              payload={push.data}
              preview={pushPreview}
              logs={pushLogs.data?.logs ?? []}
              sources={sources.data?.sources ?? []}
              channels={channels}
              onSave={async (p: Partial<PushSettings>) => {
                const res = await fetch(pushBase ?? "/api/push", {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(p),
                });
                if (!res.ok) {
                  const error = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? t("保存失败");
                  notify(error);
                  throw new Error(error);
                }
                push.reload();
                setPushPreview(null);
                notify(t("推送规则已保存"));
              }}
              onPreview={async () => {
                const res = await fetch((pushBase ?? "/api/push") + "/preview?limit=6");
                if (!res.ok) { notify(t("试算失败，请稍后重试")); return; }
                setPushPreview((await res.json()) as PushPreview);
              }}
              onFlush={async () => {
                const res = await fetch((pushBase ?? "/api/push") + "/flush", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { sent?: number; queued?: number; error?: string };
                if (!res.ok) { notify(data.error ?? t("发送失败")); return; }
                notify(t("已发送 {sent} 条，队列剩 {queued} 条", { sent: data.sent ?? 0, queued: data.queued ?? 0 }));
                push.reload();
                pushLogs.reload();
                setPushPreview(null);
              }}
              onTest={async () => {
                const res = await fetch((pushBase ?? "/api/push") + "/test", { method: "POST" });
                const data = await res.json().catch(() => ({})) as { error?: string };
                notify(res.ok ? t("测试消息已发送到当前渠道") : data.error ?? t("推送未启用或缺少凭据"));
                pushLogs.reload();
              }}
            />
          )}

          {adminReady && tab === "ai" && (
            <AiPanel
              data={ai.data}
              sources={sources.data?.sources ?? []}
              reload={ai.reload}
              onNotify={notify}
              sourceName={sourceName}
              onOpenItem={async (id) => {
                const epoch = overlayEpoch.current;
                const found = items.data?.items?.find((it) => it.id === id);
                if (found) {
                  setDetail(found);
                  return;
                }
                try {
                  const res = await fetch(`/api/items/${id}${detailPersonalSuffix}`, adminReady ? { headers: adminAuthHeaders() } : undefined);
                  if (res.ok) {
                    const item = (await res.json()) as Item;
                    if (epoch !== overlayEpoch.current) return;
                    setDetail(item);
                  }
                } catch {
                  /* ignore */
                }
              }}
            />
          )}

          {tab === "me" && bootData && (
            <MePanel
              section={meSection}
              onSectionChange={handleMeSection}
              boot={bootData}
              currentQuery={query}
              channels={channels}
              sources={sources.data?.sources ?? []}
              personalSuspended={personalSuspended}
              onNotify={notify}
              onLogin={() => { setAuthHash(null); setAuthOpen(true); }}
              onOpenFeed={() => handleTab("feed")}
              onOpenSiteSettings={!isPublicSite ? () => handleTab("admin") : undefined}
              onOpenItem={() => setDetailNonce((n) => n + 1)}
              onFeedChanged={() => { items.reload(); stats.reload(); }}
            />
          )}
          {adminReady && tab === "site" && (
            <SiteAdminPanel
              siteMode={bootData?.siteMode ?? "selfhost"}
              onPublicConfigChange={boot.reload}
              channelsSlot={
                <ChannelsPanel
                  channels={channels}
                  defaults={defaultChannels}
                  guestHidden={guestHidden}
                  status={channelsStatus}
                  version={channelsVersion}
                  configError={channelsConfigError}
                  onReload={reloadChannels}
                  onSaved={handleChannelsSaved}
                  onNotify={notify}
                />
              }
            />
          )}
          {adminReady && tab === "bot" && <BotAccessPanel mode="admin" isPublicSite={isPublicSite} />}
          {adminReady && tab === "ops" && (
            <OpsPanel
              onClassificationChanged={() => { refreshAll(); hot.reload(); digestDetail.reload(); }}
              sources={sources.data?.sources ?? []}
              runs={runs.data?.runs ?? []}
              sourceName={sourceName}
              onCollectSource={async (id) => {
                const isCookieSite = id === "zhihu-search" || id === "xhs-search" || id === "xiaoheihe-search";
                notify(isCookieSite ? t("正在通过 VPS Cookie 采集（约 15-40 秒）…") : t("正在采集…"));
                const res = await fetch(`/api/sources/${id}/collect`, { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as {
                  ok?: boolean;
                  error?: string;
                  summary?: { inserted: number; fetched: number; status: string };
                };
                if (!res.ok || data.ok === false || data.summary?.status === "failed") {
                  notify(data.error ?? t("采集失败"));
                } else {
                  notify(t("完成：抓取 {fetched}，新增 {inserted}", { fetched: data.summary?.fetched ?? 0, inserted: data.summary?.inserted ?? 0 }));
                }
                refreshAll();
              }}
              onToggleSource={async (id, enabled) => {
                await fetch("/api/sources/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ enabled }),
                });
                sources.reload();
                notify(enabled ? t("已启用该源") : t("已禁用该源"));
              }}
              onChangeInterval={async (id, sec) => {
                await fetch("/api/sources/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ interval_sec: sec }),
                });
                sources.reload();
                notify(t("采集周期已改为 {interval}", { interval: formatInterval(sec) }));
              }}
              onAddRss={async (name, url, intervalSec, kindHint, categoryHint, fixedCategory) => {
                notify(t("正在添加并试采…"));
                const res = await fetch("/api/sources", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ name, url, intervalSec, kindHint, categoryHint, fixedCategory }),
                });
                const data = (await res.json().catch(() => ({}))) as {
                  error?: string;
                  summary?: { fetched: number; inserted: number; status: string; error?: string };
                };
                if (!res.ok) notify(data.error ?? t("添加失败"));
                else if (data.summary?.status === "failed") notify(t("已添加，但首次采集失败：{error}", { error: data.summary.error ?? "" }));
                else notify(t("已添加，抓取 {fetched} 条，新增 {inserted}", { fetched: data.summary?.fetched ?? 0, inserted: data.summary?.inserted ?? 0 }));
                refreshAll();
              }}
              onUpdateSource={async (id, patch) => {
                const res = await fetch("/api/sources/" + id, {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify(patch),
                });
                const data = (await res.json().catch(() => ({}))) as { error?: string; reclassified?: number };
                if (!res.ok) {
                  notify(data.error ?? t("保存失败"));
                  return false;
                }
                // Commit the acknowledged config locally before closing/reopening the editor.
                // A background refresh must not make immediate re-edit show the previous values.
                sources.update((current) => current ? { ...current, sources: current.sources.map((source) => source.id === id ? { ...source, ...patch } : source) } : current);
                refreshAll();
                hot.reload();
                digestDetail.reload();
                notify(data.reclassified ? t("配置已更新，{n} 条历史资源已重新归类", { n: data.reclassified }) : t("数据源配置已更新"));
                return true;
              }}
              onDeleteSource={async (id) => {
                const res = await fetch("/api/sources/" + id, { method: "DELETE" });
                const data = (await res.json().catch(() => ({}))) as { error?: string };
                if (!res.ok) {
                  notify(data.error ?? t("删除失败"));
                  return false;
                }
                refreshAll();
                notify(t("已删除自定义数据源"));
                return true;
              }}
              onNotify={notify}
            />
          )}
    </>
  );
}
