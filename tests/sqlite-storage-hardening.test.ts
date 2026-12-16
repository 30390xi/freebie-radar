import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const blockedStore = await import("../src/server/enrich/blocked-store.ts");
const retention = await import("../src/server/retention.ts");

test("db：closeDb() 重开连接后归零 excludedWriteCount，避免 dbRevision() 冻在 0", () => {
  db.closeDb();
  db.migrate();
  db.excludeWritesFromRevision(500);
  db.closeDb();
  db.migrate();

  const revBefore = db.dbRevision();
  db.run(
    "INSERT INTO settings (key, value, updated_at) VALUES ('b5_rev_probe', '1', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    new Date().toISOString(),
  );
  assert.notEqual(db.dbRevision(), revBefore);
});

test("db：tx() 内调用 closeDb() 后 txDepth 归零不减成负数，重连后 migrate() 与嵌套事务正常", () => {
  db.closeDb();
  db.migrate();
  assert.throws(() => {
    db.tx(() => {
      db.closeDb();
    });
  });

  // 若 txDepth 被 finally 减成 -1，嵌套事务或 migrate() 状态会错乱；此处必须正常通过
  db.migrate();
  const nestedVal = db.tx(() => db.tx(() => 42));
  assert.equal(nestedVal, 42);
});

test("db：splitSqlStatements 正确处理块注释、触发器内 CASE...END 与反引号/方括号标识符", () => {
  const sql = `
    /* 注释内含分号; 不应切断语句 */
    ALTER TABLE items ADD COLUMN demo_col TEXT;
    CREATE TRIGGER IF NOT EXISTS trg_case_demo
    AFTER UPDATE ON items
    BEGIN
      UPDATE items SET score = CASE WHEN NEW.score > 100 THEN 100 ELSE NEW.score END WHERE id = NEW.id;
    END;
    CREATE TRIGGER IF NOT EXISTS trg_quoted_case
    AFTER INSERT ON items
    BEGIN
      UPDATE items SET \`case\` = NEW.[case] WHERE id = NEW.id;
    END;
    CREATE INDEX IF NOT EXISTS idx_demo_col ON items(demo_col);
  `;
  const stmts = db.splitSqlStatements(sql);
  assert.equal(stmts.length, 4);
  assert.match(stmts[0]!, /ALTER TABLE items ADD COLUMN demo_col TEXT/i);
  assert.match(stmts[1]!, /^CREATE TRIGGER IF NOT EXISTS trg_case_demo[\s\S]*END$/i);
  assert.match(stmts[2]!, /^CREATE TRIGGER IF NOT EXISTS trg_quoted_case[\s\S]*END$/i);
  assert.match(stmts[3]!, /^CREATE INDEX IF NOT EXISTS idx_demo_col/i);
});

test("blocked-store：补算阶段 >500 个 id 按 BLOCK_SCAN_BATCH 分块查询并完整落表", async () => {
  db.closeDb();
  db.migrate();
  db.run("DELETE FROM items");
  db.run("DELETE FROM block_rules");
  db.run("DELETE FROM blocked_items");
  db.run("DELETE FROM blocked_keyword_items");

  const nowIso = new Date().toISOString();
  const futureIso = new Date(Date.now() + 60_000).toISOString();
  db.run(
    "INSERT INTO block_rules (pattern, mode, scope, enabled, created_at) VALUES ('^b5_patch_hit_', 'regex', 'all', 1, ?)",
    nowIso,
  );
  const insertItem = db.getDb().prepare(
    `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, starred, first_seen_at, last_seen_at, published_at)
     VALUES ('v2ex-free', ?, ?, ?, ?, ?, 'vps', 'freebie', 50, 1, 'free', 'active', 0, ?, ?, ?)`,
  );
  db.tx(() => {
    for (let i = 1; i <= 520; i += 1) {
      // last_seen_at 设为未来时间，使 rebuildRegexBlocked 补算阶段通过 WHERE last_seen_at >= startedIso 一次性捞出全部 520 条
      insertItem.run(
        `b5-blk-${i}`,
        `https://example.com/b5-blk/${i}`,
        `example.com/b5-blk/${i}`,
        `b5_patch_hit_${i}`,
        `b5-blk-key-${i}`,
        nowIso,
        futureIso,
        nowIso,
      );
    }
  });

  const conn = db.getDb();
  const origPrepare = conn.prepare.bind(conn);
  const inClauseCounts: number[] = [];
  conn.prepare = ((sql: string) => {
    if (sql.startsWith("SELECT id, source_id, title, summary FROM items WHERE id IN (")) {
      const qCount = (sql.match(/\?/g) ?? []).length;
      inClauseCounts.push(qCount);
    }
    return origPrepare(sql);
  }) as typeof conn.prepare;

  try {
    await blockedStore.rebuildRegexBlocked();
  } finally {
    conn.prepare = origPrepare;
  }

  // 520 条必须拆成 2 批（500 + 20），单条 SQL 占位符不得超过 BLOCK_SCAN_BATCH
  assert.deepEqual(inClauseCounts, [blockedStore.BLOCK_SCAN_BATCH, 20]);
  const blockedCount = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM blocked_items")?.n ?? 0;
  assert.equal(blockedCount, 520);
});

