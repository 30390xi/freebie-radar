# 变更记录

## v1.16.3 — 2026-12-25

这一版补齐领取门槛（friction）标签与筛选、偏好面板的「重置自动学习」和曝光上报防抖，并修复了门槛规则误判、重置边界与曝光性能细节。无数据库结构迁移，`PRAGMA user_version` 保持 61，可直接从 v1.16.2 升级。

### 新增

- **领取门槛标签（friction）、卡片警示徽章与列表排除筛选（#147、#150）**：识别助力、拉新、强制任务等领取门槛并在卡片展示警示徽章，列表支持按领取门槛排除筛选；门槛判定规则同步收窄，「随时取消续费」等正常否定表述不再被误剥离误判，并完成 2.5 万行规模基准验证。
- **偏好面板「重置自动学习」与曝光上报防抖（#149、#148）**：偏好面板新增「重置自动学习」，清空自动学习的偏好权重并保留手动微调项，同时做好缓存隔离；列表视口曝光上报新增 700ms 停留防抖，滤除快速滑屏产生的噪音曝光，提升个性化信号质量。

### 修复

- **重置自动学习与曝光处理细节收口（#151、#150）**：修复重置自动学习在部分边界下的非阻断失效与 `resetAt` 截断误差；优化曝光记录 Set 早退性能、消除真 Chrome 曝光用例竞态，并补齐相关回归测试。

## v1.16.2 — 2026-12-25

### 新增

- **推送筛选与首页频道完全对齐（Web 个人推送与 App 同步支持）**（#146）：新增 `channelFilters` 配置，直接复用首页频道的查询条件做推送匹配，支持按「首页频道 → 频道内栏目」精确接收（例如只推「重要新闻 → 综合资讯」，不混入其它栏目或普通行业资讯）；频道模式优先于旧的专题路由，不再被路由静默拦截；频道被删除失效时安全关闭不乱推；Web 与 App 推送页均可一键切换按频道筛选或不限。

### 修复

- **根治发布时间时区偏移与老帖刷新顶帖**（#145）：修复无时区 RSS `pubDate`（什么值得买等）被按 UTC 解析导致发布时间快 8 小时落到未来、被误显示为「X 小时后开始」的问题（存量约 197 条错位数据在启动时一次性幂等修正，不改数据库结构版本）；gamerpower 非标准时间串统一转为标准 UTC ISO；老帖被上游刷新 `pubDate` 时不再覆盖首次发布时间顶帖（Epic 官方「即将免费」预告白名单保留）；详情页时间与截止时间改用本地时区正确展示，列表对限免/好价优先显示截止倒计时。
- **拦截红包口令拉新推广软文，修复同一事件跨源合并漏并**（#144）：红包口令/扫码拉新推广按硬规则判为推广噪音，即使 AI 误判为福利也会落库前校正，且核心审核红线自动追加到 AI 请求中（线上既有自定义提示词无需手工改动即可生效）；修复 AI 语义去重单轮少于 3 条直接跳过、候选按类型硬隔离导致同一事件漏并的问题，支持「E宝/Epic」平台别名与「第9款/第九款」期数桥接（带防跨作品与多序号串联保护，绝不改写既有簇），列表「N 个来源」折叠与详情展开来源对齐合并簇。



## v1.16.1 — 2026-12-25

这一版收口了 Web 端管理入口与首次打开体验：管理入口全站统一固定为「管理后台」，首次打开不再自动弹窗或播放聚光灯，自建站补齐个人账号登录与本地建号闭环，并修复手机端下拉菜单、偏好弹窗与多处交互守卫问题。无数据库结构迁移，可直接从 v1.16.0 升级。

### 新增

- **站长首次部署清单与管理后台入口整合（#143）**：管理后台概览页顶部新增「首次部署清单」（管理密码配置检查、启用数据源，以及可跳过或手动勾选的 AI 审核与推送通道配置，支持折叠与完成后自动收起）；管理后台子页签「站点设置」更名为「权限与访问」。
- **自建站支持用户管理与本地建号（#143）**：「权限与访问」下的「用户」管理页开放到自建站（此前仅公开站可见，后端接口原本已支持），站长可在界面直接新建本地账号、重置密码、封禁/解封、踢下线与删除用户；开启「开放登录入口」旁补充作用说明与「管理用户 / 新建账号」直达按钮。「邀请码」管理仍仅公开站显示。
- **手机端管理后台入口固定（#143）**：手机顶栏「更多工具」菜单第一项固定提供「管理后台」（44px 热区），底部主导航行保持资源流 / 热点·精选 / 外部检索三个一级入口完整显示。

### 修复

- **管理入口不再多态漂移（#143）**：桌面侧栏底部固定渲染「管理后台」（不再按站点模式和登录态在「设置 / 个人中心 / 留白」之间切换），删除公开站页脚「管理 / 管理工作台」变色链接；管理后台面包屑、页面标题、密码卡统一叫「管理后台」，解锁后状态条改为「已登录管理后台 / 退出管理后台」，不再与个人账号退出混淆；`#/admin`、`#/me` 带斜杠链接兼容解析。
- **首次打开零打扰与默认频道自动回落（#143）**：取消首访自动弹出的聚光灯、欢迎说明弹窗与顶部公告横幅（「使用说明 → 开始界面导览」保留手动开启）；公开站「快速上手」默认折叠为一行并按用户 ID 隔离本地存储；首访 URL 未显式指定 `preset` 且默认频道无结果但库内有数据时自动切到「全部收录」，不再让新访客首屏只看到空态。
- **登录入口固定可见（#143）**：自建站未开启个人登录时左上角不再隐藏「登录」按钮，点击弹出「当前未开启个人账号登录」说明卡与前往管理后台入口，不渲染无法使用的登录表单；已登录个人账号后不再向该用户显示「站长首次使用」提示条。
- **手机下拉菜单与偏好弹窗破版修复（#143）**：修复顶栏「更多工具」菜单项被 44×44 移动端规则压成单字竖排互相重叠的问题，菜单宽度自适应且背景实色不透字；修复「个性化偏好与权重微调」弹窗外框透明穿透、内容顶穿屏幕与底部按钮被裁切的问题，改为实色不透明背景、标题吸顶、底部保存操作栏吸底常驻并取消内层嵌套滚动。
- **快捷键与导航交互守卫（#143）**：抽屉与偏好弹窗打开时，`s` / `m` / `e` / `?` / `/` / `⌘K` 不再误改背景选中条目或叠加弹窗；修复上手清单跳转连续压入两条历史导致浏览器 Back 需按两次、前进后退时搜索关键词未恢复、断网时收藏与屏蔽请求缺少异常捕获静默失败的问题。

### 其他 / 内部改动

- **真实浏览器回归护栏进 CI（#143）**：新增自建站登录全链路端到端测试（真实后端 + 真实 Chrome 走完开启登录、建本地账号、退出重新登录全流程）与手机浮层尺寸/不透明度回归测试（覆盖 320/390 宽度 × classic/液态玻璃双皮肤）。
- **无数据库结构迁移**：本轮未新增数据库迁移脚本，`PRAGMA user_version` 保持 61。

## v1.16.0 — 2026-12-24

这一版把 Web 端与 Flutter App 的体验和部署路径一起重做：App 升级为 4 Tab 架构并补齐动效、外观切换与个人子功能，Web 完成导航瘦身、双模式硬切、管理台概览与像素精修，同时开放用户自助 Bot Token 与 Muse 零部署接入，并新增无 VPS 静态模式与 Railway / Fly.io 部署模板。

### 新增

- **Flutter App 4 Tab 架构与个人子功能全面升级（#136）**：新增底栏 4 Tab（雷达 / 精选 / 检索 / 我的）与按需懒挂载、保持滚动与筛选状态；「精选」用分段控件切换今日热点与每日精选，「检索」支持外部源流式结果与提取码一键复制；我的页新增关注词、屏蔽词、Bot Token（含一次性明文与 Muse 提示词）与修改密码子页；取消全局明文 HTTP 开关，改走 `network_security_config` 并在公网明文地址给出非阻塞提醒；外观支持浅色 / 深色 / 跟随系统三档并持久化，通知权限严格区分「用户关闭」与「系统未授予」。
- **用户自助 Bot Token 与单用户配额（#124）**：新增 `/api/me/bot-tokens` 四个端点（列表只返回掩码与元数据、创建强制绑定当前用户且明文只返回一次、轮换与撤销越权一律 404），单用户有效 Token 上限 3 个；`/api/bot/*` 对绑定用户的 Token 增加 120 次/分钟单用户配额并返回 `Retry-After`，管理端 `GET /api/admin/bot-tokens` 支持 `?userId=` 筛选。
- **Muse 零部署自助接入与 Bot 凭证双视图（#125）**：Bot 接入面板拆为个人自助与管理审计两个视图，个人视图只走登录会话凭证、不出现任何管理区概念；撤销 / 轮换与管理员改绑统一改为站内对话框，清零原生确认弹窗；生成后一次性展示明文并支持一键复制 Muse 接入提示词与「先拉 3 条」命令，新增 `docs/muse-quickstart.md` 与极简 Skill 模板。
- **App 统一动效体系与关键路径微交互（#120）**：新增动效时长与曲线 token（含系统禁用动画时归零）、全平台统一 iOS 式滑入淡入转场、列表行与设置行按压缩放与触感反馈、列表到详情的缩略图共享过渡、筛选面板弹簧弹出与拖拽关闭、推送到达时的静默增量刷新（保留旧行不闪屏），并补 13 条动效单测。
- **按角色上手清单与空态动作化（#132）**：新增按角色隔离的 `SetupChecklist`（读者 3 步、自建站长与公开站管理员各 4 步，可勾选 / 折叠 / 不再显示）；欢迎弹窗精简为简洁说明弹窗并保留底部导览入口；资源流、外部检索、日报、关注与屏蔽、热点、推送记录等空态全部补上直接动作按钮，移动端按钮统一到 44px 热区。
- **Static Radar 轻量静态模式与无 VPS 部署文档（#133）**：新增不建库、不起服务的静态运行器 `src/server/static-run.ts`，复用无 DB 采集器产出 `feed.json` / `rss.xml` 并用状态文件跨次去重；新增默认关闭的 GitHub Actions 模板（仅手动触发、`ENABLE_STATIC_RADAR` 双开关守卫、不污染主分支）与 `docs/deploy-no-vps.md`，说明零部署 Hub 订阅与静态产物两种无服务器路径。
- **Railway / Fly.io 部署模板与 PaaS 文档（#135）**：新增 `railway.toml` 与 `fly.toml`（复用现有 Dockerfile，配好 `/health` 探活、数据卷挂载与内存参数，密钥均走平台变量注入），`docs/deploy.md` 追加 Railway / Fly.io / Zeabur 三节部署步骤与各平台免费额度、休眠计费边界说明。
- **PushMe 渠道预置模板（#112）**：个人 Webhook 渠道新增 PushMe 预置（地址 `https://push.i-i.me`、`push_key` 经密钥占位注入 JSON body），不新增投递通道、不改数据库结构，老配置报文逐字节不变，并补齐英文文案与渠道文档。

### 修复

- **改密与管理员踢会话、删除用户（#123）**：用户自助改密后保留当前会话并撤销该用户其它会话与推送连接；管理员重置密码默认强制下线并返回撤销会话数，可勾选保留；新增踢下线与删除用户端点（复用级联外键与删号触发器），用户列表显示活跃会话数，并补齐来源筛选下拉与操作失败提示。
- **管理端用户分页搜索与表单修复（#122）**：`GET /api/admin/users` 支持关键词搜索、来源筛选、封禁状态、分页与总数返回，用户行显示本地 / GitHub / LINUX DO 来源徽标；修复上限配置逐字符提交、轮询定时器泄漏、删除邀请码与封禁用户无确认、入站公告失焦即提交四处交互问题。
- **PushMe 响应体业务失败判定（#117）**：PushMe 返回 HTTP 2xx 但响应体 `success` 不为 `true` 时按投递失败处理并记入错误与连续失败计数，空响应体与非 JSON 不误判，其余 8 种渠道判定保持原样，同步补全渠道文档与提示词。
- **个性化曝光与窗口快照修复（#118）**：曝光写入不再抬高全局数据版本、不再打穿公开读缓存，同时立即失效本人偏好缓存；曝光记录改为写条目快照并兼容旧数字数组，条目过期被清理后 60 天窗口口径不变；修复视图切换时在途请求失败导致曝光批次滞留，并补齐真 Chrome 端到端用例与 Bot 契约文档口径。
- **Bot 接入契约若干修复（#119）**：增量拉取改为发布时间与入库时间双条件兜底、避免晚入库条目被跳过；候选补齐 `urlKey` 使同 URL 去重真正生效；公开站未绑定 Token 按游客口径隐藏分类；`last_used_at` 鉴权写入不再抬高数据版本；补齐撤销幂等说明与文档入口。
- **管理区凭据附带范围收敛（#121）**：公开只读 GET、`/api/me/*`、`/api/auth/*`、`/api/bot/*` 与推送长连接不再自动附带管理凭据，仅管理域与自建站个人写入口保留，并保留待复核与屏蔽预览所需凭据；管理区状态条提升到主内容区顶层，各管理页都能看到并退出登录。
- **采集器更新撞唯一索引不再击穿整轮（#134）**：更新既有条目时若新 URL 撞上唯一索引，改为记入 `drops.unique` 并继续，不再让整次采集判为失败，且被撞行与原有行数据均不被覆盖，附回归测试。
- **App 发版流程 Gradle 缓存与 APK 构建重试（#116）**：App 发版流程新增 Gradle 依赖与 wrapper 缓存，并对两个 APK 构建步骤做三次重试，Gradle 侧同时配置仓库请求退避重试，缓解 Maven Central 偶发 429 导致发版失败。
- **自建站匿名列表缓存未命中与冷启动慢查询**：发版副本矩阵抓到 selfhost 未登录访客默认列表存在两层存量慢查询（v1.15.0 已存在）：① `status` 写成参数化 `status = ?` 使外层不带 active 谓词；② 即便补了字面量谓词，SQLite 3.54 规划器对外层 `id IN (代表集)` 仍误选单列 `idx_items_status`（8.4 万条库实测外层 0.4–2s 全量回表与临时 B 树排序，强制走 `idx_items_active_time` 仅 ~2.6ms），且容器重启后首请求需现场物化代表集（~0.4–0.5s）。已将 `status='active'` 分支统一写字面量条件、默认 newest 排序且外层限定 active 未软删时钉 `INDEXED BY idx_items_active_time`、启动 listen 前预热默认列表代表集，`ignored`/`all`/非默认排序视图保持原逻辑并补索引执行计划与端到端单测。
- **跨 TTL 聚类指纹全表扫描优化**：副本矩阵复测又抓到跨 5 分钟聚类缓存 TTL 后的首个请求同步执行全表 `SUM/MAX GROUP BY` 指纹聚合（8.4 万条库实测单次 0.2–0.9s）；改为按 `dbRevision()` 记忆化上次指纹结果——版本号未变说明 items 零写变更、指纹必然一致，直接复用续期跳过 SQL 扫描，版本号一旦变化仍走原差分指纹逻辑只重算受影响组合。

### 其他 / 内部改动

- **路由鉴权清单与服务端按域拆解（#126）**：抽出显式路由鉴权清单（public / me / self / bot / admin 五类，未登记路径按管理区处理），`routes.ts` 纯搬迁拆成 items / me / admin / rss / external / bot / index 等模块，公开 GET 前缀收紧为精确正则；为散落的管理端点建立 `/api/admin/*` 规范别名，旧路径在兼容期保留，`/api/bot/*` 与 `/api/ingest*` 保持独立凭据通道。
- **前端统一请求层与弹窗原语（#127）**：新增统一请求层（普通与管理两套入口）并让前端公开 GET 正则与服务端清单逐字一致；新增 `ConfirmDialog` 与 `Toast` 原语，清零全站 10 处原生确认弹窗；`App.tsx` 从 2898 行按域拆为 hooks 与组件（纯搬迁，DOM 与交互逐字不变）。
- **导航瘦身与双模式界面硬切（#128）**：主侧栏一级入口收拢为资源流 / 热点·精选 / 外部检索 3 项，数据源收进筛选抽屉；`#me` 收拢为 6 个子页签并统一旧 Hash 重定向；自建站与公开站按模式硬切入口显隐（隐藏入口不替代服务端鉴权）；classic 极简冷灰 / 曜石成为默认并显式零阴影，液态玻璃收拢为默认关闭的实验视觉开关。
- **管理台 4 卡概览与子页签拆解（#129）**：`#admin` 首页新增 4 张健康概览卡（异常数据源 / AI 队列 / 推送投递 / 按模式切换的第四卡），运维、AI、推送、站点四个大面板拆分子页签并折叠低频配置；AI、推送、留存与访问控制改为显式草稿保存 / 取消条，避免失焦即写库。
- **Web 与 App UI 像素精修（#137）**：侧栏搜索框占位文案与角标不再贴压，每日精选空态主按钮去重，390px 顶部工具栏收拢搜索行（首屏行上移 113px），频道栏加溢出渐变遮罩，欢迎弹窗加宽并重排段落；App 侧通知权限提示改竖向布局、外观与分段切换抽为等宽共享控件、Bot Token 页按钮同行紧凑排列、退出登录移到页尾危险操作行，并修复详情正文块尾裁剪吞掉行内空格的问题。
- **管理台与 390px 列表细节收尾（#138）**：推送未就绪提示条改为低饱和中性样式，推送投递状态卡的裸 `none` 中文化为「未配置通道」，站点设置页重名面包屑折叠为单级，`#me` 横向子页签加左右渐变遮罩；390px 资源流列表改紧凑网格布局并修复嵌套按钮热区缺陷，首屏完整可见条目由 3 条增至 5 条、操作按钮全部达到 44px 热区，桌面端行高保持 64px 无回归。
- **无数据库结构迁移**：本轮 22 个提交均未新增数据库迁移脚本，`PRAGMA user_version` 保持 v1.15.0 的 61。

## v1.15.0 — 2026-12-23

这一版把个人 Bot 从接入契约、配置页到个性化闭环一次打通：新增站点级 Bot 凭证与 `/api/bot/items` 机器可读接口、Web 端个人 Bot 接入配置页，并把加权分展示、独立曝光上报与手动分类微调接到网页与个人 Bot 两侧（v59–v61 三个真实迁移）；Webhook 推送新增渠道类型下拉与 payload 模板，同时收口未知 `/api/*` 的 404 JSON、HTTPS 判定改由 `TRUST_PROXY` 门控并整理安全响应头与 HTML 缓存。

### 新增

