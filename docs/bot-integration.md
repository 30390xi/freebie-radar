# 个人 Bot 接入契约

给**没有公网 IP**的个人 bot（QQ / Discord / Telegram / 自建机器人等）用的出站拉取接口。
站点不需要能访问你的 bot，bot 只要能访问站点即可：拿一枚独立 token，定时 `GET /api/bot/items`。

这套凭证与登录会话 Cookie、`ADMIN_TOKEN`、`INGEST_TOKEN`、个人 `RSS token` **完全隔离**：
单独的表、单独的摘要、单独的鉴权入口。任何其它凭据都打不开这个接口，这个 token 也打不开任何其它接口。

---

## 1. 拿 token

凭证由管理员在管理区生成，管理接口本身仍走 `ADMIN_TOKEN` 闸门。

```sh
curl -X POST https://your-host/api/admin/bot-tokens \
  -H 'Authorization: Bearer <ADMIN_TOKEN>' \
  -H 'Content-Type: application/json' \
  -d '{"name":"我的 QQ 机器人"}'
```

响应（`token` 明文**只出现这一次**，请立刻存进 bot 的密钥管理；库里只存 sha256 摘要）：

```json
{
  "token": "frbot_<43 字符 base64url>",
  "view": {
    "id": 1,
    "name": "我的 QQ 机器人",
    "tokenMask": "frbot_***a1b2",
    "createdAt": "2026-12-22T12:00:00.000Z",
    "revokedAt": null,
    "lastUsedAt": null,
    "revoked": false
  }
}
```

其它管理动作：

| 动作 | 请求 | 说明 |
| --- | --- | --- |
| 列出 | `GET /api/admin/bot-tokens` | 只返回掩码与状态，不含摘要/明文 |
| 撤销 | `POST /api/admin/bot-tokens/:id/revoke` | 旧 token **立刻**失效，可重复调用（幂等） |
| 轮换 | `POST /api/admin/bot-tokens/:id/rotate` | 生成新 token，旧 token 当场失效；已撤销的凭证不能轮换，要新建 |

轮换后 `id` 不变，便于追踪同一枚 bot 的审计轨迹；`lastUsedAt` 在轮换时清零。

---

## 2. 端点

### `GET /api/bot/items`

鉴权：`Authorization: Bearer <bot token>`。缺 token / token 错 / 已撤销 → `401`。

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `limit` | number | 20 | 本页条数，1–100（超出夹紧） |
| `since` | ISO 时间 | 无 | 只返回 `COALESCE(published_at, first_seen_at) >= since` 的条目，**增量拉取用这个** |
| `after` | number | 无 | 只返回 `id < after` 的条目，按 id 倒序**翻历史**用；可与 `since` 叠加 |

响应：

```json
{
  "items": [
    {
      "id": 123,
      "title": "...",
      "url": "https://...",
      "category": "game",
      "obtain": "free",
      "score": 82.5,
      "expires_at": "2026-12-30T00:00:00.000Z",
      "image_url": "https://...",
      "codes": ["ABCD-EFGH"],
      "ai_reason": "限时免费，可永久保留",
      "source": "epic-free",
      "published_at": "2026-12-22T09:00:00.000Z"
    }
  ],
  "next_cursor": 118,
  "has_more": true
}
```

**筛选口径不是另一套**：`kinds / categories / keywords / maxPrice / lang / 去重 / 屏蔽词 / AI 验真`
直接复用推送引擎的同一批函数 —— `loadActiveBlockRules()` + `isBlocked()`、`passesPushFilters()`、
`dedupeByTitle()`（同一个 `TitleDeduper`）与 `getAiSettings()`。管理员在推送面板改了规则，bot 立刻跟着变。
其中 `keywords` 来自全站推送路由（`routes[].keywords`），不会在 bot 接口里另开一套关键词配置。

### 字段表

