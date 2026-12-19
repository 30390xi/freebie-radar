import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/feedback.dart';
import 'package:radar/models.dart';
import 'package:radar/pages/item_detail_page.dart';
import 'package:radar/storage.dart';

import 'support/fake_api.dart';

Future<AppState> buildState(FakeRadarApi api) async {
  final state = AppState(
    prefs: LocalPrefs(MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore(),
  );
  await state.start();
  return state;
}

Future<void> pumpDetail(
  WidgetTester tester, {
  required AppState state,
  required RadarItem item,
  ItemChanged? onChanged,
  Future<bool> Function(String url)? onOpenUrl,
  Future<bool> Function(String title, String url)? onShare,
}) async {
  await tester.pumpWidget(
    AppScope(
      state: state,
      child: MaterialApp(
        home: ItemDetailPage(
          item: item,
          onChanged: onChanged ?? (_, {removed = false, restored = false}) {},
          onOpenUrl: onOpenUrl,
          onShare: onShare,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('详情渲染标题、来源、分类中文名、标签、摘要与原文链接', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    api.details[1] = fakeItem(content: '完整正文快照，比摘要长得多。');
    final state = await buildState(api);

    await pumpDetail(tester, state: state, item: fakeItem());

    expect(find.text('Epic 喜加一：Alan Wake 2'), findsOneWidget);
    expect(find.text('epic-free'), findsOneWidget);
    expect(find.textContaining('游戏'), findsOneWidget);
    expect(find.text('#epic'), findsOneWidget);
    expect(find.textContaining('限时免费领取'), findsOneWidget);
    // 详情接口拿回来的正文快照也要显示出来。
    expect(find.textContaining('完整正文快照'), findsOneWidget);
    expect(find.textContaining('store.epicgames.com'), findsOneWidget);
  });

  testWidgets('正文里的 script 与 javascript 链接不会被渲染出来', (tester) async {
    final api = FakeRadarApi();
    final item = fakeItem();
    api.details[1] = fakeItem(
      summary:
          '<p>正常摘要</p><script>alert("xss")</script>'
          '''<p><a href='javascript:;' onclick="steal()">点我</a></p>''',
    );
    final state = await buildState(api);

    await pumpDetail(tester, state: state, item: item);

    expect(find.textContaining('正常摘要'), findsOneWidget);
    expect(find.textContaining('alert("xss")'), findsNothing);
    expect(find.textContaining('steal()'), findsNothing);
  });

  testWidgets('游客点收藏：提示登录，不发写请求', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await buildState(api);

    await pumpDetail(tester, state: state, item: fakeItem());
    await tester.tap(find.text('收藏'));
    await tester.pumpAndSettle();

    expect(find.textContaining('收藏需要登录'), findsOneWidget);
    expect(api.patches, isEmpty);
  });

  testWidgets('登录后收藏：调用 PATCH 并把新状态回写给列表', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    api.loggedIn = true;
    final state = await buildState(api);
    RadarItem? updated;

    await pumpDetail(
      tester,
      state: state,
      item: fakeItem(),
      onChanged: (item, {removed = false, restored = false}) => updated = item,
    );
    await tester.tap(find.text('收藏'));
    await tester.pumpAndSettle();

    expect(api.patches.single.starred, isTrue);
    expect(updated?.starred, isTrue);
    expect(find.text('取消收藏'), findsOneWidget);
  });

  testWidgets('已读/未读切换对游客也生效（本地）', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await buildState(api);

    await pumpDetail(tester, state: state, item: fakeItem());
    expect(find.text('标记已读'), findsOneWidget);
    await tester.tap(find.text('标记已读'));
    await tester.pumpAndSettle();

    expect(find.text('已读'), findsOneWidget);
    expect(state.isRead(fakeItem()), isTrue);
    expect(api.patches, isEmpty);
  });

  testWidgets('关闭条目：需要登录；登录后关闭会通知列表移除并退出详情', (tester) async {
    final api = FakeRadarApi();
    api.loggedIn = true;
    final state = await buildState(api);
    var removedId = 0;

    await pumpDetail(
      tester,
      state: state,
      item: fakeItem(),
      onChanged: (item, {removed = false, restored = false}) {
        if (removed) removedId = item.id;
      },
    );
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();

    expect(api.patches.single.hidden, isTrue);
    expect(removedId, 1);
    expect(find.byType(ItemDetailPage), findsNothing);
  });

  testWidgets('打开原文：交给外部打开器，并把条目标记已读', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await buildState(api);
    final opened = <String>[];

    await pumpDetail(
      tester,
      state: state,
      item: fakeItem(),
      onOpenUrl: (url) async {
        opened.add(url);
        return true;
      },
    );
    await tester.tap(find.widgetWithText(FilledButton, '打开原文'));
    await tester.pumpAndSettle();

    expect(opened.single, 'https://store.epicgames.com/p/alan-wake-2');
    expect(state.isRead(fakeItem()), isTrue);
    expect(find.text('已读'), findsOneWidget);
  });

  testWidgets('没有外部应用能打开时把失败说出来，不静默', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await buildState(api);

    await pumpDetail(tester, state: state, item: fakeItem(), onOpenUrl: (_) async => false);
    await tester.tap(find.widgetWithText(FilledButton, '打开原文'));
    await tester.pumpAndSettle();

    expect(find.textContaining('没有应用能打开这个链接'), findsOneWidget);
  });

  testWidgets('详情接口失败时保留列表里的信息并把错误原文显示出来', (tester) async {
    final api = FakeRadarApi();
    final state = await buildState(api);

    await pumpDetail(tester, state: state, item: fakeItem());

    // FakeRadarApi.item() 对不存在的 id 抛 404，原文要能看到，标题仍然在。
    expect(find.textContaining('HTTP 404'), findsOneWidget);
    expect(find.text('Epic 喜加一：Alan Wake 2'), findsOneWidget);
  });

  testWidgets('关闭后可撤销：SnackBar 点「撤销」恢复条目并回调 restored', (tester) async {
    final api = FakeRadarApi();
    api.loggedIn = true;
    final state = await buildState(api);
    var restoredId = 0;

    // 详情页压在列表页上：pop 之后才有 Scaffold 承载 SnackBar。
    await tester.pumpWidget(
      AppScope(
        state: state,
        child: MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => ItemDetailPage(
                      item: fakeItem(),
                      onChanged: (item, {removed = false, restored = false}) {
                        if (restored) restoredId = item.id;
                      },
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
    await tester.pumpAndSettle();
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();

    expect(find.text('已关闭这条'), findsOneWidget);
    await tester.tap(find.text('撤销'));
    await tester.pumpAndSettle();

    expect(api.patches.map((p) => p.hidden), [true, false]);
    expect(restoredId, 1);
  });

  testWidgets('分享按钮：带标题和原文链接调起分享，窄屏下不溢出', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await buildState(api);
    final shared = <({String title, String url})>[];

    await pumpDetail(
      tester,
      state: state,
      item: fakeItem(),
      onShare: (title, url) async {
        shared.add((title: title, url: url));
        return true;
      },
    );

    await tester.tap(find.text('分享'));
    await tester.pumpAndSettle();

    expect(shared, [(title: 'Epic 喜加一：Alan Wake 2', url: 'https://store.epicgames.com/p/alan-wake-2')]);
  });

  testWidgets('没有原文链接时点分享：提示「这条没有原文链接」且不调用分享', (tester) async {
    const noUrlItem = RadarItem(
      id: 1,
      title: '无链接条目',
      sourceId: 'epic-free',
      summary: '只有正文快照。',
    );
    final api = FakeRadarApi(items: [noUrlItem]);
    final state = await buildState(api);
    var shareCalls = 0;

    await pumpDetail(
      tester,
      state: state,
      item: noUrlItem,
      onShare: (_, _) async {
        shareCalls += 1;
        return true;
      },
    );

    await tester.tap(find.text('分享'));
    await tester.pumpAndSettle();

    expect(shareCalls, 0);
    expect(find.textContaining('这条没有原文链接'), findsOneWidget);
  });

  testWidgets('分享失败时不静默，展示提示', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await buildState(api);

    await pumpDetail(
      tester,
      state: state,
      item: fakeItem(),
      onShare: (_, _) async => false,
    );

    await tester.tap(find.text('分享'));
    await tester.pumpAndSettle();

    expect(find.textContaining('没有应用能分享这个链接'), findsOneWidget);
  });

  test('shareItem 通过 MethodChannel 传 title 与 url', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel('top.zichuanlan.radar/share');
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      channel,
      (call) async {
        calls.add(call);
        return true;
      },
    );
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null),
    );

    final ok = await shareItem('  Epic 喜加一  ', ' https://store.epicgames.com/p/alan-wake-2 ');

    expect(ok, isTrue);
    expect(calls, hasLength(1));
    expect(calls.single.method, 'share');
    expect(calls.single.arguments, {
      'title': 'Epic 喜加一',
      'url': 'https://store.epicgames.com/p/alan-wake-2',
    });
  });

  // 360 宽、放大字号下动作栏不能纵向溢出：4 字标签（取消收藏/标记已读）曾把
  // 固定 48 高的 Column 顶出；「打开原文」在 1.3× 起被硬裁。1.2 / 1.3 / 1.5 各验一次。
  for (final scale in const [1.2, 1.3, 1.5]) {
    testWidgets('360 宽、$scale× 字号下动作栏不溢出且按钮宽 56', (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

      final api = FakeRadarApi(items: [fakeItem(starred: true, read: true)]);
      final state = await buildState(api);
      await pumpDetail(tester, state: state, item: fakeItem(starred: true, read: true));

      expect(tester.takeException(), isNull, reason: '放大字号下动作栏不应溢出');
      expect(find.text('取消收藏'), findsOneWidget);
      expect(find.text('标记已读'), findsOneWidget);
      final boxes = tester
          .widgetList<SizedBox>(find.ancestor(of: find.text('取消收藏'), matching: find.byType(SizedBox)))
          .where((box) => box.width == 56);
      expect(boxes, isNotEmpty, reason: '动作按钮宽度要保持基线 56');

      // 小动作标签单行省略，不折两行顶高按钮。
      final starLabel = tester.widget<Text>(find.text('取消收藏'));
      expect(starLabel.maxLines, 1);
      expect(starLabel.overflow, TextOverflow.ellipsis);

      // 「打开原文」大字号下不能被硬裁：走 FittedBox 缩放 + ellipsis 兜底；
      // 断言按钮高度不超过 48（原 getSize(openLabel).width > 0 在 FittedBox 内恒真）。
      final openLabel = find.text('打开原文');
      expect(tester.widget<Text>(openLabel).overflow, TextOverflow.ellipsis);
      final openButton = find.widgetWithText(FilledButton, '打开原文');
      expect(tester.getSize(openButton).height, lessThanOrEqualTo(48.001), reason: '「打开原文」按钮不能超过 48 高');
    });
  }
}
