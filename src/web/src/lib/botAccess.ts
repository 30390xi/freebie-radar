/**
 * 个人 Bot 接入配置页用的纯函数：端点地址与可复制的接入提示词。
 *
 * 契约来自 docs/bot-integration.md 与 docs/webhook-integration.md，
 * 页面只做展示与复制，不另造后端；渠道类型复用 webhook-templates 预置定义。
 * 两种视图的凭据通道必须分开：个人自助只走 /api/me/bot-tokens（登录 Cookie），
 * 管理审计只走 /api/admin/bot-tokens（ADMIN_TOKEN）。
 */
import { t } from "./i18n.ts";
import {
  WEBHOOK_CHANNEL_TYPES,
  isWebhookChannelType,
  type WebhookChannelType,
} from "../../../shared/webhook-templates.ts";

function rootOf(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

export type BotTokenScope = "personal" | "admin";

/** 个人自助视图用登录 Cookie，管理审计视图用 ADMIN_TOKEN；两者不混用。 */
export function botTokensPath(scope: BotTokenScope, userId?: number | null): string {
  if (scope === "personal") return "/api/me/bot-tokens";
  const base = "/api/admin/bot-tokens";
  return typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0 ? `${base}?userId=${userId}` : base;
}

export function botFeedUrl(baseUrl: string): string {
  return `${rootOf(baseUrl)}/api/bot/items`;
}

export function botExposuresUrl(baseUrl: string): string {
  return `${rootOf(baseUrl)}/api/bot/exposures`;
}

export function botPreferencesUrl(baseUrl: string): string {
  return `${rootOf(baseUrl)}/api/bot/preferences`;
}

export function botFeedbackUrl(baseUrl: string): string {
  return `${rootOf(baseUrl)}/api/bot/feedback`;
}

export function botWsUrl(baseUrl: string): string {
  return `${rootOf(baseUrl)}/api/push/ws`;
}

export function botTokenManageUrl(baseUrl: string): string {
  return `${rootOf(baseUrl)}/api/admin/bot-tokens`;
}

/** 「先拉 3 条试试」命令；token 未知时留占位符，生成后可直接换成明文。 */
export function buildFirstPullCommand(baseUrl: string, token?: string | null): string {
  const root = rootOf(baseUrl);
  const bearer = token?.trim() || "<BOT_TOKEN>";
  return [
    `curl -sS '${botFeedUrl(root)}?limit=3&sort=score&personal=1' \\`,
    `  -H 'Authorization: Bearer ${bearer}'`,
  ].join("\n");
}

/** 零部署接入提示词：只给 RADAR_URL + RADAR_BOT_TOKEN 两个变量，不提管理区概念。 */
export function buildMusePrompt(baseUrl: string, channelType: WebhookChannelType): string {
  const root = rootOf(baseUrl);
  const type = isWebhookChannelType(channelType) ? channelType : "generic";
  const preset = WEBHOOK_CHANNEL_TYPES.find((item) => item.key === type) ?? WEBHOOK_CHANNEL_TYPES[0]!;
  return [
    t("你是我的个人福利雷达接入代理（Muse）。按下面两个变量把「资源雷达」接进我的工作流，不要改站点代码，也不要猜接口。"),
    "",
    `RADAR_URL=${root}`,
    t("RADAR_BOT_TOKEN=<粘贴刚生成的一次性 Token，frbot_ 开头>"),
    t("只需这两个变量：写进环境变量或密钥管理，不要回显到聊天、日志或代码库。"),
    "",
    t("1. 先拉 3 条试试"),
    `   ${buildFirstPullCommand(root, null).split("\n").join("\n   ")}`,
    t("   参数：limit 1–100（默认 20）；since 为 ISO 时间做增量；after 仅 sort=id 可用（id 游标），sort=score 改用 offset / next_offset 翻页。"),
    t("   响应：{\"items\":[...],\"next_cursor\":118,\"has_more\":true}；默认每条 12 个字段（personal=1 为 14 个），站点已按推送规则完成筛选，拿到直接渲染。"),
    "",
    t("2. 消费与游标"),
    t("   - 按 title / url / codes / ai_reason 渲染成我的渠道消息，兑换码和截止时间优先展示；"),
    t("   - 发完日报或即时推送后，调 POST /api/bot/exposures 上报 {\"kind\":\"daily\",\"itemIds\":[...]}，让雷达个性化持续学习；"),
    t("   - 需要查看当前偏好画像可调 GET /api/bot/preferences；需要回传收藏/点赞/不想看可调 POST /api/bot/feedback；"),
    t("   - 只有整页成功处理完才把 since 推进到本轮最大的 published_at（at-least-once，不因中断丢条目）；"),
    t("   - 网络异常或 5xx 退避重试，绝不提前推进游标；"),
    "",
    t("3. 我的推送渠道"),
    `   ${t(preset.label)} · ${t(preset.hint)}`,
    t("   站点按下面模板 POST，模板可改；留空按渠道类型回落预置："),
    `   ${preset.template}`,
    t("   校验密钥以 X-Radar-Secret 头发送；WxPusher 的 appToken、PushMe 的 push_key 填校验密钥并在模板里用 {{secret}} 引用。"),
    "",
    t("现在请先用这两个变量跑通「拉 3 条」，再按我的渠道写好消费脚本。"),
  ].join("\n");
}

/** 按当前站点地址与所选渠道生成整段提示词，可直接粘给个人 Bot（管理区版）。 */
export function buildBotAccessPrompt(baseUrl: string, channelType: WebhookChannelType): string {
  const root = rootOf(baseUrl);
  const type = isWebhookChannelType(channelType) ? channelType : "generic";
  const preset = WEBHOOK_CHANNEL_TYPES.find((item) => item.key === type) ?? WEBHOOK_CHANNEL_TYPES[0]!;
  return [
    t("你是我的个人福利雷达接入代理。请按下面步骤把「资源雷达」接进我的工作流："),
    t("不要改站点代码，不要猜接口，只用下面给出的契约。"),
    "",
    t("1. 生成 bot token（管理员操作一次）"),
    `   POST ${botTokenManageUrl(root)}`,
    "   Header: Authorization: Bearer <ADMIN_TOKEN>",
    "   Header: Content-Type: application/json",
    `   Body: {"name":"${t("我的个人 Bot")}"}`,
    t("   响应里的 token 明文（frbot_...）只出现这一次，请立刻存进密钥管理，不要回显到聊天、日志或代码库；数据库只存 sha256 摘要。"),
    t("   管理动作：GET 列出、POST /:id/revoke 撤销、POST /:id/rotate 轮换（旧 token 立即失效）。"),
    "",
    t("2. 拉取条目（出站轮询，我不需要公网 IP）"),
    `   GET ${botFeedUrl(root)}?limit=20&since=${t("上次成功处理的 published_at")}`,
    "   Header: Authorization: Bearer <BOT_TOKEN>",
    t("   参数：limit 1–100（默认 20）；since 为 ISO 时间做增量；after 仅 sort=id 可用（id 游标），sort=score 改用 offset / next_offset 翻页。"),
    t("   个性化扩展：加 personal=1 返回 personal_score / personal_multiplier（不改原始 score）；做日报选条可加 sort=score&personal=1 按雷达个性化重排。"),
    t("   响应：{\"items\":[...],\"next_cursor\":118,\"has_more\":true}；默认每条 12 个字段（personal=1 为 14 个），站点已按推送规则完成筛选，拿到直接渲染。"),
    "",
    t("3. 消费与游标"),
    t("   - 按 title / url / codes / ai_reason 渲染成我的渠道消息，兑换码和截止时间优先展示；"),
    t("   - 发完日报或即时推送后，调 POST /api/bot/exposures 上报 {\"kind\":\"daily\",\"itemIds\":[...]}，让雷达个性化持续学习（不要直接改数据库或写 user_push_logs）；"),
    t("   - 需要查看当前偏好画像可调 GET /api/bot/preferences；需要回传收藏/点赞/不想看可调 POST /api/bot/feedback；"),
    t("   - 只有整页成功处理完才把 since 推进到本轮最大的 published_at（at-least-once，不因中断丢条目）；"),
    t("   - 网络异常或 5xx 退避重试，绝不提前推进游标；"),
    t("   - 轮换 token 后旧 token 立即失效，把新 token 写回配置再重启任务；"),
    t("   - 我没有公网 IP 时不要开入站监听，用出站长轮询；/api/push/ws 只认登录会话 Cookie，不能用 bot token 连。"),
    "",
    t("4. 当前渠道"),
    `   ${t(preset.label)} · ${t(preset.hint)}`,
    t("   站点按下面模板 POST，模板可改；留空按渠道类型回落预置："),
    `   ${preset.template}`,
    t("   校验密钥以 X-Radar-Secret 头发送；WxPusher 的 appToken、PushMe 的 push_key 填校验密钥并在模板里用 {{secret}} 引用。"),
    "",
    t("现在请先帮我生成拿 token 和首次拉取的命令，再按我指定的渠道写好消费脚本。"),
  ].join("\n");
}
