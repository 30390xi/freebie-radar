import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/design/tokens.dart';
import 'package:radar/feed_controller.dart';
import 'package:radar/feed_query.dart';
import 'package:radar/main.dart';
import 'package:radar/models.dart';
import 'package:radar/pages/filter_sheet.dart';
import 'package:radar/pages/item_detail_page.dart';
import 'package:radar/storage.dart';
import 'package:radar/theme.dart';
import 'package:radar/widgets/feed_skeleton.dart';
import 'package:radar/widgets/item_thumb.dart';
import 'package:radar/widgets/item_tile.dart';
import 'package:radar/widgets/press_scale.dart';

import 'support/fake_api.dart';

RadarItem _item({required int id, String? imageUrl, bool starred = false}) {
  return RadarItem(
    id: id,
    title: 'Epic 喜加一：Alan Wake 2',
    sourceId: 'epic-free',
    category: 'game',
    kind: 'freebie',
    imageUrl: imageUrl,
    url: 'https://store.epicgames.com/p/alan-wake-2',
    summary: '限时免费领取，截止到本周末。',
    tags: const ['epic'],
    publishedAt: DateTime(2026, 12, 10, 9, 30),
    starred: starred,
  );
}

Future<AppState> _buildState(FakeRadarApi api) async {
  final state = AppState(
    prefs: LocalPrefs(MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore(),
  );
  await state.start();
  return state;
}

Future<void> _pumpApp(WidgetTester tester, FakeRadarApi api) async {
  final state = AppState(
    prefs: LocalPrefs(MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore(),
  );
  await tester.pumpWidget(RadarApp(state: state));
  await tester.pumpAndSettle();
}

void main() {
  group('动效 token', () {
    test('三档时长固定，弹簧过冲不超过 3%', () {
      expect(AppMotion.instant, const Duration(milliseconds: 120));
      expect(AppMotion.standard, const Duration(milliseconds: 220));
      expect(AppMotion.page, const Duration(milliseconds: 300));

      var maxValue = 0.0;
      for (var i = 0; i <= 1000; i += 1) {
        final value = AppMotion.spring.transform(i / 1000);
        if (value > maxValue) maxValue = value;
      }
      expect(maxValue, greaterThan(1.0), reason: '轻微弹簧要有过冲');
      expect(maxValue, lessThanOrEqualTo(1.03), reason: '过冲必须控制在 3% 以内');
    });

    testWidgets('系统禁用动画时 AppMotion.of 返回零时长', (tester) async {
      await tester.pumpWidget(
        MediaQuery(
          data: const MediaQueryData(disableAnimations: true),
          child: Directionality(
            textDirection: TextDirection.ltr,
            child: Builder(
              builder: (context) => Text('${AppMotion.of(context, AppMotion.standard).inMilliseconds}'),
            ),
          ),
        ),
      );
      expect(find.text('0'), findsOneWidget);
    });

    testWidgets('骨架屏在禁用动画时保持静止，不启动呼吸', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: const MediaQuery(
            data: MediaQueryData(disableAnimations: true),
            child: Scaffold(body: FeedSkeleton()),
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 700));
      final opacity = tester.widget<AnimatedOpacity>(find.byType(AnimatedOpacity));
      expect(opacity.opacity, 1);
      expect(opacity.duration, Duration.zero);
    });
  });

  group('页面转场', () {
    test('全平台统一 iOS 式滑入淡入，时长 300ms', () {
      final theme = buildTheme(Brightness.light);
      for (final platform in TargetPlatform.values) {
        final builder = theme.pageTransitionsTheme.builders[platform];
        expect(builder, isA<IosSlideFadeTransitionsBuilder>(), reason: '$platform 没有配转场');
        expect(builder!.transitionDuration, AppMotion.page);
        expect(builder.reverseTransitionDuration, AppMotion.page);
      }
    });

    testWidgets('push 滑入 + 淡入，pop 对称退出', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: TextButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => Scaffold(
                        body: Center(
                          child: TextButton(
                            onPressed: () => Navigator.of(context).pop(),
                            child: const Text('第二页'),
                          ),
                        ),
                      ),
                    ),
                  ),
                  child: const Text('打开'),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('打开'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('第二页'), findsOneWidget);
      expect(find.byType(SlideTransition), findsWidgets);
      expect(find.byType(FadeTransition), findsWidgets);
      await tester.pumpAndSettle();

      await tester.tap(find.text('第二页'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('第二页'), findsOneWidget, reason: '返回动画中途页面还在');
      await tester.pumpAndSettle();
      expect(find.text('第二页'), findsNothing);
    });

    testWidgets('禁用动画时转场直接返回 child，不产生滑动', (tester) async {
      // 直接验证 builder 在禁用动画下的返回值：无 Slide/Fade 包裹。
      const builder = IosSlideFadeTransitionsBuilder();
      await tester.pumpWidget(
        MediaQuery(
          data: const MediaQueryData(disableAnimations: true),
          child: Directionality(
            textDirection: TextDirection.ltr,
            child: Builder(
              builder: (context) {
                final route = MaterialPageRoute<void>(builder: (_) => const SizedBox());
                final child = builder.buildTransitions(
                  route,
                  context,
                  const AlwaysStoppedAnimation<double>(1),
                  const AlwaysStoppedAnimation<double>(0),
                  const Text('内容'),
                );
                expect(child, isA<Text>());
                return child;
              },
            ),
          ),
        ),
      );
      expect(find.text('内容'), findsOneWidget);
    });
  });

  group('按压与触感', () {
    testWidgets('PressScale 按下缩放到 0.98，松开回弹到 1.0', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Center(
              child: PressScale(child: SizedBox(width: 100, height: 100, child: Container())),
            ),
          ),
        ),
      );
      final gesture = await tester.startGesture(tester.getCenter(find.byType(PressScale)));
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 0.98);
      await gesture.up();
      await tester.pumpAndSettle();
      expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 1.0);
    });

    testWidgets('disableAnimations 时 PressScale 不缩放', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(disableAnimations: true),
            child: Scaffold(
              body: Center(
                child: PressScale(child: SizedBox(width: 100, height: 100, child: Container())),
              ),
            ),
          ),
        ),
      );
      final gesture = await tester.startGesture(tester.getCenter(find.byType(PressScale)));
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 1.0);
      await gesture.up();
    });

    testWidgets('列表行：点击触发 selectionClick，收藏触发 lightImpact 并用 AnimatedSwitcher 切图标', (tester) async {
      final haptics = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'HapticFeedback.vibrate') haptics.add('${call.arguments}');
          return null;
        },
      );
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );

      var starred = false;
      var taps = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Scaffold(
            body: StatefulBuilder(
              builder: (context, setState) => ItemTile(
                item: _item(id: 7, starred: starred),
                read: false,
                categoryLabel: '游戏',
                onTap: () => taps += 1,
                onToggleStar: () => setState(() => starred = true),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Epic 喜加一：Alan Wake 2'));
      await tester.pumpAndSettle();
      expect(taps, 1);
      expect(haptics, contains('HapticFeedbackType.selectionClick'));

      expect(
        find.descendant(of: find.byType(ItemTile), matching: find.byType(AnimatedSwitcher)),
        findsWidgets,
      );
      await tester.tap(find.byTooltip('收藏'));
      await tester.pumpAndSettle();
      expect(starred, isTrue);
      expect(haptics, contains('HapticFeedbackType.lightImpact'));
      expect(find.byIcon(Icons.star), findsOneWidget);
    });
  });

  group('Hero 共享缩略图', () {
    testWidgets('带图列表行用 item-thumb-<id> 作为 Hero tag，无图行不参与', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTheme(Brightness.light),
          home: Scaffold(
            body: Column(
              children: [
                ItemTile(
                  item: _item(id: 7, imageUrl: 'https://radar.test/a.png'),
                  read: false,
                  categoryLabel: '游戏',
                  onTap: () {},
                ),
                ItemTile(
                  item: _item(id: 8),
                  read: false,
                  categoryLabel: '游戏',
                  onTap: () {},
                ),
              ],
            ),
          ),
        ),
      );

      final heroes = tester.widgetList<Hero>(find.byType(Hero)).toList();
      expect(heroes, hasLength(1));
      expect(heroes.single.tag, ItemThumb.heroTagFor(7));
      expect(find.byType(ItemThumb), findsNWidgets(2));
    });

    testWidgets('详情页带图时 Hero tag 与列表行一致', (tester) async {
      final api = FakeRadarApi();
      final state = await _buildState(api);
      final item = _item(id: 7, imageUrl: 'https://radar.test/a.png');
      api.details[7] = item;
      await tester.pumpWidget(
        AppScope(
          state: state,
          child: MaterialApp(
            theme: buildTheme(Brightness.light),
            home: ItemDetailPage(item: item, onChanged: (_, {removed = false, restored = false}) {}),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final heroes = tester.widgetList<Hero>(find.byType(Hero)).toList();
      expect(heroes.map((hero) => hero.tag), contains(ItemThumb.heroTagFor(7)));
    });
  });

  group('筛选面板', () {
    testWidgets('弹簧弹出，可拖拽关闭', (tester) async {
      await _pumpApp(tester, FakeRadarApi(items: [fakeItem()]));

      await tester.tap(find.byTooltip('筛选'));
      await tester.pumpAndSettle();
      expect(find.byType(FilterSheet), findsOneWidget);

      final topLeft = tester.getTopLeft(find.byType(FilterSheet));
      await tester.dragFrom(topLeft + const Offset(180, 10), const Offset(0, 400));
      await tester.pumpAndSettle();
      expect(find.byType(FilterSheet), findsNothing, reason: '下拉应能关闭筛选面板');
    });
  });

  group('推送静默增量刷新', () {
    test('新条目插到顶部且不切 loading；失败保留原列表', () async {
      final api = FakeRadarApi(items: [fakeItem(id: 1), fakeItem(id: 2)]);
      final controller = FeedController(
        api: api,
        initialQuery: const FeedQuery(preset: 'verified', limit: 20),
      );
      await controller.load();
      expect(controller.items.map((item) => item.id).toList(), [1, 2]);
      expect(controller.loading, isFalse);

      api.itemList = [fakeItem(id: 3), fakeItem(id: 1), fakeItem(id: 2)];
      await controller.refreshSilently();
      expect(controller.items.map((item) => item.id).toList(), [3, 1, 2]);
      expect(controller.total, 3);
      expect(controller.loading, isFalse, reason: '静默刷新不能切回 loading 骨架');

      api.itemsError = 'HTTP 500\n/api/items\n\nboom';
      await controller.refreshSilently();
      expect(controller.items.map((item) => item.id).toList(), [3, 1, 2], reason: '静默刷新失败保留旧列表');
      expect(controller.error, isNull, reason: '静默刷新失败不弹错误态');
      controller.dispose();
    });
  });
}
