import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/models.dart';
import 'package:radar/pages/push_settings_page.dart';
import 'package:radar/push_notifications.dart';
import 'package:radar/push_socket.dart';
import 'package:radar/storage.dart';

import 'support/fake_api.dart';

/// 推送设置页：三个控件（形态 / 分类 / 最低分）、两个按钮（试算 / 复制全站规则）、
/// 未登录禁用，以及 `notice` 帧只弹提示不跳详情。
///
/// 断言重点在**提交的 JSON 键名**：即时门槛必须叫 `instantScore`，写成 `minScore`
/// 服务端会当成未知字段静默丢掉（`minScore` 只存在于专题路由 `PushRoute`）。

class FakeSocket implements PushSocket {
  final StreamController<String> _frames = StreamController<String>.broadcast();
  final Completer<void> _closed = Completer<void>();

  @override
  Stream<String> get frames => _frames.stream;

  @override
  Future<void> get closed => _closed.future;

  @override
  void send(String data) {}

  @override
  Future<void> close() async {
    if (!_closed.isCompleted) _closed.complete();
    // 不能 await 广播控制器的 close()：widget 测试的假时钟里它等不到 done 事件，
    // 会把 AppState 的停机流程卡死（只影响这个测试替身）。
    unawaited(_frames.close());
  }

  Future<void> emit(String frame) async {
    _frames.add(frame);
    // 不要在 testWidgets 的假时钟里 await 延时：这里只把帧塞进流，
    // 由调用方 tester.pump() 推进微任务，否则会挂到 10 分钟超时。
  }
}

