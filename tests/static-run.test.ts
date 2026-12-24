import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { runStaticRadar, type StaticFeed, type StaticState } from "../src/server/static-run.ts";

const FIXTURE = {
  sources: [
    {
      id: "epic-free",
      items: [
        {
          externalId: "epic-1",
          url: "https://store.epicgames.com/zh-CN/p/knightica?utm_source=test",
          title: "Epic 本周喜加一：《斗阵骑士 Knightica》免费领取",
          summary: "包含特殊字符 &amp; &lt;tag&gt; \"quote\" 'apos' ]]> 与控制码 \u001b[32m绿色\u001b[0m",
          publishedAt: "2026-12-20T10:00:00.000Z",
          expiresAt: "2099-12-31T23:59:59.000Z",
          tags: ["epic", "free"],
        },
        {
          externalId: "epic-2",
          url: "https://example.com/offer/ai-credits",
          title: "免费领取 CloudBox 50 美元 AI API 额度",
          summary: "新用户注册即送 $50 免费额度，限时活动",
          publishedAt: "2026-12-21T08:00:00.000Z",
          tags: ["ai"],
        },
      ],
    },
    {
      id: "v2ex-free",
      items: [
        {
          externalId: "v2-dup",
          url: "https://www.v2ex.com/t/999001",
          title: "《斗阵骑士》本周免费领",
          summary: "重复报道同款喜加一游戏，应被跨源去重折叠",
          publishedAt: "2026-12-20T11:00:00.000Z",
        },
        {
          externalId: "v2-noise",
          url: "https://www.v2ex.com/t/999002",
          title: "请问哪里有免费领的 API 额度？",
          summary: "求助帖，应被规则初筛过滤",
          publishedAt: "2026-12-20T12:00:00.000Z",
        },
      ],
    },
  ],
};

function makeTempFixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "radar-static-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixturePath = join(dir, "fixture.json");
  writeFileSync(fixturePath, JSON.stringify(FIXTURE), "utf8");
  return { dir, fixturePath };
}

test("static-run: 离线 fixture 输出合法 feed.json / rss.xml 并正确去重与转义", async (t) => {
  const { dir, fixturePath } = makeTempFixture(t);
  const outDir = join(dir, "out");
  const now = new Date("2026-12-24T06:00:00.000Z");

  const res = await runStaticRadar({
    outDir,
    fixturePath,
    siteUrl: "https://example.invalid/my-radar",
    title: "Test Radar <Static & Clean>",
    description: "Feed & description \"quoted\"",
    limit: 10,
    disableAi: true,
    now,
    log: () => {},
  });

  assert.equal(res.wroteFiles, true);
  assert.equal(existsSync(join(outDir, "feed.json")), true);
  assert.equal(existsSync(join(outDir, "rss.xml")), true);
  assert.equal(existsSync(join(outDir, "state.json")), true);

  const feed = JSON.parse(readFileSync(join(outDir, "feed.json"), "utf8")) as StaticFeed;
  assert.equal(feed.version, 1);
  assert.equal(feed.mode, "static");
  assert.equal(feed.aiEnabled, false);
  assert.equal(feed.generatedAt, now.toISOString());
  assert.equal(feed.sourceCount, 2);
  assert.deepEqual(feed.failedSources, []);
  assert.equal(feed.filteredNoise, 1, "求助帖应被噪声规则拦截");
  assert.equal(feed.skippedDuplicate, 1, "跨源重复的《斗阵骑士》应被折叠为 1 条");
  assert.equal(feed.count, 2);
  assert.equal(feed.items.length, 2);

  for (const item of feed.items) {
    assert.equal(typeof item.id, "string");
    assert.equal(item.id.length, 16);
    assert.equal(typeof item.numericId, "number");
    assert.equal(item.numericId > 0, true);
    assert.equal(typeof item.url, "string");
    assert.equal(typeof item.title, "string");
    assert.equal(typeof item.category, "string");
    assert.equal(typeof item.kind, "string");
    assert.equal(typeof item.obtain, "string");
    assert.equal(typeof item.score, "number");
    assert.equal(item.ai, null);
  }

  const xml = readFileSync(join(outDir, "rss.xml"), "utf8");
  assert.equal(XMLValidator.validate(xml), true, "rss.xml 必须是合法 XML");
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
  const parsed = parser.parse(xml) as {
    rss: {
      "@_version": string;
      channel: {
        title: string;
        link: string;
        description: string;
        item: Array<{ title: string; link: string; guid: { "#text": string }; pubDate: string; description: string }>;
      };
    };
  };
  assert.equal(parsed.rss["@_version"], "2.0");
  assert.equal(parsed.rss.channel.title, "Test Radar <Static & Clean>");
  assert.equal(parsed.rss.channel.link, "https://example.invalid/my-radar");
  assert.equal(parsed.rss.channel.description, 'Feed & description "quoted"');
  assert.equal(parsed.rss.channel.item.length, 2);

  const epicXmlItem = parsed.rss.channel.item.find((it) => it.title.includes("斗阵骑士"));
  assert.ok(epicXmlItem, "RSS 应包含斗阵骑士条目");
  assert.ok(epicXmlItem.guid["#text"].startsWith("radar-"));
  assert.ok(epicXmlItem.pubDate.includes("2026"));
  assert.ok(epicXmlItem.description.includes("&lt;tag&gt;"), "description HTML 应正确转义 <tag>");
  assert.ok(epicXmlItem.description.includes("&amp;"), "description HTML 应正确转义 &");
  assert.ok(epicXmlItem.description.includes("]]&gt;") || epicXmlItem.description.includes("]]&amp;gt;") || epicXmlItem.description.includes("]]>"), "CDATA 边界 ]]> 不得破坏 XML");
  assert.ok(!epicXmlItem.description.includes("\u001b"), "控制字符 ESC 应被剥除");
});

