import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
db.migrate();
const { buildItemsQuery, feedOuterWhere } = await import("../src/server/routes/shared.ts");

test("selfhost anonymous default active query uses literal status predicate so outer matches active index", () => {
  for (const input of [{}, { status: "active" }] as Record<string, string | undefined>[]) {
    const { where, params } = buildItemsQuery(input, [], false, { userId: null, publicMode: false });
    assert.ok(where.includes("status = 'active'"), `expected literal status = 'active' in ${JSON.stringify(where)}`);
    assert.ok(!where.includes("status = ?"), "active branch must not use parameterized status = ?");
    assert.ok(!params.includes("active"), `params must not carry status 'active': ${JSON.stringify(params)}`);
    const qmarks = where.join(" AND ").split("?").length - 1;
    assert.equal(qmarks, params.length, "where ? count must equal params length");

    const outer = feedOuterWhere(where, true);
    assert.equal(
      outer,
      "WHERE status = 'active' AND deleted_at IS NULL AND id IN (SELECT id FROM radar_list_reps)",
      "selfhost anonymous active outer query must keep active predicates to hit active index",
    );
  }
});

test("selfhost anonymous non-active and all views do not gain outer active restriction", () => {
  const ignored = buildItemsQuery({ status: "ignored" }, [], true, { userId: null, publicMode: false });
  assert.ok(ignored.where.includes("status = ?"), "ignored keeps parameterized status for non-public non-admin");
  assert.ok(ignored.params.includes("ignored"));
  assert.equal(ignored.where.join(" ").split("?").length - 1, ignored.params.length);
  const ignoredOuter = feedOuterWhere(ignored.where, true);
  assert.equal(ignoredOuter, "WHERE id IN (SELECT id FROM radar_list_reps)", "ignored outer must not be restricted to active");

  const all = buildItemsQuery({ status: "all" }, [], false, { userId: null, publicMode: false });
  assert.ok(!all.where.includes("status = ?") && !all.where.includes("status = 'active'"));
  assert.equal(feedOuterWhere(all.where, true), "WHERE id IN (SELECT id FROM radar_list_reps)");
});

test("public and signed-in views keep literal active predicate and aligned params", () => {
  const pub = buildItemsQuery({}, [], false, { userId: null, publicMode: true });
  assert.ok(pub.where.includes("status = 'active'"));
  assert.ok(feedOuterWhere(pub.where, true).startsWith("WHERE status = 'active'"));

  const user = buildItemsQuery({}, [], false, { userId: 42, publicMode: false });
  assert.ok(user.where.includes("status = 'active'"));
  assert.equal(user.where.join(" ").split("?").length - 1, user.params.length);
  assert.ok(user.params.every((p) => p === 42));
});

test("active outer query plan uses idx_items_active_time without temp b-tree sort", () => {
  const idxRow = db.all<{ name: string; sql: string }>(
    "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_items_active_time'",
  );
  assert.equal(idxRow.length, 1, "idx_items_active_time must exist");
  assert.ok(idxRow[0]!.sql.includes("WHERE deleted_at IS NULL"), `partial index predicate: ${idxRow[0]!.sql}`);

  db.run("CREATE TEMP TABLE IF NOT EXISTS radar_list_reps (id INTEGER PRIMARY KEY)");
  const { where } = buildItemsQuery({}, [], false, { userId: null, publicMode: false });
  const outer = feedOuterWhere(where, true);
  const plan = db.all<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT id FROM items ${outer} ORDER BY COALESCE(published_at, first_seen_at) DESC LIMIT 20`);
  const detail = plan.map((r) => r.detail).join(" | ");
  assert.ok(detail.includes("idx_items_active_time"), `outer plan must use idx_items_active_time: ${detail}`);
  assert.ok(!detail.includes("USE TEMP B-TREE FOR ORDER BY"), `outer plan must avoid temp b-tree sort: ${detail}`);
});