只返回下面 12 个字段，**不含** `summary / tags / raw / status / starred / liked / read / ai` 原对象等网页专用字段。
`null` 表示站点没有该数据；`codes` 恒为数组。

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `id` | number | 条目 id，也是 `after` 游标用的值 |
| `title` | string | 标题 |
| `url` | string | 领取链接 |
| `category` | string \| null | 小类 key（见 `src/shared/taxonomy.ts`） |
| `obtain` | string \| null | 获取方式（free / paid / conditional / lottery …） |
| `score` | number | 综合评分 |
| `expires_at` | string \| null | 截止时间（ISO） |
| `image_url` | string \| null | 封面图 |
| `codes` | string[] | 抽取到的兑换码 |
| `ai_reason` | string \| null | AI 推荐理由（已验真条目才有） |
| `source` | string | 数据源 id（如 `epic-free`） |
| `published_at` | string \| null | 发布时间（ISO） |

---

## 3. 两种消费模式（都不需要公网 IP）

### 模式 A：轮询拉取（推荐）

最稳的路子。bot 用定时器主动出站请求，站点方零配置：

```sh
curl -sS 'https://your-host/api/bot/items?limit=20&since=2026-12-22T00:00:00Z' \
  -H 'Authorization: Bearer frbot_xxxxxxxx'
```

客户端记住**本轮读到的最大 `published_at`**，下一轮把它作为 `since` 传回去。
接口按 id 倒序返回，`next_cursor` + `after` 用于在一次任务里翻完一整批历史。
由于筛选发生在服务端，bot 拿到即可直接渲染，不需要自己再实现一套过滤。

实现要点：
- 失败（网络 / 5xx）按退避重试，别把 `since` 推进到还没成功处理的批次；
- 只有成功处理完一页才推进游标，保证 at-least-once，不会因为中断丢条目；
- 轮换 token 后旧 token 立即失效，要把新 token 写回配置再重启 bot。

### 模式 B：长连接（用轮询模拟，不新增入站端口）

现有 `/api/push/ws` 是**会话 Cookie 鉴权的 App 推送通道**，不能直接用 bot token 连（原因见第 4 节）。
所以「长连接」在 bot 侧用出站长轮询实现：连接保持由 bot 自己控制，防火墙只需放行出站 HTTPS。

伪代码：

```python
cursor = load_state()  # 上次成功处理的 published_at
while True:
    items = GET /api/bot/items?limit=20&since=cursor   # Authorization: Bearer <bot token>
    for it in items:
        handle(it)
        cursor = max(cursor, it['published_at'])
    save_state(cursor)
    sleep(60)          # 或按站点采集周期调整
```

这和真正的 WebSocket 在「无公网 IP」场景下效果等价：都是 bot 主动出站，没有任何入站监听。
差别只在延迟（一轮轮询周期）而不是可达性。

---

## 4. 关于复用 `/api/push/ws` 加 bot token 鉴权（评估结论：不做）

评估过给现有 `/api/push/ws` 增加 bot token 鉴权，**本次不改**，维持现状。理由：

1. **身份模型不同**：那条 WS 是 `resolveIdentity()` + `radar_session` Cookie，连接表按 `userId` 建，
   投递去重 (`broadcastPersonalPush` / `recent`) 与个人投递记录 (`user_push_deliveries`) 全是 per-user。
   bot token 是站点级只读凭证、没有 user；接进去要么造一个假 user，要么改整条消息契约，两者都会污染既有推送语义。
2. **握手通道不匹配**：WebSocket 升级请求里浏览器/通用客户端带不了 `Authorization` 头，
   只能退化成 query string 传 token —— URL 会进访问日志、代理日志与浏览器历史，等于把长期凭证散播出去。
3. **鉴权闸门风险**：该路由刻意绕开了 `/api/*` 的通用管理闸门，自己判登录墙与 `personalSuspended`。
   再加一种鉴权分支，很容易在改其一漏其一时让匿名连接绕过检查，代价远大于收益。
4. **收益有限**：bot 没有公网 IP，本来也只能出站；出站轮询已经满足「准实时」需求，
   再开一条长连接并没有解决新的可达性问题。

**现状**：`/api/push/ws` 仍然只认登录会话 Cookie，与 bot token 无关；给 bot 用的只有 `/api/bot/items`。
若以后确实需要推送式 bot 通道，建议新开一条独立的 WS 路径（如 `/api/bot/ws`）并单独设计无 user 的消息帧，
而不是在现有 App 通道上叠鉴权分支。
