---
name: freebie-radar-bot
description: 用 RADAR_URL 与 RADAR_BOT_TOKEN 两个变量把资源雷达接进任意 AI Bot / Muse / Skill：出站轮询 /api/bot/items，回传曝光与反馈。
---

# 资源雷达极简 Bot Skill 模板

只要两个环境变量，不需要公网 IP、不需要改站点代码：

```dotenv
RADAR_URL=https://your-host
RADAR_BOT_TOKEN=frbot_xxxxxxxx
```

Token 由站点「我的 → 个人 Bot 接入」自助生成（明文只显示一次）；也可由管理员在管理区签发。详见 [Muse 零部署接入](../muse-quickstart.md)。

## 拉取

```sh
curl -sS "$RADAR_URL/api/bot/items?limit=3&sort=score&personal=1" \
  -H "Authorization: Bearer $RADAR_BOT_TOKEN"
```

- `limit` 1–100（默认 20）；`since` 传上次成功处理的最大 `published_at`（ISO 时间）做增量；`sort=id` 用 `after` 翻历史，`sort=score` 用 `offset` / `next_offset` 翻页。
- 响应：`{"items":[...],"next_cursor":...,"has_more":...}`；站点已按推送规则完成筛选与去重，拿到直接渲染。
- 每条核心字段：`id / title / url / category / obtain / score / expires_at / image_url / codes / ai_reason / source / published_at`。

## 消费与回传

- 按 `title / url / codes / ai_reason` 渲染成渠道消息，兑换码与截止时间优先展示。
- 发完推送后回传曝光，让个性化持续学习：

```sh
curl -sS -X POST "$RADAR_URL/api/bot/exposures" \
  -H "Authorization: Bearer $RADAR_BOT_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"daily","itemIds":[101,102,103]}'
```

- 查偏好画像：`GET $RADAR_URL/api/bot/preferences`；同步收藏/点赞/不想看：`POST $RADAR_URL/api/bot/feedback`（`{"itemId":101,"action":"star"}`）。
- 游标：整页成功处理完才把 `since` 推进到本轮最大的 `published_at`；网络异常或 5xx 退避重试，不提前推进。

## 推送渠道模板

站点「个人推送 → Webhook」按渠道类型（通用 JSON / 飞书 / 钉钉 / Slack / Bark / Discord / Server酱 / WxPusher / PushMe）预填 payload 模板并 POST，模板可改；校验密钥以 `X-Radar-Secret` 头发送。完整模板与占位符见 [Webhook 渠道模板与个人 Bot 接入提示词](../webhook-integration.md)。
