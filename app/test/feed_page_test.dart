import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/feed_query.dart';
import 'package:radar/main.dart';
import 'package:radar/push_notifications.dart';
import 'package:radar/storage.dart';
import 'package:radar/widgets/item_tile.dart';

import 'support/fake_api.dart';

/// 把整棵树跑起来（含启动流程），返回建好的 AppState。
Future<AppState> pumpApp(
  WidgetTester tester,
  FakeRadarApi api, {
  MemoryKeyValueStore? store,
  PushNotificationHost? pushHost,
}) async {
  final state = AppState(
    prefs: LocalPrefs(store ?? MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore(),
    pushHost: pushHost,
  );
  await tester.pumpWidget(RadarApp(state: state));
  await tester.pumpAndSettle();
  return state;
}

void main() {
  testWidgets('列表渲染标题与「来源 · 分类中文名」', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: 'Epic 喜加一：Alan Wake 2')]);
    await pumpApp(tester, api);

    expect(find.text('Epic 喜加一：Alan Wake 2'), findsOneWidget);
    // 分类 key 是 game，界面上必须显示 taxonomy 给的中文名。
    expect(find.textContaining('游戏'), findsOneWidget);
    expect(find.textContaining('epic-free'), findsWidgets);
    expect(api.itemQueries.single.preset, 'verified');
    expect(api.itemQueries.single.limit, 20);
  });

  testWidgets('接口失败时把原文显示出来，不当成空列表', (tester) async {
    final api = FakeRadarApi()
      ..itemsError = 'HTTP 500 Internal Server Error\nhttp://radar.test/api/items?limit=20\n\nboom';
    await pumpApp(tester, api);

    expect(find.text('加载失败'), findsOneWidget);
    expect(find.textContaining('HTTP 500'), findsOneWidget);
    expect(find.text('没有匹配的条目'), findsNothing);
    expect(find.textContaining('boom'), findsOneWidget);
  });

  testWidgets('搜索：输入停 350ms 后才发请求，参数里带 search', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    await pumpApp(tester, api);

    // 搜索框常驻在列表上方，不需要先展开。
    expect(find.byType(TextField), findsOneWidget);
    await tester.enterText(find.byType(TextField), '喜加一');

    // 还没到防抖时间：不应该多发请求。
    await tester.pump(const Duration(milliseconds: 200));
    expect(api.itemQueries.where((query) => query.search.isNotEmpty), isEmpty);

    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    expect(api.itemQueries.last.search, '喜加一');
    expect(api.itemQueries.last.offset, 0);
  });

  testWidgets('频道切换：点 tab 后按该 preset 重取列表', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    await pumpApp(tester, api);

    await tester.tap(find.text('重要新闻'));
    await tester.pumpAndSettle();

    expect(api.itemQueries.last.preset, 'news');
    // 上次停留的频道会被记住，下次启动直接落在这里。
    final state = AppScope.read(tester.element(find.byType(Scaffold).first));
    expect(state.lastPreset, 'news');
  });

  testWidgets('筛选：选时间窗与分类后参数拼进请求', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    await pumpApp(tester, api);

    await tester.tap(find.byTooltip('筛选'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ChoiceChip, '近 3 天'));
    await tester.tap(find.widgetWithText(FilterChip, '游戏'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '应用筛选'));
    await tester.pumpAndSettle();

    final last = api.itemQueries.last;
    expect(last.range, FeedRange.day3);
    expect(last.categories, ['game']);
    expect(last.toParams()['maxAgeDays'], '3');
  });

  testWidgets('游客点收藏只提示登录，不发写请求', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    await pumpApp(tester, api);

    await tester.tap(find.byTooltip('收藏').first);
    await tester.pumpAndSettle();

    expect(find.textContaining('收藏需要登录'), findsOneWidget);
    expect(api.patches, isEmpty);
  });

  testWidgets('游客已读只落本地，不调用服务端', (tester) async {
    final store = MemoryKeyValueStore();
    final api = FakeRadarApi(items: [fakeItem()]);
    final state = await pumpApp(tester, api, store: store);

    await state.setRead(api.itemList.single, true);
    await tester.pumpAndSettle();

    expect(state.isRead(api.itemList.single), isTrue);
    expect(api.patches, isEmpty);
    // 落盘了：换一个 AppState（模拟重启）也还认得。
    expect(await LocalPrefs(store).readGuestReadIds(state.siteKey), {1});
  });

  testWidgets('登录后出现「我的收藏 / 已关闭」固定视图，并能收藏', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    await pumpApp(tester, api);

    await tester.tap(find.text('我的'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '登录'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).at(0), 'lan');
    await tester.enterText(find.byType(TextField).at(1), 'secret');
    await tester.tap(find.widgetWithText(FilledButton, '登录'));
    await tester.pumpAndSettle();

    expect(api.loginCalls.single.username, 'lan');
    // 切回「雷达」Tab 验证登录后固定视图出现并可收藏
    await tester.tap(find.text('雷达'));
    await tester.pumpAndSettle();
    expect(find.text('我的收藏'), findsOneWidget);
    expect(find.text('已关闭'), findsOneWidget);

    await tester.tap(find.byTooltip('收藏').first);
    await tester.pumpAndSettle();
    expect(api.patches.single.starred, isTrue);
  });

  testWidgets('登录失败显示服务端原文，不留在空白页', (tester) async {
    final api = FakeRadarApi(items: [fakeItem()]);
    await pumpApp(tester, api);

    await tester.tap(find.text('我的'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '登录'));
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField).at(0), 'lan');
    await tester.enterText(find.byType(TextField).at(1), 'wrong');
    await tester.tap(find.widgetWithText(FilledButton, '登录'));
    await tester.pumpAndSettle();

    expect(find.textContaining('用户名或密码错误'), findsOneWidget);
    expect(find.text('登录'), findsWidgets);
  });

  testWidgets('空列表给的是空态而不是错误', (tester) async {
    final api = FakeRadarApi(items: const []);
    await pumpApp(tester, api);

    expect(find.text('没有匹配的条目'), findsOneWidget);
    expect(find.text('加载失败'), findsNothing);
  });

  testWidgets('初始化失败（站点信息取不到）时显示原文与重试', (tester) async {
    final api = FakeRadarApi()..bootstrapError = '连不上 http://radar.test/api/site/bootstrap\nConnection refused';
    await pumpApp(tester, api);

    expect(find.text('初始化失败'), findsOneWidget);
    expect(find.textContaining('Connection refused'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, '重试'), findsOneWidget);
  });
  testWidgets('详情页关闭后撤销：条目回到列表原来的位置', (tester) async {
    final api = FakeRadarApi(
      items: [
        fakeItem(id: 1, title: '第一条'),
        fakeItem(id: 2, title: '第二条'),
        fakeItem(id: 3, title: '第三条'),
      ],
    )..loggedIn = true;
    await pumpApp(tester, api);

    await tester.tap(find.text('第二条'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(find.text('已关闭这条'), findsOneWidget);
    expect(find.byType(ItemTile), findsNWidgets(2));

    await tester.tap(find.text('撤销'));
    await tester.pumpAndSettle();

    final ids = tester.widgetList<ItemTile>(find.byType(ItemTile)).map((tile) => tile.item.id).toList();
    expect(ids, [1, 2, 3], reason: '撤销要插回原位置，不是插到顶部');
  });

  testWidgets('通知快捷动作成功后列表同步刷新：收藏更新星标，关闭移出列表', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条'), fakeItem(id: 2, title: '第二条')])
      ..loggedIn = true;
    final host = NoopPushNotificationHost();
    await pumpApp(tester, api, pushHost: host);
    expect(find.byType(ItemTile), findsNWidgets(2));

    host.triggerNotificationAction(1, 'star');
    await tester.pumpAndSettle();
    final starred = tester.widgetList<ItemTile>(find.byType(ItemTile)).firstWhere((tile) => tile.item.id == 1);
    expect(starred.item.starred, isTrue, reason: '通知栏收藏后列表里的那条要立刻显示已收藏');

    host.triggerNotificationAction(2, 'hide');
    await tester.pumpAndSettle();
    expect(find.byType(ItemTile), findsOneWidget, reason: '通知栏关闭后那条要从列表移除');
    expect(find.text('第二条'), findsNothing);
  });

  testWidgets('冷启动排队的通知快捷动作在列表加载后生效', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条'), fakeItem(id: 2, title: '第二条')])
      ..loggedIn = true;
    final host = NoopPushNotificationHost()
      ..pendingActions.add(const PendingNotificationAction(itemId: 2, action: 'hide'));
    await pumpApp(tester, api, pushHost: host);

    expect(find.byType(ItemTile), findsOneWidget, reason: '动作早于订阅也要排队等列表加载后重放');
    expect(find.text('第二条'), findsNothing);
  });
  testWidgets('首次加载失败：排队动作不重放，重试成功后再重放', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条')])
      ..loggedIn = true
      ..itemsError = 'HTTP 500\n/api/items\n\nboom';
    final host = NoopPushNotificationHost()
      ..pendingActions.add(const PendingNotificationAction(itemId: 1, action: 'star'));
    await pumpApp(tester, api, pushHost: host);

    expect(find.text('加载失败'), findsOneWidget);
    expect(find.byType(ItemTile), findsNothing, reason: '失败时不能把动作重放到空列表上');

    api.itemsError = null;
    await tester.tap(find.widgetWithText(FilledButton, '重试'));
    await tester.pumpAndSettle();

    expect(find.byType(ItemTile), findsOneWidget);
    final tile = tester.widget<ItemTile>(find.byType(ItemTile));
    expect(tile.item.starred, isTrue, reason: '重试成功后要重放排队的收藏动作');
  });

  testWidgets('首次加载被切频道取代：旧响应不重放，动作落在最终胜出的列表上', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条')])..loggedIn = true;
    final gate1 = Completer<void>();
    final gate2 = Completer<void>();
    api.itemGates.addAll([gate1, gate2]);
    final host = NoopPushNotificationHost();
    await pumpApp(tester, api, pushHost: host);
    // 首次加载还挂着：此时来的动作要排队。
    host.triggerNotificationAction(1, 'star');
    await tester.pump();

    // 切频道：旧请求被取代，第二次加载胜出。
    await tester.tap(find.text('重要新闻'));
    await tester.pump();
    gate2.complete();
    await tester.pumpAndSettle();

    final tile = tester.widget<ItemTile>(find.byType(ItemTile));
    expect(tile.item.starred, isTrue, reason: '动作要重放到胜出的列表');

    // 旧响应迟到也不能把列表改回去。
    gate1.complete();
    await tester.pumpAndSettle();
    expect(find.byType(ItemTile), findsOneWidget);
  });

  testWidgets('切频道后撤销关闭：不把条目插进切换后的频道', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条')])..loggedIn = true;
    await pumpApp(tester, api);

    await tester.tap(find.text('第一条'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(find.byType(ItemTile), findsNothing);
    expect(find.text('已关闭这条'), findsOneWidget);

    // 5s 内切频道再点撤销：不能插进切换后的频道（该频道返回空列表）。
    api.itemList = const [];
    await tester.tap(find.text('重要新闻'));
    await tester.pumpAndSettle();
    expect(find.byType(ItemTile), findsNothing);
    await tester.tap(find.text('撤销'));
    await tester.pumpAndSettle();

    expect(api.patches.map((p) => p.hidden).toList(), [true, false]);
    expect(find.byType(ItemTile), findsNothing, reason: '撤销只恢复状态，不插进切换后的频道');
  });

  testWidgets('「已关闭」视图里再关闭并撤销：不把 active 条目插回已关闭列表', (tester) async {
    final store = MemoryKeyValueStore();
    await LocalPrefs(store).writeLastPreset('hidden');
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条')])..loggedIn = true;
    await pumpApp(tester, api, store: store);

    expect(find.byType(ItemTile), findsOneWidget);
    await tester.tap(find.text('第一条'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(find.byType(ItemTile), findsNothing);

    await tester.tap(find.text('撤销'));
    await tester.pumpAndSettle();

    expect(api.patches.map((p) => p.hidden).toList(), [true, false]);
    expect(find.byType(ItemTile), findsNothing, reason: '已关闭视图里撤销不能把 active 条目插回来');
  });

  testWidgets('撤销关闭失败：提示服务端原文，不插回列表', (tester) async {
    final api = FakeRadarApi(items: [fakeItem(id: 1, title: '第一条')])..loggedIn = true;
    await pumpApp(tester, api);

    await tester.tap(find.text('第一条'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    api.patchError = 'HTTP 500\n/api/me/items/1\n\n撤销失败';
    await tester.tap(find.text('撤销'));
    await tester.pumpAndSettle();

    expect(find.textContaining('撤销失败'), findsOneWidget);
    expect(find.byType(ItemTile), findsNothing);
  });
}
