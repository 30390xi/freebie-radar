import assert from "node:assert/strict";
import { after, before, test } from "node:test";

Object.assign(process.env, {
  DATABASE_PATH: ":memory:",
  ENABLE_SCHEDULER: "false",
  AI_BASE_URL: "",
  AI_MODEL: "",
  AI_API_KEY: "",
  PUSH_CHANNEL: "none",
  TELEGRAM_BOT_TOKEN: "",
  TELEGRAM_CHAT_ID: "",
  SITE_MODE: "selfhost",
  ADMIN_TOKEN: "ai-resilience-test",
});

const { closeDb, migrate } = await import("../src/server/db.ts");
const { DEFAULT_AI_SETTINGS, reviewItems, saveAiSettings } = await import("../src/server/enrich/ai-settings.ts");
const { isNoiseTitle } = await import("../src/server/enrich/noise.ts");
const { aiQueueStats } = await import("../src/server/enrich/ai-queue.ts");
const { ensureSources, runSource } = await import("../src/server/collectors/index.ts");

const baseSettings = {
  ...DEFAULT_AI_SETTINGS,
  enabled: true,
  baseUrl: "https://ai-resilience.invalid/v1",
  apiKey: "",
  model: "fixture",
  batchSize: 4,
  concurrency: 1,
  timeoutSec: 5,
  learnFromFeedback: false,
  aiDedupEnabled: false,
};

const sampleItems = [0, 1, 2, 3].map((i) => ({
  externalId: String(i),
  title: `免费领取额度 ${i}`,
  summary: "公开领取活动",
  url: `https://example.invalid/resilience/${i}`,
}));

before(() => {
  migrate();
  ensureSources();
  saveAiSettings(baseSettings);
});
after(() => closeDb());

test("JSON 括号平衡提取：尾随 [注解] / Markdown 链接与 <think> 块不再触发解析崩溃", async (t) => {
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const payload = JSON.parse(body.messages[1]!.content) as { index: number }[];
    const arr = payload.map((p) => ({
      index: p.index,
      keep: true,
      kind: "freebie",
      category: "ai",
      obtain: "free",
      quality: 4,
      reason: `ok ${p.index}`,
    }));
    const noisyContent = `<think>检查 [福利羊毛] 标签</think>\n${JSON.stringify(arr, null, 2)}\n\n注：[参考来源](https://linux.do)`;
    return new Response(JSON.stringify({ choices: [{ message: { content: noisyContent } }] }), {
      headers: { "content-type": "application/json" },
    });
  });

  const result = await reviewItems(sampleItems.slice(0, 2), baseSettings);
  assert.equal(result?.size, 2);
  assert.equal(result?.get(0)?.keep, true);
  assert.equal(result?.get(1)?.keep, true);
});

test("HTTP 响应体非合法 JSON 时，错误信息包含明确诊断与原始预览", async (t) => {
  const errors: string[] = [];
  t.mock.method(globalThis, "fetch", async () => {
    return new Response('{"choices":[]}\n{"extra":1}', {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  const result = await reviewItems(sampleItems.slice(0, 1), baseSettings, {
    onBatch: (ev) => {
      if (ev.error) errors.push(ev.error);
    },
  });
  assert.equal(result, null);
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /非合法 JSON/);
  assert.match(errors[0]!, /\{"extra":1\}/);
});

test("单批超时中断时：重试自动折半缩批并成功回收结果", async (t) => {
  const batchSizes: number[] = [];
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const payload = JSON.parse(body.messages[1]!.content) as { index: number }[];
    batchSizes.push(payload.length);
    if (payload.length > 2) {
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(signal.reason ?? new Error("aborted"));
          return;
        }
        signal?.addEventListener("abort", () => {
          reject(signal.reason ?? new DOMException("This operation was aborted", "AbortError"));
        }, { once: true });
      });
    }
    const arr = payload.map((p) => ({
      index: p.index,
      keep: true,
      kind: "freebie",
      category: "ai",
      obtain: "free",
      quality: 4,
      reason: `split ${p.index}`,
    }));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(arr) } }] }), {
      headers: { "content-type": "application/json" },
    });
  });

  const fastSettings = { ...baseSettings, batchSize: 4, timeoutSec: 0.05 as number };
  const result = await reviewItems(sampleItems, fastSettings);
  assert.deepEqual(batchSizes, [4, 2, 2], "4 条超时后应折半拆成 2 + 2 两小批顺序重试");
  assert.equal(result?.size, 4);
});

test("单批全灭超时错误信息必须明确指明超时，而非模糊的 This operation was aborted", async (t) => {
  const errors: string[] = [];
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("This operation was aborted", "AbortError"));
      }, { once: true });
    });
  });

  const result = await reviewItems(sampleItems.slice(0, 1), { ...baseSettings, batchSize: 1, timeoutSec: 0.05 as number }, {
    onBatch: (ev) => {
      if (ev.error) errors.push(ev.error);
    },
  });
  assert.equal(result, null);
  assert.equal(errors.length, 1);
  assert.match(errors[0]!, /超时/);
});

test("isNoiseTitle 不得被「无需加群 / 不用私信」短路绕过求助、返利或其他引流规则", () => {
  assert.equal(isNoiseTitle("注册即送 $5 额度，无需加群"), false);
  assert.equal(isNoiseTitle("免费领 3 个月会员，不用私信直接领"), false);
  assert.equal(isNoiseTitle("如何免费领取开发者学生包（附教程与步骤）"), false);

  assert.equal(isNoiseTitle("求推荐免费VPS，不用私信"), true);
  assert.equal(isNoiseTitle("请问哪里有免费节点？无需加群"), true);
  assert.equal(isNoiseTitle("点我链接领返利，无需加群"), true);
  assert.equal(isNoiseTitle("无需加群，评论区扣1领取"), true);
});

test("推送前同步审核失败时，未审核条目自动回流至 AI 异步队列而非成为孤儿", async (t) => {
  let fetchCalls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCalls += 1;
    return new Response("upstream bad gateway", { status: 502 });
  });

  saveAiSettings({ ...baseSettings, batchSize: 2, timeoutSec: 1 });
  const beforeProcessed = aiQueueStats().processed;
  const beforeDropped = aiQueueStats().dropped;

  await runSource("linuxdo-welfare", {
    http: {
      raw: async () => { throw new Error("unused"); },
      json: async () => { throw new Error("unused"); },
      text: async () => ({
        status: 200,
        url: "https://linux.do/c/welfare/36.rss",
        headers: new Headers(),
        bytes: Buffer.alloc(0),
        contentType: "application/rss+xml",
        body: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>LINUX DO</title>
<item><title>免费领取 OpenAI 额度 10 刀</title><link>https://linux.do/t/topic/999001</link><description>公开活动直领</description><pubDate>${new Date().toUTCString()}</pubDate></item>
</channel></rss>`,
      }),
    },
    log: () => {},
  });

  await new Promise((r) => setTimeout(r, 50));
  const afterStats = aiQueueStats();
  assert.ok(
    afterStats.queued > 0 || afterStats.dropped > beforeDropped || afterStats.processed > beforeProcessed,
    `同步审核失败的条目应回流至异步队列（fetchCalls=${fetchCalls}, stats=${JSON.stringify(afterStats)}）`,
  );
});
