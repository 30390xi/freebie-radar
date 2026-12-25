import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Hono } from "hono";

/**
 * 重置自动学习（resetAuto）回归测试：
 * - 清空 user_exposures 并通过水位线截断历史 digests / push_log / user_push_logs；
 * - 完整保留手动分类微调与历史归档；
 * - 不递增 dbRevision() 打穿公共读缓存；
 * - 重置后新产生的曝光能立刻重新累计；删号时自动清理重置水位线。
 */

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "test-admin";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const {
  buildPreferenceProfile,
  clearAutoResetWatermark,
  clearPersonalizeCache,
  loadAutoResetAt,
  recordUserExposure,
  resetAutoLearning,
  saveManualOverrides,
  SELFHOST_USER_ID,
} = await import("../src/server/personalize.ts");
const { deleteUser } = await import("../src/server/access.ts");

const DAY = 86_400_000;
const app = new Hono();

before(() => {
  db.migrate();
  registerApi(app, {});
});

beforeEach(() => {
  db.run("DELETE FROM items");
  db.run("DELETE FROM digests");
  db.run("DELETE FROM push_log");
  db.run("DELETE FROM user_push_logs");
  db.run("DELETE FROM user_exposures");
  db.run("DELETE FROM user_preference_overrides");
  db.run("DELETE FROM user_item_states");
  db.run("DELETE FROM sessions");
  db.run("DELETE FROM users");
  db.run("DELETE FROM settings WHERE key LIKE 'personalize_reset_at:%'");
  clearPersonalizeCache();
});

after(() => {
  db.closeDb();
});

let seq = 0;
function insertItem(patch: { title: string; category?: string }): number {
  seq += 1;
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO items
       (source_id, external_id, url, url_key, title, title_key, summary, category, kind, obtain, score,
        codes, price, is_free, ai, ai_keep, status, published_at, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, '', ?, 'freebie', 'free', 80, '[]', 0, 1, ?, 1, 'active', ?, ?, ?)`,
    "test-src",
    `ra-ext-${seq}`,
    `https://example.com/ra/${seq}`,
    `example.com/ra/${seq}`,
    patch.title,
    `tk-ra-${seq}`,
    patch.category ?? "ai",
    JSON.stringify({ keep: true, reason: "ok" }),
    now,
    now,
    now,
  );
  return Number((db.get<{ id: number }>("SELECT last_insert_rowid() AS id") as { id: number }).id);
}

function makeUser(username = "ra-user"): { userId: number; cookie: string } {
  seq += 1;
  const now = new Date().toISOString();
  const res = db.run(
    "INSERT INTO users (linuxdo_id, username, rss_token, disabled, created_at, last_login_at) VALUES (?, ?, ?, 0, ?, ?)",
    920_000 + seq,
    `${username}-${seq}`,
    `rss-ra-${seq}`,
    now,
    now,
  );
  const userId = Number(res.lastInsertRowid);
  const sid = `sess-ra-${seq}`;
  db.run(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
    sid,
    userId,
    new Date(Date.now() + DAY).toISOString(),
    now,
  );
  return { userId, cookie: `radar_session=${sid}` };
}

const adminHeaders = { authorization: "Bearer test-admin", "content-type": "application/json" };

