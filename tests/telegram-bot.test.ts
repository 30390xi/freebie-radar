import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "telegram";
process.env.TELEGRAM_BOT_TOKEN = "123456:TEST_TOKEN_ABCDEFGHIJKLMNOP";
process.env.TELEGRAM_CHAT_ID = "99887766";
process.env.TELEGRAM_INTERACTIVE = "true";
process.env.ENABLE_SCHEDULER = "true";

const db = await import("../src/server/db.ts");
const { config } = await import("../src/server/config.ts");
const { buildPreferenceProfile, clearPersonalizeCache, SELFHOST_USER_ID } = await import("../src/server/personalize.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");
const push = await import("../src/server/push.ts");
const digest = await import("../src/server/digest.ts");
const telegram = await import("../src/server/telegram.ts");
const {
  buildBatchFooterKeyboard,
  buildItemFeedbackKeyboard,
  handleTelegramUpdate,
  renderPrefsPanel,
  restoreSelfhostHiddenItem,
  safeTelegramWebUrl,
  telegramBotEnabled,
  toggleSelfhostItemFeedback,
  renderRecentListPanel,
  startTelegramBot,
  stopTelegramBot,
} = await import("../src/server/telegram-bot.ts");
import type { TelegramBotDeps } from "../src/server/telegram-bot.ts";
import type { InlineKeyboardMarkup } from "../src/server/telegram.ts";

const DAY = 86_400_000;
const NOW = Date.now();
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();