test("retention：所有 slice: true 清理计划均可解析出表名与条件，且 >500 条过期 items 实际走分片删除", () => {
  const slicedPlans = retention.slicedCleanupPlans();
  assert.ok(slicedPlans.length >= 5);
  const itemsSliced = slicedPlans.filter((p) => p.parsed?.table === "items");
  assert.equal(itemsSliced.length, 3);
  for (const plan of slicedPlans) {
    assert.ok(plan.parsed, `slice: true 计划「${plan.label}」未能被 parseSlicedDeleteSql 解析`);
    assert.ok(plan.parsed.table.length > 0);
    assert.ok(plan.parsed.where.trim().length > 0);
  }

  db.closeDb();
  db.migrate();
  db.run("DELETE FROM items");
  const oldIso = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const stmt = db.getDb().prepare(
    `INSERT INTO items (source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, starred, first_seen_at, last_seen_at, published_at)
     VALUES ('v2ex-free', ?, ?, ?, ?, ?, 'vps', 'freebie', 50, 1, 'free', 'active', ?, ?, ?, ?)`,
  );
  db.tx(() => {
    for (let i = 1; i <= 520; i += 1) {
      stmt.run(
        `b5-ret-${i}`,
        `https://example.com/b5-ret/${i}`,
        `example.com/b5-ret/${i}`,
        `过期测试 ${i}`,
        `b5-ret-key-${i}`,
        i === 1 ? 1 : 0,
        oldIso,
        oldIso,
        oldIso,
      );
    }
  });

  const conn = db.getDb();
  const origPrepare = conn.prepare.bind(conn);
  let itemsSlicedDeleteExecs = 0;
  let itemsUnslicedDeleteExecs = 0;
  conn.prepare = ((sql: string) => {
    if (/^\s*DELETE\s+FROM\s+items\s+WHERE\s+rowid\s+IN\s*\(\s*SELECT\s+rowid\s+FROM\s+items\b[\s\S]*\bLIMIT\s+500\s*\)/i.test(sql)) {
      itemsSlicedDeleteExecs += 1;
    } else if (/^\s*DELETE\s+FROM\s+items\b/i.test(sql)) {
      itemsUnslicedDeleteExecs += 1;
    }
    return origPrepare(sql);
  }) as typeof conn.prepare;

  try {
    const report = retention.runCleanup({ ...retention.DEFAULT_RETENTION, itemDays: 30 }, false);
    assert.equal(report.deleted["过期非福利条目"], 519);
    assert.equal(report.remaining, 1);
  } finally {
    conn.prepare = origPrepare;
  }

  // 519 条过期非福利条目走 2 片（500 + 19），另 2 条 items 计划各跑 1 片（0 行）→ 共 4 次分片删除，0 次回退整表删除
  assert.equal(itemsSlicedDeleteExecs, 4);
  assert.equal(itemsUnslicedDeleteExecs, 0);
});
