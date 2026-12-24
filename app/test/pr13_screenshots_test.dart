import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/main.dart';
import 'package:radar/models.dart';
import 'package:radar/pages/bot_tokens_page.dart';
import 'package:radar/pages/item_detail_page.dart';
import 'package:radar/push_notifications.dart';
import 'package:radar/storage.dart';
import 'package:radar/theme.dart';

import 'support/fake_api.dart';

/// 仅在设置环境变量 `PR13_SHOTS_DIR` 时运行，用 flutter test 渲染 390×844 逻辑像素 PNG 截图。
/// 非模拟器/真机验收：本机 Android 模拟器因 WHPX 环境限制无法启动。
Future<void> _loadTestFonts() async {
  // 加载单一 TTF 中文字体到所有测试字体族，避免 Dengb.ttf 与 Flutter 测试内置 Ahem 冲突。
  final regular = File(r'C:\Windows\Fonts\Deng.ttf');
  if (regular.existsSync()) {
    final bytes = regular.readAsBytesSync();
    for (final family in ['Ahem', 'FlutterTest', 'Roboto', '.SF UI Text', 'Segoe UI', 'Arial', 'sans-serif', 'monospace']) {
      final loader = FontLoader(family)..addFont(Future.value(ByteData.sublistView(bytes)));
      await loader.load();
    }
  }
  final icons = File(r'D:\flutter\bin\cache\artifacts\material_fonts\MaterialIcons-Regular.otf');
  if (icons.existsSync()) {
    final iconLoader = FontLoader('MaterialIcons')
      ..addFont(Future.value(ByteData.sublistView(icons.readAsBytesSync())));
    await iconLoader.load();
  }
}

Future<void> _capture(WidgetTester tester, GlobalKey boundaryKey, String outDir, String name) async {
  await tester.pumpAndSettle();
  await tester.runAsync(() async {
    final boundary = boundaryKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2.0);
    final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
    final file = File('$outDir/$name');
    await file.parent.create(recursive: true);
    await file.writeAsBytes(byteData!.buffer.asUint8List());
    image.dispose();
  });
}

FakeRadarApi _richApi() {
  final items = [
    fakeItem(
      id: 1,
      title: 'Epic 喜加一：Alan Wake 2 豪华版限时免费领',
      category: 'game',
      kind: 'freebie',
      summary: '本周五截止领取，入库永久保留，原价 ¥200。',
      content: '<p>Epic 游戏商店本周限时免费赠送 <strong>Alan Wake 2</strong>，点击下方「打开原文」直达领取页面。</p><p>领取截止：本周五 23:00。</p>',
      tags: const ['epic', '限免', '永久入库'],
    ),
    fakeItem(
      id: 2,
      title: 'JetBrains 开源项目免费授权申请通道开放',
      category: 'software',
      kind: 'freebie',
      summary: '维护超过 3 个月的公开仓库即可申请全家桶年度许可。',
      tags: const ['dev', 'license'],
      publishedAt: DateTime(2026, 12, 10, 8, 15),
    ),
    fakeItem(
      id: 3,
      title: 'Cloudflare Workers 免费额度上调与新区域上线',
      category: 'software',
      kind: 'news',
      summary: '每日 10 万次请求额度不变，冷启动延迟进一步降低。',
      tags: const ['cloudflare', 'news'],
      publishedAt: DateTime(2026, 12, 10, 7, 40),
      read: true,
    ),
    fakeItem(
      id: 4,
      title: 'Steam 独立佳作《星海漫游》原声带限时免费领取',
      category: 'game',
      kind: 'freebie',
      summary: '无本体限制，点击即领。',
      tags: const ['steam', 'ost'],
      publishedAt: DateTime(2026, 12, 9, 22, 10),
      starred: true,
    ),
  ];

  return FakeRadarApi(items: items)
    ..loggedIn = true
    ..user = const AppUser(id: 1, username: 'lan', name: '子川')
    ..hotReport = const HotReport(
      windowHours: 24,
      scope: 'all',
      scanned: 142,
      rawScanned: 218,
      words: [
        HotWord(word: 'epic', count: 14, delta: 6),
        HotWord(word: 'steam', count: 11, delta: 4),
        HotWord(word: 'jetbrains', count: 7, delta: 3),
        HotWord(word: '会员', count: 9, delta: 0),
        HotWord(word: '限免', count: 18, delta: 5),
        HotWord(word: '开源', count: 6, delta: 2),
      ],
      top: [
        HotTopItem(
          id: 1,
          title: 'Epic 喜加一：Alan Wake 2 豪华版限时免费领',
          sourceId: 'epic-free',
          category: 'game',
          score: 94,
          dupCount: 3,
        ),
        HotTopItem(
          id: 2,
          title: 'JetBrains 开源项目免费授权申请通道开放',
          sourceId: 'github-deals',
          category: 'software',
          score: 88,
          dupCount: 2,
        ),
      ],
      topNews: [
        HotTopItem(
          id: 3,
          title: 'Cloudflare Workers 免费额度上调与新区域上线',
          sourceId: 'hn-news',
          category: 'software',
          score: 81,
        ),
      ],
    )
    ..digestList = [
      DigestSummary(date: '2026-12-23', kind: 'daily', count: 6, pushedAt: DateTime(2026, 12, 23, 21)),
      DigestSummary(date: '2026-12-22', kind: 'daily', count: 5, pushedAt: DateTime(2026, 12, 22, 21)),
      DigestSummary(date: '2026-12-16~12-22', kind: 'weekly', count: 18, pushedAt: DateTime(2026, 12, 22, 22)),
    ]
    ..providerList = const [
      ExternalProviderInfo(id: 'pan-a', label: '网盘精选', enabled: true),
      ExternalProviderInfo(id: 'gal-b', label: '游戏索引', enabled: true),
      ExternalProviderInfo(id: 'book-c', label: '电子书', enabled: true),
    ]
    ..externalResult = const ExternalSearchResponse(
      totalHits: 2,
      existingCount: 1,
      providers: [
        ExternalProviderResult(
          provider: 'pan-a',
          label: '网盘精选',
          ok: true,
          hits: [
            ExternalHit(
              title: 'Rust 语言程序设计（中文第三版）PDF + 练习工程',
              url: 'https://example.com/rust-book',
              provider: 'pan-a',
              providerLabel: '网盘精选',
              summary: '完整排版书签版，附源码仓库链接。',
              size: '42 MB',
              extractCode: 'rd26',
              existingItemId: 1,
            ),
            ExternalHit(
              title: 'Flutter 3.x 实战指南与性能优化手册',
              url: 'https://example.com/flutter-guide',
              provider: 'book-c',
              providerLabel: '电子书',
              summary: '开源社区整理 PDF，含示例工程。',
              size: '18 MB',
            ),
          ],
        ),
      ],
    )
    ..botTokenList = [
      BotTokenView(
        id: 1,
        name: '我的 Muse',
        tokenMask: 'frbot_...9a3c',
        userId: 1,
        createdAt: DateTime(2026, 12, 20),
      ),
    ];
}

