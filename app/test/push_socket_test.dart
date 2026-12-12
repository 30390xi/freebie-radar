import 'dart:async';

import 'package:flutter_test/flutter_test.dart';

import 'package:radar/api.dart';
import 'package:radar/push_socket.dart';

/// 长连接客户端：握手、心跳回复、断线退避、「立即重连」。
///
/// 全部用假连接（[FakeSocket]），不碰真网络；服务端一侧的握手/广播由
/// 根目录 `tests/push-ws.test.ts` 用真 HTTP + 真 WS 覆盖。

class FakeSocket implements PushSocket {
  final StreamController<String> _frames = StreamController<String>.broadcast();
  final Completer<void> _closed = Completer<void>();
  final List<String> sent = [];
  bool closedByClient = false;

  @override
  Stream<String> get frames => _frames.stream;

  @override
  Future<void> get closed => _closed.future;

  @override
  void send(String data) => sent.add(data);

  @override
  Future<void> close() async {
    closedByClient = true;
    await drop();
  }

  Future<void> emit(String frame) async {
    _frames.add(frame);
    await pump();
  }

  /// 模拟服务端/网络把连接断掉（不是客户端主动 close）。
  Future<void> drop() async {
    if (!_closed.isCompleted) _closed.complete();
    if (!_frames.isClosed) await _frames.close();
  }
}

