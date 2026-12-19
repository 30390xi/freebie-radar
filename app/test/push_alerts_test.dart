import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/push_notifications.dart';
import 'package:radar/push_socket.dart';
import 'package:radar/storage.dart';

import 'support/fake_api.dart';

/// 「新条目提醒」的 App 侧闭环：登录 + 开关 → 后台服务与长连接起停；
/// 收到 item 帧 → 通知带对 id；点通知 → 条目 id；常驻通知「关闭提醒」→ 开关关掉。
///
/// 假连接只实现 [PushSocket] 的收发，服务端一侧由 `tests/push-ws.test.ts` 覆盖。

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
    if (!_frames.isClosed) await _frames.close();
  }

  Future<void> emit(String frame) async {
    _frames.add(frame);
    await Future<void>.delayed(Duration.zero);
  }
}

Future<void> waitUntil(bool Function() predicate, {Duration timeout = const Duration(seconds: 2)}) async {
  final started = DateTime.now();
  while (!predicate()) {
    if (DateTime.now().difference(started) > timeout) {
      throw StateError('等待条件超时（${timeout.inMilliseconds}ms）');
    }
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
}

void main() {
  test('登录后开提醒：起服务 + 连上；收到 item 发通知且带对 id；点通知回传 id', () async {
    final api = FakeRadarApi();
    final host = NoopPushNotificationHost();
    final sockets = <FakeSocket>[];
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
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
          sockets.add(socket);
          return socket;
        },
        backoff: (_) => const Duration(milliseconds: 5),
      ),
    );
    final openedItems = <int>[];
    state.pushOpenItems.listen(openedItems.add);
    await state.start();

    await state.login('lan', 'secret');
    await state.setPushAlertsEnabled(true);
    await waitUntil(() => sockets.isNotEmpty);

    expect(host.running, isTrue, reason: '开关打开且已登录时要起前台服务');
    expect(state.pushAlertsEnabled, isTrue);

    await sockets.single.emit('{"type":"hello","userId":1}');
    await sockets.single.emit(
      '{"type":"item","item":{"id":42,"title":"免费领取","category":"software","obtain":"free","score":88}}',
    );
    await waitUntil(() => host.notifications.isNotEmpty);

    expect(host.notifications, hasLength(1));
    expect(host.notifications.single.itemId, 42);
    expect(host.notifications.single.title, '免费领取');
    expect(host.notifications.single.body, contains('software'));

    host.openItem(42);
    await waitUntil(() => openedItems.isNotEmpty);
    expect(openedItems, [42]);

    // 常驻通知上的「关闭提醒」→ 开关关掉、连接与服务一起停
    host.disableByUser();
    await waitUntil(() => !state.pushAlertsEnabled);
    await waitUntil(() => !host.running);
  });

  test('退出登录停服务与长连接；未登录时开开关不会连', () async {
    final api = FakeRadarApi();
    final host = NoopPushNotificationHost();
    final sockets = <FakeSocket>[];
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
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
          sockets.add(socket);
          return socket;
        },
        backoff: (_) => const Duration(milliseconds: 5),
      ),
    );
    await state.start();

    // 未登录：开关能存，但不该建连
    await state.setPushAlertsEnabled(true);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(sockets, isEmpty);
    expect(host.running, isFalse);

    await state.login('lan', 'secret');
    await waitUntil(() => sockets.isNotEmpty);
    expect(host.running, isTrue);

    await state.logout();
    await waitUntil(() => !host.running);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(state.isLoggedIn, isFalse);
  });

  test('断网退出：logout 抛错也要停掉服务与长连接、状态回到游客', () async {
    final api = FakeRadarApi();
    final host = NoopPushNotificationHost();
    final sockets = <FakeSocket>[];
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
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
          sockets.add(socket);
          return socket;
        },
        backoff: (_) => const Duration(milliseconds: 5),
      ),
    );
    await state.start();
    await state.login('lan', 'secret');
    await state.setPushAlertsEnabled(true);
    await waitUntil(() => sockets.isNotEmpty && host.running);

    // HttpRadarApi.logout 在 finally 清掉本地 Cookie 后仍会把网络异常抛出来
    api.logoutError = '网络不可用';
    await expectLater(state.logout(), throwsA(isA<ApiFailure>()));

    await waitUntil(() => !host.running);
    await sockets.single.closed.timeout(const Duration(seconds: 2));
    expect(state.isLoggedIn, isFalse, reason: '本地会话已清，UI 必须回到游客');
  });

  test('通知权限被拒：开关保持关闭，不连长连接', () async {
    final api = FakeRadarApi();
    final host = NoopPushNotificationHost()..startResult = false;
    final sockets = <FakeSocket>[];
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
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
          sockets.add(socket);
          return socket;
        },
        backoff: (_) => const Duration(milliseconds: 5),
      ),
    );
    await state.start();
    await state.login('lan', 'secret');

    await state.setPushAlertsEnabled(true);

    expect(state.pushAlertsEnabled, isFalse, reason: '权限被拒不能显示为已开启');
    expect(host.running, isFalse);
    expect(sockets, isEmpty);
    expect(await state.prefs.readPushAlertsEnabled(), isFalse);
  });

  test('登出后刷新身份抛非 ApiFailure：推送仍被停、状态仍刷新', () async {
    final api = FakeRadarApi();
    final host = NoopPushNotificationHost();
    final sockets = <FakeSocket>[];
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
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
          sockets.add(socket);
          return socket;
        },
        backoff: (_) => const Duration(milliseconds: 5),
      ),
    );
    await state.start();
    await state.login('lan', 'secret');
    await state.setPushAlertsEnabled(true);
    await waitUntil(() => sockets.isNotEmpty && host.running);

    // 模拟 `_json` 抛 HttpException / SocketException（不是 ApiFailure）：
    // 旧实现在 finally 第一句 await _loadBootstrap() 就把后面的推送清理跳过了。
    api.bootstrapThrow = Exception('SocketException: connection closed');
    var notified = 0;
    state.addListener(() => notified += 1);

    await state.logout();

    expect(host.running, isFalse, reason: '推送服务必须停掉');
    await sockets.single.closed.timeout(const Duration(seconds: 2));
    expect(state.isLoggedIn, isFalse, reason: '刷新失败也要按游客处理');
    expect(notified, greaterThan(0), reason: '刷新失败也要通知界面');
  });

  test('冷启动前连点两条通知：启动后按顺序都打开，第二条不丢', () async {
    final host = NoopPushNotificationHost()..pendingItemIds.addAll([11, 12]);
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => FakeRadarApi(),
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );
    final opened = <int>[];
    state.pushOpenItems.listen(opened.add);

    await state.start();

    await waitUntil(() => opened.length == 2);
    expect(opened, [11, 12], reason: '按点击顺序逐个打开');
    expect(await host.takePendingItemId(), isNull, reason: '队列取空后保持返回 null');
  });

  test('标记已读后清掉本机通知：登录走服务端，游客落本地也取消', () async {
    final api = FakeRadarApi()..loggedIn = true;
    final host = NoopPushNotificationHost();
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );
    await state.start();

    await state.setRead(fakeItem(id: 42), true);
    expect(host.cancelledIds, [42], reason: '登录用户已读要收掉通知');

    // 取消未读不该动通知
    await state.setRead(fakeItem(id: 42), false);
    expect(host.cancelledIds, [42]);

    final guest = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => FakeRadarApi(),
      sessionFactory: (_) => MemorySessionCookieStore(),
      pushHost: host,
    );
    await guest.start();
    await guest.setRead(fakeItem(id: 43), true);
    expect(host.cancelledIds, [42, 43], reason: '游客只落本地，也要取消本机通知');
  });

  test('通知快捷动作「收藏 / 关闭」：调接口处理并清掉通知，不打开详情', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 42), fakeItem(id: 43)])..loggedIn = true;
    // 动作在 start() 之前就排在原生队列里：drain 早于 pushItemStateChanges 订阅，
    // 事件必须进 _queuedPushItemActions 等 UI 订阅后取空，不能丢。
    final host = NoopPushNotificationHost()
      ..pendingActions.addAll(const [
        PendingNotificationAction(itemId: 42, action: 'star'),
        PendingNotificationAction(itemId: 43, action: 'hide'),
      ]);
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );
    final opened = <int>[];
    state.pushOpenItems.listen(opened.add);
    await state.start();
    await waitUntil(() => host.cancelledIds.length == 2);

    final changes = <PushItemStateChanged>[];
    state.pushItemStateChanges.listen(changes.add);
    final queued = state.takeQueuedPushItemActions();
    expect(
      queued.map((c) => (c.itemId, c.action)).toList(),
      [(42, 'star'), (43, 'hide')],
      reason: '订阅前完成的动作要排队等 UI 取空',
    );
    expect(api.patches, [
      (id: 42, starred: true, read: null, hidden: null),
      (id: 43, starred: null, read: null, hidden: true),
    ]);
    expect(host.cancelledIds, [42, 43]);
    expect(opened, isEmpty);
    expect(changes, isEmpty, reason: '订阅后已无事件，不应重复回放');
  });

  test('通知快捷动作在未登录或条目不存在时静默降级：不写接口也不清通知', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 42)]);
    final host = NoopPushNotificationHost();
    final guest = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore(),
      pushHost: host,
    );
    final notices = <String>[];
    guest.pushNotices.listen(notices.add);
    await guest.start();

    host.triggerNotificationAction(42, 'star');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(api.patches, isEmpty);
    expect(host.cancelledIds, isEmpty);
    expect(notices, isEmpty);

    await guest.login('lan', 'secret');
    host.triggerNotificationAction(999, 'hide');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(api.patches, isEmpty);
    expect(host.cancelledIds, isEmpty);
    expect(notices, isEmpty);
  });

  test('冷启动待处理的通知快捷动作：启动后按顺序执行并清通知', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11), fakeItem(id: 12)])..loggedIn = true;
    final host = NoopPushNotificationHost()
      ..pendingActions.addAll(const [
        PendingNotificationAction(itemId: 11, action: 'star'),
        PendingNotificationAction(itemId: 12, action: 'hide'),
      ]);
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );

    await state.start();
    await waitUntil(() => host.cancelledIds.length == 2);

    expect(api.patches, [
      (id: 11, starred: true, read: null, hidden: null),
      (id: 12, starred: null, read: null, hidden: true),
    ]);
    expect(host.cancelledIds, [11, 12]);
    expect(await host.takePendingNotificationAction(), isNull);
  });

  test('冷启动 bootstrap 失败时保留原生快捷动作队列，reload 成功后补执行', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11)])..bootstrapError = 'offline';
    final host = NoopPushNotificationHost()
      ..pendingActions.add(const PendingNotificationAction(itemId: 11, action: 'star'));
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );

    await state.start();
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(api.patches, isEmpty, reason: '未登录时不能写接口');
    expect(host.pendingActions, hasLength(1), reason: '未登录不能抽干原生队列，否则动作永久丢失');
    expect(host.cancelledIds, isEmpty);

    api
      ..loggedIn = true
      ..bootstrapError = null;
    await state.reload();
    await waitUntil(() => host.cancelledIds.length == 1);

    expect(api.patches, [(id: 11, starred: true, read: null, hidden: null)]);
    expect(host.cancelledIds, [11]);
    expect(host.pendingActions, isEmpty);
  });

  test('冷启动 drain 按顺序串行执行：单条失败不阻断后续，且不并发写接口', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11), fakeItem(id: 12), fakeItem(id: 13)])
      ..loggedIn = true
      ..patchFailIds = {12};
    final host = NoopPushNotificationHost()
      ..pendingActions.addAll(const [
        PendingNotificationAction(itemId: 11, action: 'star'),
        PendingNotificationAction(itemId: 12, action: 'star'),
        PendingNotificationAction(itemId: 13, action: 'hide'),
      ]);
    var inFlight = 0;
    var maxInFlight = 0;
    final order = <int>[];
    api.onItemFetch = (id) async {
      order.add(id);
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      await Future<void>.delayed(const Duration(milliseconds: 5));
      inFlight -= 1;
    };
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );

    await state.start();
    await waitUntil(() => api.patches.length == 3);
    await Future<void>.delayed(const Duration(milliseconds: 20));

    expect(order, [11, 12, 13], reason: '按入队顺序逐条取条目');
    expect(maxInFlight, 1, reason: 'drain 必须串行 await，不能并发跑多条');
    expect(api.patches.map((p) => p.id).toList(), [11, 12, 13]);
    // 12 的 PATCH 失败：通知保留（不清），后续 13 仍执行并清掉自己的通知。
    expect(host.cancelledIds, [11, 13]);
    expect(host.pendingActions, isEmpty);
  });

  test('drain 重入：并发调用第二次直接返回，不会重复取队列', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11)])..loggedIn = true;
    final host = NoopPushNotificationHost()
      ..pendingActions.add(PendingNotificationAction(itemId: 11, action: 'star'));
    final gate = Completer<void>();
    api.onItemFetch = (_) async {
      await gate.future;
    };
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );

    final first = state.start();
    await Future<void>.delayed(const Duration(milliseconds: 10));
    // start() 里的 drain 还卡在 11 的 item() 上，此时再来一次 reload 触发 drain。
    final second = state.reload();
    await Future<void>.delayed(const Duration(milliseconds: 10));
    gate.complete();
    await first;
    await second;
    await waitUntil(() => host.cancelledIds.length == 1);
    await Future<void>.delayed(const Duration(milliseconds: 10));

    expect(api.patches, [(id: 11, starred: true, read: null, hidden: null)]);
    expect(host.cancelledIds, [11]);
  });

  test('drain 不阻塞启动：队列动作走网络时 start() 立即返回', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11), fakeItem(id: 12)])..loggedIn = true;
    final host = NoopPushNotificationHost()
      ..pendingActions.addAll(const [
        PendingNotificationAction(itemId: 11, action: 'star'),
        PendingNotificationAction(itemId: 12, action: 'hide'),
      ]);
    api.onItemFetch = (_) => Future<void>.delayed(const Duration(milliseconds: 50));
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );

    await state.start();
    expect(api.patches, isEmpty, reason: 'start() 不能被队列动作的网络耗时卡住');
    expect(host.cancelledIds, isEmpty, reason: 'drain 还没跑完');

    await waitUntil(() => host.cancelledIds.length == 2);
    expect(api.patches, [
      (id: 11, starred: true, read: null, hidden: null),
      (id: 12, starred: null, read: null, hidden: true),
    ]);
  });

  test('drain 不阻塞登录：login() 返回时队列动作还在跑', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11)])..loggedIn = false;
    final host = NoopPushNotificationHost()
      ..pendingActions.add(const PendingNotificationAction(itemId: 11, action: 'star'));
    api.onItemFetch = (_) => Future<void>.delayed(const Duration(milliseconds: 50));
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore(),
      pushHost: host,
    );

    await state.start();
    expect(host.pendingActions, hasLength(1), reason: '未登录时不能抽干队列');

    await state.login('lan', 'secret');
    expect(state.isLoggedIn, isTrue);
    expect(api.patches, isEmpty, reason: 'login() 不能被队列动作卡住');
    expect(host.cancelledIds, isEmpty, reason: 'drain 还没跑完');

    await waitUntil(() => host.cancelledIds.length == 1);
    expect(api.patches, [(id: 11, starred: true, read: null, hidden: null)]);
  });

  test('取队列抛异常时结束本轮 drain，不抛未捕获异常', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11)])..loggedIn = true;
    final host = NoopPushNotificationHost()..takePendingActionError = StateError('boom');
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );

    await state.start();
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(api.patches, isEmpty);
    expect(host.cancelledIds, isEmpty);
  });

  test('换 baseUrl 清空原生快捷动作队列，旧站点动作不在新站点执行', () async {
    final store = MemoryKeyValueStore();
    final apis = <String, FakeRadarApi>{};
    final host = NoopPushNotificationHost()
      ..pendingActions.add(const PendingNotificationAction(itemId: 11, action: 'star'));
    final state = AppState(
      prefs: LocalPrefs(store),
      baseUrl: 'http://a.test',
      apiFactory: (baseUrl, _) => apis.putIfAbsent(baseUrl, FakeRadarApi.new),
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );
    await state.start();

    await state.changeBaseUrl('http://b.test');
    await Future<void>.delayed(const Duration(milliseconds: 20));

    expect(host.pendingActions, isEmpty, reason: '换站必须清掉旧站点排队的动作');
    expect(apis['http://b.test']!.patches, isEmpty, reason: '旧站点动作不能在新站点执行');
  });


  test('快捷动作 PATCH 失败时保留通知，不发状态变更事件', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11)])..loggedIn = true;
    final host = NoopPushNotificationHost();
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );
    await state.start();
    final changes = <PushItemStateChanged>[];
    state.pushItemStateChanges.listen(changes.add);

    api.patchError = 'HTTP 500\n/api/me/items/11\n\nboom';
    host.triggerNotificationAction(11, 'star');
    await Future<void>.delayed(const Duration(milliseconds: 30));

    expect(host.cancelledIds, isEmpty, reason: 'PATCH 失败不能清通知，用户还能重试');
    expect(changes, isEmpty, reason: '失败不能通知前台改状态');
  });

  test('_cancelPush 吞掉 cancel 异常：已读主流程不受影响', () async {
    final api = FakeRadarApi(items: [fakeItem(id: 11)])..loggedIn = true;
    final host = NoopPushNotificationHost()..cancelError = Exception('PlatformException');
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore('session-1'),
      pushHost: host,
    );
    await state.start();

    final result = await state.setRead(fakeItem(id: 11), true);
    expect(result, isNotNull, reason: '通知取消失败不能让已读抛错');
    expect(host.cancelledIds, isEmpty);
  });

  test('非法 payload 跳过继续取后续合法动作（AndroidPushNotificationHost 的平台通道）', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    const channel = MethodChannel(AndroidPushNotificationHost.channelName);
    final responses = <Object?>[
      {'id': 0, 'action': 'star'},
      {'id': -1, 'action': 'hide'},
      {'id': 7, 'action': ''},
      {'id': 7, 'action': 'star'},
      null,
    ];
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      channel,
      (call) async {
        calls.add(call);
        if (call.method != 'takePendingNotificationAction') return null;
        return responses.removeAt(0);
      },
    );
    addTearDown(
      () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null),
    );
    final host = AndroidPushNotificationHost(channel: channel, supported: true);

    final pending = await host.takePendingNotificationAction();
    expect(pending, isNotNull);
    expect((pending!.itemId, pending.action), (7, 'star'));
    expect(calls.length, 4, reason: '3 个非法项被跳过，第 4 次取到合法项');

    expect(await host.takePendingNotificationAction(), isNull, reason: '队列取空后返回 null');
    expect(calls.length, 5);
  });
}
