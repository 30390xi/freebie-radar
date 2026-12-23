import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import type { Source } from "../src/web/src/types.ts";

const repoRoot = resolve(import.meta.dirname, "..");
const readWeb = (rel: string) => readFileSync(join(repoRoot, "src/web/src", rel), "utf8");

function makeSource(overrides: Partial<Source> = {}): Source {
  return {
    id: "s1",
    name: "Source 1",
    kind: "rss",
    enabled: true,
    interval_sec: 1800,
    config: {},
    last_run_at: null,
    last_status: "ok",
    last_error: null,
    consecutive_fails: 0,
    first_fail_at: null,
    alerted_at: null,
    builtIn: false,
    items: 10,
    latest_item_at: null,
    ...overrides,
  };
}

test("PR-09 AdminOverview：countUnhealthySources 仅统计已启用且失败/降级/连败>=3/已告警的源", async () => {
  const { countUnhealthySources } = (await tsImport("../src/web/src/components/AdminOverview.tsx", import.meta.url)) as typeof import("../src/web/src/components/AdminOverview.tsx");
  const sources: Source[] = [
    makeSource({ id: "ok", enabled: true, last_status: "ok" }),
    makeSource({ id: "disabled-fail", enabled: false, last_status: "failed", consecutive_fails: 5 }),
    makeSource({ id: "fail", enabled: true, last_status: "failed" }),
    makeSource({ id: "degraded", enabled: true, last_status: "degraded" }),
    makeSource({ id: "streak", enabled: true, last_status: "ok", consecutive_fails: 3 }),
    makeSource({ id: "alerted", enabled: true, last_status: "ok", alerted_at: "2026-12-23T00:00:00Z" }),
  ];
  assert.equal(countUnhealthySources(sources), 4);
});

test("PR-09 AdminOverview：4 卡概览复用既有接口且按 selfhost/public 切换第 4 卡", () => {
  const src = readWeb("components/AdminOverview.tsx");
  assert.ok(src.includes('adminFetch("/api/ai")'));
  assert.ok(src.includes('adminFetch("/api/push")'));
  assert.ok(src.includes('adminFetch("/api/admin/overview")'));
  assert.ok(src.includes('adminFetch("/api/items?preset=review&limit=1")'));
  assert.ok(src.includes('onNavigate("ops")'));
  assert.ok(src.includes('onNavigate("ai")'));
  assert.ok(src.includes('onNavigate("push")'));
  assert.ok(src.includes('onNavigate("site")'));
  assert.ok(src.includes('onNavigate("rules")'));
  assert.ok(src.includes("用户与待处理"));
  assert.ok(src.includes("收录与规则摘要"));
});

test("PR-09 大面板 sub-tabs 拆分与高频表单显式草稿保存条接线", () => {
  for (const file of [
    "components/OpsPanel.tsx",
    "components/AiPanel.tsx",
    "components/PushPanel.tsx",
    "components/SiteAdminPanel.tsx",
  ]) {
    const src = readWeb(file);
    assert.ok(src.includes("subnav-tabs"), `${file} 必须复用 .subnav-tabs`);
    assert.ok(src.includes('role="tablist"'), `${file} 必须声明 tablist`);
    assert.ok(src.includes('role="tab"'), `${file} 必须声明 tab`);
  }

  for (const file of [
    "components/AiPanel.tsx",
    "components/PushPanel.tsx",
    "components/ops/OpsRetentionTab.tsx",
    "components/site/SiteAccessTab.tsx",
  ]) {
    const src = readWeb(file);
    assert.ok(src.includes("<DraftSaveBar"), `${file} 必须接入 DraftSaveBar`);
  }

  const siteTab = readWeb("components/site/SiteAccessTab.tsx");
  assert.ok(siteTab.includes("{isPublicSite && ("), "selfhost 下必须隐藏注册模式/TL/名额上限");

  const meSrc = readWeb("components/MePanel.tsx");
  assert.ok(!meSrc.includes("text-[16px]"), "MePanel 字阶应对齐 DESIGN.md 17px，不得残留 text-[16px]");
  assert.ok(meSrc.includes("text-[17px]"), "MePanel 空态标题应使用 text-[17px]");
});

test("PR-09 拆分后的子文件行数受控（<= 500 行）", () => {
  const files = [
    "components/AdminOverview.tsx",
    "components/DraftSaveBar.tsx",
    "components/OpsPanel.tsx",
    "components/AiPanel.tsx",
    "components/PushPanel.tsx",
    "components/SiteAdminPanel.tsx",
    "components/BotAccessPanel.tsx",
    "components/bot/BotAccessShared.tsx",
    "components/ops/OpsShared.tsx",
    "components/ops/OpsSourcesTab.tsx",
    "components/ops/OpsRunsTab.tsx",
    "components/ops/OpsRetentionTab.tsx",
    "components/ops/OpsCookiesExternalTab.tsx",
    "components/ops/SourceEditorDrawer.tsx",
    "components/ai/AiStatusModelTab.tsx",
    "components/ai/AiRulesTab.tsx",
    "components/ai/AiPromptsBackfillTab.tsx",
    "components/ai/AiAdvancedTab.tsx",
    "components/push/PushChannelsTab.tsx",
    "components/push/PushRulesTab.tsx",
    "components/push/PushRoutesSection.tsx",
    "components/push/PushLogsTab.tsx",
    "components/push/PushQuietTab.tsx",
    "components/site/siteTypes.ts",
    "components/site/SiteAccessTab.tsx",
    "components/site/SiteUsersTab.tsx",
    "components/site/SiteInvitesTab.tsx",
    "components/site/SiteAnnouncementsTab.tsx",
  ];
  for (const rel of files) {
    const lineCount = readWeb(rel).split("\n").length;
    assert.ok(lineCount <= 500, `${rel} 行数 ${lineCount} 超过 500 行上限`);
  }
});
