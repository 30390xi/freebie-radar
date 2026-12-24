import 'package:material_ui/material_ui.dart';

import 'design/tokens.dart';

/// 深/浅两套主题都从 [AppColors] 显式构造，**不再用 `ColorScheme.fromSeed`**。
///
/// 种子色方案会把整页染成一片发灰发绿（`surface` / `surfaceContainer` 全是种子色
/// 的派生色），和 `DESIGN.md` 的「纯白画布 + 1px 冷灰细线」不是一回事。这里只让
/// Material 组件吃到我们给的那几个颜色，剩下的视觉层次由页面自己用细线表达。
ThemeData buildTheme(Brightness brightness) {
  final colors = brightness == Brightness.dark ? AppColors.dark : AppColors.light;

  final scheme = ColorScheme(
    brightness: brightness,
    primary: colors.brand,
    onPrimary: colors.onBrand,
    secondary: colors.accent,
    // accent 在浅色是深靛蓝、深色是亮靛蓝，两种情况都配 onBrand 才读得清。
    onSecondary: colors.onBrand,
    error: colors.alert,
    onError: colors.onBrand,
    surface: colors.surface,
    onSurface: colors.ink950,
  ).copyWith(
    secondaryContainer: colors.accentSoft,
    onSecondaryContainer: colors.accent,
    errorContainer: colors.alertSoft,
    onErrorContainer: colors.alert,
    surfaceContainerHighest: colors.surfaceSubtle,
    surfaceContainerHigh: colors.surfaceSubtle,
    surfaceContainer: colors.canvas,
    surfaceContainerLow: colors.surface,
    surfaceTint: Colors.transparent,
    onSurfaceVariant: colors.ink500,
    outline: colors.ink400,
    outlineVariant: colors.line,
    inverseSurface: colors.brand,
    onInverseSurface: colors.onBrand,
  );

  final textTheme = TextTheme(
    // 只有 pageTitle / itemTitle 两档大标题，其余全部落在 11–17 之间。
    displayLarge: AppType.pageTitle.copyWith(color: colors.ink950),
    displayMedium: AppType.pageTitle.copyWith(color: colors.ink950),
    displaySmall: AppType.pageTitle.copyWith(color: colors.ink950),
    headlineLarge: AppType.pageTitle.copyWith(color: colors.ink950),
    headlineMedium: AppType.pageTitle.copyWith(color: colors.ink950),
    headlineSmall: AppType.itemTitle.copyWith(color: colors.ink950),
    titleLarge: AppType.screenTitle.copyWith(color: colors.ink950),
    titleMedium: AppType.rowTitle.copyWith(color: colors.ink950),
    titleSmall: AppType.rowTitle.copyWith(color: colors.ink950),
    bodyLarge: AppType.rowTitleRead.copyWith(color: colors.ink600),
    bodyMedium: AppType.body.copyWith(color: colors.ink600),
    bodySmall: AppType.meta.copyWith(color: colors.ink400),
    labelLarge: AppType.metaStrong.copyWith(color: colors.ink600),
    labelMedium: AppType.meta.copyWith(color: colors.ink500),
    labelSmall: AppType.micro.copyWith(color: colors.ink400),
  );

  return ThemeData(
    brightness: brightness,
    colorScheme: scheme,
    useMaterial3: true,
    textTheme: textTheme,
    scaffoldBackgroundColor: colors.canvas,
    canvasColor: colors.canvas,
    cardColor: colors.surface,
    dividerColor: colors.line,
    // 水波纹统一走 accent 低透明：默认的 M3 primary 波纹在炭黑按钮/靛蓝
    // 频道条上会闪出一片扎眼的亮色。
    splashColor: colors.accent.withValues(alpha: 0.08),
    highlightColor: colors.accent.withValues(alpha: 0.05),
    splashFactory: InkRipple.splashFactory,
    hoverColor: colors.accent.withValues(alpha: 0.04),
    iconTheme: IconThemeData(color: colors.ink500, size: 22),
    dividerTheme: DividerThemeData(color: colors.line, thickness: 1, space: 1),
    // 卡片：零阴影、不叠 surfaceTint，层次交给 1px line。
    cardTheme: CardThemeData(
      color: colors.surfaceSubtle,
      surfaceTintColor: Colors.transparent,
      shadowColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: const RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
    ),
    appBarTheme: AppBarTheme(
      backgroundColor: colors.surface,
      foregroundColor: colors.ink950,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      toolbarHeight: 56,
      titleSpacing: AppSpace.lg,
      titleTextStyle: textTheme.titleLarge?.copyWith(fontFamily: 'Roboto'),
      iconTheme: IconThemeData(color: colors.ink700, size: 22),
      actionsIconTheme: IconThemeData(color: colors.ink700, size: 22),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: colors.brand,
        foregroundColor: colors.onBrand,
        disabledBackgroundColor: colors.lineStrong,
        disabledForegroundColor: colors.ink400,
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
        elevation: 0,
        textStyle: AppType.bodyStrong.copyWith(fontFamily: 'Roboto', color: colors.onBrand),
        shape: const RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: colors.ink700,
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
        textStyle: AppType.body.copyWith(fontFamily: 'Roboto'),
        shape: const RoundedRectangleBorder(borderRadius: AppRadius.smAll),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: colors.ink950,
        side: BorderSide(color: colors.lineStrong),
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
        textStyle: AppType.body.copyWith(fontFamily: 'Roboto'),
        shape: const RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(
        foregroundColor: colors.ink700,
        minimumSize: const Size(44, 44),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: false,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.md),
      hintStyle: AppType.body.copyWith(fontFamily: 'Roboto', color: colors.ink400),
      labelStyle: AppType.meta.copyWith(fontFamily: 'Roboto', color: colors.ink500),
      errorStyle: AppType.meta.copyWith(fontFamily: 'Roboto', color: colors.alert),
      border: OutlineInputBorder(
        borderRadius: AppRadius.mdAll,
        borderSide: BorderSide(color: colors.lineStrong),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: AppRadius.mdAll,
        borderSide: BorderSide(color: colors.lineStrong),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: AppRadius.mdAll,
        borderSide: BorderSide(color: colors.accent, width: 1.5),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: AppRadius.mdAll,
        borderSide: BorderSide(color: colors.alert),
      ),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: colors.surfaceSubtle,
      selectedColor: colors.accentSoft,
      disabledColor: colors.surfaceSubtle,
      side: BorderSide.none,
      shape: const RoundedRectangleBorder(borderRadius: AppRadius.smAll),
      labelStyle: AppType.meta.copyWith(fontFamily: 'Roboto', color: colors.ink600),
      secondaryLabelStyle: AppType.metaStrong.copyWith(fontFamily: 'Roboto', color: colors.accent),
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm, vertical: AppSpace.xs),
      elevation: 0,
      pressElevation: 0,
      showCheckmark: false,
    ),
    listTileTheme: ListTileThemeData(
      contentPadding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
      iconColor: colors.ink600,
      titleTextStyle: AppType.rowLabel.copyWith(fontFamily: 'Roboto', color: colors.ink950),
      subtitleTextStyle: AppType.meta.copyWith(fontFamily: 'Roboto', color: colors.ink500),
    ),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected) ? colors.onBrand : colors.ink400,
      ),
      trackColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected) ? colors.brand : colors.surfaceSubtle,
      ),
      trackOutlineColor: WidgetStateProperty.resolveWith(
        (states) => states.contains(WidgetState.selected) ? colors.brand : colors.lineStrong,
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: colors.ink950,
      contentTextStyle: AppType.meta.copyWith(color: colors.onBrand),
      actionTextColor: colors.onBrand,
      behavior: SnackBarBehavior.floating,
      elevation: 0,
      shape: const RoundedRectangleBorder(borderRadius: AppRadius.mdAll),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: colors.surface,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shape: const RoundedRectangleBorder(borderRadius: AppRadius.lgAll),
      titleTextStyle: textTheme.titleLarge?.copyWith(fontFamily: 'Roboto'),
      contentTextStyle: AppType.body.copyWith(color: colors.ink600),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: colors.surface,
      modalBackgroundColor: colors.surface,
      surfaceTintColor: Colors.transparent,
      dragHandleColor: colors.ink300,
      elevation: 0,
      modalElevation: 0,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg)),
      ),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(
      color: colors.accent,
      linearMinHeight: 2,
      circularTrackColor: Colors.transparent,
    ),
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(color: colors.brand, borderRadius: AppRadius.smAll),
      textStyle: AppType.micro.copyWith(color: colors.onBrand),
      waitDuration: const Duration(milliseconds: 500),
    ),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: colors.accent,
      selectionColor: colors.accent.withValues(alpha: 0.20),
      selectionHandleColor: colors.accent,
    ),
    // 全平台统一 iOS 式水平滑入 + 轻微淡入，时长取 AppMotion.page（300ms）。
    pageTransitionsTheme: const PageTransitionsTheme(
      builders: {
        TargetPlatform.android: IosSlideFadeTransitionsBuilder(),
        TargetPlatform.iOS: IosSlideFadeTransitionsBuilder(),
        TargetPlatform.macOS: IosSlideFadeTransitionsBuilder(),
        TargetPlatform.windows: IosSlideFadeTransitionsBuilder(),
        TargetPlatform.linux: IosSlideFadeTransitionsBuilder(),
        TargetPlatform.fuchsia: IosSlideFadeTransitionsBuilder(),
      },
    ),
  );
}


/// iOS 式页面转场：新页从右侧 8% 滑入并轻微淡入（0.85 → 1），返回对称；
/// 被压在下面的旧页同时左移 4%，不改透明度（避免露底）。
///
/// 时长走 [AppMotion.page]（300ms），系统禁用动画时直接返回 child。
class IosSlideFadeTransitionsBuilder extends PageTransitionsBuilder {
  const IosSlideFadeTransitionsBuilder();

  @override
  Duration get transitionDuration => AppMotion.page;

  @override
  Duration get reverseTransitionDuration => AppMotion.page;

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (MediaQuery.disableAnimationsOf(context)) return child;
    final enter = animation.drive(CurveTween(curve: AppMotion.ease));
    final exit = secondaryAnimation.drive(CurveTween(curve: AppMotion.ease));
    return SlideTransition(
      position: Tween<Offset>(begin: Offset.zero, end: const Offset(-0.04, 0)).animate(exit),
      child: SlideTransition(
        position: Tween<Offset>(begin: const Offset(0.08, 0), end: Offset.zero).animate(enter),
        child: FadeTransition(opacity: Tween<double>(begin: 0.85, end: 1).animate(enter), child: child),
      ),
    );
  }
}
