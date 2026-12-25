import assert from "node:assert/strict";
import { after, before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
Object.assign(process.env, {
  ENABLE_SCHEDULER: "false",
  AI_BASE_URL: "",
  AI_MODEL: "",
  AI_API_KEY: "",
  PUSH_CHANNEL: "none",
  SITE_MODE: "selfhost",
});

const { closeDb, get, migrate, run } = await import("../src/server/db.ts");
const { isRedPacketReferralPromo } = await import("../src/server/enrich/noise.ts");
const { guessObtain } = await import("../src/server/enrich/obtain.ts");
const { penaltyFactor } = await import("../src/server/enrich/score.ts");
const {
  CORE_AUDIT_GUARDRAILS,
  DEFAULT_AI_SETTINGS,
  buildSystemPrompt,
  reviewItems,
  saveAiSettings,
} = await import("../src/server/enrich/ai-settings.ts");
const { reviewFreshNow } = await import("../src/server/enrich/ai-queue.ts");

before(() => {
  migrate();
});
after(() => closeDb());

test("isRedPacketReferralPromo：拦截红包口令/扫码拉新软文，不误杀银行/支付正规活动", () => {
  const mustBlock = [
    "支付宝红包，又疯狂“加码”送钱了！人均 1-20 元 (无套路/每天能领)",
    "支付宝红包，扫码能领几块的支付减免",
    "支付宝红包口令：复制这段文字打开支付宝领红包",
    "扫码领支付宝实体店红包，每天一次",
  ];
  for (const t of mustBlock) {
    assert.equal(isRedPacketReferralPromo(t), true, `应拦截：${t}`);
  }
  const mustKeep = [
    "中国银行信用卡立减金 10 元领取活动",
    "云闪付满 30 减 10 支付优惠",
    "支付宝会员积分兑换视频会员月卡",
    "微信立减金银行活动汇总",
  ];
  for (const t of mustKeep) {
    assert.equal(isRedPacketReferralPromo(t), false, `不应误杀：${t}`);
  }
});

test("红包口令软文：规则侧 obtain=promo 且评分命中拉新推广惩罚", () => {
  const title = "支付宝红包，又疯狂“加码”送钱了！人均 1-20 元 (无套路/每天能领)";
  assert.equal(guessObtain(title, "支付宝为了拉拢用户……复制下面的口令"), "promo");
  const { factor, notes } = penaltyFactor(title, "复制下面的口令打开支付宝", "bankcard");
  assert.ok(factor <= 0.6, `应命中惩罚，实际 ${factor}`);
  assert.ok(notes.includes("红包口令拉新推广"));
});

test("buildSystemPrompt：旧版自定义 systemPrompt/extraPrompt 末尾仍强制拼上核心红线", () => {
  const legacy = {
    ...DEFAULT_AI_SETTINGS,
    systemPrompt: "线上持久化的旧版自定义提示词",
    extraPrompt: "旧版补充规则",
    learnFromFeedback: false,
  };
  const prompt = buildSystemPrompt(legacy);
  assert.ok(prompt.includes("线上持久化的旧版自定义提示词"));
  assert.ok(prompt.includes("旧版补充规则"));
  assert.ok(prompt.endsWith(CORE_AUDIT_GUARDRAILS), "核心红线必须位于最终 system prompt 末尾");
  assert.ok(prompt.includes("【平台核心审核红线（最高优先级）】"));
});

test("reviewItems：发出的 system prompt 末尾带核心红线（即使配置里是旧版自定义 prompt）", async (t) => {
  const settings = {
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    baseUrl: "https://ai-review.invalid/v1",
    apiKey: "",
    model: "fixture",
    systemPrompt: "旧版持久化提示词",
    extraPrompt: "旧版补充规则",
    learnFromFeedback: false,
    aiDedupEnabled: false,
  };
  let capturedSystem = "";
  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
    capturedSystem = body.messages[0]!.content;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify([{ index: 0, keep: true, kind: "freebie", category: "other", obtain: "free", quality: 3, reason: "ok" }]) } }],
      }),
      { headers: { "content-type": "application/json" } },
    );
  });
  await reviewItems(
    [{ externalId: "g1", url: "https://example.invalid/g1", title: "测试条目", summary: "摘要" }] as never,
    settings,
  );
  assert.ok(capturedSystem.includes("旧版持久化提示词"));
  assert.ok(capturedSystem.endsWith(CORE_AUDIT_GUARDRAILS));
});

test("AI 误判 freebie 也被硬校正：红包口令软文最终落库 kind=noise / obtain=promo / ai_keep=0", async (t) => {
  saveAiSettings({
    ...DEFAULT_AI_SETTINGS,
    enabled: true,
    baseUrl: "https://ai-guard.invalid/v1",
    apiKey: "",
    model: "fixture",
    learnFromFeedback: false,
    aiDedupEnabled: false,
  });
  const now = new Date().toISOString();
  const promoTitle = "支付宝红包，又疯狂“加码”送钱了！人均 1-20 元 (无套路/每天能领)";
  const bankTitle = "中国银行信用卡立减金 10 元领取活动";
  const insert = (id: number, title: string, summary: string) =>
    run(
      `INSERT INTO items (id, source_id, external_id, url, url_key, title, summary, category, kind, score, status, first_seen_at, last_seen_at)
       VALUES (?, 'rss-iplaysoft', ?, ?, ?, ?, ?, 'bankcard', 'freebie', 41, 'active', ?, ?)`,
      id,
      `promo-${id}`,
      `https://example.invalid/promo/${id}`,
      `example.invalid/promo/${id}`,
      title,
      summary,
      now,
      now,
    );
  insert(9001, promoTitle, "支付宝为了拉拢用户……方法 1：复制下面的口令打开支付宝领红包");
  insert(9002, bankTitle, "中国银行信用卡持卡人立减金领取说明");

  t.mock.method(globalThis, "fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    const payload = JSON.parse(body.messages[1]!.content) as Array<{ index: number }>;
    const content = payload.map((p) => ({
      index: p.index,
      keep: true,
      kind: "freebie",
      category: "bankcard",
      obtain: "free",
      quality: 5,
      reason: "AI 误判为支付宝官方活动",
    }));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), {
      headers: { "content-type": "application/json" },
    });
  });

  await reviewFreshNow([
    { itemId: 9001, sourceId: "rss-iplaysoft", url: "https://example.invalid/promo/9001", title: promoTitle, summary: "复制下面的口令", content: null },
    { itemId: 9002, sourceId: "rss-iplaysoft", url: "https://example.invalid/promo/9002", title: bankTitle, summary: "银行活动", content: null },
  ]);

  const promo = get<{ kind: string; obtain: string; ai_keep: number; score: number }>(
    "SELECT kind, obtain, ai_keep, score FROM items WHERE id = 9001",
  )!;
  assert.equal(promo.kind, "noise");
  assert.equal(promo.obtain, "promo");
  assert.equal(promo.ai_keep, 0);

  const bank = get<{ kind: string; ai_keep: number }>("SELECT kind, ai_keep FROM items WHERE id = 9002")!;
  assert.equal(bank.kind, "freebie");
  assert.equal(bank.ai_keep, 1, "正常银行立减金不应被红线误杀");
});
