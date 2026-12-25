import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { HttpClient } from "../src/server/http.ts";

process.env.DATABASE_PATH = ":memory:";
process.env.NODE_ENV = "test";
process.env.SITE_MODE = "selfhost";
process.env.ADMIN_TOKEN = "";
process.env.AI_BASE_URL = "";
process.env.PUSH_CHANNEL = "none";
process.env.ENABLE_SCHEDULER = "false";

const { migrate, closeDb, all } = await import("../src/server/db.ts");
const { parseDate } = await import("../src/server/enrich/normalize.ts");
const { rssCollector } = await import("../src/server/collectors/rss.ts");
const { gamerpowerCollector } = await import("../src/server/collectors/gamerpower.ts");
const {
  ensureSources,
  ingestItems,
  isUpcomingAllowFuture,
  resolvePublishedAtForInsert,
  resolvePublishedAtForUpdate,
} = await import("../src/server/collectors/index.ts");
const { saveRetention } = await import("../src/server/retention.ts");

before(() => {
  migrate();
  saveRetention({ itemDays: 3650, keptDays: 3650 });
  ensureSources();
});

after(() => {
  closeDb();
});

function mockHttp(body: string, kind: "text" | "json"): HttpClient {
  return {
    raw: async () => {
      throw new Error("unused raw()");
    },
    text: async (url: string) => {
      if (kind !== "text") throw new Error("unexpected text()");
      return {
        status: 200,
        url,
        headers: new Headers({ "content-type": "application/xml" }),
        body,
        bytes: Buffer.from(body),
        contentType: "application/xml",
      };
    },
    json: async <T,>(url: string) => {
      if (kind !== "json") throw new Error("unexpected json()");
      const data = JSON.parse(body) as T;
      return {
        status: 200,
        url,
        data,
        response: {
          status: 200,
          url,
          headers: new Headers({ "content-type": "application/json" }),
          body,
          bytes: Buffer.from(body),
          contentType: "application/json",
        },
      };
    },
  };
}

test("parseDate：无时区时间按调用方给的偏移解析，带时区与纯日期行为不变", () => {
  // 什么值得买 RSS 原文（无时区，北京时间）
  assert.equal(parseDate("Fri, 25 Dec 2026 09:27:39", { defaultTimeZoneOffsetMinutes: 480 }), "2026-12-25T01:27:39.000Z");
  assert.equal(parseDate("Fri, 25 Dec 2026 11:59:23", { defaultTimeZoneOffsetMinutes: 480 }), "2026-12-25T03:59:23.000Z");
  // ISO 空格分隔无时区
  assert.equal(parseDate("2026-12-25 11:29:58", { defaultTimeZoneOffsetMinutes: 480 }), "2026-12-25T03:29:58.000Z");
  // gamerpower 原值（UTC、空格分隔、无 Z）
  assert.equal(parseDate("2026-12-24 11:06:26", { defaultTimeZoneOffsetMinutes: 0 }), "2026-12-24T11:06:26.000Z");
  // 纯 YYYY-MM-DD 不套偏移
  assert.equal(parseDate("2026-12-25", { defaultTimeZoneOffsetMinutes: 480 }), "2026-12-25T00:00:00.000Z");
  // 明确带时区 / Unix 秒毫秒：行为不变
  assert.equal(parseDate("Wed, 10 Nov 2026 16:24:46 GMT", { defaultTimeZoneOffsetMinutes: 480 }), "2026-11-10T16:24:46.000Z");
  assert.equal(parseDate("2026-12-25T11:29:58+08:00", { defaultTimeZoneOffsetMinutes: 0 }), "2026-12-25T03:29:58.000Z");
  assert.equal(parseDate("2026-12-25T11:29:58Z", { defaultTimeZoneOffsetMinutes: 480 }), "2026-12-25T11:29:58.000Z");
  assert.equal(parseDate(1794329084), new Date(1794329084 * 1000).toISOString());
  // 默认参数下无时区字符串沿用旧解析
  assert.equal(parseDate("Fri, 25 Dec 2026 09:27:39"), new Date("Fri, 25 Dec 2026 09:27:39").toISOString());
});