test("PATCH /api/self|me/preferences resetAuto 清零自动学习、保留手动微调与历史日报、且不抬高 dbRevision", async () => {
  const aiIds = Array.from({ length: 12 }, (_, i) => insertItem({ title: `AI Offer ${i}`, category: "ai" }));
  const gameIds = Array.from({ length: 12 }, (_, i) => insertItem({ title: `Game Offer ${i}`, category: "game" }));

  const pastIso = new Date(Date.now() - 2 * 60_000).toISOString();
  recordUserExposure(SELFHOST_USER_ID, "web", [...aiIds, ...gameIds], pastIso);
  db.run(
    "INSERT INTO digests (date, item_ids, payload, kind, created_at) VALUES (?, ?, ?, 'daily', ?)",
    "2026-12-25",
    JSON.stringify([...aiIds, ...gameIds]),
    JSON.stringify({ text: "digest" }),
    pastIso,
  );
  for (const id of aiIds.slice(0, 5)) {
    db.run("UPDATE items SET starred = 1, starred_at = ? WHERE id = ?", pastIso, id);
  }
  saveManualOverrides(SELFHOST_USER_ID, { ai: 1.2 });

  const beforeProfile = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(beforeProfile.bayesianActive, true);
  assert.equal(beforeProfile.meta.exposureCount, 24);
  assert.equal(beforeProfile.manualOverrides.get("ai"), 1.2);

  const revBefore = db.dbRevision();
  const res = await app.request("/api/self/preferences", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ resetAuto: true }),
  });
  assert.equal(res.status, 200);
  const afterSnap = (await res.json()) as {
    active: boolean;
    bayesianActive: boolean;
    reason: string;
    exposureCount: number;
    manualOverrides: Record<string, number>;
  };
  assert.equal(db.dbRevision(), revBefore, "resetAuto 不得递增 dbRevision() 打穿公共缓存");
  assert.equal(afterSnap.exposureCount, 0);
  assert.equal(afterSnap.bayesianActive, false);
  assert.equal(afterSnap.active, true, "手动微调仍保持激活");
  assert.equal(afterSnap.reason, "manual_only");
  assert.deepEqual(afterSnap.manualOverrides, { ai: 1.2 });

  // 历史 digests 归档一行未删
  const digestCount = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM digests")?.n ?? 0;
  assert.equal(digestCount, 1);

  // 重置后新产生的曝光能立刻重新累计
  recordUserExposure(SELFHOST_USER_ID, "web", aiIds.slice(0, 6));
  const resumed = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(resumed.meta.exposureCount, 6);

  // 登录用户路径 + 删号清理水位线
  const { userId, cookie } = makeUser("reset-me");
  recordUserExposure(userId, "web", [...aiIds, ...gameIds], pastIso);
  db.run(
    "INSERT INTO user_push_logs (user_id, kind, item_ids, ok, created_at) VALUES (?, 'daily', ?, 1, ?)",
    userId,
    JSON.stringify(gameIds),
    pastIso,
  );
  const meRes = await app.request("/api/me/preferences", {
    method: "PATCH",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ resetAuto: true }),
  });
  assert.equal(meRes.status, 200);
  const meSnap = (await meRes.json()) as { exposureCount: number; bayesianActive: boolean; reason: string };
  assert.equal(meSnap.exposureCount, 0);
  assert.equal(meSnap.bayesianActive, false);
  assert.equal(meSnap.reason, "cold_start");
  assert.ok(loadAutoResetAt(userId));

  assert.equal(deleteUser(userId), true);
  assert.equal(loadAutoResetAt(userId), null);
});

test("resetAuto 按水位线截断全局 push_log / digests，且重置后新 push_log 与新 digests 重新计入", async () => {
  const aiIds = Array.from({ length: 20 }, (_, i) => insertItem({ title: `AI Push ${i}`, category: "ai" }));
  const gameIds = Array.from({ length: 20 }, (_, i) => insertItem({ title: `Game Push ${i}`, category: "game" }));
  const cloudIds = Array.from({ length: 5 }, (_, i) => insertItem({ title: `Cloud Push ${i}`, category: "cloud" }));
  const oldIso = new Date(Date.now() - 5 * DAY).toISOString();
  db.run(
    "INSERT INTO push_log (kind, item_ids, ok, created_at) VALUES ('daily', ?, 1, ?)",
    JSON.stringify(gameIds),
    oldIso,
  );
  db.run(
    "INSERT INTO digests (date, item_ids, payload, kind, created_at) VALUES (?, ?, ?, 'daily', ?)",
    "2026-12-20",
    JSON.stringify(gameIds),
    JSON.stringify({ text: "old digest" }),
    oldIso,
  );

  // 水位线落在旧日志之后，验证 push_log 与 digests 都被严格晚于 resetAt 截断
  const resetAt = new Date(Date.now() - 10_000).toISOString();
  resetAutoLearning(SELFHOST_USER_ID, Date.parse(resetAt));
  const afterReset = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(afterReset.meta.exposureCount, 0, "重置前的全局 push_log / digests 不得再计入自动学习");

  // 重置后新增的 push_log 与 digests 必须重新计入（只含 ai 分类，不含旧 game 条目）
  const newIso = new Date(Date.now() - 1_000).toISOString();
  db.run(
    "INSERT INTO push_log (kind, item_ids, ok, created_at) VALUES ('instant', ?, 1, ?)",
    JSON.stringify(aiIds.slice(0, 10)),
    newIso,
  );
  db.run(
    "INSERT INTO digests (date, item_ids, payload, kind, created_at) VALUES (?, ?, ?, 'daily', ?)",
    "2026-12-25",
    JSON.stringify([...aiIds.slice(10, 15), ...cloudIds]),
    JSON.stringify({ text: "new digest" }),
    newIso,
  );
  for (const id of aiIds.slice(0, 2)) {
    db.run("UPDATE items SET starred = 1, starred_at = ? WHERE id = ?", newIso, id);
  }
  const resumed = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(resumed.meta.exposureCount, 20, "重置后新 push_log + digests 应重新计入 20 条曝光");
  assert.equal(resumed.bayesianActive, true);
  assert.ok((resumed.categoryLogRatio.get("ai") ?? 0) > 0, "新曝光应重建 ai 分类正向偏好");
});

