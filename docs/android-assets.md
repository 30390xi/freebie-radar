# Android 图标与通知资源

App 侧所有会被系统当图标、剪影或遮罩用的图片资源都列在这里。这些资源有个共同点：**它们在仓库里看是一张 PNG，在系统里却由系统决定怎么渲染** —— 只取 alpha、只做单色 tint、按 24dp 缩、外面再套一层遮罩。所以它们的判据不能只看「打开文件好不好看」，要按系统实际用法验。

唯一真源是 `docs/logo.svg`（与 `src/web/public/favicon.svg` 逐字节相同）。下面所有位图都由它派生出，改图标要先改 SVG 再重出，不要直接编辑 PNG。

## 资源清单

| 资源 | 路径 | 用途 | 会被当剪影吗 |
| --- | --- | --- | --- |
| 传统启动图标 | `mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher.png`（48/72/96/144/192） | Android 7 及以下、老启动器 | 否（满版底板，实测不透明 80.5%（48×48）/ 78.3%（192×192），**只能当启动图标**） |
| 圆形启动图标 | `mipmap-*/ic_launcher_round.png` | `android:roundIcon` | 否 |
| 自适应图标 | `mipmap-anydpi-v26/ic_launcher.xml`、`ic_launcher_round.xml` | Android 8+ | 否（三层分别渲染） |
| 自适应 · 背景 | `drawable/ic_launcher_background.xml` | 渐变整版铺满 0..108，不加圆角不留边距 | 否 |
| 自适应 · 前景 | `drawable/ic_launcher_foreground.xml` | 三重环 + 扫描扇形 + 射线 + 三个点，128 网格缩 0.80 居中（外环直径 64dp，落在 66dp 可见区内）；三个环 `strokeWidth` 2.4、`strokeAlpha` 0.28/0.45/0.72，扫描扇形渐变 `#0DFFFFFF`→`#7AFFFFFF`（0.05→0.48），射线与三个点不透明 | 否 |
| 自适应 · 单色 | `drawable/ic_launcher_monochrome.xml` | Android 13 主题图标，纯白剪影、透明底、无底板；三个环 `strokeWidth="3.6"` **全不透明**，扫描扇形 `fillColor="#FFFFFF"` + `fillAlpha="0.35"`，射线与三个点（圆心点 / 绿点 / 黄点）为纯白不透明 | 是（系统用主题色填充不透明部分） |
| 通知小图标 | `drawable-*/ic_stat_radar.png`（24/36/48/72/96） | `PushService` 的 `setSmallIcon` | 是（系统只取 alpha，再用通知栏颜色 tint） |

两处容易踩的实现细节：

- **圆形图标不能用「原图直接 r=64 裁」**。底板在 128 网格里是 `6..122`，裁出的是八边形。做法是先把底板补满 128 再裁，环尺寸与比例不变。
- **通知小图标不复用启动器图标或 monochrome 层**。它用两环（`r40` + `r26`）+ 扫描扇形 + 圆心点 + 绿点，环描边 `8/128`，去掉内环 `r12`、黄点与三个点的白描边 —— 24dp 下这三样都不成形（见下面第 3 条规则的算式）。

## 三条规则

### 1. 新增 `res/drawable*`、`res/mipmap*` 的 PR，作者要在描述里说明「这份图会不会被当剪影使用」

会被当剪影的位置目前有四处：通知小图标（`setSmallIcon`）、前台服务图标、Android 13 主题图标的 monochrome 层、以及任何按 tint 渲染的通知/状态栏图标。

原因是这些位置的渲染规则和「显示一张图」完全不同：系统只读 alpha，颜色全部丢弃。一张在仓库里看着漂亮的不透明底图，在这些位置上就只是一个色块。

### 2. 满版不透明底（含渐变、底板）的图，不得用于 `setSmallIcon`

通知栏的小图标只取 alpha 当剪影，然后用通知栏的前景色 tint。满版底板（渐变或纯色）铺满画布，剪影就是整个画布的圆角方块，通知里出现一个实心坨。

**「满版」不等于「不透明占比 100%」**：圆角、边距、抗锯齿边缘本来就有透明像素。实测（alpha == 0 的像素占比）：

| 文件 | 尺寸 | 全透明占比 | 不透明占比 |
| --- | --- | --- | --- |
| `mipmap-mdpi/ic_launcher.png` | 48×48 | 450/2304 = 19.5% | 80.5% |
| `mipmap-xxxhdpi/ic_launcher.png` | 192×192 | 7983/36864 = 21.7% | 78.3% |
| `drawable-mdpi/ic_stat_radar.png` | 24×24 | 383/576 = 66.5% | 33.5% |
| `drawable-xxxhdpi/ic_stat_radar.png` | 96×96 | 6882/9216 = 74.7% | 25.3% |

**判据：`setSmallIcon` 指向的图，mdpi 档不透明像素占比必须 < 60%**，由 `scripts/check-notification-icon.mjs`（`pnpm check:icons`、CI 的 `Notification icon` 步骤）拦截。

- 为什么不写成「不透明占比 = 100%」：启动图标实测 80.5% / 78.3%，拿它当上限等于不设门槛 —— 真出事的那张图恰好会被放过；
- 为什么是 60%：通知剪影只该留下笔画（本例 33.5%），60% 给足余量，又能把「底板 + 字形」这类整块图（实测 78–81%）挡在外面。