test("rss 采集：无时区 <pubDate> 按北京时间解析成正确 UTC", async () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>什么值得买</title>
    <item>
      <title>E宝第9款开箱：年度佳作《星之海》0元领</title>
      <link>https://www.smzdm.com/p/294257/</link>
      <pubDate>Fri, 25 Dec 2026 09:27:39</pubDate>
      <description>测试条目</description>
      <guid>294257</guid>
    </item>
  </channel></rss>`;
  const out = await rssCollector.collect({
    sourceId: "rss-smzdm",
    config: { feeds: [{ id: "smzdm", url: "https://www.smzdm.com/rss/" }] },
    cursor: null,
    maxItems: 20,
    http: mockHttp(xml, "text"),
    log: () => {},
  });
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0]!.publishedAt, "2026-12-25T01:27:39.000Z");
});

test("gamerpower 采集：UTC 空格日期转标准 ISO，N/A 与 0000 视为空", async () => {
  const body = JSON.stringify([
    {
      id: 1,
      title: "Test Free Game",
      status: "Active",
      open_giveaway_url: "https://example.com/g/1",
      published_date: "2026-12-24 11:06:26",
      end_date: "2026-12-31 23:59:59",
      platforms: "PC",
      type: "Game",
    },
    {
      id: 2,
      title: "Test No End Date",
      status: "Active",
      open_giveaway_url: "https://example.com/g/2",
      published_date: "0000-00-00 00:00:00",
      end_date: "N/A",
      platforms: "PC",
      type: "Game",
    },
  ]);
  const out = await gamerpowerCollector.collect({
    sourceId: "gamerpower-games",
    config: { query: "type=game", limit: 60 },
    cursor: null,
    maxItems: 60,
    http: mockHttp(body, "json"),
    log: () => {},
  });
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0]!.publishedAt, "2026-12-24T11:06:26.000Z");
  assert.equal(out.items[0]!.expiresAt, "2026-12-31T23:59:59.000Z");
  assert.equal(out.items[1]!.publishedAt, null);
  assert.equal(out.items[1]!.expiresAt, null);
});

test("resolvePublishedAtForInsert：未来时间先减 8h，仍超容差则封顶到 firstSeen", () => {
  const now = Date.parse("2026-12-25T03:30:44.000Z");
  const firstSeen = new Date(now).toISOString();
  assert.equal(
    resolvePublishedAtForInsert("2026-12-25T09:27:39.000Z", firstSeen, now),
    "2026-12-25T01:27:39.000Z",
  );
  assert.equal(resolvePublishedAtForInsert("2026-12-25T23:30:44.000Z", firstSeen, now), firstSeen);
  assert.equal(
    resolvePublishedAtForInsert("2026-12-24T11:06:26.000Z", firstSeen, now),
    "2026-12-24T11:06:26.000Z",
  );
  assert.equal(resolvePublishedAtForInsert(null, firstSeen, now), null);
  assert.equal(resolvePublishedAtForInsert("not a date", firstSeen, now), null);
  assert.equal(
    resolvePublishedAtForInsert("2026-12-30T00:00:00.000Z", firstSeen, now, { allowFuture: true }),
    "2026-12-30T00:00:00.000Z",
  );
});

test("resolvePublishedAtForUpdate：老帖刷新 pubDate 不会顶帖，合理更早修正才采纳", () => {
  const firstSeen = "2026-12-21T07:37:00.000Z";
  const existing = "2026-12-21T07:37:00.000Z";
  const now = Date.parse("2026-12-25T03:31:00.000Z");
  // 异次元老帖 12-25 被上游刷新 pubDate → 保留 12-21 原值
  assert.equal(resolvePublishedAtForUpdate(existing, "2026-12-25T03:30:58.000Z", firstSeen, now), existing);
  // 即使只晚 20 分钟也不允许往更晚刷
  assert.equal(resolvePublishedAtForUpdate(existing, "2026-12-21T07:57:00.000Z", firstSeen, now), existing);
  // 上游把错误时间修正得更早（时区纠正）→ 采纳
  assert.equal(
    resolvePublishedAtForUpdate(
      "2026-12-25T09:27:39.000Z",
      "2026-12-25T01:27:39.000Z",
      "2026-12-25T01:29:41.000Z",
      Date.parse("2026-12-25T04:00:00.000Z"),
    ),
    "2026-12-25T01:27:39.000Z",
  );
  // existing 为空：正常过去时间补齐；晚于 firstSeen+15min 不填
  assert.equal(resolvePublishedAtForUpdate(null, "2026-12-21T07:37:00.000Z", firstSeen, now), "2026-12-21T07:37:00.000Z");
  assert.equal(resolvePublishedAtForUpdate(null, "2026-12-25T03:30:58.000Z", firstSeen, now), null);
  assert.equal(
    resolvePublishedAtForUpdate(null, "2026-12-30T00:00:00.000Z", firstSeen, now, { allowFuture: true }),
    "2026-12-30T00:00:00.000Z",
  );
});

test("isUpcomingAllowFuture：只对 Epic 官方预告标题放行", () => {
  assert.equal(isUpcomingAllowFuture("epic-free", "【即将免费】某游戏"), true);
  assert.equal(isUpcomingAllowFuture("epic-free", "【本周免费】某游戏"), false);
  assert.equal(isUpcomingAllowFuture("rss-iplaysoft", "支付宝红包，又疯狂“加码”送钱了！"), false);
  assert.equal(isUpcomingAllowFuture("rss-smzdm", "某活动预告"), false);
});

test("入库路径：未来时间入库被归一，老帖刷新顶帖被拦截", () => {
  const now = Date.now();
  const oldPublished = new Date(now - 4 * 86_400_000).toISOString();
  ingestItems("rss-iplaysoft", [
    {
      externalId: "iplay-old-post",
      url: "https://www.iplaysoft.com/old-post",
      title: "支付宝红包，又疯狂“加码”送钱了！",
      summary: "",
      publishedAt: oldPublished,
    },
  ]);
  const row1 = all<{ published_at: string }>(
    "SELECT published_at FROM items WHERE source_id = 'rss-iplaysoft' AND external_id = 'iplay-old-post'",
  )[0]!;
  assert.equal(row1.published_at, oldPublished);

  const refreshed = new Date(now - 60_000).toISOString();
  ingestItems("rss-iplaysoft", [
    {
      externalId: "iplay-old-post",
      url: "https://www.iplaysoft.com/old-post",
      title: "支付宝红包，又疯狂“加码”送钱了！",
      summary: "",
      publishedAt: refreshed,
    },
  ]);
  const row2 = all<{ published_at: string }>(
    "SELECT published_at FROM items WHERE source_id = 'rss-iplaysoft' AND external_id = 'iplay-old-post'",
  )[0]!;
  assert.equal(row2.published_at, oldPublished);

  const future = new Date(now + 6 * 3_600_000).toISOString();
  ingestItems("rss-smzdm", [
    {
      externalId: "smzdm-future",
      url: "https://www.smzdm.com/p/294257/",
      title: "E宝第9款开箱：年度佳作《星之海》0元领",
      summary: "",
      publishedAt: future,
    },
  ]);
  const row3 = all<{ published_at: string }>(
    "SELECT published_at FROM items WHERE source_id = 'rss-smzdm' AND external_id = 'smzdm-future'",
  )[0]!;
  assert.equal(row3.published_at, new Date(Date.parse(future) - 8 * 3_600_000).toISOString());
});
