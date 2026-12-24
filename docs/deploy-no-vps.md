# 无 VPS 部署指南（Hub 订阅 / GitHub Actions 静态模式）

面向只有 Muse / AI Bot、没有独立 VPS 的用户。你可以按需求二选一：

1. **零部署 Hub 订阅模式（首选推荐）**：直接订阅公开站 `https://radar.zichuanlan.top`。
2. **GitHub Actions 轻量静态模式（Static Radar）**：Fork 仓库，用 Actions 定时生成只读 `feed.json` 和 `rss.xml`。

---

## 方案一：零部署 Hub 订阅模式（首选推荐）

不需要 Fork、不需要 VPS、不需要自己维护采集源或过盾环境。

- **匿名可读**：直接订阅公开站的 RSS（`https://radar.zichuanlan.top/rss.xml`）或读取公开只读 API（遵循公开站游客可见口径，默认隐藏 `pan` / `course` 等网盘分享分类）。
- **接入 Muse 个人 Bot 闭环**：如果你需要个性化规则、曝光去重与反馈同步，按 [Muse 零部署接入](./muse-quickstart.md) 三步自助接入：
  1. 登录公开站，进入「我的」→「个人 Bot 接入」。
  2. 点击「生成 Token」（每个账号最多保留 **3 个有效 Token**，明文只显示一次）。
  3. 给你的 Bot 配置 `RADAR_URL=https://radar.zichuanlan.top` 与 `RADAR_BOT_TOKEN=frbot_xxxxxxxx`，即可调用：

```sh
curl -sS "$RADAR_URL/api/bot/items?limit=3&sort=score&personal=1" \
  -H "Authorization: Bearer $RADAR_BOT_TOKEN"
```

> 完整的 `/api/bot/*` 端点、游标与配额说明见 [个人 Bot 接入契约](./bot-integration.md)。

---

## 方案二：GitHub Actions 轻量静态模式（Static Radar）

适合希望**完全独立托管**、自选数据源或自带 AI Key（BYOK），且不依赖公开站服务的用户。

### 安全开关说明

本仓库内置的 `.github/workflows/static-radar.yml` 默认严格处于关闭状态：

- 默认只有 `on: workflow_dispatch`（手动触发），`schedule` 定时块默认注释掉。
- Job 级带有双重保护条件：`vars.ENABLE_STATIC_RADAR == 'true' && github.repository != 'ZiChuanLan/freebie-radar'`。
- 因此合入主仓库后**不会**在主仓库自动定时运行、**不会**往主仓库提交数据、也**不会**擅自部署 Pages。

### 三步上手（Fork 仓库）

1. **Fork 本仓库**到你自己的 GitHub 账号下。
2. **开启仓库变量**：进入 Fork 仓库 `Settings` → `Secrets and variables` → `Actions` → `Variables`，新建：
   - `ENABLE_STATIC_RADAR` = `true`（允许工作流运行）
   - 可选 `ENABLE_STATIC_RADAR_PAGES` = `true`（启用自动推送 `gh-pages` 分支发布产物）
   - 可选 `STATIC_SITE_URL` = 你的 GitHub Pages 根地址（默认自动推导为 `https://<owner>.github.io/<repo>`）
   - 若要启用 `gh-pages` 发布，请同时在 workflow 文件把 `permissions.contents` 改为 `write`（或在 `Settings` → `Actions` → `General` → `Workflow permissions` 开启读写权限），并在 `Settings` → `Pages` 选择 `gh-pages` 分支作为发布源。
3. **手动运行或开启定时**：
   - 先在 Actions 页面手动触发 `Static Radar`，确认生成 artifact（`feed.json` / `rss.xml`）。
   - 如需定期更新，在你的 Fork 仓库取消 `.github/workflows/static-radar.yml` 里 `schedule:` 块的注释并按需调整 cron（例如每 6 小时一次）。
   - （可选）如希望在规则筛选之外叠加 LLM 复核，可在 Fork 的 `Secrets` 添加 `AI_BASE_URL`、`AI_MODEL`、`AI_API_KEY`（以及可选的 `AI_PROTOCOL`：`chat` / `response` / `anthropic`）。留空则默认纯规则模式运行。

去重状态文件 `.static-radar-state/state.json` 通过 `actions/cache` 在运行间持久化（不污染 `main` 分支提交历史，也不会随 `gh-pages` 公开）。

### 本地命令行与参数

也可以直接在本地执行（不会创建或修改 SQLite 数据库，也不会启动 Web 服务或定时器）：