/// 起一个真 AppState（含 taxonomy 与登录态），把页面挂在它下面。
Future<AppState> pumpPage(
  WidgetTester tester,
  FakeRadarApi api, {
  NoopPushNotificationHost? host,
  List<FakeSocket>? sockets,
}) async {
  // 页面比手机屏更高：把测试画布放大，避免 ListView 的懒加载让下半屏（试算/复制按钮）
  // 根本没被 build 出来，断言就成了「找不到组件」而不是「逻辑不对」。
  tester.view.physicalSize = const Size(900, 2800);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);

  final state = AppState(
    prefs: LocalPrefs(MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore('session-1'),
    pushHost: host ?? NoopPushNotificationHost(),
    pushSocketFactory: ({
      required String baseUrl,
      required SessionCookieStore session,
      required void Function(PushItem item) onItem,
    }) =>
        PushSocketClient(
      baseUrl: baseUrl,
      session: session,
      onItem: onItem,
      opener: (uri, headers) async {
        final socket = FakeSocket();
        sockets?.add(socket);
        return socket;
      },
      backoff: (_) => const Duration(milliseconds: 5),
    ),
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

/// 点完开关后要等「断连接」那条真实异步链跑完：widget 测试的假时钟不会推进它，
/// 不给一次真实事件循环的话，`setPushAlertsEnabled(false)` 之后的代码根本不会执行。
Future<void> settleRealAsync(WidgetTester tester) async {
  await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
  await tester.pumpAndSettle();
}

/// SnackBar 里的原文（`showMessage` 用 [SelectableText]）。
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

/// 把假配置换成指定通道 / 开关状态（`MyPushSettings` 不可变）。
MyPushSettings withChannel(MyPushSettings settings, {required String deliverVia, required bool enabled}) =>
    MyPushSettings(
      kinds: settings.kinds,
      obtainModes: settings.obtainModes,
      categories: settings.categories,
      instantScore: settings.instantScore,
      batchScore: settings.batchScore,
      deliverVia: deliverVia,
      enabled: enabled,
    );

void main() {
  testWidgets('未登录：整页置灰、不发任何推送接口请求', (tester) async {
    final api = FakeRadarApi();
    await pumpPage(tester, api);

    expect(find.text('先登录再配置推送'), findsOneWidget);
    expect(api.pushGets, 0, reason: '未登录不该去撞 401');
    expect(api.pushPatches, isEmpty);
    expect(api.previewCalls, 0);

    final chips = tester.widgetList<FilterChip>(find.byType(FilterChip)).toList();
    expect(chips, isNotEmpty, reason: '形态与分类都要显示出来，只是不可点');
    expect(chips.every((chip) => chip.onSelected == null), isTrue);

    // 点按钮也不该发请求
    await tester.tap(find.text('全选'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('试算'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('复制全站规则'));
    await tester.pumpAndSettle();
    expect(api.pushPatches, isEmpty);
    expect(api.previewCalls, 0);
  });

  testWidgets('形态：全取消时提示「至少保留一种形态」且不提交', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    await pumpPage(tester, api);

    expect(api.pushGets, 1);
    // 假数据里只勾了「直接白嫖」，取消它就是「一种都不剩」
    await tester.tap(find.text('直接白嫖'));
    await tester.pumpAndSettle();

    expect(api.pushPatches, isEmpty, reason: '一个都不留不是合法设置，不能提交');
    expect(snackTexts(tester).any((text) => text.contains('至少保留一种形态')), isTrue);
  });

  testWidgets('形态：[] 显示成「不限（全部形态）」且不会自己写入任何取值', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.pushSettings = const MyPushSettings(
      kinds: ['freebie'],
      obtainModes: [],
      categories: [],
      instantScore: 70,
      batchScore: 60,
      deliverVia: 'app',
      enabled: false,
    );
    await pumpPage(tester, api);

    expect(find.text('不限（全部形态）'), findsOneWidget);
    expect(find.textContaining('一个都不勾 = 不限（全部形态）'), findsOneWidget);
    expect(api.pushPatches, isEmpty, reason: '空数组是「不限」，不能加载后自动写一个取值进去');
  });

  testWidgets('形态：勾上抽奖后提交的是 obtainModes（六种形态都露出）', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    await pumpPage(tester, api);

    for (final label in ['抽奖', '试用/限时', '推广/广告']) {
      expect(find.text(label), findsOneWidget, reason: '不许藏起抽奖 / 试用 / 推广');
    }

    await tester.tap(find.text('抽奖'));
    await tester.pumpAndSettle();

    expect(api.pushPatches.single.keys, contains('obtainModes'));
    expect(api.pushPatches.single['obtainModes'], ['free', 'lottery']);
  });

  testWidgets('分类：全选后计数变成「已选 N / N」，全不选等于不限', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    await pumpPage(tester, api);

    expect(find.text('已选 0 / 2（不限）'), findsOneWidget);

    await tester.tap(find.text('全选'));
    await tester.pumpAndSettle();
    expect(find.text('已选 2 / 2'), findsOneWidget);
    expect(api.pushPatches.last['categories'], ['game', 'software']);

    await tester.tap(find.text('全不选'));
    await tester.pumpAndSettle();
    expect(find.text('已选 0 / 2（不限）'), findsOneWidget);
    expect(api.pushPatches.last['categories'], isEmpty, reason: '空数组在服务端是「不限」');
  });

  testWidgets('最低分：滑块提交的键是 instantScore，不是 minScore', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    await pumpPage(tester, api);

    expect(find.text('70 分'), findsOneWidget);

    final slider = tester.widget<Slider>(find.byType(Slider));
    slider.onChanged!(85);
    await tester.pump();
    slider.onChangeEnd!(85);
    await tester.pumpAndSettle();

    expect(api.pushPatches.last.keys, contains('instantScore'));
    expect(api.pushPatches.last.keys, isNot(contains('minScore')));
    expect(api.pushPatches.last.keys, isNot(contains('batchScore')), reason: '攒批门槛由服务端按比例推导');
    expect(api.pushPatches.last['instantScore'], 85);
    expect(find.text('85 分'), findsOneWidget);
  });

  testWidgets('试算：标题把即时与攒批分开写，且随最低分变化', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    await pumpPage(tester, api);

    await tester.tap(find.text('试算'));
    await tester.pumpAndSettle();
    expect(api.previewCalls, 1);
    expect(find.text('即时 7 条 · 攒批 10 条'), findsOneWidget, reason: '两个数分开写，不合成总数');
    expect(find.text('通过筛选 10 / 扫描 10 条'), findsOneWidget);
    expect(find.textContaining('按规则命中算，不等于一定推送'), findsOneWidget);
    expect(find.textContaining('限时/兑换码类条目先经过获取方式判定，不受最低分影响'), findsOneWidget);

    final slider = tester.widget<Slider>(find.byType(Slider));
    slider.onChanged!(85);
    await tester.pump();
    slider.onChangeEnd!(85);
    await tester.pumpAndSettle();

    expect(find.text('即时 3 条 · 攒批 10 条'), findsOneWidget, reason: '改阈值后试算要跟着刷新');
    expect(api.previewCalls, 2);
  });

  testWidgets('试算：batchIntervalMin=0 时写「攒批已关闭」，不是「攒批 0」', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.previewBatchIntervalMin = 0;
    api.previewBatchTotal = 0;
    await pumpPage(tester, api);

    await tester.tap(find.text('试算'));
    await tester.pumpAndSettle();

    expect(find.text('即时 7 条 · 攒批已关闭'), findsOneWidget);
    expect(find.textContaining('攒批 0'), findsNothing, reason: '关着不等于没命中，不能写 0 条');
  });

  testWidgets('当前通道：显示服务端 channel；复制只发 copyFromGlobal', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.pushSettings = withChannel(api.pushSettings, deliverVia: 'telegram', enabled: true);
    await pumpPage(tester, api);

    expect(find.text('当前通道'), findsOneWidget);
    expect(find.text('Telegram'), findsOneWidget);

    await tester.tap(find.text('复制全站规则'));
    await tester.pumpAndSettle();

    // 复制规则与通道无关：绝不能带 deliverVia，否则就是「开着推送切通道」
    expect(api.pushPatches.last, {'copyFromGlobal': true});
    expect(find.text('88 分'), findsOneWidget, reason: '全站 instantScore');
    expect(find.text('已选 2 / 2'), findsOneWidget, reason: '全站 categories 两项');
    expect(find.text('已选 6 / 6'), findsOneWidget, reason: '全站 obtainModes 六项');
    final messages = snackTexts(tester).join('\n');
    expect(messages.contains('已复制全站规则'), isTrue);
    expect(messages.contains('这是拷贝，不是跟随'), isTrue, reason: '必须写明不是跟随');
    // 通道与开关都不该被复制改掉
    expect(api.pushSettings.deliverVia, 'telegram');
    expect(api.pushSettings.enabled, isTrue);
  });

  testWidgets('首次开启（通道已是 app）：只发 enabled + copyFromGlobal，不带 deliverVia', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    final host = NoopPushNotificationHost();
    final sockets = <FakeSocket>[];
    final state = await pumpPage(tester, api, host: host, sockets: sockets);

    await tester.tap(find.byType(Switch));
    await settleRealAsync(tester);

    final patch = api.pushPatches.single;
    expect(patch['enabled'], true);
    expect(patch['copyFromGlobal'], true, reason: '首次开启不复制反而比网页少收');
    expect(patch.containsKey('deliverVia'), isFalse, reason: '通道已经是 app，不需要也不允许换通道');
    expect(state.pushAlertsEnabled, isTrue);
    expect(host.running, isTrue);
    expect(sockets, isNotEmpty, reason: '开启后要建长连接');
  });

  testWidgets('开启（Telegram 正在推）：先确认，再走 关 → 切 → 开 三步', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.pushSettings = withChannel(api.pushSettings, deliverVia: 'telegram', enabled: true);
    final host = NoopPushNotificationHost();
    final state = await pumpPage(tester, api, host: host);

    await tester.tap(find.byType(Switch));
    await settleRealAsync(tester);

    expect(find.textContaining('从 Telegram 切到 App'), findsOneWidget, reason: '换通道会停掉原通道，必须先确认');
    await tester.tap(find.text('继续'));
    await tester.pumpAndSettle();

    expect(api.pushPatches, hasLength(3));
    expect(api.pushPatches[0], {'enabled': false}, reason: '第一步必须先关推送');
    expect(api.pushPatches[1], {'deliverVia': 'app'}, reason: '第二步才切通道');
    expect(api.pushPatches[2], {'enabled': true, 'copyFromGlobal': true}, reason: '第三步再开启');
    expect(api.pushSettings.deliverVia, 'app');
    expect(api.pushSettings.enabled, isTrue);
    expect(state.pushAlertsEnabled, isTrue);
    expect(host.running, isTrue);
    expect(snackTexts(tester).any((text) => text.contains('已开启提醒')), isTrue);
  });

  testWidgets('开启（Telegram 正在推）点了取消：开关回弹、一个请求都不发', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.pushSettings = withChannel(api.pushSettings, deliverVia: 'telegram', enabled: true);
    final host = NoopPushNotificationHost();
    final state = await pumpPage(tester, api, host: host);

    await tester.tap(find.byType(Switch));
    await settleRealAsync(tester);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();

    expect(api.pushPatches, isEmpty);
    expect(api.pushSettings.deliverVia, 'telegram');
    expect(state.pushAlertsEnabled, isFalse);
    expect(host.running, isFalse);
  });

  testWidgets('开启（Telegram 没开）：不打扰确认，直接 切 → 开 两步', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.pushSettings = withChannel(api.pushSettings, deliverVia: 'telegram', enabled: false);
    await pumpPage(tester, api);

    await tester.tap(find.byType(Switch));
    await settleRealAsync(tester);

    expect(find.textContaining('从 Telegram 切到 App'), findsNothing);
    expect(api.pushPatches, hasLength(2));
    expect(api.pushPatches[0], {'deliverVia': 'app'});
    expect(api.pushPatches[1], {'enabled': true, 'copyFromGlobal': true});
  });

  testWidgets('关闭（非 app 通道）：只停本机，不写服务端配置', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    api.pushSettings = withChannel(api.pushSettings, deliverVia: 'telegram', enabled: true);
    final state = await pumpPage(tester, api);
    await state.setPushAlertsEnabled(true);
    await tester.pumpAndSettle();

    await tester.tap(find.byType(Switch));
    await settleRealAsync(tester);
    expect(state.pushAlertsEnabled, isFalse);
    expect(api.pushPatches, isEmpty, reason: '关提醒不改别人通道上的配置');
  });

  testWidgets('关闭（app 通道）：只写 enabled:false', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    final state = await pumpPage(tester, api);
    await state.setPushAlertsEnabled(true);
    await tester.pumpAndSettle();

    await tester.tap(find.byType(Switch));
    await settleRealAsync(tester);
    expect(state.pushAlertsEnabled, isFalse);
    expect(api.pushPatches.single, {'enabled': false});
  });

  testWidgets('notice 帧：只弹一条提示，不当成条目、不触发打开详情', (tester) async {
    final api = FakeRadarApi()..loggedIn = true;
    final host = NoopPushNotificationHost();
    final sockets = <FakeSocket>[];
    final state = await pumpPage(tester, api, host: host, sockets: sockets);

    final opened = <int>[];
    state.pushOpenItems.listen(opened.add);

    await state.setPushAlertsEnabled(true);
    await tester.pumpAndSettle();
    expect(sockets, hasLength(1));

    // 就算 notice 里塞了一个合法 item，也只能弹提示、不能触发条目回调
    await sockets.single.emit(
      '{"type":"notice","text":"资源雷达测试消息","item":{"id":42,"title":"不该被当成条目"}}',
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(snackTexts(tester).any((text) => text.contains('资源雷达测试消息')), isTrue);
    expect(opened, isEmpty, reason: 'notice 没有 id，不能触发打开条目');
    expect(host.notifications, isEmpty, reason: 'notice 不该变成系统通知');
  });
}
