import assert from "node:assert/strict";
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

process.env.DATABASE_PATH = ":memory:";
process.env.SITE_MODE = "selfhost";
process.env.WEBHOOK_ALLOW_PRIVATE = "true";
process.env.ENABLE_SCHEDULER = "false";

const templates = await import("../src/shared/webhook-templates.ts");
const { postWebhook, validateWebhookUrl, resolveWebhookTarget } = await import("../src/server/webhook.ts");
const { normalizeSettings } = await import("../src/server/push.ts");
const { migrate, closeDb, run } = await import("../src/server/db.ts");
const { saveUserPushConfig, getUserPushConfig } = await import("../src/server/user-push.ts");

const FIXED_TIME = "2026-12-22T00:00:00.000Z";
const TEXT = "福利来了\n\"限时\" \\ 免费";

const EXPECTED: Record<string, Record<string, unknown>> = {
  generic: { source: "freebie-radar", text: TEXT, sentAt: FIXED_TIME },
  feishu: { msg_type: "text", content: { text: TEXT } },
  dingtalk: { msgtype: "text", text: { content: TEXT } },
  slack: { text: TEXT },
  bark: { title: "freebie-radar", body: TEXT },
  discord: { content: TEXT, username: "freebie-radar" },
  serverchan: { title: "freebie-radar", desp: TEXT },
  wxpusher: {
    appToken: "app-token",
    content: TEXT,
    summary: "freebie-radar",
    contentType: 1,
    topicIds: [],
    uids: [],
  },
  pushme: {
    push_key: "app-token",
    title: "freebie-radar",
    content: TEXT,
    type: "text",
  },
};

before(() => {
  migrate();
});

after(() => {
  closeDb();
});

test("渠道类型表覆盖 9 种接收端，预置模板格式化结果与接收端契约一致", () => {
  assert.deepEqual(
    templates.WEBHOOK_CHANNEL_TYPES.map((item) => item.key),
    Object.keys(EXPECTED),
  );
  for (const preset of templates.WEBHOOK_CHANNEL_TYPES) {
    assert.equal(templates.isWebhookChannelType(preset.key), true);
    assert.doesNotThrow(() => templates.validateWebhookTemplate(preset.template), preset.key);
    const payload = templates.buildWebhookPayload(TEXT, {
      type: preset.key,
      secret: "app-token",
      sentAt: FIXED_TIME,
    });
    assert.deepEqual(JSON.parse(payload), EXPECTED[preset.key], preset.key);
    // 模板留空按渠道类型回落预置模板
    assert.equal(
      templates.buildWebhookPayload(TEXT, { type: preset.key, template: "", secret: "app-token", sentAt: FIXED_TIME }),
      payload,
    );
  }
});

test("PushMe 预置模板将校验密钥映射为 push_key，正文特殊字符由 JSON.stringify 统一转义", () => {
  const payload = templates.buildWebhookPayload(TEXT, { type: "pushme", secret: "pm-key-123" });
  assert.deepEqual(JSON.parse(payload), {
    push_key: "pm-key-123",
    title: "freebie-radar",
    content: TEXT,
    type: "text",
  });
  assert.equal(templates.isWebhookChannelType("pushme"), true);
  assert.equal(normalizeSettings({ webhookType: "pushme" }).webhookType, "pushme");
});

test("通用 JSON 与改造前的 {source,text,sentAt} 逐字节兼容，特殊字符不破坏 JSON", () => {
  const payload = templates.buildWebhookPayload(TEXT, { sentAt: FIXED_TIME });
  assert.equal(payload, JSON.stringify({ source: "freebie-radar", text: TEXT, sentAt: FIXED_TIME }));
  assert.equal(templates.buildWebhookPayload("普通文本", { sentAt: FIXED_TIME }), templates.buildWebhookPayload("普通文本", { type: "generic", sentAt: FIXED_TIME }));
  // 未知类型回落通用 JSON
  assert.equal(templates.buildWebhookPayload("普通文本", { type: "unknown" as never, sentAt: FIXED_TIME }), templates.buildWebhookPayload("普通文本", { sentAt: FIXED_TIME }));
});

test("自定义模板支持嵌套结构、数组、{{secret}} 与全部占位符，未知占位符原样保留", () => {
  const custom = '{"msg":{"text":"{{text}}","tags":["{{source}}"],"at":"{{sentAt}}"},"token":"{{secret}}","keep":"{{unknown}}"}';
  const payload = templates.buildWebhookPayload(TEXT, {
    type: "feishu",
    template: custom,
    secret: "tok",
    sentAt: FIXED_TIME,
  });
  assert.deepEqual(JSON.parse(payload), {
    msg: { text: TEXT, tags: ["freebie-radar"], at: FIXED_TIME },
    token: "tok",
    keep: "{{unknown}}",
  });
});

test("非法模板被拒绝：非 JSON / 根节点非对象 / 超长", () => {
  assert.throws(() => templates.validateWebhookTemplate("{bad"), /合法 JSON/);
  assert.throws(() => templates.validateWebhookTemplate("[1,2]"), /JSON 对象/);
  assert.throws(() => templates.validateWebhookTemplate("null"), /JSON 对象/);
  assert.throws(
    () => templates.validateWebhookTemplate(`{"a":"${"x".repeat(templates.MAX_WEBHOOK_TEMPLATE_LENGTH)}"}`),
    /最多/,
  );
  assert.throws(() => templates.buildWebhookPayload("hi", { template: "{bad" }), /合法 JSON/);
});

