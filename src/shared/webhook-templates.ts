/**
 * Webhook 渠道类型与 payload 模板的唯一定义源（前端下拉预填 / 服务端投递共用）。
 *
 * 选类型只负责「预填一份能直接用的模板」，用户仍可改模板；投递时以保存的模板为准，
 * 模板为空则按渠道类型回落预置模板。老配置既没有类型也没有模板 → 通用 JSON，
 * 发出与改造前逐字节一致的 {source, text, sentAt}。
 */

export type WebhookChannelType =
  | "generic"
  | "feishu"
  | "dingtalk"
  | "slack"
  | "bark"
  | "discord"
  | "serverchan"
  | "wxpusher"
  | "pushme";

export type WebhookChannelPreset = {
  key: WebhookChannelType;
  label: string;
  hint: string;
  template: string;
};

export const WEBHOOK_CHANNEL_TYPES: readonly WebhookChannelPreset[] = [
  {
    key: "generic",
    label: "通用 JSON",
    hint: "POST {source, text, sentAt}",
    template: '{"source":"{{source}}","text":"{{text}}","sentAt":"{{sentAt}}"}',
  },
  {
    key: "feishu",
    label: "飞书",
    hint: "飞书自定义机器人 Webhook",
    template: '{"msg_type":"text","content":{"text":"{{text}}"}}',
  },
  {
    key: "dingtalk",
    label: "钉钉",
    hint: "钉钉自定义机器人 Webhook",
    template: '{"msgtype":"text","text":{"content":"{{text}}"}}',
  },
  {
    key: "slack",
    label: "Slack",
    hint: "Slack Incoming Webhook",
    template: '{"text":"{{text}}"}',
  },
  {
    key: "bark",
    label: "Bark",
    hint: "https://api.day.app/<设备密钥>",
    template: '{"title":"{{source}}","body":"{{text}}"}',
  },
  {
    key: "discord",
    label: "Discord",
    hint: "Discord Webhook URL",
    template: '{"content":"{{text}}","username":"{{source}}"}',
  },
  {
    key: "serverchan",
    label: "Server酱",
    hint: "Server酱³ JSON 推送接口",
    template: '{"title":"{{source}}","desp":"{{text}}"}',
  },
  {
    key: "wxpusher",
    label: "WxPusher",
    hint: "appToken 填到校验密钥，模板里补 topicIds / uids",
    template: '{"appToken":"{{secret}}","content":"{{text}}","summary":"{{source}}","contentType":1,"topicIds":[],"uids":[]}',
  },
  {
    key: "pushme",
    label: "PushMe",
    hint: "https://push.i-i.me，push_key 填校验密钥",
    template: '{"push_key":"{{secret}}","title":"{{source}}","content":"{{text}}","type":"text"}',
  },
];

export const MAX_WEBHOOK_TEMPLATE_LENGTH = 4000;
export const WEBHOOK_PLACEHOLDER_NAMES = ["source", "text", "sentAt", "secret"] as const;

const CHANNEL_KEY_SET: ReadonlySet<string> = new Set<string>(WEBHOOK_CHANNEL_TYPES.map((item) => item.key));
const PLACEHOLDER_PATTERN = /\{\{(source|text|sentAt|secret)\}\}/g;

export function isWebhookChannelType(value: unknown): value is WebhookChannelType {
  return typeof value === "string" && CHANNEL_KEY_SET.has(value);
}

export function webhookPreset(type: WebhookChannelType): string {
  return WEBHOOK_CHANNEL_TYPES.find((item) => item.key === type)?.template ?? WEBHOOK_CHANNEL_TYPES[0]!.template;
}

export function validateWebhookTemplate(template: string): void {
  if (template.length > MAX_WEBHOOK_TEMPLATE_LENGTH) {
    throw new Error(`Webhook 模板最多 ${MAX_WEBHOOK_TEMPLATE_LENGTH} 字`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(template);
  } catch {
    throw new Error("Webhook 模板必须是合法 JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Webhook 模板根节点必须是 JSON 对象");
  }
}

/** 只替换 JSON 字符串值里的占位符，最终由 JSON.stringify 统一转义，引号/换行不会破坏报文。 */
function renderValue(value: unknown, ctx: Record<string, string>): unknown {
  if (typeof value === "string") return value.replace(PLACEHOLDER_PATTERN, (_, key: string) => ctx[key] ?? "");
  if (Array.isArray(value)) return value.map((item) => renderValue(item, ctx));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = Object.create(null);
    for (const [key, item] of Object.entries(value)) out[key] = renderValue(item, ctx);
    return out;
  }
  return value;
}

export type WebhookPayloadOptions = {
  type?: WebhookChannelType;
  template?: string;
  secret?: string;
  source?: string;
  sentAt?: string;
};

export function buildWebhookPayload(text: string, options: WebhookPayloadOptions = {}): string {
  const type = isWebhookChannelType(options.type) ? options.type : "generic";
  const template = options.template?.trim() || webhookPreset(type);
  validateWebhookTemplate(template);
  const ctx: Record<string, string> = {
    source: options.source ?? "freebie-radar",
    text,
    sentAt: options.sentAt ?? new Date().toISOString(),
    secret: options.secret ?? "",
  };
  return JSON.stringify(renderValue(JSON.parse(template) as unknown, ctx));
}
