import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");

const app = new Hono();
db.migrate();
ensureSources();
registerApi(app, {} as never);

const stamp = new Date().toISOString();
for (let id = 1; id <= 40; id++) {
  db.run(
    `INSERT INTO items(id, source_id, external_id, url, url_key, title, title_key, summary, category, kind, score,
                        is_free, obtain, status, first_seen_at, last_seen_at, published_at)
     VALUES(?, 'rss-nodeseek', ?, ?, ?, ?, ?, '摘要', 'game', 'freebie', ?, 1, 'free', 'active', ?, ?, ?)`,
    id, `k${id}`, `https://example.com/p/${id}`, `example.com/p/${id}`,
    `示例游戏限免礼包第${id}号标题够长`, `title-key-${id}`, 50 + id, stamp, stamp, stamp,
  );
}

test("selfhost anonymous default merged feed works via app.request warmup and direct SQL", async () => {
  // Warmup call identical to index.ts startup warmup
  const warmRes = await app.request("http://127.0.0.1/api/items?limit=20");
  assert.equal(warmRes.status, 200, "warmup /api/items must return 200");
  const warmBody = await warmRes.json();
  assert.ok(Array.isArray(warmBody.items) && warmBody.items.length > 0);

  // Different offset bypasses 10s response cache and forces real outer SQL with INDEXED BY
  const page2 = await app.request("http://127.0.0.1/api/items?limit=20&offset=5");
  assert.equal(page2.status, 200, "non-cached real outer SQL must succeed (no query solution error)");
  const body2 = await page2.json();
  assert.ok(Array.isArray(body2.items));

  // Non-active / all views must NOT use idx_items_active_time hint (avoid partial-index no query solution)
  const ignored = await app.request("http://127.0.0.1/api/items?limit=20&status=ignored");
  assert.equal(ignored.status, 200, "ignored outer query must stay hint-free");
  const all = await app.request("http://127.0.0.1/api/items?limit=20&status=all");
  assert.equal(all.status, 200, "all outer query must stay hint-free");

  // Non-newest sort must also stay hint-free
  const byScore = await app.request("http://127.0.0.1/api/items?limit=20&sort=score&offset=3");
  assert.equal(byScore.status, 200, "sort=score must work without hint");
});

test("default newest outer SQL with INDEXED BY uses idx_items_active_time without TEMP B-TREE", () => {
  const outer = "WHERE status = 'active' AND deleted_at IS NULL AND id IN (SELECT id FROM radar_list_reps)";
  const plan = db.all<{ detail: string }>(
    `EXPLAIN QUERY PLAN SELECT id FROM items INDEXED BY idx_items_active_time ${outer} ORDER BY COALESCE(published_at, first_seen_at) DESC LIMIT 240`,
  );
  const detail = plan.map((r) => r.detail).join(" | ");
  assert.ok(detail.includes("idx_items_active_time"), `plan must use idx_items_active_time: ${detail}`);
  assert.ok(!detail.includes("idx_items_status "), `plan must not fall back to idx_items_status: ${detail}`);
  assert.ok(!detail.includes("USE TEMP B-TREE FOR ORDER BY"), `plan must not sort in temp b-tree: ${detail}`);
});