Future<void> pump([int times = 4]) async {
  for (var i = 0; i < times; i += 1) {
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

class Harness {
  Harness({PushBackoff? backoff, Future<PushSocket> Function(Uri, Map<String, String>)? opener}) {
    client = PushSocketClient(
      baseUrl: 'https://radar.test',
      session: MemorySessionCookieStore('session-abc'),
      onItem: items.add,
      opener: (uri, headers) async {
        uris.add(uri);
        this.headers.add(headers);
        final socket = FakeSocket();
        sockets.add(socket);
        return opener == null ? socket : opener(uri, headers);
      },
      backoff: backoff ?? (_) => const Duration(milliseconds: 5),
    );
    // AppState 也是建好连接后再挂 notice 回调（工厂签名不用跟着改）
    client.onNotice = notices.add;
  }

  late final PushSocketClient client;
  final List<FakeSocket> sockets = [];
  final List<Uri> uris = [];
  final List<Map<String, String>> headers = [];
  final List<PushItem> items = [];
  final List<String> notices = [];
}

void main() {
  test('带 radar_session 连到 /api/push/ws，hello 后收到 item 回调', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    expect(harness.uris.single.toString(), 'wss://radar.test/api/push/ws');
    expect(harness.headers.single['cookie'], 'radar_session=session-abc');

    await harness.sockets.single.emit('{"type":"hello","userId":7}');
    await harness.sockets.single.emit(
      '{"type":"item","item":{"id":42,"title":"免费领取","category":"software","obtain":"free","score":88}}',
    );

    expect(harness.items, hasLength(1));
    expect(harness.items.single.id, 42);
    expect(harness.items.single.title, '免费领取');
    expect(harness.items.single.score, 88);

    // 非 JSON / 缺 id 的消息不能把客户端打崩
    await harness.sockets.single.emit('not-json');
    await harness.sockets.single.emit('{"type":"item","item":{"id":0}}');
    expect(harness.items, hasLength(1));

    await harness.client.stop();
  });

  test('收到 ping 回 pong', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);
    await harness.sockets.single.emit('{"type":"hello","userId":7}');

    await harness.sockets.single.emit('{"type":"ping"}');
    expect(harness.sockets.single.sent, contains('{"type":"pong"}'));

    await harness.client.stop();
  });

  test('连不上时按退避重连（1s → 2s → 4s 的 attempt 序列），成功后恢复', () async {
    final attempts = <int>[];
    var calls = 0;
    late Harness harness;
    harness = Harness(
      backoff: (attempt) {
        attempts.add(attempt);
        return const Duration(milliseconds: 5);
      },
      opener: (uri, headers) async {
        calls += 1;
        if (calls <= 2) throw StateError('network down');
        return FakeSocket();
      },
    );

    await harness.client.start();
    await waitUntil(() => calls >= 3);
    expect(attempts.take(2).toList(), [0, 1]);

    await harness.client.stop();
  });

  test('已连上的连接断掉后按退避重连', () async {
    final attempts = <int>[];
    final harness = Harness(backoff: (attempt) {
      attempts.add(attempt);
      return const Duration(milliseconds: 5);
    });
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    await harness.sockets.single.drop();
    await waitUntil(() => harness.sockets.length == 2);
    expect(attempts.first, 0);

    await harness.client.stop();
  });

  test('reconnectNow 在已连接时不拆健康连接', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);
    final connected = harness.sockets.single;
    expect(harness.client.isConnected, isTrue);

    await harness.client.reconnectNow();

    expect(harness.sockets, hasLength(1), reason: '已连接时不应新建连接');
    expect(identical(harness.sockets.single, connected), isTrue, reason: 'socket 实例应保持不变');
    expect(harness.client.isConnected, isTrue);

    await harness.client.stop();
  });

  test('reconnectNow 跳过退避立即重连（只有断开态才重连）', () async {
    final harness = Harness(backoff: (_) => const Duration(seconds: 30));
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    final first = harness.sockets.single;
    await harness.sockets.single.drop();
    await waitUntil(() => harness.client.retryAttempt == 1);
    expect(harness.sockets, hasLength(1), reason: '30 秒退避期间不应重连');
    expect(harness.client.isConnected, isFalse);

    await harness.client.reconnectNow();
    await waitUntil(() => harness.sockets.length == 2);
    expect(identical(harness.sockets[1], first), isFalse, reason: '断线后重连必须是新连接');

    await harness.client.stop();
  });

  test('stop 后不再重连', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);
    await harness.client.stop();

    await harness.sockets.single.drop();
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(harness.sockets, hasLength(1));
  });

  /* ----------------------- 帧分发：item / notice 互不串门 ----------------------- */

  test('item 帧只走 onItem，不碰 onNotice', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    await harness.sockets.single.emit('{"type":"item","item":{"id":7,"title":"免费领取"}}');

    expect(harness.items, hasLength(1));
    expect(harness.items.single.id, 7);
    expect(harness.notices, isEmpty);
  });

  test('notice 帧只走 onNotice，不产生条目', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    await harness.sockets.single.emit('{"type":"notice","text":"资源雷达测试消息","at":"2026-12-12T00:00:00.000Z"}');

    expect(harness.notices, ['资源雷达测试消息']);
    expect(harness.items, isEmpty);
  });

  test('回归：notice 帧里塞了合法 item 也只弹提示，不当成条目', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    // Dart 的空 case 会贯穿：item / notice 共用一个 body 时，这条帧会触发一次 onItem
    await harness.sockets.single.emit(
      '{"type":"notice","text":"有预览条目也别推","item":{"id":42,"title":"不该被当成条目"}}',
    );

    expect(harness.notices, ['有预览条目也别推']);
    expect(harness.items, isEmpty, reason: 'notice 分支绝不能读 decoded[item]');
  });

  test('未知 type / 非 JSON / 非对象：不抛异常、两个回调都不动，后面还能继续收', () async {
    final harness = Harness();
    await harness.client.start();
    await waitUntil(() => harness.sockets.length == 1);

    await harness.sockets.single.emit('not-json-at-all');
    await harness.sockets.single.emit('[1,2,3]');
    await harness.sockets.single.emit('{"type":"something-new","payload":1}');
    await harness.sockets.single.emit('{"type":"item"}'); // 缺 item 字段

    expect(harness.items, isEmpty);
    expect(harness.notices, isEmpty);
    expect(harness.client.isConnected, isTrue, reason: '坏帧不能把连接判死');

    await harness.sockets.single.emit('{"type":"item","item":{"id":8,"title":"还能收"}}');
    expect(harness.items, hasLength(1));
  });
}