async function waitFor(cond: () => boolean, timeoutMs = 3_000): Promise<void> {
  const started = Date.now();
  while (!cond()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
}
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
before(() => {
  db.migrate();
  ensureSources();
});
after(() => db.closeDb());

let seq = 0;
function makeItem(category: string, title?: string): number {
  const n = ++seq;
  const published = iso(0);
  const res = db.run(
    `INSERT INTO items (source_id, external_id, url, url_key, title, category, score, published_at, first_seen_at, last_seen_at)
     VALUES ('tg-test-src', ?, ?, ?, ?, ?, 75, ?, ?, ?)`,
    `tg-ext-${n}`,
    `https://example.com/tg/${n}`,
    `https://example.com/tg/${n}`,
    title ?? `TG 测试条目 #${n}`,
    category,
    published,
    published,
    published,
  );
  return Number(res.lastInsertRowid);
}

function createMockDeps(expectedChatId = "99887766") {
  const calls = {
    sent: [] as Array<{ text: string; replyMarkup?: InlineKeyboardMarkup }>,
    answered: [] as Array<{ id: string; text?: string }>,
    editedMarkup: [] as Array<{ chatId: string; messageId: number; replyMarkup: InlineKeyboardMarkup }>,
    editedText: [] as Array<{ chatId: string; messageId: number; text: string; replyMarkup?: InlineKeyboardMarkup }>,
  };
  const deps: TelegramBotDeps = {
    expectedChatId,
    sendMessage: async (text, replyMarkup) => { calls.sent.push({ text, replyMarkup }); },
    answerCallback: async (id, text) => { calls.answered.push({ id, text }); },
    editReplyMarkup: async (chatId, messageId, replyMarkup) => { calls.editedMarkup.push({ chatId, messageId, replyMarkup }); },
    editMessageText: async (chatId, messageId, text, replyMarkup) => { calls.editedText.push({ chatId, messageId, text, replyMarkup }); },
  };
  return { deps, calls };
}

test("自建站开启 TELEGRAM_INTERACTIVE 时启用交互 Bot 并生成合法按钮", () => {
  assert.equal(telegramBotEnabled(), true);
  const kb = buildItemFeedbackKeyboard(42);
  assert.equal(kb.inline_keyboard.length, 1);
  assert.deepEqual(
    kb.inline_keyboard[0]?.map((b) => ("callback_data" in b ? b.callback_data : "")),
    ["fb:l:42", "fb:s:42", "fb:h:42"],
  );
  const footer = buildBatchFooterKeyboard("");
  assert.equal(footer.inline_keyboard[0]?.[0]?.text, "🎛 我的偏好面板");
  assert.deepEqual(footer.inline_keyboard[0]?.[0], { text: "🎛 我的偏好面板", callback_data: "panel:open" });
  assert.equal(footer.inline_keyboard[0]?.length, 1);

  // 本地/非法 PUBLIC_BASE_URL 不得进 Telegram url 按钮，避免 400 BUTTON_URL_INVALID 永久失败
  assert.equal(safeTelegramWebUrl("http://localhost:8788"), null);
  assert.equal(safeTelegramWebUrl("http://127.0.0.1:8788"), null);
  assert.equal(safeTelegramWebUrl("http://[::1]:8788"), null);
  assert.equal(safeTelegramWebUrl("http://localhost.:8788"), null);
  assert.equal(safeTelegramWebUrl("http://[::ffff:127.0.0.1]:8788"), null);
  assert.equal(safeTelegramWebUrl("http://[::ffff:7f00:1]:8788"), null);
  assert.equal(safeTelegramWebUrl("http://[::]:8788"), null);
  assert.equal(safeTelegramWebUrl("ftp://example.com"), null);
  assert.equal(safeTelegramWebUrl("not-a-url"), null);
  assert.equal(buildBatchFooterKeyboard("http://localhost:8788").inline_keyboard[0]?.length, 1);

  const footerWithWeb = buildBatchFooterKeyboard("https://radar.example.com");
  assert.equal(footerWithWeb.inline_keyboard[0]?.length, 2);
  assert.deepEqual(footerWithWeb.inline_keyboard[0]?.[1], { text: "🌐 打开工作台", url: "https://radar.example.com" });

  const mutable = config as unknown as { enableScheduler: boolean; telegramInteractive: boolean };
  mutable.enableScheduler = false;
  assert.equal(telegramBotEnabled(), false, "ENABLE_SCHEDULER=false 时不得启用交互 Bot");
  mutable.enableScheduler = true;
  mutable.telegramInteractive = false;
  assert.equal(telegramBotEnabled(), false);
  mutable.telegramInteractive = true;
  assert.equal(telegramBotEnabled(), true);
});

test("toggleSelfhostItemFeedback 正确切换点赞/收藏/不想看并保持 routes.ts 字段口径", () => {
  const id = makeItem("ai", "免费 AI 额度");
  const t1 = iso(0);

  const rLike = toggleSelfhostItemFeedback(id, "l", t1);
  assert.equal(rLike.ok, true);
  let row = db.get<{ liked: number; liked_at: string | null; starred: number; starred_at: string | null; status: string; ignored_at: string | null; ignored_by: string | null; deleted_at: string | null }>(
    "SELECT liked, liked_at, starred, starred_at, status, ignored_at, ignored_by, deleted_at FROM items WHERE id = ?",
    id,
  );
  assert.equal(row?.liked, 1);
  assert.equal(row?.liked_at, t1);

  const rStar = toggleSelfhostItemFeedback(id, "s", t1);
  assert.equal(rStar.ok, true);
  row = db.get("SELECT liked, liked_at, starred, starred_at, status, ignored_at, ignored_by, deleted_at FROM items WHERE id = ?", id);
  assert.equal(row?.starred, 1);
  assert.equal(row?.starred_at, t1);

  const rHide = toggleSelfhostItemFeedback(id, "h", t1);
  assert.equal(rHide.ok, true);
  row = db.get("SELECT liked, liked_at, starred, starred_at, status, ignored_at, ignored_by, deleted_at FROM items WHERE id = ?", id);
  assert.equal(row?.status, "ignored");
  assert.equal(row?.ignored_at, t1);
  assert.equal(row?.ignored_by, "user");

  // 模拟软删后再通过 Bot 恢复，必须同步清掉 deleted_at / ignored_at / ignored_by
  db.run("UPDATE items SET deleted_at = ? WHERE id = ?", t1, id);
  const rRestore = toggleSelfhostItemFeedback(id, "h", t1);
  assert.equal(rRestore.ok, true);
  row = db.get("SELECT liked, liked_at, starred, starred_at, status, ignored_at, ignored_by, deleted_at FROM items WHERE id = ?", id);
  assert.equal(row?.status, "active");
  assert.equal(row?.ignored_at, null);
  assert.equal(row?.ignored_by, null);
  assert.equal(row?.deleted_at, null);

  const missing = toggleSelfhostItemFeedback(999999, "l");
  assert.equal(missing.ok, false);

  // expired / review 条目不允许通过反馈按钮翻转状态
  const expiredId = makeItem("ai", "已过期条目");
  db.run("UPDATE items SET status = 'expired' WHERE id = ?", expiredId);
  assert.equal(toggleSelfhostItemFeedback(expiredId, "h").ok, false);

  // 恢复时重判屏蔽集合（如隐藏期间新增的屏蔽规则）
  const blockedId = makeItem("ai", "命中新屏蔽词的福利");
  toggleSelfhostItemFeedback(blockedId, "h", t1);
  db.run(
    "INSERT INTO block_rules (pattern, mode, scope, enabled, created_at) VALUES ('命中新屏蔽词', 'keyword', 'all', 1, ?)",
    t1,
  );
  const restoredBlocked = restoreSelfhostHiddenItem(blockedId);
  assert.equal(restoredBlocked.ok, true);
  assert.equal(
    db.get<{ n: number }>("SELECT COUNT(*) AS n FROM blocked_keyword_items WHERE item_id = ?", blockedId)?.n,
    1,
  );
  db.run("DELETE FROM block_rules WHERE pattern = '命中新屏蔽词'");
  db.run("DELETE FROM blocked_keyword_items WHERE item_id = ?", blockedId);
});

test("handleTelegramUpdate 校验 chat_id 并支持 /prefs、内联反馈与撤销恢复", async () => {
  const id = makeItem("vps", "黑五特价 VPS");
  const { deps, calls } = createMockDeps("99887766");

  // 未授权会话发 /prefs 被忽略
  await handleTelegramUpdate(
    { update_id: 1, message: { message_id: 10, chat: { id: 111111 }, text: "/prefs" } },
    deps,
  );
  assert.equal(calls.sent.length, 0);

  // 授权会话发 /prefs 返回偏好面板
  await handleTelegramUpdate(
    { update_id: 2, message: { message_id: 11, chat: { id: 99887766 }, text: "/prefs@mybot" } },
    deps,
  );
  assert.equal(calls.sent.length, 1);
  assert.match(calls.sent[0]!.text, /个性化偏好面板/);

  // 未授权会话点回调按钮被拒绝且不写库
  await handleTelegramUpdate(
    {
      update_id: 3,
      callback_query: { id: "cb-unauth", data: "fb:l:" + id, message: { message_id: 20, chat: { id: 222222 } } },
    },
    deps,
  );
  assert.equal(calls.answered.at(-1)?.text, "无权限操作");
  assert.equal(db.get<{ liked: number }>("SELECT liked FROM items WHERE id = ?", id)?.liked, 0);

  // 授权会话点点赞与不想看
  await handleTelegramUpdate(
    {
      update_id: 4,
      callback_query: { id: "cb-like", data: "fb:l:" + id, message: { message_id: 21, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(calls.editedMarkup.length, 1);
  assert.equal(calls.editedMarkup[0]!.replyMarkup.inline_keyboard[0]?.[0]?.text, "✅ 已点赞");

  await handleTelegramUpdate(
    {
      update_id: 5,
      callback_query: { id: "cb-hide", data: "fb:h:" + id, message: { message_id: 21, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "ignored");

  // 点击攒批/日报脚注「🎛 我的偏好面板」（panel:open）应新发面板消息，不能覆盖原消息正文
  const sentBefore = calls.sent.length;
  const editedBefore = calls.editedText.length;
  await handleTelegramUpdate(
    {
      update_id: 60,
      callback_query: { id: "cb-panel-open", data: "panel:open", message: { message_id: 21, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(calls.sent.length, sentBefore + 1);
  assert.equal(calls.editedText.length, editedBefore, "panel:open 不得调用 editMessageText 覆盖原推送/日报");
  assert.match(calls.sent.at(-1)!.text, /个性化偏好面板/);

  // 打开最近不想看并一键恢复
  await handleTelegramUpdate(
    {
      update_id: 6,
      callback_query: { id: "cb-panel-hidden", data: "panel:hidden", message: { message_id: 22, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.match(calls.editedText.at(-1)!.text, /黑五特价 VPS/);

  await handleTelegramUpdate(
    {
      update_id: 7,
      callback_query: { id: "cb-undo", data: "undo:h:" + id, message: { message_id: 22, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "active");

  // 双击 / 重复点击 undo:h 必须幂等保持 active，不能反手重新拉黑
  await handleTelegramUpdate(
    {
      update_id: 8,
      callback_query: { id: "cb-undo-dup", data: "undo:h:" + id, message: { message_id: 22, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "active");
  assert.equal(calls.answered.at(-1)?.text, "该条目已处于显示状态");
});

test("通过 Bot 积累的反馈会直接驱动个性化偏好画像并在 /prefs 中展示", () => {
  const digestItemIds: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    const id = makeItem("ai", `AI 福利 ${i}`);
    digestItemIds.push(id);
    if (i < 6) toggleSelfhostItemFeedback(id, "s", iso(1));
  }
  for (let i = 0; i < 12; i += 1) {
    const id = makeItem("game", `游戏福利 ${i}`);
    digestItemIds.push(id);
    if (i < 6) toggleSelfhostItemFeedback(id, "h", iso(1));
  }
  db.run(
    "INSERT INTO digests (date, item_ids, payload, created_at, pushed_at) VALUES (?, ?, '{}', ?, ?)",
    "2026-12-14",
    JSON.stringify(digestItemIds),
    iso(1),
    iso(1),
  );
  clearPersonalizeCache();
  const profile = buildPreferenceProfile(SELFHOST_USER_ID, NOW, true);
  assert.equal(profile.active, true);
  assert.ok((profile.categoryMultipliers.get("ai") ?? 1) > 1);
  assert.ok((profile.categoryMultipliers.get("game") ?? 1) < 1);

  const panel = renderPrefsPanel(NOW);
  assert.match(panel.text, /状态：已激活/);
  assert.match(panel.text, /ai/);
  assert.match(panel.text, /game/);
  // 微小门控（四舍五入后为 ×1.00）不应误导展示为降权门控
  assert.doesNotMatch(panel.text, /×1\.00/);
});

test("pushInstant / flushBatch / runDaily 在开启交互时附带对应 inline_keyboard，且 telegram API 正确处理错误码", async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    requests.push({ url: String(url), body });
    return new Response(JSON.stringify({ ok: true, result: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    push.savePushSettings({
      ...push.DEFAULT_SETTINGS,
      enabled: true,
      quietEnabled: false,
      dedupeByTitle: false,
      maxPerInstant: 5,
      maxPerHour: 100,
      maxPerBatch: 10,
      batchIntervalMin: 30,
      aiFallbackMode: "ignore_ai",
    });
    const nowIso = new Date().toISOString();
    const res = db.run(
      `INSERT INTO items (source_id, external_id, url, url_key, title, category, kind, score, is_free, obtain, ai_keep, status, published_at, first_seen_at, last_seen_at)
       VALUES ('linuxdo-welfare', 'tg-push-1', 'https://example.com/p1', 'example.com/p1', '免费领 1 年软件会员', 'software', 'freebie', 92, 1, 'free', 1, 'active', ?, ?, ?)`,
      nowIso,
      nowIso,
      nowIso,
    );
    const id = Number(res.lastInsertRowid);
    const sent = await push.pushInstant("linuxdo-welfare", [
      {
        id,
        title: "免费领 1 年软件会员",
        url: "https://example.com/p1",
        score: 92,
        codes: [],
        expiresAt: null,
        publishedAt: nowIso,
        price: 0,
        isFree: true,
        aiKeep: true,
        aiReason: null,
        kind: "freebie",
        category: "software",
        obtain: "free",
        summary: "",
      },
    ]);
    assert.equal(sent, 1);
    const instantPayload = requests.at(-1)!.body as { reply_markup?: InlineKeyboardMarkup };
    assert.equal(instantPayload.reply_markup?.inline_keyboard[0]?.[0]?.text, "👍 点赞");

    await digest.runDaily({ date: new Date("2026-12-15T08:30:00Z") });
    const dailyPayload = requests.at(-1)!.body as { reply_markup?: InlineKeyboardMarkup };
    assert.deepEqual(dailyPayload.reply_markup?.inline_keyboard[0]?.[0], {
      text: "🎛 我的偏好面板",
      callback_data: "panel:open",
    });


    // 多段攒批：只有最后一段附带偏好面板入口
    push.resetPushQueueForTests();
    for (let i = 0; i < 10; i += 1) {
      const url = `https://example.com/b${i}/` + "x".repeat(600);
      const row = db.run(
        `INSERT INTO items (source_id, external_id, url, url_key, title, category, kind, score, is_free, obtain, ai_keep, status, summary, published_at, first_seen_at, last_seen_at)
         VALUES ('linuxdo-welfare', ?, ?, ?, ?, 'software', 'freebie', 92, 1, 'free', 1, 'active', '', ?, ?, ?)`,
        `tg-batch-${i}`,
        url,
        url,
        `攒批福利 ${i}`,
        nowIso,
        nowIso,
        nowIso,
      );
      const itemId = Number(row.lastInsertRowid);
      db.run(
        "INSERT INTO push_pending (item_id, source_id, payload, attempts, created_at) VALUES (?, ?, ?, 0, ?)",
        itemId,
        "linuxdo-welfare",
        JSON.stringify({
          item: {
            id: itemId,
            title: `攒批福利 ${i}`,
            url,
            score: 92,
            codes: [],
            expiresAt: null,
            publishedAt: nowIso,
            price: 0,
            isFree: true,
            aiKeep: true,
            aiReason: null,
            kind: "freebie",
            category: "software",
            obtain: "free",
            summary: "",
            canonicalId: null,
          },
          subHits: [],
          route: null,
          reason: "测试",
        }),
        nowIso,
      );
    }
    const beforeBatch = requests.length;
    const batchSent = await push.flushBatch(true);
    assert.equal(batchSent, 10);
    const batchRequests = requests.slice(beforeBatch).filter((r) => r.url.endsWith("/sendMessage"));
    assert.ok(batchRequests.length >= 2, "10 条长正文应切成多段");
    for (const r of batchRequests.slice(0, -1)) {
      assert.equal((r.body as { reply_markup?: unknown }).reply_markup, undefined, "非末段不得带按钮");
    }
    const lastBatchBody = batchRequests.at(-1)!.body as { reply_markup?: InlineKeyboardMarkup };
    assert.deepEqual(lastBatchBody.reply_markup?.inline_keyboard[0]?.[0], {
      text: "🎛 我的偏好面板",
      callback_data: "panel:open",
    });

    // 周报同样附带面板入口
    const beforeWeekly = requests.length;
    const weekly = await digest.runWeekly({ date: new Date(NOW), log: () => {} });
    assert.equal(weekly.pushed, true);
    const weeklyReq = requests.slice(beforeWeekly).filter((r) => r.url.endsWith("/sendMessage")).at(-1)!;
    const weeklyBody = weeklyReq.body as { reply_markup?: InlineKeyboardMarkup };
    assert.deepEqual(weeklyBody.reply_markup?.inline_keyboard[0]?.[0], {
      text: "🎛 我的偏好面板",
      callback_data: "panel:open",
    });
    await telegram.answerTelegramCallback("cb-1", "完成");
    assert.match(requests.at(-1)!.url, /\/answerCallbackQuery$/);
    await telegram.editTelegramReplyMarkup("99887766", 10, buildItemFeedbackKeyboard(id, { liked: true }));
    assert.match(requests.at(-1)!.url, /\/editMessageReplyMarkup$/);
    await telegram.editTelegramMessageText("99887766", 10, "新正文", buildBatchFooterKeyboard(""));
    assert.match(requests.at(-1)!.url, /\/editMessageText$/);
    const updates = await telegram.getTelegramUpdates(100, 5);
    assert.deepEqual(updates, []);

    // HTTP 200 包装 ok:false + error_code:400 时应识别为永久错误
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: BUTTON_URL_INVALID" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    await assert.rejects(
      () => telegram.sendTelegram("test"),
      (err: unknown) => telegram.isPermanentTelegramError(err),
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});


test("AI 判定关闭的条目不能被 fb:h / undo 恢复，且不出现在最近不想看面板", async () => {
  const id = makeItem("ai", "AI 判噪不应恢复");
  const t = iso(0);
  db.run("UPDATE items SET status = 'ignored', ignored_at = ?, ignored_by = 'ai' WHERE id = ?", t, id);

  const toggleRes = toggleSelfhostItemFeedback(id, "h", t);
  assert.equal(toggleRes.ok, false);
  assert.match(toggleRes.toast, /AI 判定关闭/);
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "ignored");
  assert.equal(db.get<{ ignored_by: string | null }>("SELECT ignored_by FROM items WHERE id = ?", id)?.ignored_by, "ai");

  const restoreRes = restoreSelfhostHiddenItem(id);
  assert.equal(restoreRes.ok, false);
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "ignored");
  assert.doesNotMatch(renderRecentListPanel("hidden").text, /AI 判噪不应恢复/);

  const { deps, calls } = createMockDeps("99887766");
  await handleTelegramUpdate(
    {
      update_id: 201,
      callback_query: { id: "cb-ai-hide", data: "fb:h:" + id, message: { message_id: 40, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "ignored");
  assert.match(calls.answered.at(-1)?.text ?? "", /AI 判定关闭/);

  await handleTelegramUpdate(
    {
      update_id: 202,
      callback_query: { id: "cb-ai-undo", data: "undo:h:" + id, message: { message_id: 40, chat: { id: 99887766 } } },
    },
    deps,
  );
  assert.equal(db.get<{ status: string }>("SELECT status FROM items WHERE id = ?", id)?.status, "ignored");
  assert.match(calls.answered.at(-1)?.text ?? "", /AI 判定关闭/);
});

test("公开站（SITE_MODE=public）禁用交互 Bot", () => {
  const baseEnv = {
    ...process.env,
    DATABASE_PATH: ":memory:",
    PUSH_CHANNEL: "telegram",
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_ABCDEFGHIJKLMNOP",
    TELEGRAM_CHAT_ID: "99887766",
    TELEGRAM_INTERACTIVE: "true",
    ENABLE_SCHEDULER: "true",
    NODE_ENV: "test",
  };
  const probe = (siteMode: string) =>
    execFileSync(
      process.execPath,
      [
        "--no-warnings",
        "--input-type=module",
        "-e",
        "const m = await import('./src/server/telegram-bot.ts'); console.log(String(m.telegramBotEnabled()));",
      ],
      { env: { ...baseEnv, SITE_MODE: siteMode }, encoding: "utf8", cwd: process.cwd() },
    ).trim();
  assert.equal(probe("public"), "false");
  assert.equal(probe("selfhost"), "true");
});

test("startTelegramBot 从 settings 恢复 offset 并持久化已处理 update，停止后可重新启动", async () => {
  db.run(
    "INSERT INTO settings(key,value,updated_at) VALUES('telegram_bot_offset','10',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
    new Date().toISOString(),
  );
  const polls: number[] = [];
  let abortedFetches = 0;
  const origFetch = globalThis.fetch;
  const origLog = console.log;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { offset?: number };
    if (String(url).endsWith("/getUpdates")) {
      polls.push(Number(body.offset ?? 0));
      if (polls.length === 1) {
        return new Response(
          JSON.stringify({ ok: true, result: [{ update_id: 13, message: { message_id: 1, chat: { id: 111111 }, text: "/start" } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return await new Promise<Response>((_, reject) => {
        const onAbort = () => {
          abortedFetches += 1;
          reject(new DOMException("Aborted", "AbortError"));
        };
        if (init?.signal?.aborted) onAbort();
        else init?.signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  console.log = () => undefined;
  try {
    startTelegramBot();
    await waitFor(() => polls.length >= 2);
    assert.equal(polls[0], 10, "首轮 getUpdates 必须带持久化 offset");
    assert.equal(polls[1], 14, "处理 update_id=13 后 offset 前进到 14");
    assert.equal(
      db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'telegram_bot_offset'")?.value,
      "14",
      "offset 必须落 settings 表，重启不重放",
    );
    stopTelegramBot();
    await waitFor(() => abortedFetches >= 1);
    await sleep(20);
    const pollsBeforeRestart = polls.length;
    startTelegramBot();
    await waitFor(() => polls.length > pollsBeforeRestart);
    assert.equal(polls.at(-1), 14, "重启后从持久化 offset 继续");
    stopTelegramBot();
    await waitFor(() => abortedFetches >= 2);
  } finally {
    stopTelegramBot();
    globalThis.fetch = origFetch;
    console.log = origLog;
    db.run("DELETE FROM settings WHERE key = 'telegram_bot_offset'");
  }
});

test("startTelegramBot 对 409 冲突有限次退避重试，持续冲突后自动停机", async () => {
  db.run("DELETE FROM settings WHERE key = 'telegram_bot_offset'");
  let getUpdatesCalls = 0;
  const origFetch = globalThis.fetch;
  const origWarn = console.warn;
  const origError = console.error;
  const origLog = console.log;
  const warns: string[] = [];
  const errors: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (String(url).endsWith("/getUpdates")) getUpdatesCalls += 1;
    return new Response("conflict", { status: 409 });
  }) as typeof fetch;
  console.warn = (...args: unknown[]) => {
    warns.push(args.join(" "));
  };
  console.error = (...args: unknown[]) => {
    errors.push(args.join(" "));
  };
  console.log = () => undefined;
  try {
    startTelegramBot({ retryBaseMs: 1 });
    startTelegramBot({ retryBaseMs: 1 });
    await waitFor(() => errors.length === 1, 3_000);
    assert.equal(getUpdatesCalls, 4, "首次 + 3 次 409 重试后停机（重复 start 被忽略）");
    assert.equal(warns.length, 3);
    assert.match(errors[0]!, /不可恢复错误/);
    await sleep(30);
    assert.equal(getUpdatesCalls, 4, "停机后不再轮询");
  } finally {
    stopTelegramBot();
    globalThis.fetch = origFetch;
    console.warn = origWarn;
    console.error = origError;
    console.log = origLog;
  }
});
