# 多路由推送系统

资源雷达的推送系统由 **全局策略** 与 **多专题路由（`routes`）** 组成，全部保存在 `settings.push`（公开站登录用户的个人推送存在 `user_push_settings`），在网页 **「全站推送规则 / 我的推送规则」** 修改后实时热生效，无需重启服务。

## 1. 推送时机与 AI 协同策略

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 推送总开关（关闭后即时与攒批均停发，日报仍可单独预览/触发） |
| `pushTiming` | `wait_ai` | `wait_ai`（先过 AI 审核再推，防新闻/更新公告误推）或 `instant_first`（高分/含码极速直推，后台异步补审） |
| `syncPrePushLimit` | `20` | `wait_ai` 模式下每轮同步等待 AI 审核的最大条数（5–60），超出部分进入后台队列 |
| `pushAfterBackfill` | `true` | 后台 AI 补审判定为真福利后，自动补进推送管道 |
| `aiFallbackMode` | `strict` | `strict`（必须 AI 验真）/ `rule_fallback`（AI 超时或未审到时按强福利信号放行）/ `ignore_ai`（仅用规则） |

## 2. 全局筛选与频控设置

| 设置 | 默认 | 说明 |
|---|---|---|
| `instantScore` / `batchScore` | `75` / `60` | 立即推送阈值 / 进入攒批队列阈值 |
| `instantOnCodes` / `instantOnUrgent` | `true` / `true` | 含兑换码或标题命中限量/先到先得时直走即时推送 |
| `maxPerHour` / `maxPerInstant` | `24` / `5` | 每小时总上限 / 单轮即时推送条数上限 |
| `batchIntervalMin` / `maxPerBatch` | `30` / `8` | 攒批间隔分钟（`0` 为关闭攒批）/ 单批合并最多条数 |
| `quietEnabled` / `quietHours` / `quietAction` | `true` / `23:30-08:00` / `batch` | 夜间静默开关、时段与策略（`batch` 延后早间发出 / `drop` 直接跳过） |
| `timezone` | `Asia/Shanghai` | 静默时段判定时区（通过 `Intl.DateTimeFormat` 计算，不受容器 UTC 影响） |
| `maxAgeHours` | `72` | 条目保鲜窗口（小时，`0` 不限） |
| `langMode` | `all` | `all`（全部）/ `zh`（仅中文）/ `en`（仅英文） |
| `sourceMode` / `sourceIds` | `all` / `[]` | 按数据源范围过滤：`all` / `include`（仅推指定源）/ `exclude`（排除指定源） |
| `kinds` / `categories` / `obtainModes` | — | 内容形态、28 类领域白名单与获取方式（默认偏重 `free` / `conditional`） |
| `maxPrice` | `null` | 价格上限（`0` 仅完全免费，正数为人民币折算上限，`null` 不限） |
| `dedupeByTitle` | `true` | 跨源标题聚类去重（若开启 AI 语义去重，推送前还会再做一次同事件防重） |
| `includePrice` / `includeDeadline` / `includeScore` / `includeObtain` / `includeAiReason` | 均 `true` | 控制推送卡片附带的信息字段 |
| `deliverVia` / `webhookUrl` / `webhookSecret` | `telegram` | 投递通道：`telegram`（个人 Bot）/ `webhook`（POST JSON + `X-Radar-Secret`）/ `app`（不外发，投给该用户的 App 长连接，见 §5.1） |
| `webhookType` / `webhookTemplate` | `generic` / `""` | webhook 渠道类型与 Payload 模板：预置飞书 / 钉钉 / Slack / Bark / Discord / Server酱 / WxPusher / PushMe / 通用 JSON，模板留空按类型回落预置；详见 [Webhook 渠道模板与个人 Bot 接入](./webhook-integration.md) |

## 3. 多专题路由（`routes`）

除默认全局条件外，可配置多条互不干扰的专题路由（`PushRoute`）。每条路由独立设置：

- **过滤维度**：`kinds`（形态）、`categories`（分类）、`obtainModes`（获取方式）、`keywords`（主题关键词）、`maxPrice`（最高价）、`minScore`（最低分）；
- **发送形态**：`instant: true`（满足高分/急迫条件可即时直推）或 `false`（仅进攒批汇总）；
- **消息头前缀**：`header`（如 `🎁 真福利精选`、`🖥 黑五/VPS 快报`、`📦 开源汇总`），方便在一个群组/频道里一眼区分来源专题。

## 4. 三级分流与二次校验

