import 'package:material_ui/material_ui.dart';

/// 设计系统常量：颜色 / 间距 / 圆角 / 字阶。
///
/// 取值来自仓库根 `DESIGN.md`（和 Web 端同一套语言），App 只负责把它搬到
/// 390dp 宽的屏上。三条硬约束，改这里之前先想清楚：
///
/// 1. 层次靠 1px `line` 细线，静态面板零阴影；
/// 2. 间距只从 [AppSpace] 的六档里取；
/// 3. 字号只从 [AppType] 里取——正文最小 14，`meta` / `micro` 不算正文。
@immutable
class AppColors {
  const AppColors({
    required this.canvas,
    required this.surface,
    required this.surfaceSubtle,
    required this.ink950,
    required this.ink700,
    required this.ink600,
    required this.ink500,
    required this.ink400,
    required this.ink300,
    required this.line,
    required this.lineStrong,
    required this.brand,
    required this.onBrand,
    required this.accent,
    required this.accentSoft,
    required this.deal,
    required this.dealSoft,
    required this.code,
    required this.codeSoft,
    required this.alert,
    required this.alertSoft,
    required this.thumb,
  });

  /// 页面底、事实卡底。
  final Color canvas;

  /// 列表与卡片底。
  final Color surface;

  /// 搜索框底、骨架块、次级区块。
  final Color surfaceSubtle;

  /// 标题色（浅色主题下是最深的墨）。
  final Color ink950;

  /// 正文强调、来源名。
  final Color ink700;

  /// 正文。
  final Color ink600;

  /// 已读标题、次级说明。
  final Color ink500;

  /// 元信息、时间戳（对比度 ≥4.5:1）。
  final Color ink400;

  /// 最淡的图标/占位（空态图标、未收藏星标）。
  final Color ink300;

  /// 1px 分隔线、描边。
  final Color line;

  /// 输入框描边。
  final Color lineStrong;

  /// 主按钮底。
  final Color brand;

  /// 主按钮字色。
  final Color onBrand;

  /// 未读点、链接、激活态图标。
  final Color accent;

  /// 激活底（频道选中、未读行微底）。
  final Color accentSoft;

  /// 「免费」「已领」语义。
  final Color deal;
  final Color dealSoft;

  /// 兑换码、临期提醒。
  final Color code;
  final Color codeSoft;

  /// 关闭 / 危险操作。
  /// 关闭 / 危险操作。
  final Color alert;
  final Color alertSoft;

  /// 列表缩略图槽的淡底（无图 / 加载失败时的类别符号底）。
  /// 深色比 `surfaceSubtle` 再抬一档，否则和行底几乎同色。
  final Color thumb;

  static const light = AppColors(
    canvas: Color(0xFFF6F7F9),
    surface: Color(0xFFFFFFFF),
    surfaceSubtle: Color(0xFFF1F3F6),
    ink950: Color(0xFF111318),
    ink700: Color(0xFF374151),
    ink600: Color(0xFF4B5563),
    ink500: Color(0xFF525C6B),
    ink400: Color(0xFF646F80),
    ink300: Color(0xFFD1D5DE),
    line: Color(0xFFE6E8EC),
    lineStrong: Color(0xFFD1D5DE),
    brand: Color(0xFF111318),
    onBrand: Color(0xFFFFFFFF),
    accent: Color(0xFF312E81),
    accentSoft: Color(0xFFEEF0FF),
    deal: Color(0xFF047857),
    dealSoft: Color(0xFFECFDF5),
    code: Color(0xFF92400E),
    codeSoft: Color(0xFFFEF3C7),
    alert: Color(0xFFDC2626),
    alertSoft: Color(0xFFFEF2F2),
    thumb: Color(0xFFF1F3F6),
  );

  /// 深色不是把浅色反过来：底色抬到 #0B0D12（不用纯黑），
  /// 「浅底深字」的 chip 一律换成 14% 透明同色底 + 亮字。
  static const dark = AppColors(
    canvas: Color(0xFF0B0D12),
    surface: Color(0xFF12151B),
    surfaceSubtle: Color(0xFF171B22),
    ink950: Color(0xFFECEEF2),
    ink700: Color(0xFFC3C9D4),
    ink600: Color(0xFFAEB6C2),
    ink500: Color(0xFF98A1AE),
    ink400: Color(0xFF8E97A5),
    ink300: Color(0xFF4A5260),
    line: Color(0xFF232831),
    lineStrong: Color(0xFF333A46),
    brand: Color(0xFFE7E9EE),
    onBrand: Color(0xFF111318),
    accent: Color(0xFF8B93F8),
    accentSoft: Color(0x248B93F8),
    deal: Color(0xFF34D399),
    dealSoft: Color(0x2434D399),
    code: Color(0xFFF5C97B),
    codeSoft: Color(0x24F5C97B),
    alert: Color(0xFFF87171),
    alertSoft: Color(0x24F87171),
    thumb: Color(0xFF1C2128),
  );