void main() {
  final outDir = Platform.environment['PR13_SHOTS_DIR'];
  testWidgets(
    '生成 PR-13 widget 渲染截图（390×844）',
    skip: outDir == null || outDir.isEmpty,
    (tester) async {
      await _loadTestFonts();
      tester.view.physicalSize = const Size(780, 1688);
      tester.view.devicePixelRatio = 2.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final api = _richApi();
      final host = NoopPushNotificationHost();
      final state = AppState(
        prefs: LocalPrefs(MemoryKeyValueStore()),
        baseUrl: 'https://radar.zichuanlan.top',
        apiFactory: (_, _) => api,
        sessionFactory: (_) => MemorySessionCookieStore('demo'),
        pushHost: host,
      );
      final key = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: key,
          child: RadarApp(state: state),
        ),
      );
      await tester.pumpAndSettle();

      // 1) 雷达浅色
      await _capture(tester, key, outDir!, '01-radar-light.png');

      // 2) 精选 - 今日热点
      await tester.tap(find.text('精选'));
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '02-curated-hot-light.png');

      // 3) 精选 - 每日精选
      await tester.tap(find.text('每日精选'));
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '03-curated-digests-light.png');

      // 4) 检索结果
      await tester.tap(find.text('检索'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Rust');
      await tester.tap(find.widgetWithText(FilledButton, '搜索'));
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '04-search-light.png');

      // 5) 我的（浅色）：滚动至完整露出「外观主题」分段控件与周围卡片
      await tester.tap(find.text('我的'));
      await tester.pumpAndSettle();
      final profileScroll = tester.state<ScrollableState>(find.byType(Scrollable).last).position;
      profileScroll.jumpTo(0);
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('跟随系统'),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      await Scrollable.ensureVisible(
        tester.element(find.text('外观主题')),
        alignment: 0.72,
      );
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '05-profile-light.png');

      // 5b) 我的（浅色底部）：完整展示「外观主题」「站点」「关于」与「退出登录」
      profileScroll.jumpTo(profileScroll.maxScrollExtent);
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '05b-profile-bottom-light.png');

      // 6) 我的（通知权限被拒提示态）：完整展示提醒卡、铃铛图标与提示首行文字
      profileScroll.jumpTo(0);
      await tester.pumpAndSettle();
      host
        ..startResult = false
        ..permissionStatus = PushPermissionStatus.denied;
      await state.setPushAlertsEnabled(true);
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('去系统设置开启通知'),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      await Scrollable.ensureVisible(
        tester.element(find.text('新条目提醒')),
        alignment: 0.08,
      );
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '06-profile-perm-denied.png');

      // 7) 深色模式 - 我的
      await state.setThemeMode(ThemeMode.dark);
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '09-profile-dark.png');

      // 8) 深色模式 - 雷达
      await tester.tap(find.text('雷达'));
      await tester.pumpAndSettle();
      await _capture(tester, key, outDir, '08-radar-dark.png');

      // 9) 详情页（浅色）
      await state.setThemeMode(ThemeMode.light);
      await tester.pumpAndSettle();
      final detailKey = GlobalKey();
      final detailNavKey = GlobalKey<NavigatorState>();
      await tester.pumpWidget(
        RepaintBoundary(
          key: detailKey,
          child: AppScope(
            state: state,
            child: MaterialApp(
              navigatorKey: detailNavKey,
              debugShowCheckedModeBanner: false,
              theme: buildTheme(Brightness.light),
              home: const Scaffold(body: SizedBox.shrink()),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      unawaited(
        detailNavKey.currentState!.push<void>(
          MaterialPageRoute<void>(
            builder: (_) => ItemDetailPage(
              item: api.itemList.first,
              onChanged: (_, {removed = false, restored = false}) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await _capture(tester, detailKey, outDir, '07-detail-light.png');

      // 10) Bot Token / Muse 页（含一次性明文）
      final botKey = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: botKey,
          child: AppScope(
            state: state,
            child: MaterialApp(
              debugShowCheckedModeBanner: false,
              theme: buildTheme(Brightness.light),
              home: const BotTokensPage(),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '生成 Token'));
      await tester.pumpAndSettle();
      await _capture(tester, botKey, outDir, '10-bot-tokens-light.png');
    },
  );
}
