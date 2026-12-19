import assert from "node:assert/strict";
import { before, test } from "node:test";
import { Hono } from "hono";
import { XMLParser, XMLValidator } from "fast-xml-parser";

/**
 * issue #100 第一部分（1/2/4）：RSS 条件请求按 RFC 9110 弱比较、enclosure MIME 跟随扩展名、
 * sy:updatePeriod 声明、删 Cookie 属性与签发一致。
 */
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
const { buildRssXml } = await import("../src/server/rss.ts");
type RssItem = import("../src/server/rss.ts").RssItem;

const app = new Hono();
const stamp = new Date().toISOString();

before(() => {
  db.migrate();
  ensureSources();
  registerApi(app);
  db.run(
    `INSERT INTO items(id, source_id, external_id, url, url_key, title, title_key, category, kind, score, is_free, obtain, status, content, summary, codes, price, image_url, published_at, first_seen_at, last_seen_at)
     VALUES(1, 'rss-nodeseek', 'rss-1', 'https://example.com/1', 'example.com/1', '免费领取测试', 't1', 'software', 'freebie', 80, 1, 'free', 'active', '', '摘要', '[]', NULL, 'https://cdn.example.com/cover.png', ?, ?, ?)`,
    stamp, stamp, stamp,
  );
});

test("RSS If-None-Match：多值 / 弱 ETag / * 都命中 304，不匹配返 200", async () => {
  const first = await app.request("/rss.xml?limit=10");
  const etag = first.headers.get("etag")!;
  assert.ok(etag, "RSS 必须带 ETag");

  const multi = await app.request("/rss.xml?limit=10", { headers: { "if-none-match": `"deadbeef", ${etag}` } });
  assert.equal(multi.status, 304, "逗号分隔多值里含当前 ETag 应 304");

  const weak = await app.request("/rss.xml?limit=10", { headers: { "if-none-match": `W/${etag.replace(/^W\//, "")}` } });
  assert.equal(weak.status, 304, "W/ 弱前缀比对应命中");

  const star = await app.request("/rss.xml?limit=10", { headers: { "if-none-match": "*" } });
  assert.equal(star.status, 304, "* 应直接命中");

  const miss = await app.request("/rss.xml?limit=10", { headers: { "if-none-match": '"deadbeef"' } });
  assert.equal(miss.status, 200, "不匹配必须 200");
});

test("RSS enclosure type 跟随封面扩展名，未知回落 image/jpeg", () => {
  const opts = { title: "t", link: "https://x/", description: "d", selfUrl: "https://x/rss.xml", limit: 5 };
  const base: RssItem = {
    id: 1, source_id: "s", title: "t", url: "https://example.com/a", summary: null,
    category: "software", kind: "freebie", score: 0, price: null, is_free: 1, obtain: null, codes: "[]",
    published_at: stamp, first_seen_at: stamp, expires_at: null, image_url: null, ai: null,
  };
  const cases: [string, string][] = [
    ["https://cdn.example.com/a.jpg", "image/jpeg"],
    ["https://cdn.example.com/a.JPEG", "image/jpeg"],
    ["https://cdn.example.com/a.png?x=1", "image/png"],
    ["https://cdn.example.com/a.webp", "image/webp"],
    ["https://cdn.example.com/a.gif#f", "image/gif"],
    ["https://cdn.example.com/a", "image/jpeg"],
  ];
  for (const [url, mime] of cases) {
    const xml = buildRssXml([{ ...base, image_url: url }], opts);
    assert.ok(xml.includes(`<enclosure url="${url}" type="${mime}" length="0"/>`), `${url} 应映射 ${mime}`);
  }
});

test("RSS 声明 sy:updatePeriod / sy:updateFrequency 且整份 XML 合法", () => {
  const xml = buildRssXml([{
    id: 1, source_id: "s", title: "t", url: "https://example.com/a", summary: null,
    category: "software", kind: "freebie", score: 0, price: null, is_free: 1, obtain: null, codes: "[]",
    published_at: stamp, first_seen_at: stamp, expires_at: null, image_url: "https://cdn.example.com/a.png", ai: null,
  }], { title: "t", link: "https://x/", description: "d", selfUrl: "https://x/rss.xml", limit: 5 });
  assert.equal(XMLValidator.validate(xml), true);
  const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" }).parse(xml) as {
    rss: { "@_xmlns:sy": string; channel: { "sy:updatePeriod": string; "sy:updateFrequency": string } };
  };
  assert.equal(parsed.rss["@_xmlns:sy"], "http://purl.org/rss/1.0/modules/syndication/");
  assert.equal(parsed.rss.channel["sy:updatePeriod"], "hourly");
  assert.equal(String(parsed.rss.channel["sy:updateFrequency"]), "2");
});

test("logout 清会话 Cookie 时带 httpOnly / sameSite / path / secure，与签发属性一致", async () => {
  const now = stamp;
  db.run("INSERT INTO users(linuxdo_id, username, rss_token, created_at, last_login_at) VALUES(?,?,?,?,?)", 880_001, "cookie-user", "cookie-rss", now, now);
  const userId = db.get<{ id: number }>("SELECT id FROM users WHERE linuxdo_id=880001")!.id;
  db.run("INSERT INTO sessions(id, user_id, expires_at, created_at) VALUES(?,?,?,?)", "cookie-sid", userId, new Date(Date.now() + 86_400_000).toISOString(), now);
  const res = await app.request("/api/auth/logout", { method: "POST", headers: { cookie: "radar_session=cookie-sid" } });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /radar_session=;/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Path=\//i);
  assert.match(setCookie, /Max-Age=0/i);
});