- **个人 Bot 专用接入契约（#107）**：新增站点级 Bot 凭证（`bot_tokens`，只存 sha256 摘要、不存明文，支持生成 / 列表 / 轮换 / 撤销，撤销只写 `revoked_at` 保留审计轨迹）与 `GET /api/bot/items`（12 字段投影，复用既有推送过滤，游标锚定本页实际返回项）；新增管理端凭证管理接口，`/api/push/ws` 仍只认会话鉴权，文档说明原因。
- **个人 Bot 接入配置页（#110）**：管理区新增 `BotAccessPanel`，复用 `/api/admin/bot-tokens` 生成 / 列表 / 轮换 / 撤销凭证；渠道下拉复用 webhook 模板，接入提示词与 feed / WS 地址可一键复制；补齐 `en/botaccess.ts` 词典。
- **个性化闭环：加权分展示、独立曝光与手动微调（#115）**：网页端列表 / 卡片 / 详情展示 `personalScore` / `personalMultiplier` 拆解，新增偏好画像与手动分类微调面板（倍率 0.70–1.30，综合钳制 0.65–1.35）、IntersectionObserver 视口曝光上报（sessionStorage 去重 + keepalive + 失败退避重试）；`GET /api/items?sort=score&personal=1` 与 `GET /api/items/:id?personal=1` 透出衍生分与诊断元数据（不污染 `items.score`）；新增 `/api/self|me/preferences`、`/api/self|me/exposures`；`/api/bot/items` 支持 `sort=score&offset` 稳定翻页与 `personal=1`，新增 `POST /api/bot/exposures`、`GET /api/bot/preferences`、`POST /api/bot/feedback` 与 `PATCH /api/admin/bot-tokens/:id` 用户绑定（含禁用 / 删号门禁与 `personalSuspended`）；自建站 `pickDaily` 接入个性化重排，retention 新增独立 `exposureDays`（默认 60 天）并在 OpsPanel 暴露配置项。
- **Webhook 渠道类型下拉、payload 模板与个人 Bot 接入提示词（#108）**：推送配置新增渠道类型下拉与各渠道 payload 模板（`src/shared/webhook-templates.ts`），配套 `docs/webhook-integration.md` 与个人 Bot 接入提示词。

### 修复

- **未知 `/api/*` 404 收口、`TRUST_PROXY` 门控 HTTPS 判定与安全响应头整理（#98）**：`registerApi` 末尾对未知 `/api/*` 返回 404 JSON，不再落入 SPA 兜底返回 200 HTML；`isSecureRequest()` 抽取至 `security.ts` 并由 `TRUST_PROXY` 门控（取最右可信反代协议），`auth.ts` 复用避免无条件信任伪造 `X-Forwarded-Proto`；`secureHeaders` 关闭冲突的默认 `X-Frame-Options: SAMEORIGIN` 与过时 IE / Flash 头，仅 HTTPS 下发 1 年 HSTS 并补 `Permissions-Policy`；`index.html` 改 `Cache-Control: no-cache, must-revalidate` 保留 BFCache，清理重复启动重整日志。
- **文档死链修复（#111）**：修复 `docs/webhook-integration.md` 死链，个人 Bot 接入契约改指 `docs/bot-integration.md` 页内第 2 节锚点。

### 其他 / 内部改动

- **数据库迁移 v59–v61（#107、#115）**：`user_version` **58 → 61**（v59 `bot_tokens` 表；v60 `user_exposures` 表、`user_preference_overrides` 表与 `bot_tokens.user_id` 列；v61 删号级联清理触发器 `cleanup_user_personalize_on_delete`），均幂等可重放并纳入启动自愈清单，部署时随镜像迁移。
- **回归测试与文档**：新增 / 补齐 `tests/http-security-hygiene.test.ts`、`tests/bot-integration.test.ts`、`tests/bot-access.test.ts`、`tests/webhook-templates.test.ts`、`tests/personalize-connect.test.ts`、`tests/migration-safety.test.ts` 等测试；`docs/bot-integration.md`、`docs/webhook-integration.md` 与 i18n 文案同步更新。

## v1.14.1 — 2026-12-20

这是 v1.14.0 之后的纯 App 补丁，不动服务端：补齐设置入口的可见性与版本显示，并在「关于」页新增检查更新入口，让装在手机上的 App 能自己发现新版本。

### 新增

- **「关于」页检查更新入口（#106）**：新增 `update_check.dart`，点「检查更新」拉取 GitHub Releases latest 做语义化版本对比；有新版弹窗显示更新说明并提供「前往下载」跳 Release 页，已是最新 / 网络失败各有明确提示，检查期间按钮防连点。

### 修复

- **设置入口未登录可见与版本号动态化（#105）**：「提醒」分组移出登录判断，未登录也能看到「新条目提醒」入口并进设置页（附未登录引导与登录按钮）；「阅读」分组仍仅登录后显示；「关于」版本号改由构建注入 `APP_VERSION`，不再写死 1.0.0。

## v1.14.0 — 2026-12-20

这一版把 App 通知体验与 Web 界面一起往前推：App 通知支持分组汇总、读后自动清除与「收藏 / 关闭」快捷动作，关闭条目可撤销、详情页新增分享入口；Web 新增经典冷灰 / 液态玻璃双风格正交主题、⌘K 命令面板与键盘分诊，重构详情抽屉底部动作栏并补齐中文 IME 防误提交、QuickBlockModal 原生 Dialog 化等交互细节；后端新增 aimodeldb AI 资讯源（内置源 138 → 139）、ensureSources 单事务化并落 v58 缺表自愈迁移，另补 8 项低改动小补漏。

### 新增

- **App 通知分组汇总、读后清除通知与关闭条目可撤销（#96）**：条目通知挂到 `radar_items` 分组并维护汇总条 `4202`（`setOnlyAlertOnce`），已读后按 id 取消通知（同组没有其它子条时一并取消汇总条），关闭条目后可撤销并回插原位置。
- **App 通知快捷动作与详情页分享入口（#101）**：通知加「收藏 / 关闭」两个 `Notification.Action`（`PushActionReceiver` + 落盘 `PendingActionQueue` 支持冷启动，未登录时不抽干队列），详情页加「分享」按钮走 `ACTION_SEND`。
- **Web 液态玻璃双风格正交主题、命令面板与键盘分诊（#104）**：新增 `data-palette="classic" | "liquid-glass"` 与 `data-theme` 正交组合（`localStorage` 持久化，ThemeSwitch 收拢为轻量浮层）；`GlassEffects` 提供 WebGL2 流体背景 / 追光 / 涟漪（失焦暂停、失败降级 2D、尊重 `prefers-reduced-motion`）；原生 `<dialog>` 的 ⌘K / Ctrl+K 命令面板、`?` 快捷键速查与列表键盘分诊（`j/k/Enter/o/s/m/c/b/e`）；补齐暗黑语义变量并将 WCAG AA 校验覆盖全部 4 套 palette × theme。
- **aimodeldb AI 资讯源（#97）**：内置源新增 `rss-ai-aimodeldb`（AI 前沿 · aimodeldb，RSS，1800s），内置源数与默认开启数 138 → 139 / 57 → 58。

### 修复

- **详情抽屉底部动作栏重构与浅色「标已读」hover 对比度（#93）**：主 CTA 独立为通栏渐变层，上层改五键语义色行（<360px 网格排 3+2、≥360px 单行），新增 `--color-alert-strong` / `--color-deal-strong` 修正浅色对比度（4.49:1 → ≥6:1），新增 `tests/drawer-actions.test.ts`。
- **ensureSources 单事务与 `source_seed_versions` 缺表自愈（#95）**：种子 / 升级循环包进一次 `txImmediate`（消除启动期 300+ 次提交的写锁争抢），新增 v58 幂等迁移并加进结构自愈清单，Dockerfile `HEALTHCHECK` 的 `start-period` 对齐 30s。
- **中文 IME 防误提交、QuickBlockModal 原生 Dialog 化与兼容性细节（#99）**：5 处 Enter 快捷键补 `isComposing` / `keyCode !== 229` 判据；QuickBlockModal 复用站点 `<Dialog>`（Esc / 焦点 / 滚动锁）并补 aria 绑定；Dialog 防重复 `showModal`、拖选防误关；i18n 隐私模式容错；回环助手 LNA `targetAddressSpace` 兼容与权限区分；滚动条语义色与 RSS autodiscovery。
- **App 通知快捷动作与列表 / 队列健壮性 follow-up（#102）**：冷启动动作队列落盘（SharedPreferences）、drain 串行与重入保护、首次 load 成功后才重放、换站清队列、非法 payload 续取；通知 id 加 `100_000` 偏移防撞号；已关闭视图 / 切频道后不再错插撤销条目；详情页 pop 前保存回调。
- **8 项低改动小补漏（#103）**：RSS `If-None-Match` 按 RFC 9110 解析多值 / `W/` / `*`；enclosure 按扩展名映射 MIME 并补 `sy:updatePeriod` / `sy:updateFrequency`；`EventSource` 在 `pagehide` 关闭、`pageshow` bfcache 恢复重连；`deleteCookie` 对齐 secure / httpOnly / sameSite；LNA 权限拒绝提示；AdminGate `autoComplete` / `role="alert"` 与头像尺寸 / `referrerPolicy`；封面图 `decoding="async"` 并按优先级切 eager/lazy；`AbortSignal.any` 回退保留原 `AbortController` 并补 `.catch` 兜底。

### 其他 / 内部改动

- **数据库迁移 v58（#95）**：`user_version` **57 → 58**，`source_seed_versions` 缺表自愈（`CREATE TABLE IF NOT EXISTS` 幂等，回拨重放安全），部署时随镜像迁移。
- **回归测试与文档**：新增 / 补齐 `tests/drawer-actions.test.ts`、`tests/startup-hardening.test.ts`、`tests/issue-100-part1.test.ts`、`tests/issue-100-part1-web.test.ts`、`tests/web-interaction-hardening.test.ts` 等测试与 Kotlin `PendingActionQueueTest` / `PushNotificationsLogicTest`；`DESIGN.md` 与 i18n 文案同步更新。

## v1.13.0 — 2026-12-18

这一版把数据源的覆盖面与韧性一起抬了一级：一次性扩进 21 个新源、新增 bankcard 第 27 分类，配上新源首轮静默、连续失败指数退避与 24h 管理员告警，并落地 ITAD / SMZDM 两个采集器；配套 v55–v57 三个真实迁移（`source_health` 表、`first_fail_at` 列、bankcard 分类回填）。安全侧集中补上 XFF / ingest 令牌 / WS 总连接 / 回环助手 / 单 IP 并发 / 外部检索隔离 / AI 提示词注入与 URL 协议校验；AI 审核修掉 JSON 解析崩溃、超时重试风暴与噪音短路绕过，外部检索修好 SearchGal 相关度过滤，Web 端补上「配 Cookie」滚动定位与执行器未连通引导，并把这些改动逐条钉进回归测试。

### 新增

- **数据源扩容与 ITAD / SMZDM 采集器（#91）**：内置源由 117 增至 138（11 个银行卡 / 港卡 / 美卡 / 新卡源 + 8 个开源 / 云厂商源 + `itad-bundles` + `api-smzdm-deals`），`rss-ggdeals` 拆双 feed；新增 ITAD 采集器（`ITAD-API-Key` 请求头鉴权、脱敏、无 Key 回退 giveaways RSS）与 SMZDM 发现频道采集器（`article_channel_id="2"` 过滤与风控识别）；新增 `SourceSeed.region` 只读元数据与后台展示。
- **bankcard 第 27 分类（#91，v57）**：补齐前后端、Flutter 图标 / i18n / 排序簇（`life_deals`）与频道迁移（含给 goods 的出厂频道追加 bankcard）；简繁体分类规则、分层金额估算、引流惩罚豁免与确定性月度周期去重（全链路 `title_key` 同步、`dedup_bucket` 重建）。
- **源健康、熔断告警与底层护栏（#91，v55 / v56）**：新增 `source_health` 表与 `first_fail_at` 列；新源首轮静默（不写 `pushed_at`）、连续失败 ≥3 次指数退避（封顶 24h）、24h 一次性管理员告警且不自动停用源；HTTP / FlareSolverr / RSS 全路径流式字节上限（RSS 默认 4 MiB）、RDF 1.0 解析与 AI 审核高低双优先级队列。

### 修复

- **AI 同步审核 JSON 崩溃、超时重试风暴与噪音短路（#79）**：同步审核 JSON 改为括号平衡提取，超时折半缩批重试，未取得结论的条目回流异步队列，并堵住噪音短路的组合绕过。
- **SearchGal 相关度过滤与短 token 误命中（#88）**：标题相关度过滤统一大小写 / 全半角 / 标点，≤3 字符拉丁词按整词匹配，空查询在发请求前返回；缓存键加 `r2` 让旧噪声缓存失效，SearchPage 补来源筛选条与单源提示。
- **XFF 前置伪造、ingest 令牌与 WS 总连接上限（#80）**：`clientAddress` 改取 XFF 最右合法 IP 并接入外部检索配额，`/api/ingest*` 改用恒定时间比对，WS 全站连接数设上限并保留单账号重连。
- **回环助手鉴权 / XSS 与非回环管理区锁定（#81）**：回环助手收紧同源 CORS、POST + `X-Helper-Token` 与全量转义；非回环 `HOST` 且无 `ADMIN_TOKEN` 时锁死管理区（403），默认 `HOST` 改为 127.0.0.1，文档同步。
- **单 IP 并发上限、外部检索隔离与屏蔽词缓存（#82）**：新增单 IP in-flight 上限与外部检索 SSE 并发 / 超时护栏，修掉游客隔离与 XFF 相关边界，个人屏蔽词统计加有界缓存并补测试。
- **AI 负样本提示词注入、viaCurl 协议与 URL 校验（#83）**：清洗负样本并改 JSON 传参、白名单化审核结果字段，`buildCurlArgs` 校验 http(s) 协议 / CRLF / 凭据跳转，非 http(s) URL 统一清空。
- **点击「配 Cookie」滚动定位与未连通引导（#90）**：点「配 Cookie / 配置 Cookie」后自动滚动到对应站点卡片并高亮 2 秒，执行器未连通时补一行备用引导（含英文 i18n）。
- **PR #91 复审修复繁体「微信立減金」罚分与 title_key 保留（#92）**：`penaltyFactor` 繁体「微信立減金」不再误吃 0.6 引流惩罚，并补齐即时 / 攒批推送对既有非空 `title_key` 保留与空串回填的测试。

### 其他 / 内部改动

- **数据库迁移（#91）**：`user_version` 由 **54 升至 57**（v55 `source_health` 表、v56 `first_fail_at` 列、v57 bankcard 分类回填与去重桶重建），部署时随镜像迁移。
- **回归测试与文档**：新增 / 补齐 `tests/ai-sync-resilience-and-noise.test.ts`、`tests/bankcard-category.test.ts`、`tests/p0-sources-and-guards.test.ts`、外部检索相关度与安全边界等测试；`README`、`docs/` 与 i18n 文案同步更新。

## v1.12.0 — 2026-12-15

这一版把重排信号、安全边界与交互能力一起往前推：个性化重排升级到 P2 算法体系，并用 v54 迁移把「点开原文」与「手动标已读」拆成互不污染的两路信号，自建站也终于有了能收反馈、能改偏好的 Telegram Bot；同时集中清掉一批 P2——密码锁定洗表绕过、IMDS / SSRF 与 16MiB 响应体上限、Cookie CRLF 注入、Telegram Token 注入、审核计时器漂移与僵尸任务、迁移与留存的分块 / 分片边界——并把这些改动逐条钉进回归测试。

### 新增

- **个性化重排升级到 P2 算法体系与 v54 信号纯净化（#63）**：重排口径整体换到 P2 体系，配套 v54 迁移拆离 `opened_at` 与 `read_at`，并为 `user_item_states` 补齐 `opened_at` / `starred_at` / `liked_at` / `hidden_at` 分字段行为时间戳；全部走 `PRAGMA table_info` 守卫的 nullable 列，回拨 `user_version` 重放幂等安全。
- **自建站全局交互 Telegram Bot（#70）**：单条条目上的反馈按钮与 `/prefs` 偏好面板，走 `getUpdates` 长轮询；由 `TELEGRAM_INTERACTIVE` 开关控制，需同时配好 Bot Token / Chat ID 且调度未关闭。
- **文章流 host 加 kind 上限（#62）**：`post.smzdm.com` 一类文章流 host 归到 `info`，不再被当成 Freebie 条目进流。

### 修复

- **密码锁定洗表绕过、停用邀请拦截、登录墙缓存与 WS 即时断开（#65）**：补齐锁定态下的洗表绕过防护、停用用户的邀请拦截、登录墙的缓存口径，以及鉴权失败后的 WebSocket 即时断开。
- **实时审核计时器漂移与僵尸任务滞留（#64）**：修正计时器漂移与僵尸任务滞留，补齐补审互斥与去重降级计数。
- **live 统计缓存失效接线与队列顺序回归（#69）**：接上 live 统计的缓存失效，补 TTL 与 10 分钟收割，并加队列顺序测试（#64 follow-up）。
- **FlareSolverr 并发建会话、Cookie CRLF 注入与实体解码越界（#73）**：修复并发建会话竞争、Cookie 的 CRLF 注入与实体解码越界异常。
- **密码锁定洗表绕过与外部检索配额无硬上限（#68）**：两条 P2——前者堵住锁定态洗表，后者给外部检索配额加上硬上限。
- **model-catalog 封锁 IMDS、16MiB 响应体上限与日志脱敏（#66）**：`model-catalog` 永久封锁 IMDS，HTTP 响应体设 16MiB 上限，豁免 WS 并发槽并补全日志脱敏。
- **配置式源 tags 死码、嵌套配置缓存哈希与凭据脱敏（#74）**：修掉配置式源 `tags` 死码、嵌套配置缓存哈希、凭据脱敏，以及搜索页重查绕过缓存。
- **Telegram Token 注入与个人推送 4xx / Cron / 缓存收敛（#71）**：防护 Token 注入，补齐个人推送 4xx 收敛与超长分段、严格 Cron 校验及有界缓存。
- **i18n 原型键异常、时钟重订停滞与主题监听重复注册（#75）**：防护 i18n 原型键异常，修复时钟重订停滞、主题监听重复注册与数值设置转型。
- **个人推送数值设置失焦空值不再保存 0（#76）**：数值设置失焦为空时不再把 `0` 落库。
- **配置式源脱敏补全与 `__proto__` 收敛（#74 follow-up）**：导出脱敏补全、错误输出脱敏，并 `canonicalize __proto__`。
- **个人推送分段失败计数放大等必改（#71 follow-up）**：1 项必改（分段失败计数放大）加 5 项非阻断修正。
- **closeDb 计数残留、触发器切分边界与留存分片删除（#72）**：修复 `closeDb` 计数残留与触发器切分边界，补齐黑名单补算分块与留存分片删除。
- **Cookie 过滤 / Telegram img / Flare session 重建测试（#87）**：补回归测试与 runner 侧再过滤（#73 follow-up）。
- **clock 双订阅者测试与推送面板空值 / 错误体收敛（#84）**：补 clock 双订阅者测试，收敛推送面板空值与错误体（#76 follow-up）。
- **WEBHOOK_ALLOW_PRIVATE 拒绝云端元数据地址（#85）**：`WEBHOOK_ALLOW_PRIVATE` 同样拒绝云端元数据地址，并补 http / 限流 / 并发测试。
- **AI 判噪不可恢复与 offset 持久化等 6 项（#86）**：修复 AI 判噪不可恢复、offset 持久化等 6 项（#70 follow-up）。

### 其他 / 内部改动

- **回归测试护栏与配置文档配套落地（#70、#86 等）**：新增 `tests/telegram-bot.test.ts`、`tests/migration-safety.test.ts`、`tests/http-ssrf-and-limits.test.ts`、`tests/collectors-hardening.test.ts` 等十余个回归文件，并补 `tests/fixtures/push-panel-harness.*` 前端夹具；`README.md`、`docs/deploy.md` 与 `.env.example` 同步补上 `TELEGRAM_INTERACTIVE` 的部署说明。

