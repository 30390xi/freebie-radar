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
const pushWs = await import("../src/server/push-ws.ts");
const { config } = await import("../src/server/config.ts");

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

/** 造一个启用 Telegram 个人推送的用户（测试用 force 或 last_flush_at=null 绕过攒批间隔）。 */
function seedBatchUser(linuxdoId: number): number {
  const now = new Date().toISOString();
  db.run("DELETE FROM users WHERE linuxdo_id = ?", linuxdoId);
  db.run(
    "INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (?, ?, ?, 0, ?, ?)",
    linuxdoId, `b4_user_${linuxdoId}`, `b4-rss-${linuxdoId}-token`, now, now,
  );
  const userId = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id = ?", linuxdoId)!.id;
  userPush.saveUserPushConfig(userId, {
    enabled: true, deliverVia: "telegram", botToken: "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", chatId: "888888",
    instantScore: 99, batchScore: 40, batchIntervalMin: 15, maxPerBatch: 20, maxPerHour: 50, quietEnabled: false,
    kinds: ["freebie"], obtainModes: ["free"], categories: ["vps"],
  });
  return userId;
}

/** 造 count 条超长 queued 投递（每条都长到 18 条必然切成多段）。 */
function seedLongQueued(userId: number, prefix: string, count: number): void {
  const now = new Date().toISOString();
  for (let i = 1; i <= count; i += 1) {
    const title = `多段失败测试免费领取云服务器资源活动编号${i} ` + "测".repeat(140);
    const url = `https://example.com/multi-seg/${prefix}/${"x".repeat(120)}/${i}`;
    db.run(
      `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, first_seen_at, last_seen_at, published_at)
       VALUES ('v2ex-free', ?, ?, ?, ?, ?, 'vps', 'freebie', 80, 1, 'free', 'active', ?, ?, ?)`,
      `${prefix}-${i}`, url, `example.com/${prefix}-${i}`, title, `${prefix}-key-${i}`, now, now, now,
    );
    const itemId = db.get<{ id: number }>("SELECT id FROM items WHERE external_id = ?", `${prefix}-${i}`)!.id;
    db.run(
      "INSERT INTO user_push_deliveries (user_id, item_id, title_key, status, reason, route_name, queued_at) VALUES (?, ?, NULL, 'queued', '达到攒批高分', NULL, ?)",
      userId, itemId, now,
    );
  }
}

