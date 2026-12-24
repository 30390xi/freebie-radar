import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import type { HttpClient } from "../src/server/http.ts";
import { after, before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
// 与 blocked-store.test.ts 一致：本文件要挂 /api/runs，导入 routes.ts 会连带加载推送/调度模块
process.env.NODE_ENV = "test";
process.env.SITE_MODE = "selfhost";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const { migrate, closeDb, all, run } = await import("../src/server/db.ts");
const { registerApi } = await import("../src/server/routes.ts");
const { getRetention, saveRetention } = await import("../src/server/retention.ts");
const { ensureSources, ingestItems, runSource } = await import("../src/server/collectors/index.ts");
type RawItem = import("../src/server/collectors/types.ts").RawItem;

before(() => {
  migrate();
  // 把「插入线」拉满 10 年，让断言与真实时钟脱钩。
  // 插入线是 max(min(itemDays, keptDays), 7) 天（collectors/index.ts 的 staleCutoffMs），
  // 两个 knob 都得抬：只抬 keptDays 的话默认 itemDays=60 会把插入线压在 60 天。
  // fixture 是 2026-12-11 抓的真实响应（最老一条 2026-11-02），60 天窗口到 2027-01-01 就会
  // 把这批帖子判成 stale，本文件的回放断言会「到点自爆」。
  saveRetention({ itemDays: 3650, keptDays: 3650 });
  ensureSources();
});

after(() => {
  closeDb();
});

/** tests/fixtures/v2ex-free.json 是 2026-12-11 从线上 v1 接口真实抓下来的原样响应 */
const V2EX_FREE = readFileSync(new URL("./fixtures/v2ex-free.json", import.meta.url), "utf8");

function fixtureHttp(files: Record<string, string>): HttpClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    raw: async () => {
      throw new Error("unused raw()");
    },
    text: async (url: string) => {
      calls.push(url);
      const body = Object.entries(files).find(([needle]) => url.includes(needle))?.[1];
      if (!body) throw new Error("unexpected url " + url);
      return {
        status: 200,
        url,
        headers: new Headers({ "content-type": "application/json" }),
        body,
        bytes: Buffer.from(body),
        contentType: "application/json",
      };
    },
    json: async <T,>(url: string) => {
      calls.push(url);
      const body = Object.entries(files).find(([needle]) => url.includes(needle))?.[1];
      if (!body) throw new Error("unexpected url " + url);
      const response = {
        status: 200,
        url,
        headers: new Headers({ "content-type": "application/json" }),
        body,
        bytes: Buffer.from(body),
        contentType: "application/json",
      };
      return { status: 200, url, data: JSON.parse(body) as T, response };
    },
  };
}

function lastRun(sourceId: string) {
  return all<{
    fetched: number;
    inserted: number;
    skipped: number;
    drops: string | null;
    status: string;
  }>("SELECT fetched, inserted, skipped, drops, status FROM runs WHERE source_id = ? ORDER BY id DESC LIMIT 1", sourceId)[0]!;
}

function item(over: Partial<RawItem> & { externalId: string; url: string; title: string }): RawItem {
  return { summary: "", author: null, ...over } as RawItem;
}

/**
 * V2EX 三个源「items 一直很小」的误判就来自这里：skipped 是四个出口的和，
 * 只看 inserted=0 / skipped=10 无法区分「抓不到」和「每条都已经在库里」。
 */