## v1.11.0 — 2026-12-13

这一版把 App 的图标与文案质量抬上来：Android 启动图标换成项目自己的 logo（传统、圆形、自适应、单色四种形态），i18n 检查从「包含即算覆盖」改成精确判据并第一次接进 CI，漏翻和错 token 的偶发红灯都不再靠人发现。

### 新增

- **Android 启动图标换成项目 logo（#53）**：传统 / 圆形 / 自适应 / 单色四种形态一起按 `docs/logo.svg` 重出，桌面、任务切换器和 Android 13+ 主题图标里都是站点自己的标识；清单补了 `android:roundIcon`，通知小图标也换成 24dp 下仍能看清的剪影版 `ic_stat_radar`（原来那张缩到 24dp 糊成一团）。
- **界面文案必须走 `t()`，裸字面量默认判漏翻（#58）**：i18n 检查的判据从「包含即算覆盖」换成精确匹配 + TypeScript AST 分类候选——`t()` / `tr()` 参数与 JSX 文本必须命中词条，其余裸字面量只统计不判定；注释掉的词条不再算覆盖，占位符名不同的同句单列为「近似命中」不参与判定。顺带补齐 13 条漏词（ActiveFilters / ExternalProvidersPanel / ItemView / 密码）。

### 修复

- **补齐 App 推送通道的 7 条英文词条（#56）**：推送通道设置页有 7 条文案只有中文，英文界面直接漏出中文；现补齐，README.en 的文档清单也补上 android-assets。
- **通知小图标的 alpha 检查现在真能让 CI 失败（#55）**：修正 Android 图标文档里透明度归属与判据的三处错误（`strokeAlpha` 属于前景层、不在 monochrome 层；「满版不透明 = alpha 处处为 1」换成实测数字），并新增 `scripts/check-notification-icon.mjs` 与对应 CI 步骤：`setSmallIcon` 指向的图在 mdpi 档不透明像素占比必须低于 60%，违规就让流水线红。
- **错 token 的测试不再有 1/64 的假失败（#59）**：原写法 `token.slice(0,-1) + 'x'` 在末位恰好是 `x` 时与原值相同（base64url 字母表含 `x`），已两次打红 main 并连带跳过 Docker publish；改成把末位映射到另一个字符，必然不等且长度不变，另加断言把「不同」与「等长」钉住。

### 其他 / 内部改动

- **Android 图标与通知资源规范成文（#54、#55）**：新增 `docs/android-assets.md`，把四种启动图标形态、自适应图层的缩放与留白、通知小图标的尺寸与 alpha 要求写清楚，并接进 VitePress「开发与维护」侧栏与 README 文档表——属于规范文档与 CI 基建，不是新功能。
- **i18n 检查接进 CI（#57）**：`scripts/i18n-check.mjs` 一直存在但没接到流水线，#56 那种漏词只能靠人肉发现；现在跟在 Build web 之后跑，一行覆盖率加待翻译清单，漏翻直接失败。
- **新增检查判据设计指南，并修正通知图标示例（#60、#61）**：把「判据要精确、分母要说清、示例要能跑」这类经验写成设计指南，随后修正通知图标示例与分母变化说明两处笔误。同属文档基建。

## v1.10.0 — 2026-12-12

这一版把个人推送补成完整链路：App 能收按自己规则筛出来的条目，也能在「我的 → 提醒」里挑内容、先试算再保存；Web 游客侧的回显与计数改用同一口径，采集的插入线与清理线也对齐了。

> 注：本版 Release 正文的日期沿用发布时的 12-11（标题日期笔误，未重打 tag）

### 新增

- **个人推送新增 app 投递通道（仅服务端）（#50）**：`deliverVia` 多一个 `app`，仍然走
  既有引擎（静默时段 / 频控 / 去重 / AI 判定 / 路由分流），只是不外发——投递成功后由
  `broadcastPersonalPush` 推给该用户的 App 长连接。纯 App 用户此前收不到「按自己规则」
  的通知：`saveUserPushConfig` 硬校验必须有 telegram / webhook 通道，而全站广播只发给
  `enabled=0` 的在线用户、不看个人规则。app 用户不再要求 token / chat，
  `GET /api/me/push` 的 `ready` 对 app 恒为真；`activeUsers` 对 0 连接的 app 用户直接跳过
  （离线零收益，也避免 `user_push_deliveries` 堆 `queued`）。`push-ws.ts` 一行未改：重复
  投递由 `usersWithEnabledPersonalPush()` 的 `enabled=1` 排除兜住
- **推送内容设置（形态 / 分类 / 最低分 + 试算 + 复制全站规则）（#52）**：「我的 → 提醒」
  原来只有一个开关，现在能选内容子集。三个控件对应服务端字段：形态 = `obtainModes`
  （6 项全露出，至少留一项，全取消只提示不提交）、分类 = `categories`（多选 + 全选 /
  全不选 + 已选 N/M，空数组文案写明是「不限」而不是「一个都不推」）、最低分 =
  `instantScore`（0–100 步长 5；`batchScore` 由服务端夹紧，App 里不出现只属于专题路由的
  `minScore`）。试算走 `GET /api/me/push/preview?limit=12`，标题拆成「即时 N 条 · 攒批 M 条」
  ——合成一个总数会被读成「马上会收到 N 条」，而攒批有 `batchIntervalMin` 延迟；副行给
  `matched / scanned`，并写明「按规则命中算，不等于一定推送」与「限时 / 兑换码类条目先经过
  获取方式判定，不受最低分影响」
- **「复制全站规则」做成真按钮，回执显式**：只发 `{copyFromGlobal:true}`，不再夹带
  `deliverVia`——复制与通道无关，带上它就成了「开着推送切通道」。`PATCH /api/me/push`
  新增回执字段 `adopted`（本次请求真的执行了复制，动作发生即 true，与值是否变化无关）与
  `rules`（复制后落库的五项实际值，取自 `ruleSetOf(cfg.settings)`，不用请求里的 raw）；
  文案写明是拷贝不是跟随，全站以后改了不会同步。旧的 `adoptGlobal` 要求「本次请求切到
  app」且「此前没自定义过筛选口径」，让这个按钮对老用户等于假的——`instantScore=80` 的人
  点下去什么都不会变；现在只保留「必须在 app 通道」这个前提，删掉随之不再使用的
  `hasCustomPushRules` 与 `sameRuleSet`。没有任何自动路径会带这个 flag：`src/web` 与
  `app/lib` 零命中，采集 / 调度 / 日报 / 全站群推零命中。首次开启（规则仍与 defaults 逐项
  相等）才带它，已经调过阈值的人不替他覆盖
- **推送通道在开启状态下不能直接切换**：`deliverVia` 与 `enabled` 同时变一律拒绝，回
  `{ code: "channel_locked" }`，拒绝发生在写库之前、零副作用。换通道只能「关 → 切换 →
  再开」：App 端 Telegram 正在推时先弹确认，取消则开关回弹、一个请求都不发；每步都有提示，
  遇到 `channel_locked` 还会替用户把那两步重做一遍
- **`push_socket` 新增 `notice` 帧**：交给 `AppState.pushNotices`，设置页弹 SnackBar，不当成
  item、不发系统通知、不跳详情。`item` 与 `notice` 拆成两个独立分支——原来 `item` 的空
  `case` 贯穿到 `notice` 的 body，`notice` 只要带 `item` 字段就会触发 `onItem`

### 修复

- **游客关闭 / 屏蔽要有回显，「已关闭」计数改取可解析数（#49）**：`lib/guestFilter.ts` 把
  `filterLocalGuestState` / `guestVisibleTotal` / `closedCount` / `guestIdsParam` /
  `unresolvedHiddenIds` 收成纯函数，列表与 App 复用同一口径，不再各写一遍过滤表达式。
  「共 N 条」在游客态扣掉本机已隐藏与被屏蔽词命中的行（行没了数字跟着动），
  「已关闭 / 已收藏」两个 `?ids=` 视图不叠这层过滤；「已关闭 N」改取
  `GET /api/items?preset=hidden&ids=…` 的 `total`——服务端只数 `status='active'`、未删除、
  且通过游客可见性过滤的行，不再用 localStorage 数组长度。关闭 / 恢复 / 屏蔽各给一次
  toast；本地记录一条都解析不出来时给出说明与「清理失效记录」（只清 `guest.hidden` 里
  解析不出的 id，收藏 / 已读不动）
- **「清理失效记录」不再误删有效记录**：抽出 `GUEST_IDS_MAX = 100`，与服务端 `?ids=` 的
  `slice(0, 100)` 同口径；`staleHiddenIds` 内部先截断再判失效，调用方不可能忘了截。另加
  门禁：只有「已关闭」列表那次 `?ids=` 请求（`preset === "hidden"`）才允许清理，侧栏
  `limit=1` 的探针只有 0–1 条，拿它判失效会删光有效记录。改前实测（同一场景：本机 150 条
  = 前 100 条已失效 + 后 50 条真实有效）提示「已清理 150 条」并把 50 条有效记录一起删掉；
  改后提示「已清理 100 条」，50 条真实记录一条没少
- **无图 / 加载失败统一画类别符号**：新增 `lib/categoryIcons.ts`（category → lucide 图标名，
  纯 `.ts`，测试直接拿 `src/shared/taxonomy.ts` 的 `CATEGORY_KEYS` 逐条比对，26 个分类各有
  专属图标，pan / course / edu 不许撞车）与 `components/CategoryGlyph.tsx`（淡底 `ink-100` +
  单色图标，无阴影无渐变，卡片与列表行共用）。卡片媒体位固定渲染 16:9 槽位、符号垫在
  `<img>` 下面：无图、图没到第一帧、图挂了都是同一个符号，不再出现整块不渲染或空心灰；
  列表行左侧固定 24px 符号槽，行高与列内字号不变
- **插入线与清理线对齐（#51）**：`collectors/index.ts` 的 `staleCutoffMs` 以前只看
  `keptDays`，默认 60/180 时插入线比非 `ai_keep` 条目的删除线（`itemDays=60`）宽 120 天，
  落在这 120 天里的条目每次都是「清理删掉 → 采集重建」，`first_seen_at` 反复重置、AI 分类
  重复消耗。改成 `max(min(itemDays, keptDays), 7)`：`min` 与 `retention.ts` 的两条清理计划
  对齐（非 `ai_keep` 按 `itemDays`、`ai_keep=1` 按 `keptDays`），地板固定 7 天——`itemDays`
  与 `keptDays` 可配到 1 天，窗口不能跟着塌，也要覆盖一次抓取周期（V2EX 120s 轮询 + RSS
  分页）。`getRetention()` 改成只调一次，避免两次读之间被 PATCH 拼出「`itemDays` 新值 +
  `keptDays` 旧值」这种现实中不存在的组合

### 其他 / 内部改动

- 插入线收窄的副作用：历史回填窗口随之变窄且不可逆——现在被判 `drops.stale` 的老条目不会
  入库，之后再把 `itemDays` 调大也补不回来（上游窗口早已滚过去），上线首日 `drops.stale`
  可能抬高。丢的只是超出上游窗口的那部分：RSS / HTML 源仍在窗口内的条目下一轮能自己回来，
  V2EX 只有最新 10 条窗口，滚出去的丢了就是丢了
- 对齐是条件式的，不是「永远相等」：`min(itemDays, keptDays) ≥ 7` 时插入线与 `itemDays`
  这条删除线等宽（生产现为 7/30，参数化用例覆盖的 60/180 也如此）；`itemDays < 7` 时地板
  把插入线托在 7 天，`[itemDays, 7)` 这段仍会「删了又建」，要真不 churn 就得让配置本身 ≥ 7。
  `ai_keep=1` 的条目按 `keptDays` 活、能进 7~30 天那段是保留语义，不是 bug

## v1.9.0 — 2026-12-11

这一版把手机 App 推到能日常用：LINUX DO / GitHub 登录、自己维持长连接收推送、列表 / 详情 / 我的三屏按设计令牌重做；采集侧则把「空转」查清楚——不是抓不到，是四个出口记成了一个数。

### 新增

- **App 第三方登录（LINUX DO / GitHub）**：登录页三个入口，走系统浏览器完成 OAuth，
  再由 `radar://auth/callback?code=…` 把 App 叫回来。会话在 httpOnly Cookie 里，不塞进
  deep link，改用一次性交接码换会话：32 字节随机、库里只存 sha256、2 分钟过期、单次核销
  靠 `UPDATE … WHERE used_at IS NULL` 的 `changes === 1`，并发重放只有一个能过。交接码
  再绑 PKCE(S256)（v52 追加 `app_auth_codes.code_challenge`）：别的 App 抢到 deep link
  也换不出会话，缺 verifier 400、错 verifier 401 且不消耗这个码
- **App 长连接真推送**：不接 FCM / 极光 / 个推，新增 `GET /api/push/ws`，握手复用
  `radar_session`，30s 心跳、90s 无任何客户端消息断开、每用户最多 8 条连接。个人推送
  投递成功后推给该用户所有在线连接；全站群推只发给「在线且没配个人规则」的用户，不会
  重复收两遍。App 侧用前台服务 + 常驻通知，断线按 1s→60s 抖动退避重连，点通知直接用
  既有详情页打开
- **三屏视觉重做**：新增设计令牌 `app/lib/design/tokens.dart`（色板 / 间距 / 圆角 / 字阶），
  主题改成显式 `ColorScheme`、撤掉 `ColorScheme.fromSeed`——整页发灰发绿就是它。列表改
  紧凑频道药丸（32 高、选中项自动滚进视口）+ 40 高无描边搜索行 + 两行标题 + 首屏骨架屏；
  详情改事实卡（获取方式 / 价值 / 评分 / 截止时间）、兑换码块、AI 判定默认收起；深色补
  14% 同色底与零阴影，1.3×–2.0× 字号都不折行、不裁字
- **新增「我的」页**：账号 / 阅读 / 提醒 / 站点 / 关于收进独立页面，撤掉 AppBar 上的
  `PopupMenuButton`；登录、退出、提醒开关、接口地址、关于都从这里进

### 修复

- **V2EX 看起来在空转，其实是假象**：`skipped` 原来把四个出口记成一个数，`existing`
  （窗口没变、每轮刷新同一批）与真丢数据在监控上一模一样。现在拆成
  `drops{invalid,existing,stale,unique}` 落 `runs.drops`（v53），`GET /api/runs` 在服务端
  解析成对象返回，NULL 与坏 JSON 回落 `null`、不因观测字段让接口 500；镜像源重复率从
  `unique` 就能看出来
- **linuxdo 的 `published_at` 不需要回填**：3 条对照实测与帖子 `created_at` 秒级一致，
  全库 308 条里空值 0 条，「抓取时间被当成发布时间」没有发生
- **登录墙下首屏落到「初始化失败」**：匿名访客的 `/api/taxonomy` 是 401，改为 bootstrap →
  判登录墙 → 需要才拉词表，登录成功后再带会话补拉
- **断网退出登录后推送服务留在后台**：`logout()` 把「刷新身份 + 停推送」放进 `finally`，
  请求失败也停服务、断长连接、回到游客态
- **通知权限被拒却显示已开启**：权限被拒或服务起不来时 `start()` 返回 false，App 侧把
  开关置回关闭并落盘

### 其他 / 内部改动

- 迁移：v52（交接码绑 PKCE，追加 `app_auth_codes.code_challenge`）、v53（`runs.drops`）。
  两条都在启动时自动执行且可重放，不需要手工操作
- 新依赖只多一个 `@hono/node-ws`：Hono 的 `serve()` 本身没有 WebSocket，它只负责把 upgrade
  转交给同一个 Hono 应用，鉴权、登录墙与 `personalSuspended` 全部复用既有中间件
- App 长连接的已知限制：进程被系统杀掉期间收不到；国产 ROM 要手动加电池白名单；Android 15
  的 dataSync 前台服务有 6 小时 / 24 小时限额；反代与 CDN 的空闲连接要放到 90 秒以上
- 保留策略的既有缝：插入线是 `max(keptDays, 7)` 天、清理按 `keptDays` 天，`keptDays` 小于 7
  时（如线上 `itemDays=1` / `keptDays=5`）会有两天重叠带，条目删了又建；默认 60/180 没有这个问题

## v1.8.1 — 2026-12-11

这一版只修一处装错地址的问题：App 的默认接口地址不再指向模拟器别名，正式包装上就连线上站点。

### 修复

- **App 默认接口地址**：`defaultBaseUrl` 从 `http://10.0.2.2:8788` 改为 `https://radar.zichuanlan.top`。
  `10.0.2.2` 是 Android 模拟器访问宿主机的固定别名，真机上等于一个不存在的内网地址；
  本地调试改用 `--dart-define=RADAR_BASE_URL=http://10.0.2.2:8788`（模拟器）或
  `http://<内网IP>:8788`（真机）覆盖，也可在 App 内右上角改
- **发版包显式传线上地址**：`app-release.yml` 的通用包与按 ABI 拆分两个构建步骤都加
  `--dart-define=RADAR_BASE_URL=https://radar.zichuanlan.top`，发布包不再依赖代码里的默认值

## v1.8.0 — 2026-12-11

这一版是手机 App：Flutter Android 客户端上线，含列表 / 详情 / 频道 / 搜索 / 登录与个人状态，并打通 release 签名与发版自动出 APK。

### 新增

- **手机端 App 上线**：新增 `app/`（Flutter Android），从 P0 骨架推进到可用版：列表、频道 tab、
  搜索与筛选、详情、登录，以及收藏 / 已读 / 关闭三个个人动作
- **列表与频道 tab**：`GET /api/items` 走真实口径（预设、搜索、时间窗、分类、类型、获取方式、
  最低分、单源、只看免费），下拉刷新 + 触底分页按 `offset` 递增，到底显示「已经到底了 · 共 N 条」；
  频道 tab 运行时读 `GET /api/taxonomy` 的 `channels`，不硬编码，登录后追加「我的收藏 / 已关闭」
- **详情与正文渲染**：`GET /api/items/:id`，正文由自写的白名单解析器转成富文本——保留
  `p` / `h*` / `ul` / `li` / `strong` / `code` / `a` 的层级与样式，丢弃 `script`、`on*` 事件属性
  与 `javascript:` 链接，不嵌 WebView
- **登录与个人状态**：`POST /api/auth/password/login`，会话 cookie 存 `flutter_secure_storage`
  （不落明文口令）；收藏 / 已读 / 关闭走 `PATCH /api/me/items/:id`，列表与详情共享同一份状态。
  未登录时已读只落本地，收藏与关闭弹登录引导，不静默失败
- **release 签名**：签名材料按 `app/android/key.properties` → `ANDROID_KEYSTORE_*` 环境变量 →
  debug 签名回退的顺序取；CI 用 `apksigner` 校验证书必须是 `CN=ZiChuanLan`，不是就判失败
- **发版自动出 APK**：新增 `app-release.yml`，等 `Release` 成功后构建通用包与 arm64-v8a 分包，
  挂到同一个 Release 上，文件名形如 `radar-<版本>-universal.apk` / `radar-<版本>-arm64-v8a.apk`

### 修复

- 频道 tab 高亮不跟查询参数走，切频道后 tab 停在旧值
- 详情页「获取方式」直接显示 `free` 这类 key，不是中文名
- 改接口地址的弹窗标签仍写着 `baseUrl`

