import assert from "node:assert/strict";
import { after, before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.NODE_ENV = "test";
process.env.SITE_MODE = "selfhost";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const { migrate, closeDb, all, get, run } = await import("../src/server/db.ts");
const { runTimeAccuracyDatafix } = await import("../src/server/time-datafix.ts");

before(() => {
  migrate();
});

after(() => {
  closeDb();
});

function insertItem(
  id: number,
  sourceId: string,
  title: string,
  publishedAt: string,
  firstSeenAt: string,
  expiresAt: string | null = null,
): void {
  run(
    `INSERT INTO items (id, source_id, external_id, url, url_key, title, title_key, category, kind, score,
                        is_free, obtain, status, first_seen_at, last_seen_at, published_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'game', 'freebie', 80, 1, 'free', 'active', ?, ?, ?, ?)`,
    id,
    sourceId,
    `ext-${id}`,
    `https://example.com/item/${id}`,
    `example.com/item/${id}`,
    title,
    `title-${id}`,
    firstSeenAt,
    firstSeenAt,
    publishedAt,
    expiresAt,
  );
}

function readTime(id: number) {
  return get<{ published_at: string | null; expires_at: string | null; first_seen_at: string }>(
    "SELECT published_at, expires_at, first_seen_at FROM items WHERE id = ?",
    id,
  )!;
}

test("存量时间修正：时区偏移 / 空格 ISO / 老帖刷新顶帖分别修正，预告源不动，幂等且不改 user_version", () => {
  // 1) smzdm 无时区被当 UTC：published 比 first_seen 快 ~8h
  insertItem(1, "rss-smzdm", "E宝第9款开箱", "2026-12-25T09:27:39.000Z", "2026-12-25T01:29:41.815Z");
  // 2) gamerpower 空格格式（UTC）
  insertItem(
    2,
    "gamerpower-games",
    "Test Free Game",
    "2026-12-24 11:06:26",
    "2026-12-24T11:07:00.000Z",
    "2026-12-31 23:59:59",
  );
  // 3) 异次元老帖被上游刷新 pubDate 顶到几天后
  insertItem(
    3,
    "rss-iplaysoft",
    "支付宝红包，又疯狂“加码”送钱了！",
    "2026-12-25T03:30:58.000Z",
    "2026-12-21T07:37:00.000Z",
  );
  // 4) 正常行：published 早于 first_seen
  insertItem(4, "rss-ithome", "正常条目", "2026-12-24T10:00:00.000Z", "2026-12-24T10:05:00.000Z");
  // 5) Epic 官方预告：未来开卖时间保持原样
  insertItem(5, "epic-free", "【即将免费】某游戏", "2026-12-30T00:00:00.000Z", "2026-12-25T04:00:00.000Z");

  const versionBefore = get<{ user_version: number }>("PRAGMA user_version")!.user_version;

  const first = runTimeAccuracyDatafix();
  assert.deepEqual(first, { shiftedTz: 1, clampedToFirstSeen: 1, normalizedIso: 1 });

  // 1) 减 8h 恢复真实发布时间
  assert.equal(readTime(1).published_at, "2026-12-25T01:27:39.000Z");
  // 2) 空格 ISO 规范化，且 UTC 时间不偏移
  assert.equal(readTime(2).published_at, "2026-12-24T11:06:26.000Z");
  assert.equal(readTime(2).expires_at, "2026-12-31T23:59:59.000Z");
  // 3) 减 8h 仍不合理 → 封顶到 first_seen_at
  assert.equal(readTime(3).published_at, "2026-12-21T07:37:00.000Z");
  // 4) 正常行不动
  assert.equal(readTime(4).published_at, "2026-12-24T10:00:00.000Z");
  // 5) Epic 预告不动
  assert.equal(readTime(5).published_at, "2026-12-30T00:00:00.000Z");

  const versionAfter = get<{ user_version: number }>("PRAGMA user_version")!.user_version;
  assert.equal(versionAfter, versionBefore);

  // 幂等：第二次直接返回全 0，数据不再变化
  const snapshot = all<{ id: number; published_at: string | null; expires_at: string | null }>(
    "SELECT id, published_at, expires_at FROM items ORDER BY id",
  );
  const second = runTimeAccuracyDatafix();
  assert.deepEqual(second, { shiftedTz: 0, clampedToFirstSeen: 0, normalizedIso: 0 });
  assert.deepEqual(
    all<{ id: number; published_at: string | null; expires_at: string | null }>(
      "SELECT id, published_at, expires_at FROM items ORDER BY id",
    ),
    snapshot,
  );
});