test("v2ex 回放：首轮 10 条全入库，第二轮 10 条全走 existing", async () => {
  const http = fixtureHttp({ "node_name=free": V2EX_FREE });

  const first = await runSource("v2ex-free", { http, maxItems: 100, log: () => {} });
  assert.equal(first.fetched, 10);
  assert.equal(first.inserted, 10);
  assert.equal(first.skipped, 0);
  assert.deepEqual(first.drops, { invalid: 0, existing: 0, stale: 0, unique: 0 });
  assert.ok(http.calls.some((u) => u.includes("api/topics/show.json?node_name=free")));

  const second = await runSource("v2ex-free", { http, maxItems: 100, log: () => {} });
  assert.equal(second.fetched, 10);
  assert.equal(second.inserted, 0);
  assert.equal(second.skipped, 10);
  assert.deepEqual(second.drops, { invalid: 0, existing: 10, stale: 0, unique: 0 });

  const row = lastRun("v2ex-free");
  assert.equal(row.status, "ok");
  assert.deepEqual(JSON.parse(row.drops ?? "null"), { invalid: 0, existing: 10, stale: 0, unique: 0 });
});

test("v2ex 映射：published_at 取帖子 created（秒级），不是抓取时间", async () => {
  const rows = all<{ external_id: string; published_at: string; first_seen_at: string }>(
    "SELECT external_id, published_at, first_seen_at FROM items WHERE source_id = 'v2ex-free' ORDER BY CAST(external_id AS INTEGER) DESC",
  );
  const topics = JSON.parse(V2EX_FREE) as { id: number; created: number }[];
  assert.equal(rows.length, topics.length);
  for (const topic of topics) {
    const row = rows.find((r) => r.external_id === String(topic.id));
    assert.ok(row, `topic ${topic.id} 没有入库`);
    assert.equal(row.published_at, new Date(topic.created * 1000).toISOString());
  }
  // 抓取时间只落在 first_seen_at 上
  const newest = rows[0]!;
  assert.ok(newest.first_seen_at >= newest.published_at);
});

test("drops.stale：published_at 早于保留线的条目直接丢，不写库", async () => {
  // 早于插入线 30 天：插入线 = max(min(itemDays, keptDays), 7)（本文件 before() 已拉到 3650），
  // 所以按当前值推导，不写死「400 天前」——否则 before() 一改这条又红。
  const cutoffDays = Math.max(Math.min(getRetention().itemDays, getRetention().keptDays), 7) + 30;
  const old = new Date(Date.now() - cutoffDays * 86_400_000).toISOString();
  const before = all<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE title = '保留线以外的旧帖'")[0]!.n;
  const res = ingestItems("v2ex-deals", [
    item({ externalId: "stale-1", url: "https://www.v2ex.com/t/9", title: "保留线以外的旧帖", publishedAt: old }),
    item({ externalId: "fresh-1", url: "https://www.v2ex.com/t/10", title: "刚发的优惠信息", publishedAt: new Date().toISOString() }),
  ]);
  assert.equal(res.inserted, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.drops.stale, 1);
  assert.equal(res.drops.invalid, 0);
  const stored = all<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE title = '保留线以外的旧帖'")[0]!.n;
  assert.equal(stored, before);
  assert.deepEqual(JSON.parse(lastRun("v2ex-deals").drops ?? "null").stale, 1);
});

test("drops.unique：同一条链接被第二个 externalId 再用时算 unique，不是 existing", async () => {
  const res = ingestItems("v2ex-free", [
    item({ externalId: "dup-a", url: "https://www.v2ex.com/t/555555", title: "同一个链接的第一条" }),
    item({ externalId: "dup-b", url: "https://www.v2ex.com/t/555555", title: "同一个链接的第二条" }),
  ]);
  assert.equal(res.inserted, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.drops.unique, 1);
  assert.equal(res.drops.existing, 0);
});