```text
新条目入库
  ├─ 命中统一屏蔽词（block_rules） / 硬噪音（NOISE_TITLE） ──→ 跳过推送与 AI
  ├─ 语言 / 时效 / 数据源 / 获取方式 / 价格 / 路由匹配
  │    ├─ 命中路由或全局且（含码 / 限量急迫 / ≥ instantScore）──→ ⚡ 即时单发（静默期按 quietAction 处理）
  │    ├─ 满足路由或 ≥ batchScore ──→ 📦 攒批队列（定时合并，超 4000 字符按条目边界分段发）
  │    └─ 其余 ──→ 仅留网页工作台，不打扰
```

攒批队列真正发出前，会**再次回查数据库最新状态**（是否已被管理员屏蔽、人工改分类、过期或命中新增屏蔽词），避免「入队时合格、发出前已失效」的误推。

## 5. 试算预览、诊断与个人推送

- **试算预览与记录**：网页「试算预览与记录」页签可按当前未保存草稿或已保存规则模拟命中条数与拦截分布（不真发消息），底部展示最近投递记录与失败原因；
- **个人推送（公开站模式）**：登录用户可在个人推送页绑定自己的 Telegram Bot 或 Webhook（如 QQ 桥接 NapCat/Lagrange、Bark、飞书、钉钉、Slack），与全站规则共用去重与调度引擎，但限流、投递记录与阈值完全隔离。详见 [公开站：登录与个人隔离](accounts.md)。

### 5.1 个人推送的 `app` 通道（App 长连接）

`deliverVia: "app"` 是「只走引擎、不外发」的通道，给纯 App 用户用：

- **语义**：静默时段、每小时/单轮频控、标题去重、AI 验真、屏蔽词、多路由分流一个不少，全部仍由既有引擎决定发不发；区别只在最后一步不 POST 到 Telegram / Webhook，而是把条目记为已投递，再由 `broadcastPersonalPush` 推给该用户此刻打开的 App 连接（`GET /api/push/ws`）。
- **没有必填凭据**：`enabled: true` 不再要求 Bot Token / Chat ID / Webhook 地址，`GET /api/me/push` 的 `ready` 对 app 恒为 `true`。
- **离线不补发**：连接表只在本进程内存里，关着 App 期间产生并命中的条目**不会**在下次打开时补推。离线（0 条连接）的 app 用户在派发阶段就被跳过 —— 既没有可投递的目标，也能避免 `user_push_deliveries` 堆一批永远读不到的 `queued` 行、白占频控预算。
- **不会重复**：`enabled = 1` 的用户本来就被全站广播（`broadcastGlobalPush`）排除，同一条只会从这条通道到达一次。
- **消息类型**：除了 `hello` / `ping` / `item`，还有 `{ "type": "notice", "text": "...", "at": "..." }` —— 纯提示条，没有条目载荷，客户端点不开也不该进列表。目前只有「测试消息」用它：`POST /api/me/push/test` 在 app 通道下会给该用户的在线连接真投一帧 `notice`，并按送达的连接数回 `{ ok: true, channel: "app", delivered: N }`；**没有在线连接时回 `{ ok: false, channel: "app", error: "App 当前没有在线连接，请先打开 App" }`（HTTP 200）**，不会谎报成功。旧版本 App 的消息 `switch` 没有 `default` 分支，收到未知 `type` 会静默忽略，不会崩。
- **`copyFromGlobal`**：`PATCH /api/me/push` 可带 `copyFromGlobal: true`（请求级开关，不落库）。**与通道无关**：只要显式带这个 flag，就用全站规则整份替换 `kinds` / `obtainModes` / `categories` / `instantScore` / `batchScore` 五项，**客户端同时提交了同名字段也以全站为准**；已经有自定义值的老用户（例：`instantScore = 80`）点「复制全站规则」也会被替换成全站值 —— 否则这个按钮对老用户等于假的。复制**绝不改通道、也不改开关**：通道只由 `deliverVia` 决定，而「复制全站规则」这个动作不带它（App 的按钮只发 `{copyFromGlobal:true}`）。
- **复制回执**：`PATCH /api/me/push` 的响应里带 `adopted` 与 `rules`。`adopted` 表示**本次请求真的执行了复制**（动作发生即 `true`，与「值有没有发生变化」无关）；`rules` 是复制后**落库**的五项实际值，客户端拿它回填界面，不要用自己提交的 raw。`GET /api/me/push` 不返回这两个字段。
- **为什么去掉「此前没自定义过」这层保护是安全的**：`copyFromGlobal` 只由显式用户动作产生。服务端改动提交时全仓只有本文档、`src/server/user-push.ts`（类型声明 + 判断 + 辅助函数）和 `tests/*.test.ts`（用例里显式传）出现它，`src/web` 与 `app/lib` 零命中；本 PR 之后 `app/lib` 也只多出两处显式调用（App 首次开启、页面上的「复制全站规则」按钮）。采集 / 调度 / 日报 / 全站群推路径零调用点，因此不存在自动带 flag 的静默覆盖路径。**谁以后给自动路径加上这个 flag，就等于把「静默覆盖用户规则」带了回来。**
- **只改即时门槛时，攒批门槛按出厂比例重算**：`PATCH` 里带 `instantScore` 却不带 `batchScore` 时，服务端按 `DEFAULT_SETTINGS` 的 **60/70** 推导 `batchScore = min(round(instantScore × 60 / 70), instantScore)`（默认值以后变了这里自动跟）。不做这件事的话 `min(原攒批值, 即时值)` 会把攒批门槛**永久夹低**：默认 70/60 拖到 50 变成 50/50，再拖回 80 还是 80/50。显式提交 `batchScore` 时行为不变（仍夹紧到 `≤ instantScore`）。
- **切通道必须先关推送（任何方向）**：`nextSettings.deliverVia !== cur.settings.deliverVia && enabled` 一律拒绝，回 400：
  `{ "error": "请先关闭推送 → 切换通道 → 再开启推送（通道在开启状态下不能直接切换）", "code": "channel_locked" }`。
  两个方向都有害：`app → 其他` 会让用户既掉出全站广播、又发不出 Telegram/Webhook（双向失联）；`其他 → app` 会让 Telegram 上的个人推送**悄悄停掉**。拒绝发生在写库之前（零副作用：`enabled` / `settings` / `updated_at` 全不动）。
  App 与网页的通道切换本来就走「先 `{deliverVia, enabled:false}` 再开」两步，网页端一直是这么做的；App 遇到 `channel_locked` 会替用户把「关 → 切 → 再开」串起来做，每步都有提示。
