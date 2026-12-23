# Muse 零部署接入（个人 Bot 自助）

面向普通登录用户：不用管理员代建、不用公网 IP、不用改站点代码。三次点击拿到 Token、复制提示词贴给 Muse，再用一条 curl 验证「先拉 3 条」。

## 三步接入

1. 登录站点，打开「我的」页（账号与通知），找到「个人 Bot 接入」。
2. 点「生成 Token」——明文只显示这一次；随后点「一键复制给 Muse 的接入提示词」。
3. 把提示词贴给 Muse，并把刚生成的 Token 填进提示词里的 `RADAR_BOT_TOKEN`；页面上的「先拉 3 条试试」命令可直接验证。

## 只需两个变量

任何 AI Bot / Skill 只要这两个变量就能对接，参考模板见 [docs/bot-skill/SKILL.md](./bot-skill/SKILL.md)：

```dotenv
RADAR_URL=https://your-host
RADAR_BOT_TOKEN=frbot_xxxxxxxx
```

## 先拉 3 条试试

```sh
curl -sS "$RADAR_URL/api/bot/items?limit=3&sort=score&personal=1" \
  -H "Authorization: Bearer $RADAR_BOT_TOKEN"
```

响应 `{"items":[...],"next_cursor":...,"has_more":...}`；站点已按推送规则筛好，拿到直接渲染。`limit` 1–100（默认 20），增量拉取用 `since`（ISO 时间），翻页规则见 [个人 Bot 接入契约](./bot-integration.md)。

## 凭据边界

- 个人 Token 由 `/api/me/bot-tokens` 签发，只认登录会话 Cookie；普通登录用户即可使用，不需要管理员权限。
- 每个账号最多保留 **3 个有效 Token**；明文只在生成或轮换时返回一次，库内只存 sha256 摘要。
- Token 只认 `/api/bot/*` 端点，与登录 Cookie、`ADMIN_TOKEN`、`INGEST_TOKEN`、RSS token 完全隔离。
- 个人 Token 自动绑定当前登录用户，个性化与曝光/反馈写入按该账号口径；轮换或撤销后旧 Token 立即失效，页面用站内确认框二次确认。
- 管理区「Bot 接入」是站长审计视图（`/api/admin/bot-tokens`，`ADMIN_TOKEN`），支持 `?userId=` 按用户筛选与改绑，与个人自助入口不共用凭据。

## 相关文档

- [个人 Bot 接入契约](./bot-integration.md)：端点、字段表、游标与配额。
- [Webhook 渠道模板与个人 Bot 接入提示词](./webhook-integration.md)：渠道 payload 模板与占位符。
- [极简 Bot Skill 模板](./bot-skill/SKILL.md)：`RADAR_URL` + `RADAR_BOT_TOKEN` 两个变量的最小参考实现。