test("static-run: 二次运行依赖 state.json 跳过已见条目，且尊重 --max-state 裁剪", async (t) => {
  const { dir, fixturePath } = makeTempFixture(t);
  const outDir = join(dir, "out");
  const statePath = join(dir, "state.json");

  const first = await runStaticRadar({
    outDir,
    statePath,
    fixturePath,
    disableAi: true,
    maxState: 2,
    now: new Date("2026-12-24T06:00:00.000Z"),
    log: () => {},
  });
  assert.equal(first.feed.count, 2);
  const savedState = JSON.parse(readFileSync(statePath, "utf8")) as StaticState;
  assert.equal(savedState.version, 1);
  assert.equal(Object.keys(savedState.seen).length, 2, "state.seen 应被裁剪至 maxState=2");

  const outDir2 = join(dir, "out2");
  const statePath2 = join(dir, "state2.json");
  await runStaticRadar({
    outDir: outDir2,
    statePath: statePath2,
    fixturePath,
    disableAi: true,
    now: new Date("2026-12-24T06:00:00.000Z"),
    log: () => {},
  });
  const second = await runStaticRadar({
    outDir: outDir2,
    statePath: statePath2,
    fixturePath,
    disableAi: true,
    now: new Date("2026-12-24T07:00:00.000Z"),
    log: () => {},
  });
  assert.equal(second.feed.count, 0, "二次运行不应重复输出已见条目");
  assert.equal(second.feed.skippedDuplicate, 4, "4 条已处理条目（含已拦截噪声）应全部命中去重状态");
});

test("static-run: --dry-run 不写出任何文件且 --limit 生效", async (t) => {
  const { dir, fixturePath } = makeTempFixture(t);
  const outDir = join(dir, "dry-out");

  const res = await runStaticRadar({
    outDir,
    fixturePath,
    dryRun: true,
    limit: 1,
    disableAi: true,
    log: () => {},
  });
  assert.equal(res.wroteFiles, false);
  assert.equal(res.feed.count, 1);
  assert.equal(existsSync(outDir), false, "dry-run 不应创建输出目录或写入文件");
});

test("static-radar.yml: 默认仅手动触发且包含主仓库禁用守卫", () => {
  const workflowPath = resolve(import.meta.dirname, "../.github/workflows/static-radar.yml");
  const raw = readFileSync(workflowPath, "utf8");
  const activeLines = raw
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"));
  assert.equal(
    activeLines.some((line) => /^\s*schedule\s*:/.test(line)),
    false,
    "static-radar.yml 默认不得包含生效的 schedule 触发器",
  );
  assert.ok(activeLines.some((line) => /^\s*workflow_dispatch\s*:/.test(line)));
  assert.ok(raw.includes("vars.ENABLE_STATIC_RADAR == 'true'"));
  assert.ok(raw.includes("github.repository != 'ZiChuanLan/freebie-radar'"));
  assert.ok(raw.includes("vars.ENABLE_STATIC_RADAR_PAGES == 'true'"));
});
