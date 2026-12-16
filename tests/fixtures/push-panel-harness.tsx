import { createRoot } from "react-dom/client";
import { PushPanel } from "../../src/web/src/components/PushPanel.tsx";
import { UserPushPanel } from "../../src/web/src/components/UserPushPanel.tsx";
import type { Bootstrap } from "../../src/web/src/lib/session.ts";
import type { PushPayload, PushSettings } from "../../src/web/src/types.ts";

declare global {
  interface Window {
    __pushCommits: Record<string, unknown>[];
    __fetchCalls: { url: string; method: string; body: string | null }[];
    __saveResponse?: { status: number; body: string };
  }
}

const settings: PushSettings = {
  enabled: true,
  pushTiming: "wait_ai",
  syncPrePushLimit: 12,
  pushAfterBackfill: true,
  aiFallbackMode: "rule_fallback",
  onlyAiKeep: false,
  instantScore: 70,
  batchScore: 60,
  instantOnCodes: true,
  instantOnUrgent: true,
  maxPerHour: 24,
  maxPerInstant: 5,
  batchIntervalMin: 30,
  maxPerBatch: 10,
  quietEnabled: false,
  quietHours: "23:30-08:00",
  deliverVia: "telegram",
  webhookUrl: "",
  webhookSecret: "",
  quietAction: "batch",
  timezone: "Asia/Shanghai",
  maxAgeHours: 72,
  langMode: "all",
  sourceMode: "all",
  sourceIds: [],
  includePrice: true,
  includeDeadline: true,
  includeScore: true,
  includeObtain: true,
  includeAiReason: true,
  customHeader: "",
  dedupeByTitle: true,
  maxPrice: null,
  obtainModes: [],
  kinds: [],
  routes: [],
  categories: [],
  prioritizeSubscribed: false,
  applyToDigest: false,
};

const pushPayload: PushPayload = {
  settings,
  defaults: settings,
  stats: {
    pushedLastHour: 0,
    pushedLast24h: 0,
    totalPushed: 0,
    queued: 0,
    givenUp: 0,
    permanentlyFailed: 0,
    lastHourLogs: 0,
    failures: 0,
  },
  channel: "telegram",
  ready: true,
  quiet: false,
};

const userPushPayload = {
  config: {
    enabled: true,
    hasToken: true,
    botTokenMask: "123456:****",
    chatId: "12345",
    useGlobalBlocks: false,
    dailyEnabled: true,
    consecutiveFails: 0,
    lastError: null,
    lastFlushAt: null,
    lastPushedAt: null,
    settings: {
      instantScore: 70,
      batchScore: 60,
      maxPerHour: 24,
      quietEnabled: false,
      quietHours: "23:30-08:00",
      timezone: "Asia/Shanghai",
      deliverVia: "telegram",
      webhookUrl: "",
      webhookSecret: "",
    },
  },
  settings: {
    instantScore: 70,
    batchScore: 60,
    maxPerHour: 24,
    quietEnabled: false,
    quietHours: "23:30-08:00",
    timezone: "Asia/Shanghai",
    deliverVia: "telegram",
    webhookUrl: "",
    webhookSecret: "",
  },
  stats: { queued: 0, sentLast24h: 0, sentLastHour: 0, failures: 0, lastError: null },
  quiet: false,
  ready: true,
  caps: { maxPerHour: 24, maxInstant: 5 },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

window.__pushCommits = [];
window.__fetchCalls = [];
if (!window.__saveResponse) window.__saveResponse = { status: 500, body: "null" };
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const method = init?.method ?? "GET";
  window.__fetchCalls.push({ url, method, body: typeof init?.body === "string" ? init.body : null });
  if (url === "/api/me/push" && method === "GET") return json(userPushPayload);
  if (url === "/api/me/push" && method === "PATCH") {
    return new Response(window.__saveResponse!.body, {
      status: window.__saveResponse!.status,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.startsWith("/api/me/push/log")) return json({ logs: [] });
  return json({});
};

createRoot(document.getElementById("push-root")!).render(
  <PushPanel
    payload={pushPayload}
    preview={null}
    logs={[]}
    sources={[]}
    channels={[]}
    onSave={async (patch) => { window.__pushCommits.push(patch); }}
    onPreview={async () => {}}
    onFlush={async () => {}}
    onTest={async () => {}}
  />,
);

createRoot(document.getElementById("user-push-root")!).render(
  <UserPushPanel boot={{ siteMode: "selfhost", isAdmin: false } as Bootstrap} />,
);