启动图标必须满版，通知图标必须**只有笔画不透明** —— 这两件事互相排斥，所以不能用同一份资源。

### 3. 通知类图标单独出 `ic_stat_*`，不复用启动器图标或 monochrome 层

`strokeAlpha` 0.28/0.45/0.72 在**前景层**（`drawable/ic_launcher_foreground.xml` 第 14/20/26 行），不在 monochrome 层 —— 那是启动器场景下的层次，系统统一下色时有意为之。monochrome 层（`drawable/ic_launcher_monochrome.xml`）是另一套分布：三个环 `strokeWidth="3.6"` 全不透明，扫描扇形 `fillColor="#FFFFFF"` + `fillAlpha="0.35"`。两层都有半透明，只是位置不同：

| 层 | 三环 | 扫描扇形 | 射线 / 圆心点 / 其余点 |
| --- | --- | --- | --- |
| 前景 `ic_launcher_foreground.xml` | `strokeWidth` 2.4，`strokeAlpha` 0.28 / 0.45 / 0.72 | 渐变 `#0DFFFFFF`→`#7AFFFFFF`（0.05→0.48） | 不透明（绿点 `#34D399` + 白描边，黄点 `#FBBF24`） |
| 单色 `ic_launcher_monochrome.xml` | `strokeWidth` 3.6，全不透明 | `fillColor="#FFFFFF"` + `fillAlpha="0.35"` | 全不透明纯白（无描边） |

但两层都不能直接当通知小图标：它们是 108 画布的矢量，`3.6/108` 的环描边在 24dp 上只有 `0.8px`，而 `ic_stat_radar` 按真实像素用 `8/128`（`1.5px`）；再加 0.35 的扇形，系统 tint 之后只剩一团灰。通知图标必须在 24dp 上重新算笔画。

通知图标要单独满足三条：

- **纯白 + 全透明底**，不要描边、不要阴影、不要渐变；
- **按 24dp 的真实像素重算笔画**，不缩放。`3/128` 的描边在 24dp 上只有 `0.56px`，等于没有；`8/128` 才是 `1.5px`；
- **五档 `drawable-*dpi` 各自原生渲染**（24/36/48/72/96），不拿 96 缩到 24。24dp 那一档要单独调笔画宽度才能落进像素格。

24dp 上能留住的结构有上限：两环半径只有 `7.5 / 4.9dp`，环间距不到 1px；黄点 `r3.5` 是 `0.66px`；内环 `r12` 是 `2.25dp`，会和圆心点黏在一起。这三样都不出。如果哪天两环也糊了，退到「外环 + 扇形」，别再往下加细节。

## 案例：`setSmallIcon(@mipmap/ic_launcher)`

接入新启动图标时，`PushService.kt` 的 `setSmallIcon` 还指向 `@mipmap/ic_launcher`。旧图标是透明底的 Flutter logo，alpha 剪影还认得出来；新图标是满版渐变底板 + 白色图形，48×48 实测不透明像素 80.5%（见第 2 条规则的表），剪影就是整块圆角底板，于是通知栏里出现一个**实心圆角方块**。

这处问题不报错、不影响构建、`flutter test` 全绿，只有真机弹一条通知、肉眼看通知栏才露馅 —— 现在由 CI 的 `Notification icon` 步骤按第 2 条规则的 60% 判据兜住（`scripts/check-notification-icon.mjs`）。在那之前，发现它靠的是评审时要求「真通知截图」这一步。

改动是新增 `drawable-*/ic_stat_radar.png` 并把 `setSmallIcon` 指向它，同时保持 `PushService` 里前台服务那条 `android.R.drawable.stat_notify_sync` 不动（系统图标，不随品牌变）。

### 怎么取证

- 真通知截图：发起一条真实通知，截通知栏（深色、浅色主题各一张）。这是唯一能证明剪影成立的证据；
- 反查资源 id：`adb shell dumpsys notification` 里看 `icon=Icon(typ=RESOURCE pkg=<包名> id=0x…)`，再用 `aapt2 dump resources <apk>` 反查这个 id 落到哪个资源名 —— 防止「以为改了其实指的还是旧资源」；
- 24dp 原生像素放大 8 倍看结构，不看 512 缩略图。

## 临时调试代码

为了取证临时加的弹通知、mock 推送、强制触发之类的代码，**截完图必须删掉，PR 的 diff 里不许出现**。

不要用 `if (BuildConfig.DEBUG)` 包着就留下：发行版里它不会执行，但那个判断本身会在后续改动里被删掉、被复制到别处、或者被 `build-flavor` 改坏，一旦如此就是发行版里的骚扰源。这类代码的价值是「取证那一次」，取完就该消失。

合并前逐行核 diff 确认没有残留，是这条规则的一部分。

## 新增一个 Android 图片资源时的自查顺序

1. **会不会被当剪影用**：`setSmallIcon`、前台服务图标、主题图标 monochrome 层；
2. **会不会被系统着色**：主题图标、通知栏、纯净模式下的 tint；
3. **24dp 下还看不看得见**：按目标尺寸原生渲染，不缩放，看真实像素；
4. **五档是否各自渲染**：24/36/48/72/96 分别出图，不拿最大档缩；
5. **遮罩之后是否还完整**：圆形与 squircle 遮罩各合成一张预览，确认主体没被切、尖端没贴边。