```sh
# 查看帮助
pnpm static-run --help

# 使用本地 JSON fixture 离线演练（不写文件）
pnpm static-run --fixture ./fixture.json --dry-run

# 输出 feed.json、rss.xml 和 state.json 到指定目录
pnpm static-run --out ./dist-static --limit 50
```

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--out <dir>` | `./dist-static` | 输出目录，写入 `feed.json` 与 `rss.xml` |
| `--state <path>` | `<out>/state.json` | 轻量化去重状态 JSON 路径（记录已见 ID 与时间戳） |
| `--fixture <path>` | 无 | 从本地 JSON fixture 读取源数据，无需外网 |
| `--sources <ids>` | 内置精选公开源 | 仅运行指定内置源 ID（逗号分隔） |
| `--limit <n>` | `50` | 最大输出条数（1–200） |
| `--max-state <n>` | `2000` | 去重状态最大保留条目数，超出按时间淘汰最旧记录 |
| `--site-url <url>` | `STATIC_SITE_URL` 或占位 URL | RSS `<link>` 与 `<atom:link>` 根地址 |
| `--title <text>` | `freebie-radar (static)` | Feed 标题 |
| `--description <text>` | 英文默认说明 | Feed 描述 |
| `--no-ai` | `false` | 强制纯规则模式，忽略 `AI_*` 环境变量 |
| `--dry-run` | `false` | 只在内存完成采集/筛选/去重并打印摘要，不写出任何文件 |

### Muse / AI Bot 如何读取静态产物

**请特别注意**：静态模式**只产出只读的 `feed.json` 与 `rss.xml`**，没有动态后端，因此**不提供 `/api/bot/*` 接口**，也不使用 `RADAR_BOT_TOKEN`。

在 Muse 或自定义脚本中，直接定时拉取静态 URL，并在 Bot 本地保存已推送过的 `item.id`（或 `guid`）做增量去重：

```sh
# 读取 JSON（推荐给 AI Bot / 脚本）
curl -sS https://<owner>.github.io/<repo>/feed.json

# 读取标准 RSS 2.0（适合 RSS 阅读器或 Bot）
curl -sS https://<owner>.github.io/<repo>/rss.xml
```

`feed.json` 顶层包含 `version`、`mode: "static"`、`generatedAt`、`aiEnabled`、`sourceCount`、`failedSources`、`filteredNoise`、`skippedDuplicate`、`count`、`items`。每条 `item` 包含稳定的 `id`、`numericId`（与 RSS `guid` `radar-<numericId>` 对应）、`sourceId`、`url`、`title`、`summary`、`category`、`kind`、`obtain`、`isFree`、`price`、`codes`、`tags`、`score`、`scoreReason`、`publishedAt`、`expiresAt`、`firstSeenAt`、`ai`。

---

## 两种模式对比与真实边界

| 能力 | Hub 订阅模式（公开站） | GitHub Actions 静态模式 |
| --- | --- | --- |
| 部署成本 | 零部署 | Fork + 开启 Actions 变量 |
| 数据产物 | 实时网页 / RSS / `/api/bot/*` | 只读 `feed.json` 与 `rss.xml` |
| `/api/bot/*` 闭环（曝光/反馈/个性化） | 支持（自助签发 `frbot_` Token） | **不支持**（纯静态只读） |
| 实时 WebSocket 推送 | 支持 | **不支持**（仅按调度或手动刷新） |
| 在线管理后台 | 仅站长 | **无** |
| 多用户账号 / 收藏云端同步 | 支持 | **无** |
| AI 审核 | 由公开站配置 | 默认纯规则，可选配 BYOK Secrets |
| 反爬/论坛可达性 | 由站长服务器与代理维护 | 部分站点/强盾论坛会拦截 GitHub Actions 出口 IP |

使用静态模式前请明确以上边界：

- **无实时 WebSocket 推送**，也没有即时秒级通知。
- **无在线管理后台**，调整源列表或参数需改 workflow / CLI 参数。
- **无多用户账号、收藏或屏蔽云端同步**。
- **无 `/api/bot/*` 闭环端点**，静态文件只读，Bot 需自行记录已推送的 `id`。
- **部分论坛与反爬站点可能拦截 GitHub Actions 出口 IP**，导致对应源采集失败（单个源失败不会中断整次构建，失败明细写入 `feed.json` 的 `failedSources`）。
- **默认纯规则筛选**（复用主站 `enrichItem`、`isNoiseTitle`、`dedupeByTitle`），如需 AI 复核可自行在 GitHub Secrets 配置 BYOK LLM 密钥。
