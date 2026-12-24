import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";

process.env.CLUSTER_CACHE_TTL_MS = "1";
process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.NODE_ENV = "test";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const db = await import("../src/server/db.ts");
const { registerApi, clusterBuildStats, resetClusterIndexCacheForTests } = await import("../src/server/routes.ts");
const { ensureSources } = await import("../src/server/collectors/index.ts");

const app = new Hono();
db.migrate();
ensureSources();
registerApi(app);

const stamp = new Date().toISOString();
const insertItem = (id: number, title: string, titleKey: string, category: string, score: number) =>
  db.run(
    `INSERT INTO items(id, source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, first_seen_at, last_seen_at, published_at)
     VALUES(?, 'rss-nodeseek', ?, ?, ?, ?, ?, ?, 'freebie', ?, 1, 'free', 'active', ?, ?, ?)`,
    id,
    `fp-${id}`,
    `https://example.com/fp/${id}`,
    `example.com/fp/${id}`,
    title,
    titleKey,
    category,
    score,
    stamp,
    stamp,
    stamp,
  );
const expire = () => new Promise((r) => setTimeout(r, 8));
let limitSeq = 20;
const listIds = async () => {
  const res = await app.request("http://127.0.0.1/api/items?limit=" + (++limitSeq));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.items.length > 0, "list must be non-empty so clustering code path actually runs");
  return body.items.map((i: { id: number }) => i.id).sort((a: number, b: number) => a - b);
};

test("unchanged dbRevision skips fingerprint GROUP BY scan on TTL expiry; real writes rescan and rebuild", async () => {
  db.run("DELETE FROM items");
  resetClusterIndexCacheForTests();
  insertItem(1, "Epic 喜加一免费游戏大作标题", "fp-title-1", "game", 80);
  insertItem(2, "某云服务免费试用额度福利", "fp-title-2", "cloud", 70);
  insertItem(3, "开源项目限免授权领取活动", "fp-title-3", "software", 60);

  await listIds();
  await expire();
  await listIds();
  const afterBaseScan = clusterBuildStats().fingerprintScans;
  const afterBaseBuild = clusterBuildStats().builds;

  // Second TTL expiry with ZERO writes: must reuse fingerprint cache and perform ZERO scans.
  await expire();
  await listIds();
  assert.equal(
    clusterBuildStats().fingerprintScans,
    afterBaseScan,
    "TTL expiry with unchanged dbRevision must not run clusterFingerprints GROUP BY scan",
  );
  assert.equal(clusterBuildStats().builds, afterBaseBuild, "no rebuild when data unchanged");

  // Real write bumps dbRevision -> fingerprint scan runs once and only affected group rebuilds with fresh data.
  insertItem(4, "全新云主机限时白嫖活动上线", "fp-title-4", "cloud", 95);
  await expire();
  await listIds();
  assert.equal(
    clusterBuildStats().fingerprintScans,
    afterBaseScan + 1,
    "TTL expiry after a real write must run exactly one fingerprint scan",
  );
  assert.ok(clusterBuildStats().lastRebuilt.includes("freebie::cloud"), "changed cloud group must rebuild");

  // After rescan, another TTL expiry without further writes must again skip scans.
  const scansAfterWrite = clusterBuildStats().fingerprintScans;
  await expire();
  await listIds();
  assert.equal(clusterBuildStats().fingerprintScans, scansAfterWrite, "subsequent unchanged TTL skips scan again");

  // Score update changes dbRevision -> rebuilds to reflect fresh score.
  db.run("UPDATE items SET score = 99 WHERE id = 3");
  await expire();
  await listIds();
  assert.ok(clusterBuildStats().fingerprintScans > scansAfterWrite, "score update triggers fingerprint scan");
});