test("UPDATE existing 撞 url_key 唯一索引：记 drops.unique、整 run 仍 ok，不覆盖被撞行", async () => {
  const seed = ingestItems("v2ex-free", [
    item({ externalId: "issue131-existing", url: "https://www.v2ex.com/t/131001", title: "issue131 原有条目" }),
    item({ externalId: "issue131-target", url: "https://www.v2ex.com/t/131002", title: "issue131 被撞目标" }),
  ]);
  assert.equal(seed.inserted, 2);
  const targetBefore = all<{ id: number; url: string; url_key: string; title: string; summary: string | null }>(
    "SELECT id, url, url_key, title, summary FROM items WHERE source_id = 'v2ex-free' AND external_id = 'issue131-target'",
  )[0]!;

  // externalId 不变 -> 走 existing/UPDATE 分支；url 改成目标行的地址 -> url_key 撞 idx_items_url_key
  const body = JSON.stringify([{
    id: "issue131-existing",
    url: targetBefore.url,
    title: "issue131 链接变更撞索引",
    created: Math.floor(Date.now() / 1000),
  }]);
  const summary = await runSource("v2ex-free", {
    http: fixtureHttp({ "node_name=free": body }),
    maxItems: 100,
    log: () => {},
  });

  assert.equal(summary.status, "ok");
  assert.equal(summary.error, null);
  assert.equal(summary.fetched, 1);
  assert.equal(summary.inserted, 0);
  assert.equal(summary.skipped, 1);
  assert.deepEqual(summary.drops, { invalid: 0, existing: 0, stale: 0, unique: 1 });
  const last = lastRun("v2ex-free");
  assert.equal(last.status, "ok");
  assert.deepEqual(JSON.parse(last.drops ?? "null"), { invalid: 0, existing: 0, stale: 0, unique: 1 });

  const targetAfter = all<{ id: number; url: string; url_key: string; title: string; summary: string | null }>(
    "SELECT id, url, url_key, title, summary FROM items WHERE id = ?",
    targetBefore.id,
  )[0]!;
  assert.deepEqual(targetAfter, targetBefore);
  const existingAfter = all<{ url: string; title: string }>(
    "SELECT url, title FROM items WHERE source_id = 'v2ex-free' AND external_id = 'issue131-existing'",
  )[0]!;
  assert.equal(existingAfter.url, "https://www.v2ex.com/t/131001");
  assert.equal(existingAfter.title, "issue131 原有条目");
});

test("drops.invalid：清洗后空标题/空 URL 在 enrich 就被挡下", async () => {
  const res = ingestItems("v2ex-free", [item({ externalId: "bad-1", url: "https://www.v2ex.com/t/777777", title: "   " })]);
  assert.equal(res.inserted, 0);
  assert.equal(res.skipped, 1);
  assert.equal(res.drops.invalid, 1);
});

/**
 * /api/runs 以前是 `SELECT * FROM runs`，drops 是一段 TEXT 原样往外发。
 * 现在服务端读侧解析成对象，看板与 CI 不用再 parse；坏值/NULL 必须回落 null 而不是 500 ——
 * 老库这一列是 NULL，谁手工改坏一行也不该让整个运行记录列表挂掉。
 */
test("/api/runs：drops 解析成对象，坏 JSON 与 NULL 回落 null 且接口不 500", async () => {
  const app = new Hono();
  registerApi(app);
  const stamp = new Date().toISOString();
  const insertRun = (drops: string | null): number => {
    const info = run(
      `INSERT INTO runs (source_id, started_at, finished_at, status, fetched, inserted, skipped, drops, duration_ms)
       VALUES ('v2ex-free', ?, ?, 'ok', 10, 1, 9, ?, 12)`,
      stamp,
      stamp,
      drops,
    );
    return Number(info.lastInsertRowid);
  };

  const okId = insertRun(JSON.stringify({ invalid: 0, existing: 9, stale: 0, unique: 0 }));
  const badId = insertRun("{not json");
  const nullId = insertRun(null);

  const res = await app.request("/api/runs?limit=200");
  assert.equal(res.status, 200);
  const body = (await res.json()) as { runs: Array<{ id: number; drops: unknown }> };
  const dropsById = new Map(body.runs.map((r) => [r.id, r.drops]));
  assert.deepEqual(dropsById.get(okId), { invalid: 0, existing: 9, stale: 0, unique: 0 });
  assert.equal(dropsById.get(badId), null);
  assert.equal(dropsById.get(nullId), null);
});