### 其他 / 内部改动

- 打 `v*` tag 仍只重建站点镜像，App 的 APK 由 `app-release.yml` 补到同一个 Release；
  `workflow_dispatch` 只出 artifact、不碰 Release
- 装过 debug 签名包的手机会拒绝覆盖安装（`INSTALL_FAILED_UPDATE_INCOMPATIBLE`），需先卸载；
  keystore 与口令丢失后，已装的 App 无法覆盖升级

## v1.7.1 — 2026-12-09

这一版把 v1.7.0 上线后卡死的问题修掉了：列表请求从 6 秒级降到百毫秒级，并修好首次部署的聚光灯导览。

### 修复

- **列表查询降级**：不带频道预设时按 `(kind, category)` 逐个建聚类池，107 个组合各扫一遍全表，
  一次请求要扫约 191 万行，把事件循环卡死 5–12 秒、进而触发健康检查失败与看门狗重启。
  改为谓词可走索引的写法并补 v48 部分索引，生产形状下冷请求 11.1 秒降到 0.49 秒
- **聚类池按指纹增量失效**：TTL 到期只重建数据真正变过的组合，没变的续期。生产实测
  跨 TTL 请求从 1.13 秒降到 0.455 秒，`INSERT INTO radar_list_reps` 从慢查询列表里消失
- **窗口去重改走索引**：`PARTITION BY title_key, 48h 桶` 过去每次请求要对 1.9 万行做两遍
  外部排序建临时 B 树，改为物化生成列 + 索引后 `EXPLAIN` 无 `USE TEMP B-TREE`
- **屏蔽词离开读路径**：`scope='all'` 的全局屏蔽规则持久化到 `blocked_keyword_items`，
  读路径退化为集合排除；per-source 与每个用户自己的规则仍按原逻辑在 SQL 里判定，
  不合并进共享表（否则会把一个人的偏好广播给所有访客）
- **启动预热进 listen 之前**：聚类缓存改为 `await` 完成再开始监听并打 `[warm]` 日志，
  启动后第一击从 1.135 秒降到 0.294 秒
- **列表列裁剪**：列表只取 `SUBSTR(summary,1,200)`、不取正文与原始字段，主列表 SQL
  从 210–271ms 降到 200ms 以下；导出与日报正文仍用完整列
- **`journal_mode` 失败不再静默**：切换 WAL 失败过去被 try/catch 吞掉、静默留在回滚日志模式，
  现在启动打印并在非 WAL 时记 error；`busy_timeout` 迁移期 20 秒、运行期默认 2 秒
- **聚光灯导览定位歪、缺设置讲解**：`scrollIntoView` 之后同一 tick 就测量，滚动动画约 450ms
  里高亮框停在旧坐标（实测 317 帧中 55 帧偏差超过 2px、最大 900px）。改为等滚动结束再测、
  滚动中持续跟随；窄屏（<640px）过去完全不挖洞且只走 3 步，现在 390×844 走满 8 步；
  新增「设置与后台」「外观与语言」两步

### 其他 / 内部改动

- v48 迁移：列表路径的部分索引。v49：窗口去重的物化时间桶。v50：屏蔽词命中独立表。
- `DB_TEMP_STORE` / `DB_CACHE_SIZE_KB` / `DB_MMAP_BYTES` 三个 PRAGMA 可用环境变量覆盖，
  容器内存吃紧时无需改代码即可回退
- 新增默认关闭的排障开关 `FEED_TIMING` / `SLOW_QUERY_MS` / `EVENT_LOOP_LAG_MS`
- `docker-compose.yml` 的 healthcheck `start_period` 由 10s 调到 30s：预热在 `listen` 前
  同步跑完，迁移加预热约 8–9 秒，10 秒只剩一口气

### 升级提醒

迁移 v48–v50。升级前备份 `data/` 目录。从 v1.7.0 升级到 v1.7.1 是安全的；
仍不建议从 v1.7.1 降级回 v1.6.0（旧版清理逻辑不认识 `ignored_by` / `deleted_at`，
会把已软删的条目物理删除），确需回退请「停写 → 恢复升级前备份 → 切回旧镜像」。

## v1.7.0 — 2026-12-09

这一版打通了自建站的点赞 / 收藏 / 标已读 / 不想看四个个人入口，给「按口味重排」加了默认关闭的实验开关，并修掉评审三轮提出的 8 条必改与终轮 1 条。

### 新增

- **自建站四个入口打通**：点赞 / 收藏 / 标已读 / 不想看。生产镜像默认
  `NODE_ENV=production` 且未配 `ADMIN_TOKEN` 时，这些动作不再 401/403。自建站写入走
  `/api/self/*`，只落个人列；公开站登录用户走 `/api/me/*`（`user_item_states`）
- **个性化重排 P1**（实验开关，默认关闭）：收藏 1.0 / 点赞 0.5 / 关闭 −0.5 / 打开原文 0.2，
  按档取一个，30 天半衰期衰减；分类倍数 0.85~1.15，只在「按分数」视图生效。关掉时列表
  顺序与改动前逐条一致，无行为用户不受影响
- **关闭条目改为可恢复**：用户亲手关闭的走软删（`items.deleted_at`），AI 判定的关闭仍
  物理删除。新增 `items.ignored_by` 记录关闭来源，**来源不明的历史行按人工处理、一律不删**
- **身份与可见性同源**：日报、统计、归档、导出与默认列表共用一套可见性判据。开登录的
  自建站，匿名访客不再能写个人状态；`Identity.adminVerified` 区分「凭据认证的站长」与
  「无密码模式下的隐式管理员」
- **关闭来源不可被覆盖**：管理写入口与个人通道都只在 `active → ignored` 这一跳写归因，
  已关闭项再关闭是幂等操作——不再出现「管理员多点一次关闭、AI 判定的条目被复活上线」

### 修复

- 升级后第一次清理会误删历史人工关闭项；已软删记录会被二次硬删
- v44/v45 结构修复与 `user_version` 不在同一事务，会留下半迁移并被固化成已完成
- 日报绕开身份与可见性过滤（关注词、归档 ID、旧正文）、统计混入不可见条目并出现负数未读
- 开登录的自建站写读用了不同身份；AI 关闭项可经个人恢复入口或二次关闭绕过

迁移：v42–v47。v47 是幂等补列的前向出口，覆盖评审期间已升到 v46 的库。**升级前备份
`data/`**：升到 v46 之后降回旧版不是无损回滚——旧版清理会把已软删记录物理删除，回退必须
先停写、再从升级前的备份恢复。

## v1.6.0 — 2026-12-08

### 登录体系：三种登录方式、可选登录墙、首次导览

这一版把「谁能看这个站」变成可配置的，并给新部署加了一次性导览。

- **登录墙（`LOGIN_REQUIRED`）**：开启后公开读接口要求登录；站点级 Feed Token
  （`SITE_FEED_TOKEN`）让 RSS 读者用一处 token 继续订阅。两者都不配时行为与之前
  完全一致——演示站就停在这个状态，这是预期
- **本地账号密码登录**：除 linuxdo OAuth 与 GitHub 之外的第三条路。v41 迁移重建
  `users` 表，新增 `password_hash` 与 `password_updated_at`，并补两条部分唯一索引
  （`password_hash IS NOT NULL` 时才约束用户名）。同名语义定死为「先设密码者占用」：
  后设者捕获 UNIQUE 冲突返回 409，原账号不受影响。OAuth 账号后补密码与纯本地账号
  走同一套查找（`password_hash IS NOT NULL`），大小写不敏感不变。迁移期间关外键检查，
  老库回拨重跑仍幂等
- **首次部署导览**：聚光灯式分步导览。空计划不写 `seen`、手动重放优先、计划随首屏
  生长；登录墙开启时不挡站长入口
- **访问日志脱敏**：`token` 一类查询参数不再原样写进日志

修复：

- GitHub 登录 `#login-failed`：`viaCurl` 同时发了两个 `accept` 头，GitHub 因此回
  form-encoded 而不是 JSON（#34）
- Release workflow 的「生成发版日志」不再中断：认得出 Actions 里的 `owner/repo` 形式

迁移：v41（重建 `users` 表）。升级前备份 `data/`——旧镜像不认新表结构，回滚必须
同时恢复数据并切回旧镜像。

## v1.5.0 — 2026-12-07

### 加固：AI 出站地址校验补上 DNS pinning，回落路径与请求体收口

第二轮复审列为「非阻断」的几项，这一轮补完：

- **探测与连通测试的 DNS rebinding 缺口**：原来 `validateTarget` 只解析一次就把域名
  交给 `fetch`，第二次解析完全独立，控制一个「先回公网、后回 127.0.0.1」的域名即可穿过。
  现在校验返回解析到的地址，并用 undici `Agent` 的 `lookup` 回调把 socket 钉在这个 IP 上
  （与 `webhook.ts` 同一手法）。注意必须用包内 `undici` 的 `fetch`：与内置 fetch 混用会抛
  `InvalidArgumentError: invalid onRequestStart method`
- **404 回落的两个缺口**：回落地址改为 `new URL()` 改 `pathname` 派生（原先是字符串裁后缀，
  存在「校验的是 A、请求的是 B」的结构性隐患），且回落前**重新过一遍地址校验**；
  回落请求补齐 `anthropic-version` 与 `x-api-key`——原来只带 `authorization`，
  严格的兼容网关会因此 400/404
- **列表封顶下沉进读取循环**：原来是展开完再 `.slice(0, 500)`，4MB 的回复能先造出几万条
  对象；现在读到 500 条就停（`data` 数组与 `models` 映射两条路径都是）
- **AI 管理路由的请求体统一收口**：`/api/ai/test`、`/api/ai/backfill`、`/api/ai/reclassify`、
  `/api/ai/dedup` 复用同一套判定。JSON `null`/字符串/数组一律 400，不再出现
  「backfill 传 null 直接 500」或「test 传 `"abc"` 静默用库里配置真跑一次真实请求消耗 token」；
  `/api/ai/models` 要求显式给出目标，空 body 也回 400

测试：新增 8 条、改写 2 条（列表封顶原来只断言「不截断」，与实际相反，现在断言两条路径
都封到 500；回落断言从「resolver 被调用两次」改成有判别力的写法）——pin 真的把连接钉到
已核验 IP（探测与回落两条路径各一条，不注入 `fetchImpl`，靠「本地服务收到请求」判定）、
多地址解析保留全部地址不会只钉第一条、档案往返保留代际与小写并封顶 20 行、
连通测试拒绝内网且一个请求都不发、Responses `status=incomplete` 判失败、
Chat 固定 `temperature: 0`。变异验证 8 处（删 `validateTarget`、探测不钉住、
回落不钉住、回落跳过校验、回落丢 `anthropic-version`、删封顶、`models` 允许空 body、
`pinnedFetch` 只钉第一条）**全部变红**。

**测试隔离修正**：`tests/model-catalog.test.ts` 里那条档案往返用例原本在 import 之后才设
`DATABASE_PATH=:memory:`，而 `config.ts` 在模块求值时已读走路径，实际写的是真实
`data/radar.db`（跑一次就把 `settings.ai` 的 `profile` 清空）。已挪到 `tests/ai-review.test.ts`
（该文件在 import 前就设好 `:memory:`）。

**已知边界（如实记录）**：审核与语义去重请求用的是**已保存**的 baseUrl，走全局 `fetch`，
没有走这套地址校验与 pinning。它是管理员显式配置的出站目标（与 `webhook` 同级），
本轮未改；如果以后要把它也纳入，需同时处理「自建站内网端点」这个合法用法。

另外修了测试在受限沙箱下的误报：`classification-evidence` 与 `security` 各有走
`spawnSync` 子进程的端到端用例，沙箱禁止带管道的子进程时 `status` 是 `null`
（`error.code = EPERM`），原来会把环境限制记成业务回归；现在显式 `skip` 并打印原因。

### 新增：Anthropic Messages 协议、模型档案与「获取可用模型」

- 协议类型加第三档 `anthropic`（`POST {baseUrl}/messages`）：系统提示词走顶层 `system`，
  `max_tokens` 取自模型档案、缺省 4096，鉴权同时发 `x-api-key` 与 `Authorization: Bearer`
  并带 `anthropic-version`；只取 `content[]` 里的 `type=text` 块，跳过 thinking、
  redacted_thinking 与工具调用，`stop_reason` 为 `max_tokens`/`refusal` 时判失败
- `AiSettings` 增加模型档案：上下文窗口、最大输出 token 数、是否支持视觉、思考档位
  （档位名 → API 参数值），容量接受 `256K` / `1M` 这类十进制简写
- 新增 `POST /api/ai/models` 与「获取可用模型」按钮：拿表单当前端点/协议/密钥问列表接口，
  读得出容量就自动填进档案，读不出来回落到手填（OpenAI 兼容 `data` 数组、网关 `models` 映射、
  Anthropic `/v1/models` 三种格式都认）
- 新文件：`src/shared/ai-model.ts`（档案与容量读写）、`src/server/enrich/model-catalog.ts`（探测）、
  `src/web/src/components/AiModelFields.tsx`（档案与选择器界面）

### 修复：第二轮复审发现的密钥外发与破坏性回归

- **`/api/ai/test` 会把已保存的 API Key 发到任意主机**：连通测试与探测都会向表单里
  可随意填的 `baseUrl` 发请求，而「密钥打码后前端发空串」的回落逻辑会无条件补上库里
  的 Key。实测只发 `{baseUrl, protocol, model}`、不带 Key，监听器就能收到
  `authorization` 与 `x-api-key`。现在探测与连通测试共用 `resolveDraftKey`（只在
  草稿填了 Key 或目标主机与已保存端点一致时才带上），且两者都会过 `assertPublicEndpoint`
  地址校验
- **Anthropic 代际默认值与界面/文档相反**：界面显示「不发送 thinking」、文档写「默认
  none」，代码却 `?? "adaptive"`，4.5 系列选任何档位都会 400。改为默认 `none`
- **Chat Completions 的 `max_tokens` 会因探测回填而被动带上**：触发条件看的是档案有没有
  值，而点一次「获取可用模型」就会写入 `max_output_tokens`，于是 o 系列/gpt-5 这类拒收
  `max_tokens` 的模型会 400。Chat 与 Responses 一律改为「档案填了才发」
- `budget_tokens` 在 `max_tokens ≤ 1024` 时算出 1024，违反「必须严格小于 max_tokens」；
  改为此时不发 thinking
- 补上复审指出的测试缺口：SSRF 六类地址拒绝 + 域名解析到内网 + 非 http(s)/带凭据、
  成功与回落两条路径的 500 条封顶、默认代际、budget 夹取四个边界、Chat/Responses 的
  上限按需发送、pause_turn/tool_use。**对应用例做了 9 个变异验证，全部变红**
- 文档：补记 Anthropic 列表 404 回落、`input_modalities`/`effort.supported_levels`
  的读取、「留空折半」与实现的偏差、密钥回落范围扩到连通测试

### 修复：验收发现的协议错误与安全口径

- **Anthropic 思考参数原本发的是非法字段**：`thinking: {type:"enabled", effort:"x"}` 里的 `effort`
  不存在于 Messages API，任何非 off 档位都会 400。改为按模型代际分别发
  `{type:"adaptive"}+output_config.effort`（4.6+/5.x）或 `{type:"enabled", budget_tokens}`（4.5），
  并在档案里新增「Anthropic 思考配置代际」让用户声明；`none` 代靠省略字段关闭思考（5.5+ 唯一写法）
- **探测回填后容量输入框不刷新**：`useState` 初值只在挂载时取一次，导致界面显示旧容量、实际提交新值，
  且用户轻改一下就把探测结果覆盖回去。改为随档案变化同步的受控输入
- **错误提示用了不存在的 `text-danger` 类**：主题只有 `alert` 一族，探测失败在视觉上完全不可见；改用 `text-alert`/`bg-alert-subtle`
- **思考档位会悬空或残留**：换模型后选中的档位可能已不存在（被服务端静默丢弃），`off` 档位还会保留旧写法
  导致「关掉思考却仍在发参数」；两处都改为强制复位，并用 `disabled` 挡住重复档位
- **工具/思考块可能被当成结论**：测试 fixture 的诱饵块原来不可能失败，补上真正有判别力的诱饵；
  同时补 `model_context_window_exceeded`/`pause_turn`/`tool_use` 的失败文案
- **探测的 SSRF 面**：新增与该仓库 `webhook` 一致的口径——不跟随重定向（否则 `x-api-key` 会被带到第三方）、
  默认拒绝本机/内网/保留地址（域名解析后再判）、已保存的密钥只在主机相同时才带上
- **Anthropic 基础地址归一**：`endpointUrl` 与 `discoveryUrl` 共用 `anthropicApiRoot`，
  修掉「不带 /v1 时探测正常、审核请求 404」的内部矛盾
- **Anthropic 视觉能力探测不到**：`capabilities.image_input` 是 `{supported}` 对象而非布尔，补上对象分支
- 档案数值加上下界（防 1e21 与溢出）、档位行数封顶 20 行并改 Set 去重、
  档位名统一小写；探测列表封顶 500 条；请求体非对象时返回 400 而不是 500

### 运维加固：NGA 源 Cookie 映射、个人推送日志清理、构建信息缓存（采纳 #14，作者 judragon005）

- **NGA 源补上站点映射**：`nga-carpool` / `nga-trade` 与 `nga-deals` 一样映射到 `nga` 站点键。注意这条映射目前
  **还没有生效路径**：`cookie-store.ts` 的 `siteKeyOfSource()` 只被 `kind = "ingest"` 的采集器与
  `hasCookieConfiguredForSource()`（同样只作用于 ingest 源）使用，而 NGA 三个源是 `kind = "nga"`，
  直接读 `getCookieSettings().sites.nga`。映射本身无害，等哪天这些源改走 Cookie 托管采集器或 UI 按映射
  显示「是否已配 Cookie」才会真正用上
- **个人推送日志参与保留策略**：`user_push_logs` 按 `pushLogDays`（默认 30 天）清理，它只是「某人什么时候收到过
  什么」的展示日志，删了不影响推送判断
- **`user_push_deliveries` 明确不参与清理**（#14 原本要按 `Math.max(pushLogDays, 2)` 天删这张表，采纳时删掉了这条）：
  它是「这个人推过这条没有」的去重记忆，`user-push.ts` 的候选查询只看 `d.status = 'sent'`、**没有任何时间窗**，
  行一删记忆就永久消失，同一条福利会重新进候选、再推一遍；而 `pushLogDays` 最小可配 1 天，任何按天数、
  哪怕先兜到 2 天的窗口都小于去重视野。要清理它，必须先给去重查询加上时间窗，再让清理窗口严格大于该视野。
  测试里锁住这一点：`cleanupTables()` 不含 `user_push_deliveries`，且 400 天前的 `sent` 行清理后仍在
- **构建信息 60s 进程级缓存**：`getBuildInfo()` 以前每次请求都跑 `git rev-parse` / `git log`（`/health` 被前端轮询），
  现在缓存 60 秒，`gitUpdate` / `webhookUpdate` 成功后才主动失效（失败不动缓存）。重启后是新进程、缓存天然为空，
  `/health` 仍能立刻看到新 commit

### 修复：重建跨进程补算、推送窗口、重建上限反馈、周报热词可见性

