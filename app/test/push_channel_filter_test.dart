import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/channel_taxonomy.dart';

import 'package:radar/pages/push_settings_page.dart';
import 'package:radar/push_notifications.dart';
import 'package:radar/storage.dart';

import 'support/fake_api.dart';

/// 推送设置页「接收频道」：频道过滤与首页频道口径一致，保存走 channelFilters。
Map<String, dynamic> _taxonomyJson() => {
      'categories': [
        {'key': 'game', 'label': '游戏'},
        {'key': 'software', 'label': '软件'},
        {'key': 'news', 'label': '资讯'},
        {'key': 'tech', 'label': '科技'},
        {'key': 'finance', 'label': '财经'},
      ],
      'kinds': [
        {'key': 'freebie', 'label': '白嫖福利'},
        {'key': 'news', 'label': '重要新闻'},
      ],
      'obtains': [
        {'key': 'free', 'label': '直接白嫖'},
        {'key': 'conditional', 'label': '有条件'},
      ],
      'channels': [
        {
          'key': 'verified',
          'label': '真福利',
          'categories': ['game', 'software'],
          'exclude': <String>[],
          'visible': true,
          'order': 0,
          'labelStyle': 'category',
        },
        {
          'key': 'news',
          'label': '重要新闻',
          'categories': ['news', 'tech', 'finance'],
          'exclude': <String>[],
          'visible': true,
          'order': 1,
          'labelStyle': 'news',
        },
        {
          'key': 'hidden-channel',
          'label': '隐藏频道',
          'categories': ['game'],
          'exclude': <String>[],
          'visible': false,
          'order': 2,
          'labelStyle': 'category',
        },
      ],
    };

Future<AppState> pumpPage(WidgetTester tester, FakeRadarApi api) async {
  tester.view.physicalSize = const Size(900, 3600);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);

  final state = AppState(
    prefs: LocalPrefs(MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore('session-1'),
    pushHost: NoopPushNotificationHost(),
  );
  await state.start();
  await tester.pumpWidget(
    AppScope(
      state: state,
      child: const MaterialApp(home: PushSettingsPage()),
    ),
  );
  await tester.pumpAndSettle();
  return state;
}

List<String> snackTexts(WidgetTester tester) {
  final texts = <String>[];
  for (final bar in tester.widgetList<SnackBar>(find.byType(SnackBar))) {
    final content = bar.content;
    if (content is SelectableText) {
      final data = content.data;
      if (data != null) texts.add(data);
    } else if (content is Text) {
      final data = content.data;
      if (data != null) texts.add(data);
    }
  }
  return texts;
}

void main() {
  testWidgets('按首页频道选择 → 只留重要新闻 → 只勾综合资讯，channelFilters 精确为 news/news', (tester) async {
    final api = FakeRadarApi()
      ..loggedIn = true
      ..taxonomyJsonOverride = _taxonomyJson();
    await pumpPage(tester, api);

    expect(find.text('不限频道'), findsOneWidget);
    expect(find.text('当前未单独指定频道（走默认范围）'), findsOneWidget);

    await tester.tap(find.text('按首页频道选择'));
    await tester.pumpAndSettle();
    expect(api.pushChannelFilters, [
      {'channel': 'verified', 'categories': <String>[]},
      {'channel': 'news', 'categories': <String>[]},
    ], reason: '初始化应为全部可见频道、各项全选栏目');
    expect(find.text('已选 2 个频道'), findsOneWidget);

    // 取消真福利频道，只留重要新闻
    await tester.tap(find.text('真福利'));
    await tester.pumpAndSettle();
    expect(api.pushChannelFilters, [
      {'channel': 'news', 'categories': <String>[]},
    ]);
    expect(find.text('已选 1 个频道'), findsOneWidget);

    // 重要新闻下显示与首页一致的资讯栏目名
    expect(find.text('综合资讯'), findsOneWidget);
    expect(find.text('科技前沿'), findsOneWidget);
    expect(find.text('经济/商业'), findsOneWidget);

    // 点掉科技前沿、经济/商业，只留综合资讯
    await tester.tap(find.text('科技前沿'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('经济/商业'));
    await tester.pumpAndSettle();

    expect(api.pushPatches.last, {
      'channelFilters': [
        {
          'channel': 'news',
          'categories': ['news'],
        },
      ],
    });
    expect(find.text('综合资讯'), findsOneWidget);
  });

  testWidgets('取消最后一个接收频道被拦截，不发送 channelFilters: []', (tester) async {
    final api = FakeRadarApi()
      ..loggedIn = true
      ..taxonomyJsonOverride = _taxonomyJson()
      ..pushChannelFilters = [
        {'channel': 'news', 'categories': ['news']},
      ];
    await pumpPage(tester, api);

    expect(find.text('已选 1 个频道'), findsOneWidget);
    await tester.tap(find.text('重要新闻'));
    await tester.pumpAndSettle();

    expect(api.pushPatches, isEmpty, reason: '最后一个频道不能直接取消成空数组（空 = 不限全推）');
    expect(snackTexts(tester).any((t) => t.contains('这是最后一个接收频道')), isTrue);
    expect(find.text('已选 1 个频道'), findsOneWidget);
  });

  testWidgets('恢复不限：发送 channelFilters: [] 并回到不限频道状态', (tester) async {
    final api = FakeRadarApi()
      ..loggedIn = true
      ..taxonomyJsonOverride = _taxonomyJson()
      ..pushChannelFilters = [
        {'channel': 'news', 'categories': ['news']},
      ];
    await pumpPage(tester, api);

    await tester.tap(find.text('恢复不限'));
    await tester.pumpAndSettle();

    expect(api.pushPatches.single, {'channelFilters': <Map<String, dynamic>>[]});
    expect(find.text('不限频道'), findsOneWidget);
    expect(find.text('当前未单独指定频道（走默认范围）'), findsOneWidget);
  });

  test('categoryLabelForChannel：news 频道用资讯栏目名，与首页一致', () {
    final taxonomy = ChannelTaxonomy.fromJson(_taxonomyJson());
    expect(taxonomy.categoryLabelForChannel('news', 'news'), '综合资讯');
    expect(taxonomy.categoryLabelForChannel('tech', 'news'), '科技前沿');
    expect(taxonomy.categoryLabelForChannel('finance', 'news'), '经济/商业');
    // 普通频道走 taxonomy 分类名
    expect(taxonomy.categoryLabelForChannel('game', 'verified'), '游戏');
    expect(taxonomy.categoriesForChannel('news'), ['news', 'tech', 'finance']);
  });
}
