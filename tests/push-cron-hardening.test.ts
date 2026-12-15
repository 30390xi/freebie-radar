import assert from "node:assert/strict";
import { before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "public";
process.env.NODE_ENV = "test";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");
const telegram = await import("../src/server/telegram.ts");
const userPush = await import("../src/server/user-push.ts");
const cron = await import("../src/server/cron.ts");
const personalize = await import("../src/server/personalize.ts");

before(() => {
  db.migrate();
  ensureSources();
});

test("telegram：拦截含路径遍历/查询/片段字符的 botToken，防止 URL 注入", async () => {
  let called = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    called = true;
    return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    for (const bad of ["12345:abc/../../other", "12345:abc?extra=1", "12345:abc#frag", "12345:abc@evil.com", "12345:abc def"]) {
      await assert.rejects(() => telegram.sendTelegramWith({ botToken: bad, chatId: "100" }, "hi"), /Token|格式|非法/i);
      await assert.rejects(() => telegram.detectTelegramChatIds(bad), /Token|格式|非法/i);
    }
    assert.equal(called, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("user-push：个人即时推送遇到 Telegram 4xx 永久失败立即标记为 failed，不留在 queued 反复重打", async () => {
  const now = new Date().toISOString();
  db.run("DELETE FROM user_push_deliveries");
  db.run("DELETE FROM user_push_configs");
  db.run("DELETE FROM users WHERE linuxdo_id = 888001");
  db.run("DELETE FROM items WHERE external_id = 'b4-instant-403'");
  db.run("INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (888001, 'b4_perm_fail', 'b4-rss-token-123456', 0, ?, ?)", now, now);
  const userId = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = 888001")!.id;
  userPush.saveUserPushConfig(userId, {
    enabled: true, deliverVia: "telegram", botToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", chatId: "999999",
    instantScore: 50, batchScore: 40, batchIntervalMin: 15, quietEnabled: false,
    kinds: ["freebie"], obtainModes: ["free"], categories: ["vps"],
  });
  db.run(
    `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, first_seen_at, last_seen_at, published_at)
     VALUES ('v2ex-free', 'b4-instant-403', 'https://example.com/b4-403', 'example.com/b4-403', '永久失败测试免费 VPS', 'b4-403-key', 'vps', 'freebie', 90, 1, 'free', 'active', ?, ?, ?)`,
    now, now, now,
  );
  const itemId = db.get<{ id: number }>("SELECT id FROM items WHERE external_id = 'b4-instant-403'")!.id;

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("Forbidden: bot was blocked by the user", { status: 403 })) as typeof fetch;
  try {
    const sent = await userPush.dispatchUserPush("v2ex-free", [
      { id: itemId, title: "永久失败测试免费 VPS", url: "https://example.com/b4-403", score: 90, codes: [], expiresAt: null, publishedAt: now, price: null, isFree: true, aiKeep: true, aiReason: "ok", kind: "freebie", category: "vps", obtain: "free", summary: "ok", canonicalId: null },
    ]);
    assert.equal(sent, 0);
    const row = db.get<{ status: string }>("SELECT status FROM user_push_deliveries WHERE user_id = ? AND item_id = ?", userId, itemId);
    assert.equal(row?.status, "failed");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("user-push：个人攒批超过 Telegram 4000 字符上限时自动分段发送", async () => {
  const now = new Date().toISOString();
  db.run("DELETE FROM user_push_deliveries");
  db.run("DELETE FROM user_push_configs");
  db.run("DELETE FROM users WHERE linuxdo_id = 888002");
  db.run("DELETE FROM items WHERE external_id LIKE 'b4-seg-%'");
  db.run("INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (888002, 'b4_seg_user', 'b4-seg-rss-token-1234', 0, ?, ?)", now, now);
  const userId = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = 888002")!.id;
  userPush.saveUserPushConfig(userId, {
    enabled: true, deliverVia: "telegram", botToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", chatId: "888888",
    instantScore: 99, batchScore: 40, batchIntervalMin: 15, maxPerBatch: 20, maxPerHour: 50, quietEnabled: false,
    kinds: ["freebie"], obtainModes: ["free"], categories: ["vps"],
  });

  for (let i = 1; i <= 18; i += 1) {
    const title = `超长攒批分段测试免费领取云服务器资源活动编号${i} ` + "测".repeat(140);
    const url = `https://example.com/very-long-segment-path/${"x".repeat(120)}/${i}`;
    db.run(
      `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, first_seen_at, last_seen_at, published_at)
       VALUES ('v2ex-free', ?, ?, ?, ?, ?, 'vps', 'freebie', 80, 1, 'free', 'active', ?, ?, ?)`,
      `b4-seg-${i}`, url, `example.com/b4-seg-${i}`, title, `b4-seg-key-${i}`, now, now, now,
    );
    const itemId = db.get<{ id: number }>("SELECT id FROM items WHERE external_id = ?", `b4-seg-${i}`)!.id;
    db.run("INSERT INTO user_push_deliveries (user_id, item_id, title_key, status, reason, route_name, queued_at) VALUES (?, ?, NULL, 'queued', '达到攒批高分', NULL, ?)", userId, itemId, now);
  }

  const sentPayloads: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    const text = body.text ?? "";
    sentPayloads.push(text);
    if (text.length > 4096) return new Response("Bad Request: message is too long", { status: 400 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const sent = await userPush.flushUserBatches(true, userId);
    assert.equal(sent, 18);
    assert.ok(sentPayloads.length >= 2);
    assert.ok(sentPayloads.every((t) => t.length <= 4000));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("cron：拒绝空片段/多斜线/反转区间，且 startIntervalScheduler 重复调用幂等", () => {
  assert.equal(cron.matchField(",5", 3, 0, 59), false);
  assert.equal(cron.matchField("1,,2", 30, 0, 59), false);
  assert.equal(cron.matchField("10/5/2", 15, 0, 59), false);
  assert.equal(cron.matchField("20-10", 15, 0, 59), false);

  db.run("UPDATE sources SET enabled = 0");
  cron.stopIntervalScheduler();
  const logs: string[] = [];
  cron.startIntervalScheduler({ tickMs: 60_000, log: (m) => logs.push(m) });
  cron.startIntervalScheduler({ tickMs: 60_000, log: (m) => logs.push(m) });
  cron.stopIntervalScheduler();
  assert.equal(logs.filter((l) => l.includes("interval scheduler started")).length, 1);
});

test("personalize：偏好档案缓存有容量上限（≤1000），不随大量 userId 无限增长", () => {
  personalize.clearPersonalizeCache();
  const now = Date.now();
  for (let uid = 1; uid <= 1200; uid += 1) {
    personalize.buildCategoryMultipliers(uid, now, false);
  }
  assert.ok(personalize.personalizeCacheSizeForTests() <= 1000);
  personalize.clearPersonalizeCache();
});