- **重建补算覆盖跨进程改动**（S1a）：换表之后除了「本进程写入路径记下的条目」，还会用
  `items.last_seen_at >= 重建开始时间` 捞回**别的进程**在扫描期间改过的条目——以前只靠进程内存集合，
  另一个进程（采集）改了已扫过的标题就漏拦
- **指纹只在补算成功后才写**（S1b）：`markSignature` 从换表事务里挪到补算之后。补算失败/抛错时指纹保持旧值，
  下次启动会再回填一轮；方向是 fail-safe（多跑一轮重建幂等，指纹写早了则永久停在旧规则）
- **推送发送成功后立刻落库**（S2）：删待发行、删认领、写 `items.pushed_at` 合并进**一个事务**，
  崩溃窗口缩到「HTTP 返回 → 事务提交」之间。推送语义是 **at-least-once**，极端崩溃下可能重复一条，
  见 `docs/deploy.md`「推送语义」
- **规则保存接口不再静默成功**（S3）：达到 3 轮重建上限时会放弃这一轮，接口现在等结果并返回
  `blocklistRebuild: { state: "done" | "incomplete" | "failed", … }`，`incomplete` 明确告知
  「规则已保存，但屏蔽集合重建未完成，将在下次变更/重启时重试」
- **游客版周报正文不再输出热词段**（S4）：热词是聚合结果，存档里只有词、没有出处条目，
  无法可靠地按可见性逐词过滤；与其冒泄露某个隐藏条目标题词的风险，不如游客版整段省略。
  登录用户与自建站仍看到完整热词行，见 `docs/deploy.md`「公开站的日报与周报」

### 修复：重建补算、推送原子认领、周报区间

- **屏蔽重建期间被改写的条目不再丢命中**：重建进行中通过 `syncBlockedForItems` 写入的条目会被记进一个集合，
  换表之后（含换表后仍继续到达的写入）按**最新内容**补算，最多补 3 轮；否则「已扫过的条目在扫描后被改了标题」
  会被整表覆盖抹掉
- **重建循环加轮数上限（3 轮）**：规则被持续修改时不再无限重建，超过上限放弃本轮排队的请求并留一条日志
- **推送待发行改成原子认领**（迁移 v37 `push_pending_claims(item_id, claimed_at, claimed_by)`）：
  以前 `claimPending` 只做 SELECT，两个进程能同时读到同一条各发一次；现在用一条
  `INSERT … SELECT … ON CONFLICT DO UPDATE … RETURNING` 认领，同一时刻只有一个连接能拿到。
  认领租期 5 分钟，到期可被重新认领（进程崩溃不会永久卡住），发完/失败都会释放认领
- **游客重拼周报正文用存档的区间与热词**：周报 key 的前一段是周**初**，之前按它反推区间会把
  11/03–11/09 显示成 10/28–11/03；重拼正文时也不再取响应时刻的实时热词。
  `runWeekly` 现在把热词随正文一起存进 `payload.hotWords`（老存档没有就干脆不写这一行）

### 修复：终审 4 条阻塞项与日报正文口径

- **事务嵌套改成真 SAVEPOINT**（`db.ts`）：内层 `tx()` 以前只是 `return fn()`，内层抛错时它的写入留在外层，
  外层若 catch 住继续写，提交后就是「内层的半写也被提交」。现在内层开 `SAVEPOINT`、失败 `ROLLBACK TO` 只回滚内层，
  外层要么继续（内层确实全撤销），要么整体回滚
- **屏蔽结果跟着条目生命周期走**：重复采集改标题/摘要、status 在 active/expired 之间翻转都会重算命中；
  重建改为扫**全部**条目（不再只扫 active），因此条目过期时命中行保留、恢复 active 不会漏拦，恢复接口也会对该条目重判一次
- **批量改规则不再漏规则**：重建期间再次请求会排队，跑完这一轮后用**最新规则集合**再跑一轮
  （以前直接复用第一轮的 Promise，502 行连存两条规则只有首条生效）；指纹写入与换表放进同一个事务
- **推送出队改成从库里认领**（`push_pending`）：不再只信启动时读进内存的那一份，跨进程入库 / 关掉再打开推送后能正常发出
- **日报正文按游客可见条目重新生成**：`items` 数组过滤了但固化的 `text` 里仍有隐藏分类标题，现在游客版正文按可见条目重拼，
  登录用户与自建站仍看完整版
- 勘误：迁移编号修正为 v32（时间索引）/ v33（外部检索源）/ v34（`source_seed_versions`）/ v35（`blocked_items`）/ v36（`push_pending`）；
  文档里误写的 `sources.seed_hash` 更正为独立表 `source_seed_versions`

### 修复：攒批推送队列落库，重启不丢、超限有日志

- 攒批队列以前是纯内存数组 + `slice(-200)`：**进程重启即丢**（用户收不到已经承诺的推送），
  超过 200 条静默截断、连一条日志都没有
- 新增迁移 v36 `push_pending(item_id UNIQUE, source_id, payload, attempts, last_error, created_at)`：
  入队即落库（`INSERT OR IGNORE`，同一条目天然不重复），启动时 `restorePending()` 把未发送项读回内存队列再排定时器
- 超限（200 条）改为**丢最旧的并 `console.warn`**，日志写明丢弃条数与原因（攒批窗口内消化不完，可调大 maxPerBatch/maxPerHour）
- 发送失败累计 `attempts` 并记 `last_error`；达到 8 次后不再回队、也不再恢复（保留行供排查），避免无限重试打爆下游
- 发送成功才删行；被二次回查/去重挡掉的条目也会删行，不留僵尸
- `flushBatch` 加并发互斥：定时器与手动「立即发送」不会把同一批发两遍

### 性能：正则屏蔽命中持久化，列表不再实时重算

- 正则规则没法下推成 SQL，以前在列表请求里拉 `status='active'` 全表逐条跑 JS 正则，
  缓存键是「规则签名 + active 条数 + maxId」——**插入任意一条条目就让缓存失效**，下一次列表请求重算一遍
  （linux.do 每 90 秒采一次，等于列表周期性付这笔钱）
- 新增迁移 v35 `blocked_items(item_id PRIMARY KEY → items ON DELETE CASCADE, rule_id, matched_at)`：
  正则命中预先落表，`buildItemsQuery` 退化为 `id NOT IN (SELECT item_id FROM blocked_items)`，请求里不再有任何 JS 扫描
- 写入侧：`persist()` 对本次新插入的条目匹配一次（O(条目数 × 规则数)），命中立刻落表——**新条目马上被屏蔽，不靠阈值**
- 规则侧：屏蔽规则的新增 / 启停 / 删除与预设导入后，后台重建一次（500 行一批、批间让出事件循环），
  先在内存里算完再整体替换；重建期间旧集合一直可用，失败时原样保留（不会变成「空集合＝全放行」）
- 回填：`settings.blocklist_regex_backfill` 记规则指纹，老库首次启动跑一次，重复启动零操作
- 关键词规则不动，继续走原来的 SQL `NOT LIKE` 下推

### 运维：清理 `runs` 与 `external_cache`

- 数据保留策略新增两项：**采集运行记录（`runs`）默认 30 天**、**外部检索缓存（`external_cache`）默认 7 天**。
  前者以前完全没清过——50+ 源 × 90s~1h 间隔，一天几千行、一年百万行；后者是 6 小时 TTL 的加速层，长期留着只是长表
- 两项都可按天配置（运维页「数据保留」里新增两个输入框，`/api/retention` 的 `runDays` / `cacheDays`）
- 这两张表按 rowid **分片删除**（每片 500 行，单次清理最多 500 片）：避免一条 `DELETE` 锁住写锁太久，
  采集进程的 `busy_timeout=20s` 不会被顶穿；剩余部分下次清理继续
- `external_cache` 的语义已确认：`readCache()` 只认 6 小时内的行，更旧的本来就当没有（会重新外呼一次），
  所以删旧行不会出错，7 天保留期远大于 TTL

### 性能：RSS 不再读正文，规则统计单次遍历

- `/rss.xml`、`/api/rss`、`/rss/u/<token>.xml` 的查询不再 `SELECT content`：description 一直只用 summary，
  整篇正文（最多 12KB/条 × 200 条）被白读，还被喂进 ETag 的 SHA-256。
  **ETag 会因此一次性变化，所有订阅者会全量重拉一次**——这是可接受的一次性代价，XML 内容除 ETag 外完全不变
  （`describe()` 只用 category/kind/price/score/expires/codes/ai/summary，有回归测试锁着）。
  副作用是好的：以后只改正文不再让 ETag 抖动，订阅者不会为了一条正文快照整份重拉
- `GET /api/block-rules`：原来把「每条规则的命中数」和「合计挡掉多少条」分两遍跑（R×I × 2，matcher 也编译两次），
  现在合并成一遍——每个条目只拼一次文本、每条规则只编译一次匹配器，两处统计在同一次匹配里累加
- 上面这份统计按 `dbRevision()` 缓存：规则/条目/状态任何写入都会让 revision 变化，因此不会显示旧数据；
  没有写入时重复打开面板不再重算。没用「固定 30 秒 TTL」——TTL 窗口里可能返回过期命中数

### 性能：分类审计改快照读取，重判改分批续跑

- `GET /api/admin/classification` 不再同步跑全量重算（6000 行 × `SUBSTR(content,12000)` 的同步循环会把单线程
  事件循环占满，同机所有请求一起排队——这是「切页卡 10 秒」最像的根因）。现在只读 `settings.classification_audit`
  快照，外加 `auditState`（ok / stale / missing，24 小时过期）与后台任务进度
- 新增 `POST /api/admin/classification/audit`：后台按批（500 行）扫描，批间 `setImmediate` 让出事件循环，
  完成后写入快照（含耗时、批数与扫描条数）；已在跑时返回 409，不重复计算
- `reclassifyStoredItems` 改游标分批：`afterId` + `batchSize`，返回 `hasMore` / `nextAfterId`；
  去掉 `LIMIT 6000` 硬上限（6000 条以后的重判不到）与调用方的跨全表长事务，改为**每批一个事务**
- `tx()` / `txImmediate()` 改为可重入：内层复用外层事务（以前嵌套会直接报
  `cannot start a transaction within a transaction`）
- 面板：没有快照显示「尚未审计」，审计中显示已扫描条数并轮询，过期标「快照已过期（约 N 小时前）」；
  「修正历史误分」按游标自动续跑到没有剩余

### 修复：采集源升级不再覆盖管理员改名

- `ensureSources()` 的冲突更新不再写 `name`：管理员在面板上改的名字不会被下一次采集（≤90s）静默改回。
  `kind` 仍按 `SEEDS` 同步（面板没有编辑入口，是种子所有权字段），`enabled` 仍不覆盖
- 新增迁移 v34：`source_seed_versions(source_id, hash, updated_at)` 记住「上次套用的是哪一版种子」（`kind + config + intervalSec` 的指纹）。
  种子变了才覆盖 `config` / `interval_sec`；种子没变就不动管理员的调整。
  老库（表里没有这一行）首轮只回填指纹、不改配置
- 那 9 条精确字符串匹配的老库补丁保留并标注 `deprecated`：只服务「迁移前配置仍是某版旧默认值」的库，
  新增/修改默认配置请直接改 `SEEDS`
- `seed_hash` 是内部账本，`/api/sources` 不返回

### 修复：频道配置损坏时向管理员显示具体错误

- `getChannelsSnapshot()` 在坏 JSON / 校验失败时除了回退出厂频道，还带回具体原因（`error`）；
  以前只 `warn` 到服务端日志，管理员看到 tab 变回出厂只能猜「配置丢了」
- `/api/taxonomy` 新增 `channelsError`：**仅管理员**能拿到具体校验错误（如「分类「xxx」不存在」），
  普通用户与未登录访客恒为 `null`，静默按出厂频道运行——公开响应不透露内部配置细节
- 站点设置「内容频道」面板顶部显示红字说明当前是出厂回退，并给「恢复出厂」入口（两步确认，与页头一致）
- 版本号语义不变：配置坏了仍按存储里的 rev 返回，停在旧版本的页面写配置照样 409，不会把坏数据冲掉

### 修复（合规）：游客隐藏分类在 RSS / 日报 / 详情 / 热点 / 相关来源被绕过

- 抽共享口径 `guestHiddenClause(scope)`：公开站未登录访客看不到 `GUEST_HIDDEN_CATEGORIES`（默认 pan/course，
  版权敏感）。以前这条规则只写在列表查询里，`/rss.xml`、`/api/digests/:date`、`/api/items/:id`、`/api/hot`、
  `/api/items/:id/related` 五条公开通道全部绕开它——条目 id 自增可枚举，等于隐藏分类的内容能从后门整份拉走
- `/rss.xml`、`/api/rss`：公开站按游客口径取数（含 `status='active'`）；自建站行为不变
- `/api/digests/:date`：补 `status='active'` 与隐藏分类过滤，`count` 改为实际返回条数；
  游客的 payload 用列表字段（本页不渲染正文，详情走 `/api/items/:id`）
- `/api/items/:id`：游客请求**隐藏分类**的条目返回 404；其它分类的详情照旧返回正文全文
  （正文是公开站的产品功能，不在这次收紧范围），登录用户与自建站不变
- `/api/hot`：热点聚合按调用方口径在 SQL 层剔除隐藏分类（热词、分类分布、热点新闻一起干净），
  并把隐藏口径拼进缓存 bucket key——否则游客的过滤结果会被发给登录用户
- `/api/items/:id/related`：`self` 与 `members` 两条路径都过游客口径（隐藏分类返回空列表、游客只看 `active`），
  游客只拿列表字段（不带正文）；登录用户与自建站行为不变
- 日报/周报**生成期**就按公开视图口径生成（`digestHiddenCategories`）：`pickDaily`、`pickWeekly` 与周报热词
  一起剔除隐藏分类，不再依赖响应时过滤——否则正文/热词会把网盘条目标题固化进去
- 个人 token 源（`/rss/u/<token>.xml`）按**账号**口径，不用游客口径：`GUEST_HIDDEN_CATEGORIES` 只拦未登录访客，
  与登录态 `/api/items` 的可见范围一致
- 回归测试：`tests/security.test.ts`（public 模式五条通道一致 + 游客详情仍可读正文 + 相关来源不带正文 +
  日报生成期口径 + 个人源账号口径 + 热点缓存不串）、`tests/routes-and-collect.test.ts`（selfhost 行为不变）

### 新增：频道（主页顶部大类）可在「站点设置」里自定义

- 频道从编译期常量升级为运行时数据：`shared/channels.ts` 是唯一来源（出厂频道 + 校验 + 口径推导），
  `server/channels.ts` 读写 `settings` 的 `channels` 行；新增 `PUT /api/channels` 与
  `POST /api/channels/reset`，`GET /api/taxonomy` 增加 `channels`（运行时，含 `visible:false`）
  与 `defaultChannels`（出厂快照）
- 站点设置新增「内容频道」面板：改标签、收录/排除分类、顺序、显隐与栏目名口径（`category` / `news`），
  可新建（最多 12 个）、可两步确认恢复出厂；保存失败保留草稿
- 查询口径不再硬编码：`channelQueryDefaults` 从分类集合推导——出厂且未改分类的频道逐字节沿用旧参数；
  改过分类的出厂频道保留形态/时效但按新集合重算正向 `category`；自建频道默认「未过期 + 隐藏审核拒绝 + 正向分类」
- tab 文案改从运行时频道读（不再有 App.tsx 里那份第三份 label 表），出厂标签保持原样，图标仍按 key 查表
- 推送规则的「套用频道」改用 `categoriesForPreset`（= `categories − exclude`），与主页口径一致：真福利从
  17 项收窄到 15 项（不再放行 lottery/opensource），频道按钮文字随 tab 改为「开源项目」「黑五/好价」。
  已保存的推送分类不会被改写，只有点「套用频道」才会换成新集合
- RSS 弹层里的频道示例地址改用第一个可见频道，不再硬编码 `verified`
- 隐藏频道只是 UI 不提供 tab：`?preset=` 直连 API/RSS 仍可用；删掉频道后旧链接按「未知 preset」= 全部收录打开
- `settings` 里的频道配置损坏（坏 JSON / 校验不过）时读路径回退出厂频道并告警一次，站点不 500
- 测试：新增 `tests/channels.test.ts`（校验规则逐条、出厂口径字面量锁定、条目/统计/RSS 同口径、整份拒绝不部分写入）

### 修复：频道配置的首屏取数、空交集筛选与并发保存

- 首屏取数与地址栏同步都等「频道配置成功返回 + 地址栏已按运行时频道重读」之后才进行，期间的列表位置是加载占位：
  配置没回来就把 `?preset=` 发给服务端，已删除的 preset 会被当成「未知 preset」（不注入任何口径＝全站流，
  过期/判拒条目可见），改过分类的频道还会因为客户端旧默认值先报一次空；配置加载失败时前台与面板都只读并给「重新加载」
- 显式 `category` 不再被前端静默丢弃：不在当前频道集合里的合法分类会保留在筛选与地址栏里，由「交集为空 = 命中 0 条」
  表达「这个筛选在该频道没有结果」，而不是显示成「没筛选」
- 频道配置加版本号（`channelsVersion` / 写入时的 `version`）：两个页面各改一行再各自保存时，后提交的那份返回 409 并提示
  重新加载，不会整份覆盖前一份；缺版本号是 400。保存成功后前端直接采纳服务端归一化后的结果，不再保留本地草稿
- 频道面板的「有未保存的修改」按 trim 后的标签比较，只改首尾空格不再算改动
- `/api/taxonomy` 取不到时不再白屏：前台退到固定视图（「全部收录」等不需要频道配置的视图）继续可看，频道 tab 收起来
  （不冒用出厂频道）、地址栏原样保留、面板仍只读，前台与面板都给「重新加载」
- 重新取到频道配置后先按新配置校验地址栏里的 `preset` 再放行取数：另一个页面删了频道、本页重试成功时，
  旧 preset 会被归一化到新的可见频道，而不是被服务端当成「未知 preset」（＝全站流）
- 恢复出厂也推进版本号（写回出厂频道 +1，不再删记录归零）：否则重置后再保存会让版本回退，另一个还停在旧版本
  的页面又能覆盖新配置
- 保存频道配置不再清掉当前筛选：被移出频道的合法分类（如 AI 频道叠加 `cloud`）继续留在地址栏与请求里，
- 保存频道配置不再清掉当前筛选：被移出频道的合法分类（如 AI 频道叠加 `cloud`）继续留在地址栏与请求里，
  命中 0 条而不是被悄悄改成「没筛选」
- 降级态（`/api/taxonomy` 失败）的筛选条与提示按**实际视图**显示：形态/方式/时间不再沿用原频道的
  「真福利 / 7天内 / 白嫖+条件」，标题写明「正在显示「全部收录」· 频道配置加载失败，暂时只列出固定视图」
- 频道 `preset` 永远写进地址栏（不再「等于第一个可见频道就省略」）：省略的语义会随频道顺序变化，
  切一次 tab 或改一次频道顺序就可能指向别的频道
- 409 后的强制重载先进 `loading` 再取配置：否则地址栏重读会用旧配置把「已同步」标回去，白跑一轮旧口径请求、
  新配置到达后反而不重读
- 当前频道被删除/隐藏时的自动回落只改 `preset`，不再顺手清掉用户选的分类/时间/形态
- 列表请求的时间窗口锚点（`since`）在进入页面时固定一次、手动刷新才推进：请求串不再每次渲染都变，
  避免回包持续触发新一轮请求