test("PushSettings 规范化保存 webhookType / webhookTemplate；个人推送写入口校验模板", () => {
  const preset = templates.webhookPreset("dingtalk");
  const normalized = normalizeSettings({ webhookType: "dingtalk", webhookTemplate: `  ${preset}  ` });
  assert.equal(normalized.webhookType, "dingtalk");
  assert.equal(normalized.webhookTemplate, preset);
  assert.equal(normalizeSettings({ webhookType: "not-a-type" as never }).webhookType, "generic");
  assert.equal(normalizeSettings({ webhookTemplate: "y".repeat(9000) }).webhookTemplate.length, templates.MAX_WEBHOOK_TEMPLATE_LENGTH);

  run("DELETE FROM users");
  run(
    `INSERT INTO users (linuxdo_id, username, name, trust_level, disabled, rss_token, created_at, last_login_at)
     VALUES (90001, 'webhook-tester', 'tester', 2, 0, '', ?, ?)`,
    new Date().toISOString(),
    new Date().toISOString(),
  );
  const saved = saveUserPushConfig(1, {
    deliverVia: "webhook",
    webhookUrl: "https://example.com/hook",
    webhookType: "feishu",
    webhookTemplate: templates.webhookPreset("feishu"),
  });
  assert.equal(saved.settings.webhookType, "feishu");
  assert.equal(saved.settings.webhookTemplate, templates.webhookPreset("feishu"));
  assert.throws(
    () => saveUserPushConfig(1, { webhookTemplate: "{bad" }),
    /合法 JSON/,
  );
  assert.equal(getUserPushConfig(1).settings.webhookTemplate, templates.webhookPreset("feishu"));
});

test("postWebhook 按渠道类型实发 JSON，保留 Host 与 X-Radar-Secret，禁止重定向", async () => {
  const requests: { path: string; host: string; secret: string; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => { body += chunk.toString(); });
    req.on("end", () => {
      requests.push({ path: req.url!, host: req.headers.host!, secret: String(req.headers["x-radar-secret"]), body });
      if (req.url === "/redirect") {
        res.writeHead(307, { location: "/stolen-secret" }); res.end();
      } else { res.writeHead(204); res.end(); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://rebinding.invalid:${address.port}`;
  const resolver = (async () => [{ address: "127.0.0.1", family: 4 }]) as unknown as typeof lookup;
  try {
    for (const preset of templates.WEBHOOK_CHANNEL_TYPES) {
      await postWebhook(base + "/hook", TEXT, "app-token", resolver, { type: preset.key });
      const received = requests.at(-1)!;
      assert.equal(received.host, `rebinding.invalid:${address.port}`);
      assert.equal(received.secret, "app-token");
      const parsed = JSON.parse(received.body) as Record<string, unknown>;
      if (preset.key === "generic") {
        assert.match(String(parsed.sentAt), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        assert.deepEqual({ ...parsed, sentAt: FIXED_TIME }, EXPECTED.generic, preset.key);
      } else assert.deepEqual(parsed, EXPECTED[preset.key], preset.key);
    }
    await postWebhook(base + "/custom", TEXT, "s3cr3t", resolver, {
      type: "generic",
      template: '{"content":"{{text}}","token":"{{secret}}"}',
    });
    assert.deepEqual(JSON.parse(requests.at(-1)!.body), { content: TEXT, token: "s3cr3t" });

    const beforeRedirect = requests.length;
    await assert.rejects(
      postWebhook(base + "/redirect", TEXT, "app-token", resolver, { type: "feishu" }),
      /不允许重定向/,
    );
    assert.equal(requests.length, beforeRedirect + 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("渠道模板化不削弱 SSRF 防护：本机/内网/保留地址/元数据 DNS 与重定向仍被拦截", async () => {
  for (const url of [
    "http://127.0.0.1/hook",
    "http://localhost/hook",
    "http://10.0.0.1/hook",
    "http://192.168.1.1/hook",
    "http://[::1]/hook",
    "http://[fd00:ec2::254]/hook",
  ]) {
    assert.throws(() => validateWebhookUrl(url, false), /本机|内网|保留|元数据/, url);
  }
  // 即使 WEBHOOK_ALLOW_PRIVATE=true，云端元数据地址仍永久封锁
  assert.throws(() => validateWebhookUrl("http://169.254.169.254/latest/meta-data"), /元数据/);
  assert.throws(() => validateWebhookUrl("http://metadata.google.internal/computeMetadata/v1"), /元数据/);
  assert.throws(() => validateWebhookUrl("http://192.0.0.192/opc/v2/instance"), /元数据/);

  const privateDns = (async () => [{ address: "10.0.0.8", family: 4 }]) as unknown as typeof lookup;
  await assert.rejects(
    resolveWebhookTarget(new URL("https://hook.example.com/feishu"), privateDns, false),
    /内网|保留/,
  );
  const metadataDns = (async () => [{ address: "169.254.169.254", family: 4 }]) as unknown as typeof lookup;
  await assert.rejects(
    resolveWebhookTarget(new URL("https://hook.example.com/feishu"), metadataDns, true),
    /元数据/,
  );
  await assert.rejects(
    postWebhook("http://169.254.169.254/latest/meta-data", TEXT, "", metadataDns, { type: "feishu" }),
    /元数据/,
  );
});