test("user-push：多段发送首段 5xx 后立即停手，一轮只计一次失败，剩余段显式回到 queued", async () => {
  db.run("DELETE FROM user_push_deliveries");
  db.run("DELETE FROM user_push_configs");
  db.run("DELETE FROM items WHERE external_id LIKE 'b4-multi-all-%'");
  const userId = seedBatchUser(888003);
  seedLongQueued(userId, "b4-multi-all", 18);
  let calls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("Bad Gateway", { status: 502 });
  }) as typeof fetch;
  try {
    const sent = await userPush.flushUserBatches(true, userId);
    assert.equal(sent, 0);
    assert.equal(calls, 1, "首段失败后必须 break，不能继续打后续段放大失败计数");
    const cfg = db.get<{ consecutive_fails: number; enabled: number; last_flush_at: string | null }>(
      "SELECT consecutive_fails, enabled, last_flush_at FROM user_push_configs WHERE user_id = ?", userId,
    )!;
    assert.equal(cfg.consecutive_fails, 1);
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.last_flush_at, null);
    const rows = db.all<{ status: string }>("SELECT status FROM user_push_deliveries WHERE user_id = ?", userId);
    assert.equal(rows.length, 18);
    assert.ok(rows.every((r) => r.status === "queued"), `未发送段必须收敛回 queued，实际状态: ${[...new Set(rows.map((r) => r.status))].join(",")}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("user-push：多段发送部分成功后失败 → 已发段 sent、失败/未发段 queued、last_flush_at 不更新（下一轮立刻重试）", async () => {
  db.run("DELETE FROM user_push_deliveries");
  db.run("DELETE FROM user_push_configs");
  db.run("DELETE FROM items WHERE external_id LIKE 'b4-multi-part-%'");
  const userId = seedBatchUser(888004);
  seedLongQueued(userId, "b4-multi-part", 18);
  let calls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    return new Response("Bad Gateway", { status: 502 });
  }) as typeof fetch;
  try {
    const sent = await userPush.flushUserBatches(true, userId);
    assert.ok(sent > 0 && sent < 18, `第一段应成功、后续段失败，实际 sent=${sent}`);
    assert.equal(calls, 2, "第二段失败后必须 break");
    const cfg = db.get<{ consecutive_fails: number; enabled: number; last_flush_at: string | null }>(
      "SELECT consecutive_fails, enabled, last_flush_at FROM user_push_configs WHERE user_id = ?", userId,
    )!;
    assert.equal(cfg.consecutive_fails, 1);
    assert.equal(cfg.enabled, 1);
    assert.equal(cfg.last_flush_at, null, "有失败段时不能刷新 last_flush_at，否则失败段要白等一个 batchIntervalMin");
    const count = (status: string) =>
      db.get<{ n: number }>("SELECT COUNT(*) AS n FROM user_push_deliveries WHERE user_id = ? AND status = ?", userId, status)!.n;
    assert.equal(count("sent"), sent);
    assert.equal(count("queued"), 18 - sent);

    // 下一轮（不 force）应立刻重试剩余的 queued 段，而不是被 last_flush_at 挡住
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })) as typeof fetch;
    const sent2 = await userPush.flushUserBatches(false, userId);
    assert.equal(sent2, 18 - sent);
    const cfg2 = db.get<{ last_flush_at: string | null }>("SELECT last_flush_at FROM user_push_configs WHERE user_id = ?", userId)!;
    assert.notEqual(cfg2.last_flush_at, null, "全部段成功后应更新 last_flush_at");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("telegram：空 botToken 与非法 botToken 一律抛 400 永久错误，合法 token 正常发送", async () => {
  const origFetch = globalThis.fetch;
  const seenUrls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    seenUrls.push(String(url));
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  }) as typeof fetch;
  try {
    for (const bad of ["", "   ", "12345:abc/../../other"]) {
      await assert.rejects(
        () => telegram.sendTelegramWith({ botToken: bad, chatId: "100" }, "hi"),
        (err: unknown) =>
          err instanceof telegram.TelegramHttpError &&
          (err as { status?: number }).status === 400 &&
          telegram.isPermanentTelegramError(err),
      );
      await assert.rejects(
        () => telegram.detectTelegramChatIds(bad),
        (err: unknown) =>
          err instanceof telegram.TelegramHttpError &&
          (err as { status?: number }).status === 400 &&
          telegram.isPermanentTelegramError(err),
      );
    }
    assert.equal(seenUrls.length, 0, "非法/空 token 不应发出任何网络请求");
    await telegram.sendTelegramWith({ botToken: "123456:ABC-DEF_ghi", chatId: "100" }, "hi");
    assert.match(seenUrls.at(-1) ?? "", /\/bot123456:ABC-DEF_ghi\/sendMessage$/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("cron：合法表达式回归（*/5、0-59/5、1-5/2）与越界/零步长拒绝", () => {
  assert.equal(cron.isValidCron("*/5 * * * *"), true);
  assert.equal(cron.isValidCron("0-59/5 * * * *"), true);
  assert.equal(cron.isValidCron("1-5/2 * * * *"), true);
  assert.equal(cron.isValidCron("0 */2 * * *"), true);
  assert.equal(cron.isValidCron("*/0 * * * *"), false);
  assert.equal(cron.isValidCron("0 9 * * 7"), false);
  assert.equal(cron.isValidCron("0 9 * * 0-7"), false);
  assert.equal(cron.isValidCron("0 9 * * 1,7"), false);
  assert.equal(cron.isValidCron("0 9 * *"), false);
  const at = new Date(2026, 0, 5, 10, 15, 0); // 本地时间 10:15
  assert.equal(cron.matchCron("*/5 * * * *", at), true);
  assert.equal(cron.matchCron("0-59/5 * * * *", at), true);
  assert.equal(cron.matchCron("1-5/2 * * * *", at), false); // 15 分钟不在 1,3,5
  assert.equal(cron.matchCron("*/0 * * * *", at), false);
  assert.equal(cron.matchCron("0 9 * * 7", at), false);
});

test("cron：startScheduler 启动时校验 COLLECT_CRON/DAILY_CRON，非法 warn 并退回默认", () => {
  const origCollect = config.collectCron;
  const origDaily = config.dailyCron;
  const logs: string[] = [];
  try {
    // config 是 as const 只读类型，测试里用 Object.assign 临时覆盖（运行时未 freeze）
    Object.assign(config, { collectCron: "0 9 * * 7", dailyCron: "30 8 * * 0-7" });
    cron.stopScheduler();
    cron.startScheduler({ collect: async () => {}, daily: async () => {}, log: (m) => logs.push(m) });
  } finally {
    cron.stopScheduler();
    Object.assign(config, { collectCron: origCollect, dailyCron: origDaily });
  }
  assert.ok(logs.some((l) => l.includes("COLLECT_CRON") && l.includes("退回默认")), `应 warn COLLECT_CRON 非法，实际日志: ${logs.join(" | ")}`);
  assert.ok(logs.some((l) => l.includes("DAILY_CRON") && l.includes("退回默认")), `应 warn DAILY_CRON 非法，实际日志: ${logs.join(" | ")}`);
  assert.ok(logs.some((l) => l.includes('scheduler started collect="0 */2 * * *" daily="30 8 * * *"')));
});

test("personalize：缓存按 LRU 淘汰，反复访问的早期 key 不被挤掉", () => {
  personalize.clearPersonalizeCache();
  const now = Date.now();
  const first = personalize.buildCategoryMultipliers(1, now, false);
  for (let uid = 2; uid <= 1200; uid += 1) {
    personalize.buildCategoryMultipliers(uid, now, false);
    assert.equal(
      personalize.buildCategoryMultipliers(1, now, false),
      first,
      `插入 uid=${uid} 后，持续访问的 uid=1 不应被淘汰`,
    );
  }
  assert.ok(personalize.personalizeCacheSizeForTests() <= 1000);
  // 对照：不再访问的早期 key 会被 LRU 淘汰，再次构建得到新引用（重算）
  personalize.clearPersonalizeCache();
  const stale = personalize.buildCategoryMultipliers(1, now, false);
  for (let uid = 2; uid <= 1200; uid += 1) personalize.buildCategoryMultipliers(uid, now, false);
  assert.notEqual(personalize.buildCategoryMultipliers(1, now, false), stale, "不再访问的 key 应被淘汰后重算");
  personalize.clearPersonalizeCache();
});

test("push-ws：去重表超过 MAX_RECENT_USERS(2000) 时按 LRU 淘汰，活跃用户的去重状态不丢", () => {
  pushWs.resetPushWsForTests();
  const noopSocket = { send() {}, close() {} };
  const item = (id: number) => ({
    id, title: `去重测试 ${id}`, url: `https://example.com/ws/${id}`, category: "software",
    obtain: "free", score: 88, expires_at: null, image_url: null,
  });
  try {
    for (let uid = 1; uid <= 2000; uid += 1) {
      pushWs.registerPushConnection(uid, noopSocket, `lru-session-${uid}`);
      assert.equal(pushWs.broadcastPersonalPush(uid, item(9001)), 1);
    }
    // 回访 uid=1：把它挪到最近活跃位置
    assert.equal(pushWs.broadcastPersonalPush(1, item(9002)), 1);
    // 第 2001 个用户触发淘汰：应淘汰最久未活跃的 uid=2，而不是刚活跃过的 uid=1
    pushWs.registerPushConnection(2001, noopSocket, "lru-session-2001");
    assert.equal(pushWs.broadcastPersonalPush(2001, item(9001)), 1);
    assert.equal(pushWs.broadcastPersonalPush(1, item(9001)), 0, "uid=1 的去重状态应保留，重复广播被拦");
    assert.equal(pushWs.broadcastPersonalPush(2, item(9001)), 1, "uid=2 最久未活跃，应已被淘汰后可重新广播");
  } finally {
    pushWs.resetPushWsForTests();
  }
});