- 返回键回放不再「写反」：配置未就绪时 preset 只做待定（不按出厂频道判定用户自建频道不存在），
  就绪后才校验；已删除的旧 key 不会被原样发给服务端退化成全站流
- 不带 `preset` 的首页按**运行时**第一个可见频道取（把「实物福利」拖到首位后首页就跟它走），
  写进地址栏的值与请求口径一致
- 空 `category=` 不再放宽成「不过滤」：按频道口径处理，列表 / RSS / 导出三处一致，AI-only 频道不会混入 `cloud`

### 维护：i18n 覆盖率补齐

- 新增英文分片 `lib/i18n/en/channels.ts`；顺带补上 5 条历史遗漏词条，`pnpm i18n:check` 从 99.6% 回到 100%
- `[i18n]` 的开发期告警文案改成英文（日志不是 UI 文案，不需要词条）

## 2026-12-06 · v1.4.0

### 新增：LLM 情报额度变更流（`rss-llm-intel`），以及页面级 URL 源的唯一条目

- 订阅 `free-llm-intel` 的变更流（官方定价页/限速文档当天改了什么），补静态目录源
  （`models.dev`、`openrouter-free`）在全量同步间隔内看不到变化的盲区
- `RawItem.urlKeySuffix` + `FeedSpec.uniqueByExternalId`：这类源的多条变更共用同一个
  页面地址（只有锚点不同，而 `normalizeUrl` 会剥掉 hash），不开这个会被
  `UNIQUE(url_key)` 去重到只剩 1 条。开关只影响 `url_key`，`url` 保持可点
- 该源默认 `kindHint: info`：它报的是「额度变了」而不是「有个东西能领」，
  真该算福利的由 AI 审核升回 freebie

### 修复：缩水通告被判成真福利（`REVOKED_FREE` 词表）

- 「免费档不再含 X」「免费额度缩水/收紧」这类反向变化漏检：名词表缺「档」，
  动词表缺「不再含/缩水/减少/下调/削减/收紧」，于是被判成「完全免费」并加分进 freebie
- 同时补上「停用/关停」与「免费层配额 X」的写法
- 实测该源 14 条：修复前 `freebie 4（含一条缩水通告 71 分）/ deal 7 / info 2 / opensource 1`，
  修复后 `info 14`，真福利频道命中 0


## 2026-12-05 · v1.3.2

### 修复：FlareSolverr session 空闲超时太短，linux.do 采集永远在冷启动

- `SESSION_IDLE_MS` 从 90 秒提到 15 分钟。session 复用下首个请求付一次 19-33 秒
  CF 挑战，之后只要 0.6-1 秒；而 linux.do 福利羊毛源是 60 秒一轮，90 秒的空闲
  超时让每次抓取都刚好赶上 session 已销毁，5 个源每轮要 165 秒
- 症状：4 核小机上 session 反复重建、chromium 僵尸进程叠加，磁盘 IO 被打满
  （PSI io 78%）、load 冲到 15、SSH 都连不进去，5 个 linux.do 源全部 failed
- `docker-compose.yml` 里 flaresolverr 的 `mem_limit` 从 400m 提到 1280m：
  400m 跑 Managed Challenge 会 tab crashed，然后无限重试

实测：单次抓取 33 秒 → 0.55-0.96 秒，5 个 linux.do 源全部恢复 ok。

## 2026-12-05 · v1.3.1

### 修复：标价会员测评文被当成真福利

- 权益证据（会员/兑换码 + 时效）改为要求同一窗口内共现，并先剔除日历日期：
  「1908元的年费会员还能不能当主力」曾靠标题的「会员」+ 正文的「11月19日」
  拼出「发放 19 日会员」，整篇崩服报道被判 freebie + 75 分
- 疑问句补充「还能不能 / 该不该 / 有没有必要 / 划不划算」这类消费决策句式，归 info
- 订阅标价（`1908元的年费会员`、`订阅 99 元/月`）计入付费证据，不再按免费处理

生产库 30 天 3000 条 AI 已审样本回放：freebie 误判减少 2 条（崩服测评、更名公告），无误伤。


## 2026-12-02 · v1.3.0

### 功能：外部检索（独立页面，结果永不入库）

- 新增 `#search` 页面：自带搜索框、来源勾选、URL 状态（可刷新可分享）、每源先展开 8 条、最近搜索；
  搜索框旁的按钮只负责带着关键词跳过去，原来的抽屉组件删除，不再维护两套 UI
- 内置三个源：SearchGal（galgame，开箱可用）、PanSou（网盘/磁力/ed2k）、SearXNG（网页兜底），
  后两个需自建实例并在「外部检索源」里填 `baseUrl`
- 红线：外部结果不落 `items`，不进时间线 / 每日精选 / RSS / 推送，不参与打分与分类；
  仅当链接 `url_key` 命中已采集条目时标绿置顶为「库内已有」
- 限流 8 次/分钟（登录用户 20 次），同一关键词 + 同一源配置缓存 6 小时，改配置自动失效
- 源可导出脱敏 JSON（token 与鉴权 header 清空）、导出全部索引、粘贴或 URL 导入；内置源不接受覆盖

### 功能：插件商店

- 「管理区 → 数据源运维 → 外部检索源 → 插件商店」卡片式网格，13 个源一键安装，按分类筛选
- 全部 13 个条目都用真实接口实测过（每个能返回结果），URL 由 `{path}` 模板拼接
- 需自建服务的源（PanSou / SearXNG）卡片上直接给可复制的部署命令与文档链接，装进来后保持停用，
  填好 `baseUrl` 再启用，避免每次搜索都刷一条错误
- 每张卡有「检测」：用当前配置真跑一次查询，返回条数与耗时

### 修复：慢源要等两倍超时

- `http.ts` 里 curl 超时后会回退 fetch 再等一遍，一个慢源把 10s 拖成 20s
- 现在 curl 跑满 80% 超时就不再回退，只有快速失败（TLS 指纹、curl 不可用）才换 fetch 重试

### 文档

- README 的外部检索章节从 8 条压到 5 条，新增「致谢」列出三个上游开源项目的协议与用途




## 2026-12-01 · v1.1.15

### 修复：管理登录后改的是自己的账号

- 管理区的「订阅与屏蔽 / 推送规则」默认作用范围是「我的账号」：公开站里先用普通账号登录、再输管理密码，
  加屏蔽词写进 `user_block_rules`，全站照样被同类内容刷屏
- 登录门在 `/api/auth/check` 返回前把 `protectedMode=false` 当免密，`authed` 一旦置真就不再回退，
  管理页显示「已登录管理区」却没有凭据，往下点面板又弹密码框
- 现在管理凭据一生效就切到全站范围并与 URL 同步（刷新仍按站点范围加载），校验完成前既不放行也不误判拒绝

### 修复：真福利只收「泛用且能领到」的东西

- `PIRATED_BUILD_RE` 补「解锁专业版 / 直装解锁高级版 / 捐赠专业版」，破解包不再混进真福利
- 新增 `SOLD_OUT_TITLE_RE`：标题自己写「（已无）/ 已领完 / 名额已满」的降级为 info，带后缀的「（已无，后续…）」同样处理
- security 类里「遭黑客 / 数据外泄 / 漏洞披露」的报道降级，但保留 Firefox 免费 VPN、免费额度这类真能白拿的
- 新增 `RESOURCE_LINK_RE`：`.ics` 日历订阅、资料包 / 合集 / 手册这类只给地址的帖，没有领取动作不算福利

### 功能：AI 走 Responses 协议

- 新增 `AI_PROTOCOL`，抽出 `ai-client` 统一请求；Chat Completions 与 Responses 共用审核、语义去重与连通测试

### 修复：去重把同款中英文标题拆成两条

- `normalizeCnTitle` 剥掉「原价47 / 价值¥99」这类促销话术，它进 key 会让同款福利各算一条
- `extractAliasPairs` 从正文抽「英文名，中文名」对照写进 `title_aliases`，纯文本聚类才能把「面包和年糕」和「bread fred」并簇

### 界面

- AI 面板判定行与进度条轨道改用语义 token（`bg-surface-muted` / `bg-ink-100`），修深色模式白底浅字

### 文档

- 补 AI 协议类型与云端提示词说明，环境变量表补 `PROMPT_*`

## 2026-11-25 · v1.1.14

### 修复：一排「XX 绿色版」挂在真福利里

- 软件下载站的「Server Box 绿色版」「StartAllBack 修改版」「迅雷17 绿色精简版」被判成 `freebie`：
  源是「免费软件资源」，AI 看到「免费 + 软件」就给福利，但这些只是重新打包的下载页，没有授权也没有领取动作
- 新增 `PIRATED_BUILD_RE`：标题命中 `绿色版/便携版/修改版/精简版/破解版/免安装/汉化版/注册版/特别版`
  且无领取证据 → `kind=info`
- 带明确领取动作的正版授权（「限时免费领取正版序列号」）不受影响
- 存量降级 35 条（真福利频道里这类条目已清零）

## 2026-11-25 · v1.1.13

### 修复：几年前的旧帖被当成现役福利

- 知乎搜索采集脚本 `ZHIHU_JS` 只取标题/摘要/图片，不取时间 → `zhihu-search` 131 条 `published_at` 全为空，
  2020 年 7 月的「Uplay 喜加一 看门狗2 免费领取」被当成今天新发现，评分 88 进了真福利
- 现在从结果卡片元信息抓「发布于 2020-07-07 22:09」写进 `publishedAt`
- `guessExpiry` 遇到正文写明「20xx 年」就用那个年份，不再无条件把过期月份推到明年（原来 2020 年的 7 月 13 日会被推成 2027-07-13）
- 存量：清空搜索类源 16 条猜测出来的假有效期；2020 年的两条旧活动（看门狗2、幕府将军2）降为 `info`

## 2026-11-25 · v1.1.12

> v1.1.11 因漏掉「正文讲价格也降级」的旧行为，单测失败未发布镜像，直接用本版。



### 修复：新闻里提一句「免费」就落进真福利

- `TITLE_CLAIM_RE` 原来把裸「免费」二字当领取证据，`enforceFreebieEvidence` 又只在「无证据 + 正文有价格讨论」时才降级，
  于是「红果筹备电视端：以后在家刷短剧，还能免费吗？」这类新闻靠标题一个「免费」通关，落进真福利频道
- 改为：`TITLE_CLAIM_RE` 只认「免费 + 动作/对象」；资讯类分类下，**新闻体裁词或疑问句标题且无领取证据 → 降为 info**
- 只降「新闻腔/提问」，「送一个美国静态 IP」「muse 账号 2 个」「话费口令」「[福利]开放一天」这类社区直给帖不受影响
- 存量降级 4 条（含红果、华为鸿蒙福利活动两条）

## 2026-11-24 · v1.1.10

### 分类体系

- `headline` / `world` 合并进 `news`（AI 长期互串，两者描述只差国内/国际）；迁移 items 1796 条，分类 28 → 26
- 裸「源码」不再算开源项目证据：「XX 实战课程（含源码）」这类资源包不再被判 `opensource`
- `linuxdo-resource` 去掉 `fixedCategory: pan`，开源推广帖不再被强制归网盘
- 网盘频道 kind 白名单去掉 `opensource` / `news`；行业资讯频道收录 `goods`

### AI 打标

- 单条 `category`/`kind` 越界只丢这一条，不再作废整批 20 条重试（索引错位仍整批失败）
- 新增检索用 `tags`：2-4 个，去重、限 16 字，落库时排在关键词标签之前；`/api/items` 支持 `tag` 精确筛选
- 新增待复核队列：AI 判 `freebie` 但证据里没有任何可领取对象时 `status=review`，公开站隐藏，管理员侧栏处理

### 提示词

- `prompt-sync` 不再用 `If-None-Match`：raw.githubusercontent 的 ETag 不随内容变化，会永远 304，云端改了提示词拉不到；改为全量拉取 + 内容比对
- 规则新增：引流推广（留 ID/进群/私信/中转站）判噪音；社区求助与晒日常不算行业资讯；导购测评归 `goods`

### 采集

- 下线 10 个在本机出口 IP 下从未产出过条目的源（8 个 reddit + lowendtalk + cheapshark）；
  禁用后启用的 73 个源全部 `ok`

### 运维

- 新增 `docs/ops/2026-11-24-分类与源治理.md`，记录本轮运行时数据修正（约 950 条）与源下线清单

## 2026-11-24 · v1.1.9

### 云端提示词：改审核口径不用发版

