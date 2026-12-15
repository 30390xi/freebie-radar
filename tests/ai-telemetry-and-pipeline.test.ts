import assert from "node:assert/strict";
import { before, test } from "node:test";
import { Hono } from "hono";
import { tsImport } from "tsx/esm/api";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.AI_MODEL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");
const { registerApi } = await import("../src/server/routes.ts");
const telemetry = await import("../src/server/enrich/ai-telemetry.ts");
const aiAdmin = await import("../src/server/ai-admin.ts");
const aiSettings = await import("../src/server/enrich/ai-settings.ts");
const aiDedup = await import("../src/server/enrich/ai-dedup.ts");
const sourcesLib = await import("../src/web/src/lib/sources.ts");
const i18nLib = await import("../src/web/src/lib/i18n.ts");

const app = new Hono();

before(() => {
  db.migrate();
  ensureSources();
  registerApi(app);
});

function withWindowStub<T>(fn: () => T): T {
  const hadWindow = "window" in globalThis;
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const hadLocalStorage = "localStorage" in globalThis;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  (globalThis as Record<string, unknown>).localStorage = storage;
  (globalThis as Record<string, unknown>).window = {
    localStorage: storage,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { href: "http://localhost/", search: "", hash: "", reload: () => {} },
    history: { replaceState: () => {} },
  };
  try {
    return fn();
  } finally {
    if (hadWindow) (globalThis as Record<string, unknown>).window = prevWindow;
    else delete (globalThis as Record<string, unknown>).window;
    if (hadLocalStorage) (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    else delete (globalThis as Record<string, unknown>).localStorage;
  }
}

test("ai-telemetry：返回 serverNow 与单调 elapsedMs/lastActivityAt，切断跨主机时钟混算", () => {
  const beforeMs = Date.now();
  const jobId = telemetry.startAiJob({
    stage: "sync",
    label: "linuxdo-welfare · 推送前同步审核",
    sourceId: "linuxdo-welfare",
    model: "LFM3-1.7B",
    total: 1,
    totalBatches: 1,
  });
  try {
    const snap = telemetry.getAiTelemetry();
    assert.equal(typeof snap.serverNow, "string");
    assert.ok(Date.parse(snap.serverNow) >= beforeMs);
    const active = snap.active.find((j) => j.id === jobId);
    assert.ok(active);
    assert.equal(typeof active.elapsedMs, "number");
    assert.ok(active.elapsedMs >= 0 && active.elapsedMs < 5000);
    assert.equal(typeof active.lastActivityAt, "string");
  } finally {
    telemetry.finishAiJob(jobId);
  }
});

test("ai-telemetry：空转超时僵尸 active job 自动收割进 history", () => {
  const jobId = telemetry.startAiJob({
    stage: "backfill",
    label: "历史库补审（未审补审）",
    model: "LFM3-1.7B",
    total: 500,
    totalBatches: 125,
  });
  const futureNowMs = Date.now() + 15 * 60_000;
  const snap = telemetry.getAiTelemetry(futureNowMs);
  assert.equal(snap.active.some((j) => j.id === jobId), false);
  const reaped = snap.history.find((h) => h.id === jobId);
  assert.ok(reaped);
  assert.ok(reaped.error && reaped.error.length > 0);
});

test("AiPanel：前端耗时与相对时间按服务端时钟校准，断线时冻结计时且阶段标签动态跟随语系", async () => {
  const aiPanelMod = (await tsImport("../src/web/src/components/AiPanel.tsx", import.meta.url)) as {
    computeJobElapsedMs: (
      job: { startedAt: string; elapsedMs?: number },
      syncedClientMs: number,
      nowClientMs: number,
      frozen?: boolean,
    ) => number;
    computeCalibratedNowMs: (
      serverNowIso: string | undefined,
      syncedClientMs: number,
      nowClientMs: number,
    ) => number;
    AiPanel: React.ComponentType<Record<string, unknown>>;
  };

  const serverT0 = Date.parse("2026-12-15T01:00:00.000Z");
  const clientSyncedAt = serverT0 + 4_200_000;
  const client2sLater = clientSyncedAt + 2_000;

  assert.equal(
    aiPanelMod.computeJobElapsedMs({ startedAt: "2026-12-15T00:59:55.000Z", elapsedMs: 5_000 }, clientSyncedAt, client2sLater, false),
    7_000,
  );
  assert.equal(
    aiPanelMod.computeJobElapsedMs({ startedAt: "2026-12-15T00:59:55.000Z", elapsedMs: 5_000 }, clientSyncedAt, clientSyncedAt + 4_000_000, true),
    5_000,
  );

  const calibratedNow = aiPanelMod.computeCalibratedNowMs(new Date(serverT0).toISOString(), clientSyncedAt, client2sLater);
  i18nLib.setLang("zh");
  assert.equal(sourcesLib.timeAgo(new Date(serverT0 - 8_000).toISOString(), calibratedNow), "刚刚");

  const props = {
    data: {
      settings: { ...aiSettings.publicAiSettings(), enabled: true, ready: true, baseUrl: "https://api.example.com/v1", model: "demo-model" },
      stats: {
        kept: 1, rejected: 0, pending: 0, byCategory: [], recent: [],
        telemetry: {
          serverNow: new Date().toISOString(),
          active: [{ id: "job-lang-1", stage: "sync", label: "推送前同步审核", model: "demo-model", total: 1, done: 0, kept: 0, rejected: 0, failed: 0, totalBatches: 1, completedBatches: 0, startedAt: new Date().toISOString(), elapsedMs: 1200, recentEvents: [] }],
          history: [],
        },
      },
    },
    sources: [],
    reload: () => {},
  };
  const enHtml = withWindowStub(() => {
    i18nLib.setLang("en");
    const html = renderToStaticMarkup(React.createElement(aiPanelMod.AiPanel, props));
    i18nLib.setLang("zh");
    return html;
  });
  assert.equal(enHtml.includes("推送前同步"), false);
});

test("backfillAi：Single-Flight 互斥保护拒绝并发重入并由 /api/ai/backfill 返回 409", async () => {
  const stamp = new Date().toISOString();
  db.run("DELETE FROM items");
  db.run("DELETE FROM block_rules");
  db.run(
    `INSERT INTO items(source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, summary, first_seen_at, last_seen_at, published_at)
     VALUES('v2ex-free', 'b1-lock-1', 'https://example.com/b1-lock-1', 'example.com/b1-lock-1', '免费领 VPS 试用', 'b1-lock-key-1', 'vps', 'freebie', 60, 1, 'free', 'active', '摘要', ?, ?, ?)`,
    stamp, stamp, stamp,
  );
  aiSettings.saveAiSettings({ enabled: true, baseUrl: "http://127.0.0.1:9/v1", model: "slow-model", timeoutSec: 5 });

  let fetchCalls = 0;
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    if (fetchCalls > 1) releaseFirst();
    await gate;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify([{ index: 0, keep: true, kind: "freebie", category: "vps", obtain: "free", quality: 4, reason: "测试通过" }]) } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const first = aiAdmin.backfillAi(10, "pending");
    await new Promise((r) => setTimeout(r, 20));
    const secondRes = await app.request("/api/ai/backfill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ limit: 10, mode: "pending" }),
    });
    assert.equal(secondRes.status, 409);
    const secondBody = (await secondRes.json()) as { alreadyRunning?: boolean };
    assert.equal(secondBody.alreadyRunning, true);
    assert.equal(fetchCalls, 1);

    releaseFirst();
    const firstOut = await first;
    assert.equal(firstOut.reviewed, 1);
  } finally {
    releaseFirst();
    globalThis.fetch = origFetch;
    aiSettings.saveAiSettings({ enabled: false, baseUrl: "", model: "" });
  }
});

test("ai-dedup：遇到非 JSON 数组响应时计入降级统计，不静默吞掉", async () => {
  const beforeCount = aiDedup.aiDedupDegradation().count;
  const settings = { ...aiSettings.DEFAULT_AI_SETTINGS, enabled: true, baseUrl: "https://example.invalid/v1", model: "test-model", aiDedupEnabled: true };
  const badFetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: "抱歉，我现在无法处理这个请求" } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as unknown as typeof fetch;

  const matches = await aiDedup.findSemanticDuplicatesWithAi(
    [{ id: 2, title: "B站送7天大会员" }],
    [{ id: 1, title: "哔哩哔哩送大会员" }],
    settings,
    badFetch,
  );
  assert.equal(matches.size, 0);
  const after = aiDedup.aiDedupDegradation();
  assert.ok(after.count > beforeCount);
  assert.ok(after.lastReason);
});
