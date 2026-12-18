import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

process.env.DATABASE_PATH = ":memory:";
process.env.TRUST_PROXY = "false";
process.env.RATE_LIMIT_ENABLED = "false";

const { migrate, run, closeDb } = await import("../src/server/db.ts");
const { registerSecurity } = await import("../src/server/security.ts");
const { registerApi, externalQuotaForTests } = await import("../src/server/routes.ts");
const { searchExternal } = await import("../src/server/external/index.ts");
const { urlKey } = await import("../src/server/enrich/normalize.ts");

describe("PR-B: public-mode DoS & external search isolation hardening", () => {
  before(() => {
    migrate();
  });
  after(() => {
    closeDb();
  });

  it("caps per-IP inFlight at 4 so a single slow IP cannot starve other callers", async () => {
    const app = new Hono();
    registerSecurity(app);

    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    app.get("/api/slow", async (c) => {
      await gate;
      return c.json({ ok: true });
    });
    app.get("/api/fast", (c) => c.json({ ok: true }));

    const envFor = (ip: string) => ({ incoming: { socket: { remoteAddress: ip } } });

    const pendingA = Array.from({ length: 4 }, () =>
      app.request("http://localhost/api/slow", {}, envFor("198.51.100.10")),
    );
    await new Promise((r) => setTimeout(r, 20));

    const blockedA = await app.request("http://localhost/api/fast", {}, envFor("198.51.100.10"));
    assert.equal(blockedA.status, 429);

    const allowedB = await app.request("http://localhost/api/fast", {}, envFor("198.51.100.20"));
    assert.equal(allowedB.status, 200);

    release();
    const settled = await Promise.all(pendingA);
    assert.ok(settled.every((r) => r.status === 200));
  });

  it("ignores spoofed X-Forwarded-For on /api/external/search when TRUST_PROXY=false", async () => {
    externalQuotaForTests.clear();
    const app = new Hono();
    registerApi(app);

    const env = { incoming: { socket: { remoteAddress: "203.0.113.5" } } };
    for (let i = 1; i <= 8; i++) {
      const res = await app.request(
        `http://localhost/api/external/search?q=test${i}&providers=nonexistent`,
        { headers: { "x-forwarded-for": `1.2.3.${i}` } },
        env,
      );
      assert.equal(res.status, 200);
      await res.text();
    }
    const ninth = await app.request(
      "http://localhost/api/external/search?q=test9&providers=nonexistent",
      { headers: { "x-forwarded-for": "1.2.3.99" } },
      env,
    );
    assert.equal(ninth.status, 429);
    assert.equal(externalQuotaForTests.size, 1);
  });

  it("excludes GUEST_HIDDEN_CATEGORIES and soft-deleted items in attachExisting and clears stale cached IDs", async () => {
    const now = new Date().toISOString();
    const panUrl = "https://pan.example.com/s/secret-pan-123";
    const deletedUrl = "https://example.com/deleted-deal-456";
    const publicUrl = "https://example.com/public-deal-789";

    run(
      `INSERT INTO items (source_id, external_id, title, url, url_key, category, status, first_seen_at, last_seen_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL)`,
      "src-test", "ext-pan", "Pan Item", panUrl, urlKey(panUrl), "pan", now, now,
    );
    run(
      `INSERT INTO items (source_id, external_id, title, url, url_key, category, status, first_seen_at, last_seen_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      "src-test", "ext-del", "Deleted Item", deletedUrl, urlKey(deletedUrl), "tool", now, now, now,
    );
    run(
      `INSERT INTO items (source_id, external_id, title, url, url_key, category, status, first_seen_at, last_seen_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL)`,
      "src-test", "ext-pub", "Public Item", publicUrl, urlKey(publicUrl), "tool", now, now,
    );

    run("UPDATE external_providers SET enabled = 1, config = '{}' WHERE id = 'pansou'");
    const s = "{}";
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    const exactQKey = `cachedquery|30|${h.toString(36)}|r2`;
    const staleHits = [
      { provider: "pansou", title: "Pan", url: panUrl, existingItemId: 99999 },
      { provider: "pansou", title: "Del", url: deletedUrl, existingItemId: 99999 },
      { provider: "pansou", title: "Pub", url: publicUrl, existingItemId: 99999 },
    ];
    run(
      `INSERT OR REPLACE INTO external_cache (provider, q_key, hits, fetched_at) VALUES (?, ?, ?, ?)`,
      "pansou", exactQKey, JSON.stringify(staleHits), now,
    );

    const guestEvents: Array<Record<string, unknown>> = [];
    await searchExternal(
      { query: "cachedquery", limit: 30, providerIds: ["pansou"], hiddenCategories: ["pan", "course"] },
      (ev) => { guestEvents.push(ev as unknown as Record<string, unknown>); },
    );
    const guestProv = guestEvents.find((e) => e.type === "provider")?.value as { hits: Array<{ title: string; existingItemId: number | null }> };
    assert.ok(guestProv);
    assert.equal(guestProv.hits.find((h) => h.title === "Pan")?.existingItemId, null);
    assert.equal(guestProv.hits.find((h) => h.title === "Del")?.existingItemId, null);
    assert.ok((guestProv.hits.find((h) => h.title === "Pub")?.existingItemId ?? 0) > 0);

    const userEvents: Array<Record<string, unknown>> = [];
    await searchExternal(
      { query: "cachedquery", limit: 30, providerIds: ["pansou"], hiddenCategories: [] },
      (ev) => { userEvents.push(ev as unknown as Record<string, unknown>); },
    );
    const userProv = userEvents.find((e) => e.type === "provider")?.value as { hits: Array<{ title: string; existingItemId: number | null }> };
    assert.ok((userProv.hits.find((h) => h.title === "Pan")?.existingItemId ?? 0) > 0);
    assert.equal(userProv.hits.find((h) => h.title === "Del")?.existingItemId, null);
  });

  it("excludes soft-deleted items from GET /api/me/block-rules stats", async () => {
    const now = new Date().toISOString();
    run(
      `INSERT INTO users (linuxdo_id, username, name, avatar_url, trust_level, rss_token, created_at, last_login_at)
       VALUES (4242, 'tester42', 'Tester', '', 1, 'rss-tok-42', ?, ?)`,
      now, now,
    );
    const { get } = await import("../src/server/db.ts");
    const user = get<{ id: number }>("SELECT id FROM users WHERE username = 'tester42'")!;
    run(
      `INSERT INTO user_block_rules (user_id, pattern, mode, scope, enabled, created_at)
       VALUES (?, 'spamword', 'keyword', 'all', 1, ?)`,
      user.id, now,
    );
    run(
      `INSERT INTO items (source_id, external_id, title, url, url_key, category, status, first_seen_at, last_seen_at, deleted_at)
       VALUES ('src-test', 'br-1', 'Active spamword deal', 'https://example.com/br1', 'example.com/br1', 'tool', 'active', ?, ?, NULL)`,
      now, now,
    );
    run(
      `INSERT INTO items (source_id, external_id, title, url, url_key, category, status, first_seen_at, last_seen_at, deleted_at)
       VALUES ('src-test', 'br-2', 'Deleted spamword deal', 'https://example.com/br2', 'example.com/br2', 'tool', 'active', ?, ?, ?)`,
      now, now, now,
    );

    const app = new Hono();
    registerApi(app);
    const sid = "test-session-token-42";
    run(
      "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
      sid,
      user.id,
      new Date(Date.now() + 3_600_000).toISOString(),
      now,
    );
    const res = await app.request("http://localhost/api/me/block-rules", {
      headers: { Cookie: `radar_session=${sid}` },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { rules: Array<{ hits: number }>; totalBlocked: number };
    assert.equal(data.rules[0]?.hits, 1);
    assert.equal(data.totalBlocked, 1);
  });
});