> 个人日报（`daily_enabled`）目前仍只投递 Telegram / Webhook，app 通道的用户不会收到个人日报。

#### 回退 app 通道

代码回退 = 删掉 `push.ts` / `user-push.ts` / `routes.ts` 里的 `"app"` 分支。**同时必须改数据**，否则这些人 `enabled = 1` 却没有任何可用通道：他们被全站广播排除，又发不出 Telegram，双向失联。

```sql
UPDATE user_push_configs
   SET enabled = 0,
       settings = json_set(settings, '$.deliverVia', 'telegram')
 WHERE json_extract(settings, '$.deliverVia') = 'app';
```

执行时机：**回退代码之前**（或同一维护窗口内先跑 SQL、再上旧代码）。先改数据时旧代码读到的已经是 `telegram`，这些人按「有 enabled 配置但没凭据」被正常跳过，不会误发；反过来先上旧代码，这段时间里他们既收不到全站广播也发不出个人推送。

## 6. 常用 API

```bash
curl .../api/push                          # 当前推送设置 + 统计 + 静默状态
curl -X PATCH .../api/push -H 'content-type: application/json' -d '{"instantScore":80,"langMode":"zh"}'
curl '.../api/push/preview?limit=6'        # 试算预览命中与拦截分布
curl '.../api/push/log?limit=30'           # 最近推送记录
curl -X POST .../api/push/flush            # 立即发送攒批队列
curl -X POST .../api/push/test             # 发送一条测试消息
```

## 7. 历史教训：时区与噪音过滤

早期上线时曾暴露两个典型问题，目前已固化在公共规则中：

1. **容器 UTC 时区导致静默反转**：容器默认 UTC，直接比对 `23:30-08:00` 会把北京时间白天静音。现统一由 `inQuietHoursZoned()` 结合 `Intl.DateTimeFormat(..., { timeZone })` 按配置的 `timezone` 判定；
2. **裸关键词误触发即时推送**：早期 `URGENT` 正则含裸「送」字，导致体育新闻「球迷受伤送医」命中即时推送。现抽取共享模块 `src/server/enrich/noise.ts`（`NOISE_TITLE` / `DEAL_HINT` / `URGENT`），收紧为 `送\s*\d+\s*(个|份|张|枚|次)` / `送码` / `送体验金`，并要求所有推送路径均先过 `NOISE_TITLE`。
