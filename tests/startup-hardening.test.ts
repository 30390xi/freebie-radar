import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

/**
 * issue #94 启动加固：
 * 1) ensureSources 整段一个事务 —— 中途失败整段回滚，不留下「建了一半的种子行」；
 * 2) source_seed_versions 缺表自愈 —— uv 已过 34 但缺这张表的半成品库能靠 v58 迁移起来。
 */
process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { ensureSources, SEEDS } = await import("../src/server/collectors/index.ts");
const { config } = await import("../src/server/config.ts");

const scratchDir = join(process.cwd(), "tests", `.tmp-startup-hardening-${process.pid}`);
mkdirSync(scratchDir, { recursive: true });
const mutableConfig = config as unknown as { databasePath: string };
const useFileDb = (name: string): { close: () => void } => {
  const path = join(scratchDir, `${name}.db`);
  mutableConfig.databasePath = path;
  db.closeDb();
  return {
    close: () => {
      db.closeDb();
      mutableConfig.databasePath = ":memory:";
      for (const suffix of ["", "-wal", "-shm"]) {
        try {
          rmSync(`${path}${suffix}`, { force: true });
        } catch {
          /* 文件可能不存在 */
        }
      }
    },
  };
};

before(() => {
  db.migrate();
});

after(() => {
  try {
    rmSync(scratchDir, { recursive: true, force: true });
  } catch {
    /* 目录可能已删 */
  }
});

test("ensureSources 整段一个事务：中途失败时 sources 与 source_seed_versions 一起回滚", () => {
  const first = { id: "tx-probe-a", name: "事务探针 A", kind: "rss", config: {} };
  // 第二个种子 name 缺失，触发 sources.name 的 NOT NULL 约束失败
  const second = { id: "tx-probe-b", name: null, kind: "rss", config: {} } as unknown as typeof first;
  assert.throws(() => ensureSources([first, second]), /NOT NULL/i);

  assert.equal(db.get("SELECT id FROM sources WHERE id = 'tx-probe-a'"), undefined, "第一条种子行必须随事务回滚");
  assert.equal(
    db.get("SELECT source_id FROM source_seed_versions WHERE source_id = 'tx-probe-a'"),
    undefined,
    "第一条种子版本行必须随事务回滚",
  );
  assert.equal(db.get("SELECT id FROM sources WHERE id = 'tx-probe-b'"), undefined);
});

test("ensureSources 正常路径：所有种子行与版本行都在", () => {
  ensureSources();
  const sourceIds = new Set(db.all<{ id: string }>("SELECT id FROM sources").map((r) => r.id));
  const versionIds = new Set(db.all<{ source_id: string }>("SELECT source_id FROM source_seed_versions").map((r) => r.source_id));
  for (const seed of SEEDS) {
    assert.ok(sourceIds.has(seed.id), `sources 缺少种子 ${seed.id}`);
    assert.ok(versionIds.has(seed.id), `source_seed_versions 缺少种子 ${seed.id}`);
  }
});

test("v58 缺表自愈：uv=57 且缺 source_seed_versions 的库启动后建表，ensureSources 不抛错且可重放", () => {
  const scratch = useFileDb("v58-missing-seed-versions");
  try {
    db.migrate();
    db.run("DROP TABLE source_seed_versions");
    db.run("PRAGMA user_version = 57");
    assert.equal(db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_seed_versions'"), undefined);

    db.closeDb();
    assert.equal(db.migrate(), db.MIGRATION_VERSION, "uv=57 的库必须跑到最新一版");
    assert.ok(
      db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_seed_versions'"),
      "v58 必须把 source_seed_versions 建回来",
    );
    assert.doesNotThrow(() => ensureSources());

    // 第二次启动：同一个文件重新打开，仍然正常（可重放）
    db.closeDb();
    assert.equal(db.migrate(), db.MIGRATION_VERSION);
    assert.ok(
      db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_seed_versions'"),
    );
  } finally {
    scratch.close();
  }
});