- 新增 `PROMPT_URL` / `PROMPT_EXTRA_URL` / `PROMPT_SYNC_MINUTES`：启动同步一次 + 定时轮询，请求带 `If-None-Match`，304 不写库
- 拉取失败、内容为空、超过 20000 字、非 https 一律保留上一版，只记 `lastError`，不会把正在用的提示词换成空串
- 状态落 `settings.prompt_sync`，`GET /api/ai/prompt-sync` 查看、`POST` 立即同步（需 ADMIN_TOKEN）
- 自定义 `systemPrompt` 时自动补 `CATEGORY_PROMPT_LINE` / `CATEGORY_DESC_LINE`，云端文本漏写分类清单也不会让模型丢掉 `category` 取值
- 提示词源仓库独立在 [radar-prompts](https://github.com/ZiChuanLan/radar-prompts)，`.env.example` 里默认注释，避免 fork 误用上游口径

### 分类口径收紧（线上误判样本驱动）

- `QUESTION_TITLE` 原来要求「吗」在句尾，「死绝了吗，卡网都没货了」被逗号截断就漏判；放宽为「吗」后可跟标点，并补 `没货/无货/售罄/死绝/绝版/还有吗/已抢完/靠谱吗/有人知道`
- 提示词补：讨论/抱怨/库存播报无领取入口不得判 `freebie`；`reason` 只能引自原文，不许编造领取路径；实体物品一律 `category=offline`；绿色版/破解包归 `software` 不是 `opensource`
- 提示词补：社区开源推广帖（`【开源】` 前缀或「写了个/做了个 + 工具」且指向仓库）归 `opensource`/`dev`，不得判 `pan`；网盘影视即使带「资源」二字，`kind` 也只能是 `freebie`/`info`
- 源配置：`linuxdo-resource`（资源荟萃）去掉 `fixedCategory=pan`，混合版块不再把 AI 的正确分类覆盖成网盘

### 深色主题：修白底白字

- 12 处仍在用 `bg-ink-950 + text-on-solid` 的实心块（Toast、登录按钮、弹窗主按钮等）在深色主题下是白底白字，统一改用 `bg-solid`
- `border-ink-800` 是未定义的颜色类（边框一直没生效），改 `border-ink-700`；两处弹层遮罩 `bg-ink-950/25` 在深色下变白雾，改 `bg-overlay`

### 条目行内操作

- 图标顺序改为「屏蔽 / 关闭 → 打开原帖 → 收藏」，`row-actions` 右对齐，悬停出现的那两个不再挤动打开原帖与收藏的位置

## 2026-11-23 · v1.1.7

### 优先级纠正：AI 是基准，规则只做初筛与兜底

v1.1.6 把判定统一到了 `classify.ts`，但优先级还是「规则复审 AI」——AI 判过的条目会被证据闸重新裁决一遍，于是「重整分类（0 Token）」实际上等于用规则重判全库，模型的语义结论被悄悄丢掉。

现在：

- **AI 已判（`aiKeep === true`）且给出合法形态 → 直接采用**
- **只有硬矛盾才推翻**，逐条可解释：`freebie` 却明确标价 → `deal`；已撤销/维权文 → `info`；只介绍项目、没有任何可领取对象 → `opensource`；提问或报道体裁且无可领取对象 → `info` / 权威源 `news`；`deal` 却没有任何价格、促销或交易动作 → `info`；`news` 非权威源 → `info`；`opensource` 无任何项目证据（模型幻觉）→ 按证据回落；交易/拼车 + 交易证据 → `deal`
- **AI 未给结论**（未启用 / 未审 / 返回空）→ 规则兜底：结构化证据优先，其次词法
- **`aiKeep === null` 的旧 kind 不再被当作 AI 结论**——以前这正是「旧的规则结果冒充 AI」的漏洞
- **付费口径统一到 classify**：认购买动作与真实价格，「100 元到账」「16 元券」这类福利金额不再被当成售价

### 界面文案

「重整分类 (0 Token)」的说明改成它真正做的事：**补判未审条目 + 修硬矛盾，不改动 AI 已判的结论**；要按 AI 重新判请走重新审核（会消耗 token）。

### 真实库验证（4000 条 active）

- 2052 条走 AI 基线，其中仅 **63 条（3.1%）** 被硬矛盾纠正
- 1948 条未审走规则兜底，341 条与旧库结论不同

### 测试

新增「AI 是基准」用例：语义分歧保留 AI、硬矛盾纠正、未审走规则、开源幻觉回落。`pnpm test` 216/216、`pnpm typecheck` 干净、`pnpm build` 通过、`pnpm i18n:check` 1305/1309。
## 2026-11-23 · v1.1.6

### 判定层重写：从「加词表」改成「证据 + 优先级表」

v1.1.5 的修法是给三类样本各自补关键词，能过那三个样本，但换个说法就失效——这是过拟合。这一版把形态判定收进一个新层 `src/server/enrich/classify.ts`：

- **证据层**：`readEvidence()` 只产出事实，不产出结论——是否有领取证据、是否有兑换码字段、是否付费（认标题里的年付/$/年/拼车，且有免费声明时不算付费）、是否权益（对象×时效两件套）、是否项目（仓库 URL / 开源分类 / 正文开源源码 / 开发者自荐文体）、是否维权风险、是否提问或导购测评、是否已撤销
- **优先级表**：`RULES` 是一张有序表，第一条命中的规则即结论，每个结论带 `rule` 名。顺序本身就是产品定义：revoked → warning → question/导购 → claim(发放证据) → entitlement → project/自荐 → deal
- **一处裁决，处处一致**：`guessKind`（采集落库）和 `alignKindWithCategory`（AI 落库/补审/重分类/CLI）都调它，付费口径也统一成 classify 的定义，不再各算一套
- **可解释**：`explainKind(ctx)` 返回证据快照 + 命中规则，线上判定可疑时能直接定位到哪条规则，不用猜

### 用真实库验证，而不是用三个样本

从 `/opt/freebie-radar` 的生产库（23MB，4000 条 active 记录）逐条跑新判定，人工核对每类改判的方向：

- 4000 条里 536 条改判（13%），最大三类是 `freebie→info` 227、`deal→info` 181（收/溢价/导购测评归资讯）、`freebie→deal` 65（含溢价收了就标成交）、`freebie→opensource` 15（开发者自荐工具）
- 期间发现并修掉三个由真实数据暴露的错判：少数派新闻被判成开源项目、CCTV 疑问句标题被「提问」规则降级、摘要参考价把导购文带成 deal

### 测试改为性质测试，不再逐条钉文案

`tests/kind-consistency.test.ts` 现在测三条对**任何**输入都必须成立的性质：

- 幂等：把 AI 结论再喂回判定层，结果必须相同（换路径不会换结论）
- 无矛盾：分类 × 形态全网格组合不产生自相矛盾的结论
- 可解释：结构性命中必须能给出规则名，且与最终结论一致

真实样本只作为回归锚点使用，不承担泛化职责。`pnpm test` 215/215、`pnpm typecheck` 干净、`pnpm build` 通过。

### 已知未修

- 「收 X」「溢价收」这类纯交易帖有 222 条会掉资讯（既有缺陷，属于交易识别，不在本轮范围）
- 存量数据仍需零 Token 重整一次才会应用新判定：后台「数据源运维 → 重整分类」或 `cli reclassify`
## 2026-11-23 · v1.1.5

### 形态（kind）判错：错审比漏审更严重

线上三例：`【开发者自荐】BooMO` 与 `终于可以在 macOS 的快速查看里编辑了` 躺在**真福利**里（应进开源），`喜马拉雅会员7天*3` 被判成**行业资讯**（明明是能领的会员权益）。三个根因都在形态判定层：

- **「免费」压过「开源」**。`guessKind` 里 `hasOpenSource && !hasDealWord` 才判 opensource，而 `hasDealWord` 就是"有没有免费/领取词"——于是凡是免费的开源项目全被 freebie 吞掉。改为：**开发者作品/开源信号优先**（`signals.devProject`：开发者自荐、自制、自研、个人项目、仓库链接、开源、源码、MIT/Apache），只要没有明确「免费领/兑换码」证据且不涉及付费，就判 `opensource`
- **「会员时长」不算领取证据**。`contentSignals().claim` 只认「免费领 / 兑换码 / 限免」这类词，「喜马拉雅会员7天*3」一个都不命中，就一路掉到 `return guard ? "info" : "freebie"`。新增 `entitlement` 信号（会员/VIP/年卡/月卡/兑换码/激活码/礼品卡），命中即 `freebie`；带「涨价/收费/下架/停运」的报道用 `entitlementNoise` 排除，避免把「会员涨价」当成发权益
- **`specificFree` 对象词太窄**。「(YMMV) nodaroo 免费VPS 6GB内存50GB储存」只有「免费VPS」，`免费.{0,10}(游戏|软件|授权|会员|模型)` 匹配不到，规则层判成 info（全靠 AI 救回来）。补上 VPS / 主机 / 服务器 / 域名 / 空间 / 流量 / 额度
- **一致性闸收口到 `alignKindWithCategory`**：新增两条与分类无关的裁决——开源/开发者作品（无领取证据）一律 `opensource`；会员权益类被 AI 判成 `info`/`news` 时改回 `freebie`。它已经被采集落库、AI 落库、补审、重新分类、CLI 五条路径共用，不再各判一套
- **频道互斥**：`真福利` 排除 `opensource` 分类。真福利的定义是「能领到的东西」，开源项目属于「能用的项目」，归开源频道，不让同一条内容占两个频道

### 存量数据要重跑一次

规则只对**新条目**生效。已经误判的历史条目用零 Token 重整修：后台「数据源运维 → 重整分类」或 `pnpm tsx src/server/cli.ts reclassify`。它会重新走 `resolveKind` + `enforceFreebieEvidence`，把 `freebie` 的开源项目迁到 `opensource`、把 `info` 的会员权益迁回 `freebie`。

### 实测

新增 `tests/kind-consistency.test.ts` 钉住这六个真实样本（BooMO → opensource、macOS 快速查看 → opensource、喜马拉雅会员 → freebie、GitHub 学生包 → freebie 不被开源规则劫持、免费 VPS → freebie、黑五 VPS → deal，外加「会员涨价」→ info）。`pnpm test` 216/216、`pnpm typecheck` 干净、`pnpm build` 通过。
## 2026-11-23 · v1.1.4

### 深色模式

- **三态主题**：跟随系统 / 浅色 / 深色，选择存 `radar_theme`，落到 `<html data-theme>`；侧栏与移动端顶栏两个切换按钮共用 `lib/theme.ts` 的模块级 store，不会各翻各的
- **只换语义 token，组件不写两遍**：`styles.css` 的 `html[data-theme="dark"]` 覆盖 `--color-canvas / surface / ink-* / deal / code / alert` 一组取值，页面结构完全不动。规避了 `dark:` 变体在 60+ 个组件里翻倍
- **与「文字深浅」解耦的实心色**：新增 `--color-solid` / `--color-on-solid` / `--color-knob` / `--color-overlay` / `--color-accent-solid` / `--color-deal-solid` / `--color-alert-solid`。此前主按钮统一是 `bg-ink-950 text-white`，而 `ink-950` 在深色下必须是接近白的文字色，直接翻转会得到白底白字；现在按钮底色单独走 `solid`（深色主题下翻成靛蓝），白字与白色开关滑块在两种主题都成立
- **清掉写死的调色板**：4 个文件里的 `text-amber-900` / `bg-emerald-50` / `bg-red-50` 等换成 token。这些颜色不随主题翻转，深色下会变成深棕字压深棕底的不可读组合
- **`color-scheme` 跟着切**：浅色 `only light`、深色 `only dark`，表单控件与滚动条一起换；仍然拒绝安卓 Chrome 的自动深色反相

### 相对时间不再停在「刚刚」

- **根因一：时钟不走**。`timeAgo()` 在渲染时取 `Date.now()`，但列表不会自己重渲染，页面开着多久都显示打开那一刻。新增 `lib/clock.ts`（模块级 30 秒 ticker + `useSyncExternalStore`）与 `<RelativeTime>` 小组件：只有时间标签重渲染，431 行列表不会每 30 秒整体重画；标签页切回来时补一次
- **根因二：未来时间被算成「刚刚」**。Epic「即将免费」把开卖时间写进 `publishedAt`，负差值直接落进 `m < 1` 分支。现在未来时间显示「即将开始 / N 小时后开始 / N 天后开始」
- **时间列放宽**：`w-14` → `w-[72px]` 且 `whitespace-nowrap`，中文「3 天后开始」不会再折成两行

### 其他修正

- 左轨数据源分组名与来源名补 `min-w-0` / `truncate`，超长名称不再横向顶出轨道
- 工具栏策略摘要允许收缩并省略，文字变长时不会把右侧计数挤重叠


## 2026-11-23 · v1.1.0

### 工作台 v2：URL 即状态、列表优先、移动端一屏可用

- **页面从「一长串堆叠面板」改成双栏工作台**：左侧固定轨道（快捷视图 + 数据源树 + 分组计数），右侧单列内容区。此前所有筛选、统计、来源、分类胶囊、说明卡全叠在内容上方，首屏 60% 是 chrome，431 条列表要滚很久才看到第三条；现在首屏全部让给条目
- **URL 即筛选状态**：`src/web/src/lib/feedQuery.ts` 统一读写 `preset / q / source / category / filterLang / sort / range / price / score / obtain / kind / unread`，`writeFeedSearch` 只增删自己拥有的键，保留 `login_*`、`lang`、`workspace` 等外部参数。显式导航（切页、切作用域）走 `pushState`，同步筛选走 `replaceState`，筛选可直链分享且不堆历史
- **频道口径收口到 `src/shared/channel-query.ts`**：`applyChannelQuery` 前后端共用——网页、导出、RSS、`cli diagnose` 不再各抄一份默认值；`feedPolicyLabels` 按实际生效参数生成说明（「审核保留 / 未过期 / 近 7 天 / 直接或有条件领取」），不再把「审核保留」说成「免费」
- **列表行重做**：来源改为恒定色条（同一来源永远同色，长列表靠它做视觉锚点）+ 来源名 + 分类 + 截止时间在一条 12px 副行里；兑换码胶囊、快捷操作（打开 / 收藏 / 屏蔽 / 忽略）收进行尾并按需 hover 显示；跨源同福利折叠成「N 个来源」可展开
- **三档视图**：列表 / 2 列 / 3 列，`< 768px` 自动收成「列表 / 卡片」两档并隐藏三列（此前 390px 宽下三个按钮全渲染，点了直接横向溢出，`scrollWidth 414 > 390`）
- **移动端触控与布局**：筛选条、视图切换、更多菜单统一 44px 最小触控高度，行内操作按钮 36px；数据源树与快捷视图折进「筛选」抽屉；筛选条与工具栏合并为一整行，移动端首屏顶栏高度 −37%
- **详情抽屉**：抽屉加 `outline-none` 与明确的焦点落点，键盘可关闭，长正文改 `max-h` + 渐隐 + 「展开全文」，不再一屏塞满整篇摘要
- **“其它 / 其它资讯”不再挂在每一行上**：兜底分类是噪音，只在确实非默认时才显示；分类徽章改为按 `rawCategoryLabel` 判空，英文界面下不再因为翻译后的字面量不等于「其它」而误显示

### 分类证据校验与人工纠正优先级

- **新增 `enforceFreebieEvidence` 单一收口**（`src/server/enrich/evidence.ts`）：采集/重采、同步与异步审核、历史补审、零 Token 重整、`cli reclassify/obtain` 全部复用它。此前各路径各判一次的后果是——付费预告、更新公告、"某游戏免费更新了新地图"这类条目在网页上被标成白嫖
- **优先级固定为：人工纠正 > 来源固定分类 > 证据校验 > 规则 / AI**：新增 `item_classification_overrides` 表（Schema v31），并用 SQLite 触发器兜住 CLI、后台重审等所有写入路径，人工改过的 `category`/`kind` 不会再被任何自动流程覆盖
- **人工纠正只锁分类与形态**：`ai_keep=false`（模型判为不保留）不会被人工分类取消；来源 `fixedCategory` 是领域路由约束，不是「免费」或「审核通过」的凭证
- **Schema v32**：清理中性分类里被误判进真福利的消费测评文，以及把 `freebie` 落进资讯类分类的历史条目一律降级为 `info`

### AI 语义去重与多路由推送

- **AI 语义去重（`enrich/ai-dedup.ts`）**：审核落库与后台补审后各跑一次 `dedupeKeptItemsWithAi`，跨源同一事件（Epic 一条福利被四个人转发、B 站会员三个不同措辞）合并成一行；设置页可开关并配置对比窗口（6–168h）。此前按标题精确匹配去重，同一福利换个措辞就活成两行
- **多路由推送重构**：全局策略 + `routes[]` 专题路由，每条独立设形态 / 分类 / 获取方式 / 关键词 / 最高价 / 最低分 / 即时或攒批 / 消息头前缀；新增 `pushTiming`（先审后推 / 抢码优先）与 `aiFallbackMode`（`strict` / `rule_fallback` / `ignore_ai`）
- **攒批发出前二次回查数据库**：入队时合格、发出前已被屏蔽 / 改分类 / 过期 / 命中新增屏蔽词的条目不再误推
- **静默时段按时区算**：`inQuietHoursZoned()` 用 `Intl.DateTimeFormat(..., { timeZone })`，容器 UTC 不再把北京时间白天静音

### 文档站与三语 README

- **VitePress 文档站**（`docs/`，GitHub Actions 发布到 Pages）：导航重组为「上手与运维 / 分类与治理 / 采集与推送 / 界面与架构」，`push.md` 从早期重构记录升级为当前多路由推送的完整说明，`ai.md` 补齐 `kind` 契约、语义去重与证据校验，`deploy.md` / `accounts.md` / `ai-deploy.md` 的入口路径同步为「数据源运维」「站点设置」
- **三语 README**（`README.md` / `README.en.md` / `README.ja.md`）：数字全部按源码重新核对——116 个内置源（默认启用 67）、28 个分类、Schema v32、14 路封面图提取；补 `src/shared` 目录、完整 CLI 清单与 `docs/` 索引
- **截图重拍**：`docs/ui-public.png` / `ui-grid.png` / `ui-push-panel.png` / `ui-ai-panel.png` / `ui-mobile.png` 全部换成当前界面（含新增移动端视图），拍摄于临时空库 + 合成样例数据，不含真实账号与个人数据

### Docker Hub 官方镜像与 CI 发布

- **镜像发布**：`zichuanlan/freebie-radar`，`latest` 跟主干、`v*` 打版本号（`v1.1.3`）、并发一个 git 短 SHA（`19eb371`），生产环境建议固定版本标签以便回滚
- **发布方式改到 CI**：新增 `.github/workflows/docker.yml`，在 tag / 主干推送时用 buildx 构建并推送，带 gha 层缓存；未配置 `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` 时整条 job 绿色跳过，不会把主干刷红。本地出不了镜像的原因写在 workflow 注释里：本机 `registry-1.docker.io` 连接被重置，andnode 只有 1.9G 内存且 swap 已占 1.8G，构建会挤掉线上服务
- **一条命令起站**：README 三语与 `docs/deploy.md` 都给出不 clone、不构建的 `docker run` 用法（挂 `/data` 卷、`-e ADMIN_TOKEN`），并说明「用镜像升级」`docker compose pull && docker compose up -d` 与「从源码升级」`git pull && docker compose up -d --build` 两条路径
- **compose 支持按需拉取**：`docker-compose.yml` 的镜像名改为 `${RADAR_IMAGE:-zichuanlan/freebie-radar:latest}`，`.env.example` 新增 `RADAR_IMAGE`；`build: .` 保留，本地缺失时 `up` 仍会自动构建
- **可信度信号**：README 徽章从静态 `Docker-Ready` 换成 Docker Hub 的 pulls 与镜像体积实时徽章
- **版本号对齐**：`package.json` 1.1.0 → 1.1.3（`/health` 的 `version` 取自它）。发布过程中打出过 `v1.1.1`（纯文档）与 `v1.1.2`（CI 工作流）两个中间 tag，镜像内容与 `v1.1.3` 一致，仅 `/health` 上报的版本号不同
### 实测

`pnpm test` 208/208、`pnpm typecheck` 干净、`pnpm build` 通过、`pnpm docs:build` 通过、`pnpm i18n:check` 1304 条中文文案已进词典 1300 条（剩 4 条刻意不翻：语言自称、dev 缺词告警、分类抽样样例标题、推送预设关键词「年付」）。Playwright 逐档截图核验 1440 / 1024 / 390 三档无横向溢出，桌面列表 / 2 列 / 3 列与移动端列表 / 卡片均可正常渲染。

## 2026-11-22

### 中英双语界面、三语 README 与「交给 AI 部署」

- **零依赖 i18n（`src/web/src/lib/i18n.ts`）**：约定「中文原文即词典 key」——`t("真福利精选")` 在中文下原样返回，英文下查 `lib/i18n/en/*.ts` 分片词典，查不到回落中文并在 dev 下告警缺词。不引 i18next 之类的运行时：2100+ 条文案若改语义 key，要先发明 2100 个名字，改造量与出错面都翻倍，而中文当 key 让源码始终可读、漏翻只退化成中文而不是白屏
- **带变量用 `{name}` 占位**：模板字符串 `共 ${n} 条` → `t("共 {n} 条", { n })`；中文侧同样替换占位，中英只有一套拼接逻辑
- **切换语言走整页重载**：`setLang()` 只写 `localStorage` + `location.reload()`。频道表、分类表、页签表这些常量在模块导入时求值，重载是唯一不引入订阅机制就能让它们换语言的做法（切换极低频，代价可忽略）
- **入口与默认值**：桌面侧栏第二行与移动端品牌行各一个 `中/EN` 按钮；`?lang=en` 可直接进英文界面并记住选择；`<html lang>`、`document.title` 跟着切；非中文浏览器首次访问默认英文
- **全量覆盖 18 个前端模块**：App / ItemView / PushPanel / OpsPanel / AiPanel / UserPushPanel / SiteAdminPanel / RulesPanel / ClassificationPanel / ItemClassificationEditor / AuthModal / RssModal / WelcomeModal / HotPanel / DigestPanel / AdminGate / lib/sources / lib/session，外加 `shared/taxonomy.ts` 的 28 个分类 + 分类说明、6 形态、6 获取方式、8 频道、5 分组、20 个资讯栏目名，以及后台可编辑的入站公告（`ob.title` / `ob.content` 在渲染处过 `t()`）
- **不翻译的边界**：参与 `===` / `includes` / 正则 的字符串（推送预设关键词「黑五」「年付」、分类 key、来源 id、API 路径、localStorage key）保留中文原文；被遮蔽的 `t` 局部变量（`.map((t) => …)`、`const t = setInterval`、`const t = new Date()`）机械改名。**数据源名称与条目标题/摘要属于采集内容，保持原语言**——聚合内容的语言不该被 UI 语言篡改
- **验收工具 `pnpm i18n:check`**（`scripts/i18n-check.mjs`）：扫 JSX 文本节点与字符串字面量，和词典 key 比对，输出逐文件未翻译清单与覆盖率
- **README 三语**：`README.md` / `README.en.md` / 新增 `README.ja.md`，顶部语言切换互链；英文版补齐 `SITE_MODE` 双形态对照、外部工具（Epic 领取器）、登录态采集、文档索引与免责声明等此前缺失章节
- **交给 AI 部署**：新增 `docs/ai-deploy.md`（中英双语可复制 Prompt + 6 条可自动验证的验收清单 + 常见失败对策 + 部署后备份升级说明），三语 README 与文档站首页同步入口
- 实测：`pnpm typecheck` 干净、`pnpm build` 通过（首屏 `index` 218KB / gzip 76KB）、`pnpm test` 130/130、`pnpm docs:build` 通过；`pnpm i18n:check` 1276 条中文文案已进词典 1272 条（**剩 4 条刻意不翻**：语言自称「简体中文」、dev 缺词告警、分类抽样样例标题、推送预设关键词「年付」）；Playwright 对比 `/?lang=en` 与 `/?lang=zh`：`<html lang>`、标题、频道/侧栏/筛选项/分类胶囊全部随语言切换，`push`/`ops`/`ai` 三个管理面板英文下无 page error

## 2026-11-16

### 实地福利收紧：先得是福利，再谈实地

- **根因一：AI 判对的分类被丢掉了**。采集落库（`collectors/index.ts`）只把 AI 的 `category` 拿去算 `kind`，写进 `items.category` 的始终是关键词规则结果；线上 51 条 `offline` 里有 42 条 AI 给的是 `tech` / `news` / `goods` / `headline`，全被规则覆盖。现在 AI 分类优先落库，规则只在 AI 没给时兜底
- **根因二：`offline` 规则只认地点词**。「附近」「现场」「门店」单独命中就能进实地福利，于是「杭州附近的兄弟有吗…一起免费玩」这类闲聊、防火玻璃抽检通报都被收进来。规则改为 `require` 必须同时出现领取动作（免费领 / 领取 / 免费送 / 派样 / 试吃…），并 `exclude` 抽检、不合格、通报、求租、租房、租房组队这类资讯与求助
- **统一收口 `demoteOfflineCategory()`**：`offline` 只接受 `kind ∈ {freebie, deal}`；`news` / `info` / `noise` 一律降级。enrich、AI 审核落库（`ai-queue`）、补审（`ai-admin`）、采集落库、`reclassify` 五处共用同一函数，不再各写一套
- **`reclassify` 优先采用 AI 分类**：后台「零 Token 重分类」以前对已审核条目只保留库里的旧分类，现在先读 `ai.category`，再退回库值 / 规则值
- **Schema v29**：把 `offline` 里 kind 为 `news` / `info` / `noise` 的条目和历史误判（不合格 / 抽检 / 通报 / 求租 / 租房 / 记者 / 发布会 / 峰会）移出
- **口径收紧到「先福利，再实地」**：`isOfflineWorthy()` 要求 `kind=freebie` + 线下场景词（到店/门店/现场/商场/专柜/快闪/自提/打卡/试吃/博览/市集…）+ 领取动作 + 中文文本。好价（deal）、全英文的海外线上促销（如 Walgreens 照片卡、DQ 2 for $6）一律不进
- 实测：`pnpm test` 90/90、`pnpm typecheck` 干净；本地 448 条库 `offline` 2 → 1（南京「零元面馆」排队免费领素面），二次运行 changed=0
- 线上（andnode，8092 条）重跑 `reclassify`：`offline` 51 → 1，只剩「海口博博会，河北博物院礼品免费送」；AI 判为 `tech`/`news`/`goods` 的 42 条随重分类归位，`/api/items?category=offline` 返回 1 条，前端「实地福利」频道显示 1 条

### 移动端顶栏瘦身、首屏体积与接口压缩

- **拒绝安卓自动深色**：`styles.css` 的 `color-scheme` 由 `light` 改为 `only light`，并在 `index.html` 补 `<meta name="color-scheme" content="only light">`。此前手机开深色模式时 Chrome 的「自动深色」会把整站反相成纯黑底 + 灰描边，浅色设计被彻底毁掉；CSS 里只写 `light` 不足以拒绝自动反相，必须是 `only light`（实测 computed `light only` 后停止反相）
- **移动端顶栏 9 行 → 5 行**：说明/RSS/GitHub/导出/刷新收进品牌行（纯图标），账号并入 Tab 行右端，场景与数据源（快捷视图 + 数据源树）折进「筛选」面板，筛选条件整条按钮与视图切换两键各合成一个图标，统计并进分类行右端；顶栏高度 320px → 203px（−37%）
- **GitHub 入口**：品牌行与桌面侧栏新增 GitHub 图标，新窗口跳 `https://github.com/ZiChuanLan/freebie-radar`
- **面板按需加载**：`DigestPanel` / `HotPanel` / `RulesPanel` / `PushPanel` / `AiPanel` / `OpsPanel` / `SiteAdminPanel` / `UserPushPanel` 改 `lazy` + `Suspense`，React 单独成 vendor chunk（`vite.config.ts` 的 `manualChunks`）。首屏 JS 528KB → 334KB（未压缩），首次进入管理区才拉对应面板
- **接口压缩**：服务端加 `compress()` 中间件（此前 `/api/items?limit=100` 77KB 明文裸传）。实测该接口 77218 → 7197 字节，整页传输 648KB → 123KB
- **实测**（Playwright 390×844，4x CPU 降速）：FCP 472ms → 372ms；滚动帧 p95 7.8ms、无 >50ms 掉帧；标签页来回切 20 轮 DOM 节点稳定 840、堆内存锯齿不增长（无泄漏）；`pnpm typecheck`、`pnpm test` 87/87、`vite build` 均通过
### 多登录渠道、名额上限与 Webhook 推送

- **GitHub 登录**：新增 `/api/auth/github/login|callback`，与 LINUX DO 共用一套准入收尾 `finishLogin()`（登录开关 / 名额上限 / 邀请码 / 封禁 / 老用户直登），避免两套逻辑跑偏；GitHub 无 `trust_level` 概念，最低信任等级门槛对它不生效（按 0 处理）；内部用负数 `linuxdo_id` 做命名空间，两个渠道 id 互不冲突。凭据：`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `GITHUB_REDIRECT_URI` / `GITHUB_PROXY`
- **注册名额上限**：`AccessControl.maxUsers`（0 = 不限）。满了只挡新注册，老用户照常登录；命中时回调跳 `/#quota-full`、接口返回「站点名额已满（x/y）」。后台「访问控制」可直接改
- **Webhook 推送渠道**：个人推送新增 `deliverVia`（`telegram` / `webhook`）+ `webhookUrl` + `webhookSecret`，投递 POST JSON `{source, text, sentAt}` 并带可选 `X-Radar-Secret` 头；不需要 Bot Token 即可启用，个人日报与测试消息同样走该渠道。QQ 官方 Bot 无主动推送通道（只能带 `msg_id` 被动回复），改用 NapCat / Lagrange 的 OneBot HTTP 接口接这一层
- **开放注册不再显示邀请码**：登录弹窗里的邀请码输入只在 `registrationMode=invite` 时渲染，开放注册下整块隐藏
- **本地模拟登录遵守真实准入**：`AUTH_DEV_MOCK` 的 Alice/Bob 在邀请码模式下同样返回 `needInvite` 并弹补码框，不再无条件建号
- **测试可重复性**：测试文件头部显式清空 `ADMIN_TOKEN` 并固定 `SITE_MODE=selfhost`，避免本机 `.env` 配了公开站/管理令牌后测试集体 401/403
- 实测：个人 Webhook 端到端（本地接收端收到 `POST /hook`、`X-Radar-Secret: s3cret`、正文含测试消息）；名额上限 1 时新用户注册被拒、老用户不受影响；`pnpm typecheck` 干净，`pnpm test` 87/87
## 2026-11-15

### 公开站：LINUX DO 登录、个人状态隔离、个人 Bot 推送与 RSS

- **站点双模式**：新增 `SITE_MODE`（`auto` / `selfhost` / `public`）。`selfhost` 完全保持旧的全局行为；`public` 下公共内容（`items` / `sources` / `digests`）只读共享，个人状态按登录用户隔离
- **公开站个人隔离**：新增 `users` / `sessions` / `user_item_states` / `user_block_rules` / `user_subscriptions`（Schema v28）；`/api/items`、`/api/stats`、条目详情、日报改用自包含 `EXISTS` 子查询按 `user_id` 过滤（`merge=1` 的窗口函数子查询拿不到外层 JOIN 别名，不这么写会直接报错）
- **未登录访客零副作用**：公开站访客的「不想看 / 收藏 / 已读 / 快捷屏蔽」只写浏览器 `localStorage`，不发请求；顶栏显示本机偏好计数，登录后可一键合并到账号
- **LINUX DO Connect OAuth2 登录**：`/api/auth/linuxdo/login|callback`，CSRF `state` 与预填邀请码一起签名存短期 Cookie；校验 `active` / `silenced` / `trust_level`；`/api/auth/me`、`/api/site/bootstrap` 供前端取身份与站点状态；非生产环境可开 `AUTH_DEV_MOCK` 用 Alice/Bob 双账号验证隔离
- **权限严格正交**：管理区只认 `ADMIN_TOKEN`（定长摘要比对），**OAuth 登录不构成任何管理权限**；公开站未配 `ADMIN_TOKEN` 时管理写接口直接 403 锁定，不再像旧版那样无密码全开
- **登录开关与邀请码**：后台可热改「关闭登录 / 开放注册 / 邀请码注册 / 停止新注册」与最低信任等级；邀请码支持单次/多次、过期时间、停用、核销记录，核销走 `BEGIN IMMEDIATE` + 条件 `UPDATE`，并发不会超发；老用户始终免码登录，新用户可先登录再补码（10 分钟签名凭证）
- **个人 Telegram Bot**：登录用户绑定自己的 Bot Token（AES-256-GCM 加密落库，接口只回打码值）+ Chat ID，支持 `getUpdates` 一键探测 Chat ID、发测试消息、规则试算、立即冲刷；个人推送复用同一套过滤/攒批/免打扰引擎但独立去重与限流，个人上限受 `USER_PUSH_MAX_PER_HOUR` / `USER_PUSH_MAX_PER_INSTANT` 夹紧，连续 3 次发送失败自动停用
- **个人推送不依赖全局 Bot**：全局没配 `TELEGRAM_BOT_TOKEN` 时，只要有人开了个人推送，采集后仍会跑「AI 一审 → 派发」链路（含后台补审通过后的二次派发）
- **RSS 2.0 输出**：`/rss.xml`（含 `/rss/api` 别名外的 `/api/rss`）支持 `preset`/`kind`/`category`/`source`/`obtain`/`minScore`/`search`/`limit` 等筛选，带 `ETag` 与 304；`/rss/u/:token.xml` 是个人专属源，自动排除个人关闭与个人屏蔽词，支持 `?mode=push`（按个人推送规则）与 `?mode=subs`（只看关注词）
- **入站提示**：`settings.onboarding` 可热改标题/正文/引导卡片，按版本号记一次；站长「保存并重新弹出」时版本自增，所有访客下次进站重新看到
- **版本检测与一键更新**：`/api/admin/overview|update/check|update/run|update/status`；Git 源码环境支持「脏工作区拒绝 → SQLite `VACUUM INTO` 备份 → `git pull --ff-only` → install/build → 重启」，容器环境如实显示边界（Webhook 触发或复制宿主机命令），`/health` 增补 `commit` 供前端判断新版本是否真的起来了
- **清理与 AI 反馈防污染**：数据保留策略删除条目时排除「被任意登录用户收藏」的条目；AI 提示词反馈只统计全局标记，普通用户操作不会污染全站审核口径
- **接口健壮性**：`/api/ingest` 对缺失 `externalId` 的回传条目回退用 URL 兜底（此前会把 `undefined` 绑进 SQLite 直接 500）
- 本地端到端实测 51 项全通过（公开站隔离 / 权限正交 / 邀请码 / RSS / 个人 Bot 打码 / 公告热更新 / 关闭登录），另单独跑 `SITE_MODE=selfhost` 回归确认旧部署行为不变；`pnpm typecheck`、`pnpm test`（69 例）、`vite build` 均通过

### 国内源补强：NGA 优惠版（登录态）+ 5 个中文主机圈促销源

- 新增 `nga` 采集器（`src/server/collectors/nga.ts`）：NGA 已全面改为登录可见，实测所有镜像域名对访客返回 403「15:访客不能直接访问」（`guestJs` 时间戳无效），因此走 HTTP + 托管 Cookie（`ngaPassportUid` / `ngaPassportCid`），主通道 GBK HTML 列表页、备通道 `__output=11` JSON
- Cookie 托管新增 `nga` 站点（`.nga.cn`），且 NGA 不需要 VPS 无头执行器即可进入调度；运维台的 Cookie 卡片由 3 张扩到 4 张
- 新增默认源 `nga-deals` → **fid=570 优惠信息购物指南**（国内羊毛/优惠主版块），间隔 600s
- 用免登录的 `nuke.php?__lib=view_privilege` 枚举出 NGA 版块地图：570 挂在「杂谈 > 消费电子 IT新闻 (436)」下，同父版块还有 498 二手交易、613 分享活动买家互助（拼车）；据此新增 `nga-carpool`（613，`carpool`）与 `nga-trade`（498，`trade`）两个源，采集器支持 `categoryHint` 透传
- 水区 `-7 网事杂谈` 不接入：福利帖占比低、需注册用户且只看 144 小时内新帖，噪声与配额不划算
- 新增 `bili` 采集器 + 源 `bili-freebies`：B 站关键词搜索（`wbi` 签名算法免登录可用，`w_rid` 由 nav 的 img_key/sub_key 按固定 MIXIN 表重排后 md5），主通道 `wbi/search/type`、降级 `search/all/v2`；实测 4 关键词一轮入库 44 条（freebie 40 / deal 4）
- B 站过滤策略：标题白名单（免费/白嫖/喜加一/限免/兑换码…）只看**标题**不看简介（否则「全12集」影视剧集会混入），排除词看标题+简介；同批次相似标题合并要求「跨 UP + Jaccard ≥ 0.7」，同 UP 的周报系列（实测相似度仅 0.39-0.47）全部保留
- 新增 `tests/bili.test.ts`（6 例）：wbi 签名格式、条目映射、关键词与排除词过滤、跨 UP 合并与同 UP 保留、legacy 降级、未配置 keywords 报错
- 新增 `weibo` 采集器 + 源 `weibo-freebies`（**默认关闭**）：微博没有可用 RSS（RSSHub 的 weibo 路由公共实例实测全挂：rsshub.app 连不上、rssforever 503、shab.fun 连不上），改走 PC 端 `ajax/statuses/search`（需 `SUB` cookie）与 `ajax/statuses/mymblog`（盯人）
- 微博实测噪声过高：3 关键词 60 条 → 同文案合并后 25 条，但擦边图包（81 分）、手游私服、「白嫖奶茶教程」刷屏、新闻误入占多数；采集器已带白名单/排除词（含擦边与私服词）与同文案指纹合并，源仍默认关闭，建议改用 `uids` 盯博主的模式
- Cookie 托管新增 `weibo` 站点（`.weibo.com`，鉴权字段 `SUB`/`SUBP`/`SCF`），与 NGA 一样不需要 VPS 无头执行器；运维台 Cookie 卡片 4 → 5 张
- NGA 实测打通并修正解析：真实列表页用**单引号**属性（`href='/read.php?tid=…' class='topic'`），置顶/版规帖在 `#toptopics` 里且无 `topic` 类 —— 改为「只取带 `class='topic'` 的锚点」后，570/613/498 分别抓到 36/35/40 条，零噪声置顶帖
- 新增 `tests/weibo.test.ts`（6 例）：条目映射、标题切分兜底、白名单与擦边排除、同文案合并留互动最高、盯人模式与降级原因、未配置 Cookie/关键词报错
- 新增 5 个中文主机圈促销源（RSS 直连、零配置、实测入库 60 条）：VPS精选网 / 老左博客 / VEIDC / VPS 侦探 / 搬瓦工中文网，均落 `vps` 分类 + `deal` 形态
- 实测否决并记录：52pojie 全站 RSS 为破解教程与求资源混排、福利经验区 `fid=66` 未开 RSS；卡饭无福利版块；恩山/远景 JS 反爬；贴吧 403；豆瓣小组 RSS 已停；值得买白菜党 404；酷安/券妈妈/TapTap 为签名或 JS 壳 —— 详见 `docs/data-sources.md` 第 9 节
- 新增 `tests/nga.test.ts`（5 例）：HTML/JSON 双通道解析、Cookie 解析域、调度判定、未配置 Cookie 的明确报错、请求头携带登录态

### 分类口径单一化：主页 / 推送规则 / 数据源运维三处对齐

- 新增 `src/shared/taxonomy.ts` 作为分类（27 小类 + 5 大类分组）、内容形态（kind）、获取方式（obtain）、频道（preset）的唯一定义源，服务端与前端共同 import
- 消除 5 处重复清单：enrich 关键词规则、推送白名单校验、AI 提示词、前端 label 表、数据源运维下拉；以后加分类只改一个文件
- 修掉 AI 提示词里两份硬编码的「分类 category 只能是」，且旧的那份缺 `pan` / `course`，导致网盘、网课类内容被 AI 判成其它分类
- 推送规则：分类白名单按大类分组展示，并支持一键套用主页频道（真福利 / 全部白嫖 / 网盘网课 / 好价 / 开源 / 重要新闻 / 行业资讯）；多频道路由编辑器同步
- 数据源运维：分类下拉从 13 项补全到 26 项并按大类分组，RSS 源支持多 feed 逐条编辑（地址 / 条数 / 分类 / 用途 / 标题关键词），源列表新增「分类口径」列
- 新增 `GET /api/taxonomy` 供前端与第三方客户端渲染；`POST/PATCH /api/sources` 校验 `kindHint` / `categoryHint`，非法值直接 400，不再静默忽略
- 新增分类 `offline`（实地福利）：线下门店 / 快闪 / 商场现场领取的实物福利，从「实物/优惠」里拆出来；关键词规则带新闻排除（记者/直播/发布会等），Schema v27 迁移历史条目
- 「实地福利」独立成主页频道，不再混进真福利；频道定义新增 `exclude`，真福利同时排除网盘 / 网课 / 实地福利，主页查询与分类胶囊都按同一份设置算
- 主页快捷分类胶囊只挂真的有内容的分类（外加已选中的），数量上限 8 → 10，不再出现点了没结果的 0 条分类

## 2026-11-14

### 多兴趣频道、21 类目录与品牌升级（「资源雷达」）

- 引入 `kind`（`freebie` / `deal` / `opensource` / `info` / `noise`）与 `ai_quality`（Schema v15–v17），解耦低噪内容与必须免费白嫖
- 默认首页「真福利精选」严格锁定 AI 验真 `freebie`（`free` + `conditional`），并列开放「黑五/好价」「开源项目」「新闻资讯」频道
- 领域分类从 11 类扩至 21 类：新增 `vps`、`carpool`（拼车/合租）、`trade`（二手/出鸡）、`design`、`dev`、`security`、`hardware`、`headline`（时政/要闻）、`finance`（财经/商业）、`news`
- `/api/stats` 支持按当前频道过滤实时计数，前端按频道显示专属下级分类集合，切换频道自动清理不兼容筛选项
- 新增「重整分类 (0 Token)」接口与按钮，零 AI 成本将历史 `other` 存量条目按最新规则归位

### 图文卡片布局、多路由推送与统一屏蔽词

- 新增「紧凑列表 / 2列卡片 / 3列卡片」三种布局，10 路采集器零额外请求提取封面图（`image_url`）
- 推送引擎支持可视化多专题路由编辑器与攒批/预览路由标签，默认白嫖推送保持 `kinds=['freebie']`
- 将 AI 入口自定义噪音词合并入全局 `block_rules`，采集与补审送 AI 前自动跳过命中条目省额度

## 2026-11-12

### 获取方式分级（obtain）

- 新增独立于价格的 `obtain` 维度：`free` / `conditional` / `lottery` / `trial` / `promo` / `paid`
- 抽奖、试用、推广、需付费从「真福利精选」「完全白嫖」和 Telegram 推送中隔离出去
- AI 提示词加入 obtain 判定，并用关键词规则兜底旧数据
- 左栏新增「获取方式」筛选，条目加彩色徽章
- 修复 `unexpired` 只看 `expires_at` 导致无截止时间的老帖长期混入真福利（改为发布时间保鲜期 + 截止时间双条件）
- 修复 `priceAllowed` 让 `is_free=1` 盖过 AI 的 `paid` 判定
- 性能：拆开 `OR` + `COALESCE` 复合条件并加表达式索引 `idx_items_effective_time`，列表从 8-13 秒回到 1-2 秒

### AI 引擎页

- 端点、模型、Key、每轮送审上限、自定义提示词全部可在网页修改，改完立即生效
- 新增连通性测试（固定 3 条样本）与历史补审
- 判定分布与最近判定样本可视化
- 提示词收紧：软件版本发布、开源项目介绍、技术教程、评测对比明确判为非福利

### 数据源

- 关闭 `v2ex-promotions`：该节点 24 条里 9 条被判福利，实际全是代理/IP/中转服务商的引流帖

### 工程化

- 清理 66 个一次性探针脚本与 18 张过期截图
- 诊断能力收敛进 `cli.ts diagnose` / `cli.ts obtain`
- 补齐 README、LICENSE、CI

## 2026-11-11

- 源数量扩到 57，新增 CheapShark、IsThereAnyDeal、GG.deals、Bluesky 游戏大号、TG 频道等
- UI 重构为六个标签页，新增屏蔽词防火墙与数据源运维面板
- 推送重建为三层分流（立即单发 / 攒批 / 只入库），加入静默时段时区修正与跨源标题去重
- 接入 AI 二审，历史全量回审：1979 条里 1672 条判定并非福利

## 2026-11-10

- 时效性优化：分源采集间隔（热门源 90 秒）、采集后即时推送、兑换码提取、正文快照
- 新增「我能付多少」价格上限筛选

## 2026-11-09

- 首个可用版本：SQLite 去重、Web 站、Docker 部署
- 接入知乎 / 小红书 / 小黑盒的本机登录态采集与回传接口