test("resetAt 早于 60 天窗口时 useResetCutoff=false，仍按 60 天窗口截断", () => {
  const ids = Array.from({ length: 22 }, (_, i) => insertItem({ title: `Old Window AI ${i}`, category: "ai" }));
  const oldReset = new Date(Date.now() - 80 * DAY).toISOString();
  resetAutoLearning(SELFHOST_USER_ID, Date.parse(oldReset));
  assert.equal(loadAutoResetAt(SELFHOST_USER_ID), oldReset);

  // 65 天前的曝光晚于 80 天前的 resetAt，但早于 60 天窗口 → 不应计入
  recordUserExposure(SELFHOST_USER_ID, "web", ids, new Date(Date.now() - 65 * DAY).toISOString());
  const profile = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(profile.meta.exposureCount, 0, "resetAt 早于 60 天窗口时仍以 60 天为准");
  assert.equal(profile.bayesianActive, false);
});

test("resetAuto 只作用于当前用户，不影响其他用户的水位线与画像", async () => {
  const aiIds = Array.from({ length: 12 }, (_, i) => insertItem({ title: `Isolated AI ${i}`, category: "ai" }));
  const gameIds = Array.from({ length: 12 }, (_, i) => insertItem({ title: `Isolated Game ${i}`, category: "game" }));
  const target = makeUser("reset-target");
  const other = makeUser("reset-other");
  const pastIso = new Date(Date.now() - 3 * DAY).toISOString();
  for (const id of [...aiIds.slice(0, 2), ...gameIds.slice(0, 2)]) {
    db.run("UPDATE items SET starred = 1, starred_at = ? WHERE id = ?", pastIso, id);
  }
  recordUserExposure(target.userId, "web", [...aiIds, ...gameIds], pastIso);
  recordUserExposure(other.userId, "web", [...aiIds, ...gameIds], pastIso);
  assert.equal(buildPreferenceProfile(other.userId, Date.now(), true).meta.exposureCount, 24);

  const res = await app.request("/api/me/preferences", {
    method: "PATCH",
    headers: { cookie: target.cookie, "content-type": "application/json" },
    body: JSON.stringify({ resetAuto: true }),
  });
  assert.equal(res.status, 200);
  assert.equal(buildPreferenceProfile(target.userId, Date.now(), true).meta.exposureCount, 0);
  assert.ok(loadAutoResetAt(target.userId));
  assert.equal(loadAutoResetAt(other.userId), null);
  const otherProfile = buildPreferenceProfile(other.userId, Date.now(), true);
  assert.equal(otherProfile.meta.exposureCount, 24, "其他用户的曝光与画像不受影响");
  assert.equal(otherProfile.bayesianActive, true);
});

test("resetAuto 与 overrides / resetManual 同传时优先级 resetAuto > resetManual > overrides", async () => {
  const ids = Array.from({ length: 24 }, (_, i) => insertItem({ title: `Priority AI ${i}`, category: "ai" }));
  recordUserExposure(SELFHOST_USER_ID, "web", ids, new Date(Date.now() - 2 * DAY).toISOString());
  saveManualOverrides(SELFHOST_USER_ID, { ai: 1.2 });

  const res = await app.request("/api/self/preferences", {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ resetAuto: true, resetManual: true, overrides: { ai: 1.3 } }),
  });
  assert.equal(res.status, 200);
  const snap = (await res.json()) as {
    exposureCount: number;
    manualOverrides: Record<string, number>;
    bayesianActive: boolean;
    reason: string;
  };
  assert.equal(snap.exposureCount, 0, "只执行 resetAuto");
  assert.deepEqual(snap.manualOverrides, { ai: 1.2 }, "同传的 overrides 与 resetManual 均被忽略");
  assert.equal(snap.bayesianActive, false);
  assert.equal(snap.reason, "manual_only");
});

