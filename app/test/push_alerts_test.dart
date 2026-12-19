import 'dart:async';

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
    final host = NoopPushNotificationHost();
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
    final changes = <PushItemStateChanged>[];
    state.pushItemStateChanges.listen(changes.add);
    await state.start();

    host.triggerNotificationAction(42, 'star');
    await waitUntil(() => host.cancelledIds.length == 1);
    host.triggerNotificationAction(43, 'hide');
    await waitUntil(() => host.cancelledIds.length == 2);

    expect(api.patches, [
      (id: 42, starred: true, read: null, hidden: null),
      (id: 43, starred: null, read: null, hidden: true),
    ]);
    expect(host.cancelledIds, [42, 43]);
    expect(opened, isEmpty);
    await waitUntil(() => changes.length == 2);
    expect(
      changes.map((c) => (c.itemId, c.action)).toList(),
      [(42, 'star'), (43, 'hide')],
      reason: '动作成功后要发状态变更事件，前台 UI 才能刷新',
    );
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
}