  static AppColors of(BuildContext context) =>
      Theme.of(context).brightness == Brightness.dark ? dark : light;
}

/// 间距刻度。页面左右内边距 [lg]，区块之间 [md] 或 [xl]，卡片内 [lg]。
abstract final class AppSpace {
  static const double xs = 4;
  static const double sm = 8;
  static const double md = 12;
  static const double lg = 16;
  static const double xl = 24;
  static const double xxl = 32;

  /// 列表行的上下内边距：从 12 压到 10 换首屏密度。
  static const double rowY = 10;
}

/// 圆角只有三档；状态点、头像圈用全圆。
abstract final class AppRadius {
  static const double sm = 6;
  static const double md = 8;
  static const double lg = 12;

  static const BorderRadius smAll = BorderRadius.all(Radius.circular(sm));
  static const BorderRadius mdAll = BorderRadius.all(Radius.circular(md));
  static const BorderRadius lgAll = BorderRadius.all(Radius.circular(lg));
}

/// 字阶。除这几档外不出现别的字号（详情页条目标题 20 是唯一例外，
/// 它是「内容标题」不是页面标题，见 [itemTitle]）。
abstract final class AppType {
  static const List<FontFeature> tabular = [FontFeature.tabularFigures()];

  /// 页面大标题。
  static const TextStyle pageTitle = TextStyle(fontSize: 22, fontWeight: FontWeight.w600, height: 1.25);

  /// 详情页条目标题。
  static const TextStyle itemTitle = TextStyle(fontSize: 20, fontWeight: FontWeight.w600, height: 1.3);

  /// AppBar 标题、账号名、详情页来源名。
  static const TextStyle screenTitle = TextStyle(fontSize: 17, fontWeight: FontWeight.w600, height: 1.35);

  /// 列表标题（未读）。
  static const TextStyle rowTitle = TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.4);

  /// 列表标题（已读）。
  static const TextStyle rowTitleRead = TextStyle(fontSize: 15, fontWeight: FontWeight.w400, height: 1.4);

  /// 设置项、表单控件里的一级文字。
  static const TextStyle rowLabel = TextStyle(fontSize: 15, fontWeight: FontWeight.w400, height: 1.4);

  /// 一般正文、设置项说明。
  static const TextStyle body = TextStyle(fontSize: 14, fontWeight: FontWeight.w400, height: 1.6);

  /// 需要被当成按钮/强调的一行正文。
  static const TextStyle bodyStrong = TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.5);

  /// 详情页正文长文。
  static const TextStyle readBody = TextStyle(fontSize: 16, fontWeight: FontWeight.w400, height: 1.7);

  /// 来源 · 分类 · 时间这类元信息。
  static const TextStyle meta = TextStyle(fontSize: 12, fontWeight: FontWeight.w400, height: 1.4);

  /// 分组名、事实卡的 label。
  static const TextStyle metaStrong = TextStyle(fontSize: 12, fontWeight: FontWeight.w600, height: 1.4);

  /// 计数、徽标、相对时间。
  static const TextStyle micro = TextStyle(
    fontSize: 11,
    fontWeight: FontWeight.w500,
    height: 1.3,
    letterSpacing: 0.2,
  );
}


/// 动效刻度：三档时长 + 两条曲线，全站统一从这里取，不散落魔法数字。
///
/// 系统开启「减少动画」（`MediaQuery.disableAnimations`）时，[of] 返回零时长，
/// 调用方直接把返回值交给 Animated* 组件即可，不需要各自再判一次。
abstract final class AppMotion {
  /// 即时反馈：按压、状态点、图标切换。
  static const Duration instant = Duration(milliseconds: 120);

  /// 常规微交互：展开、淡入淡出、列表状态切换。
  static const Duration standard = Duration(milliseconds: 220);

  /// 页面转场、底部面板。
  static const Duration page = Duration(milliseconds: 300);

  /// 骨架屏半周期（600ms 翻转一次 → 1.2s 一次呼吸）。
  static const Duration breath = Duration(milliseconds: 600);

  /// 标准减速曲线，无过冲。
  static const Curve ease = Curves.easeOutCubic;

  /// 轻微弹簧：最大过冲约 2.04%（控制在 3% 内），用于筛选面板弹出与按压回弹。
  static const Curve spring = Cubic(0.2, 1.25, 0.4, 1.0);

  /// 按系统的「减少动画」设置返回时长：禁用时为零。
  static Duration of(BuildContext context, Duration duration) =>
      MediaQuery.disableAnimationsOf(context) ? Duration.zero : duration;
}