test("loadBehaviorEvidence 按 resetAt 截断收藏/点赞/点开/关闭行为", () => {
  const ids = Array.from({ length: 6 }, (_, i) => insertItem({ title: `Behavior AI ${i}`, category: "ai" }));
  const resetAtMs = Date.now() - 20_000;
  const oldIso = new Date(resetAtMs - DAY).toISOString();
  const newIso = new Date(resetAtMs + 2_000).toISOString();
  const exposureIso = new Date(resetAtMs + 3_000).toISOString();
  db.run("UPDATE items SET starred = 1, starred_at = ? WHERE id = ?", oldIso, ids[0]!);
  db.run("UPDATE items SET liked = 1, liked_at = ? WHERE id = ?", oldIso, ids[1]!);
  db.run("UPDATE items SET opened_at = ? WHERE id = ?", oldIso, ids[2]!);
  db.run(
    "UPDATE items SET status = 'ignored', ignored_by = 'user', ignored_at = ? WHERE id = ?",
    oldIso,
    ids[3]!,
  );
  db.run("UPDATE items SET starred = 1, starred_at = ? WHERE id = ?", newIso, ids[4]!);
  db.run("UPDATE items SET opened_at = ? WHERE id = ?", newIso, ids[5]!);
  recordUserExposure(SELFHOST_USER_ID, "web", ids, exposureIso);

  // 无水位线时 6 条行为全部计入（1 + 0.5 + 0.2 + 0.5 + 1 + 0.2 ≈ 3.4）
  const before = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.ok(before.meta.totalActivity > 3, `重置前行为证据应包含全部 6 条，实际 ${before.meta.totalActivity}`);

  resetAutoLearning(SELFHOST_USER_ID, resetAtMs);
  recordUserExposure(SELFHOST_USER_ID, "web", ids, exposureIso);
  const after = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(after.meta.exposureCount, 6, "重置后的新曝光仍可计入");
  // 仅保留水位线后 starred(1) + opened(0.2) ≈ 1.2
  assert.ok(after.meta.totalActivity < 1.5, `重置前的 4 条行为不得计入，实际 ${after.meta.totalActivity}`);
  assert.ok(after.meta.totalActivity > 1, `重置后的行为证据仍应计入，实际 ${after.meta.totalActivity}`);
});

test("clearAutoResetWatermark 不抬 dbRevision，清除后历史曝光重新计入", () => {
  const ids = Array.from({ length: 24 }, (_, i) => insertItem({ title: `Watermark AI ${i}`, category: "ai" }));
  const cloudIds = Array.from({ length: 5 }, (_, i) => insertItem({ title: `Watermark Cloud ${i}`, category: "cloud" }));
  const allIds = [...ids, ...cloudIds];
  recordUserExposure(SELFHOST_USER_ID, "web", allIds, new Date(Date.now() - 2 * DAY).toISOString());
  saveManualOverrides(SELFHOST_USER_ID, { ai: 1.2 });
  resetAutoLearning(SELFHOST_USER_ID);
  assert.ok(loadAutoResetAt(SELFHOST_USER_ID));
  const freshIso = new Date().toISOString();
  for (const id of ids.slice(0, 2)) {
    db.run("UPDATE items SET starred = 1, starred_at = ? WHERE id = ?", freshIso, id);
  }
  recordUserExposure(SELFHOST_USER_ID, "web", allIds, freshIso);

  const revBefore = db.dbRevision();
  clearAutoResetWatermark(SELFHOST_USER_ID);
  assert.equal(db.dbRevision(), revBefore, "clearAutoResetWatermark 不得递增 dbRevision()");
  assert.equal(loadAutoResetAt(SELFHOST_USER_ID), null);
  const profile = buildPreferenceProfile(SELFHOST_USER_ID, Date.now(), true);
  assert.equal(profile.meta.exposureCount, 29);
  assert.equal(profile.bayesianActive, true);
  assert.equal(profile.manualOverrides.get("ai"), 1.2);
});
