import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'app_config.dart';
import 'api.dart';

/// App 与服务端 `GET /api/push/ws` 的长连接。
///
/// 服务端在**个人推送投递成功**时广播 `{"type":"item","item":{...}}`，
/// 全站群推也会发给「在线且没有个人推送配置」的用户；没有第三方推送通道。
///
/// 为什么用 `dart:io` 的 `WebSocket.connect` 而不是再加一个 Flutter 包：
/// 只需要「带 Cookie 握手 + 收文本帧 + 发 pong」，标准库够用；`Cookie` 也不能交给
/// `HttpClient` 自动处理（本地调试是 http，带 `Secure` 的 Cookie 会被丢掉，见 api.dart）。

/// 推送消息里的条目字段与服务端 `PushItemPayload` 逐字对应。
class PushItem {
  const PushItem({
    required this.id,
    required this.title,
    this.url,
    this.category,
    this.obtain,
    this.score,
    this.expiresAt,
    this.imageUrl,
  });

  final int id;
  final String title;
  final String? url;
  final String? category;
  final String? obtain;
  final int? score;
  final DateTime? expiresAt;
  final String? imageUrl;

  factory PushItem.fromJson(Map<String, dynamic> json) {
    final expires = json['expires_at'];
    return PushItem(
      id: (json['id'] as num?)?.toInt() ?? 0,
      title: (json['title'] as String?)?.trim() ?? '',
      url: _nullIfEmpty(json['url'] as String?),
      category: _nullIfEmpty(json['category'] as String?),
      obtain: _nullIfEmpty(json['obtain'] as String?),
      score: (json['score'] as num?)?.toInt(),
      expiresAt: expires is String ? DateTime.tryParse(expires)?.toLocal() : null,
      imageUrl: _nullIfEmpty(json['image_url'] as String?),
    );
  }
}

String? _nullIfEmpty(String? value) {
  final text = value?.trim();
  return text == null || text.isEmpty ? null : text;
}

/// 一条连接的最小抽象：真实实现是 `dart:io` 的 WebSocket，测试可注入假连接。
abstract class PushSocket {
  /// 服务端发来的文本帧（UTF-8 已解码）。
  Stream<String> get frames;

  /// 连接结束（正常关闭或出错）时完成，只完成一次。
  Future<void> get closed;

  void send(String data);

  Future<void> close();
}

/// 建立连接；返回前必须已经握手成功（失败直接抛异常，由调用方安排退避重试）。
typedef PushSocketOpener = Future<PushSocket> Function(Uri uri, Map<String, String> headers);

/// 第 [attempt] 次（从 0 开始）重连前要等多久。
typedef PushBackoff = Duration Function(int attempt);

class _IoPushSocket implements PushSocket {
  _IoPushSocket(this._socket) {
    _subscription = _socket.listen(
      (data) {
        if (data is String && !_frames.isClosed) _frames.add(data);
      },
      onError: (Object _) => _finish(),
      onDone: _finish,
      cancelOnError: true,
    );
  }

  final WebSocket _socket;
  final StreamController<String> _frames = StreamController<String>.broadcast();
  final Completer<void> _closed = Completer<void>();
  late final StreamSubscription<dynamic> _subscription;

  void _finish() {
    if (!_closed.isCompleted) _closed.complete();
    if (!_frames.isClosed) _frames.close();
  }

  @override
  Stream<String> get frames => _frames.stream;

  @override
  Future<void> get closed => _closed.future;

  @override
  void send(String data) {
    if (_closed.isCompleted) return;
    _socket.add(data);
  }

  @override
  Future<void> close() async {
    _finish();
    await _subscription.cancel();
    await _socket.close();
  }
}

/// 默认连接器：`radar_session` Cookie 手动塞进握手头，不新增 Flutter 依赖。
Future<PushSocket> openIoPushSocket(Uri uri, Map<String, String> headers) async {
  final socket = await WebSocket.connect(uri.toString(), headers: headers);
  return _IoPushSocket(socket);
}

/// 默认退避：1s → 2s → 4s … 上限 60s，带 ±25% 抖动。
Duration defaultPushBackoff(int attempt, [Random? random]) {
  final rng = random ?? Random();
  final base = min(60, 1 << min(attempt, 6));
  final jitter = 0.75 + rng.nextDouble() * 0.5;
  return Duration(milliseconds: max(250, (base * 1000 * jitter).round()));
}

/// 长连接客户端：负责握手、心跳回复、断线退避与「立即重连」。
///
/// 不负责通知与落库：收到条目只回调 [onItem]，通知由 Android 前台服务发。
class PushSocketClient {
  PushSocketClient({
    required this.baseUrl,
    required this.session,
    required this.onItem,
    this.onNotice,
    this.onStateChanged,
    PushSocketOpener? opener,
    PushBackoff? backoff,
    this._sessionCookieName = 'radar_session',
  })  : _opener = opener ?? openIoPushSocket,
        _backoff = backoff ?? defaultPushBackoff;

  static const path = '/api/push/ws';

  final String baseUrl;
  final SessionCookieStore session;
  final void Function(PushItem item) onItem;

  /// 服务端的纯提示帧（`{"type":"notice","text":"…","at":"…"}`）：只该弹一条提示。
  ///
  /// 它**不是条目**、没有 id，绝不能走 [onItem]，更不能跳详情。可后置赋值：`AppState`
  /// 用可注入的工厂建连接，建好之后再把回调挂上来（测试注入的工厂也不用跟着改签名）。
  void Function(String text)? onNotice;

  /// 连接状态变化（true=收到服务端 hello）。UI 只用它显示提示，不参与重连决策。
  final void Function(bool connected)? onStateChanged;

  final PushSocketOpener _opener;
  final PushBackoff _backoff;
  final String _sessionCookieName;

  PushSocket? _socket;
  StreamSubscription<String>? _frames;
  Timer? _retry;
  bool _started = false;
  bool _connecting = false;
  int _attempt = 0;

  bool get isRunning => _started;
  int get retryAttempt => _attempt;

  /// 开始连接；重复调用无副作用。
  Future<void> start() async {
    if (_started) return;
    _started = true;
    _attempt = 0;
    await _connect();
  }

  /// 停掉连接并取消待执行的重连。
  Future<void> stop() async {
    _started = false;
    _retry?.cancel();
    _retry = null;
    _attempt = 0;
    await _detachSocket(notify: false);
  }

  /// 是否已经有一条握好手的连接（不含正在重连的窗口）。
  bool get isConnected => _started && _socket != null;

  /// 前台恢复 / 网络切换时立即重连：跳过退避，失败后再回到退避节奏。
  ///
  /// 已经连着就直接返回：服务端没有离线队列，拆掉健康连接重建的那段空窗
  /// 会把广播丢掉。只有断线 / 异常态才需要重连。
  Future<void> reconnectNow() async {
    if (!_started || isConnected) return;
    _retry?.cancel();
    _retry = null;
    _attempt = 0;
    await _connect();
  }

  Future<void> _connect() async {
    if (!_started || _connecting) return;
    _connecting = true;
    try {
      final sessionId = await session.read();
      if (sessionId == null || sessionId.isEmpty) {
        // 没有会话就不该建连（服务端会 401）；等登录成功后 App 会再 start 一次
        _scheduleRetry();
        return;
      }
      final socket = await _opener(_socketUri(), {HttpHeaders.cookieHeader: '$_sessionCookieName=$sessionId'});
      if (!_started) {
        await socket.close();
        return;
      }
      final previous = _socket;
      _socket = socket;
      await _frames?.cancel();
      await previous?.close();
      _frames = socket.frames.listen(_handleFrame, onDone: () => _onSocketDown(socket), onError: (Object _) => _onSocketDown(socket));
      unawaited(socket.closed.then((_) => _onSocketDown(socket)));
    } catch (_) {
      _scheduleRetry();
    } finally {
      _connecting = false;
    }
  }

  Uri _socketUri() {
    final base = Uri.parse(AppConfig.normalize(baseUrl));
    final scheme = base.scheme == 'https' ? 'wss' : 'ws';
    return base.replace(scheme: scheme, path: path, query: null, fragment: null);
  }

  void _handleFrame(String text) {
    final Object? decoded;
    try {
      decoded = jsonDecode(text);
    } on FormatException {
      return;
    }
    if (decoded is! Map<String, dynamic>) return;
    switch (decoded['type']) {
      case 'hello':
        // 握手成功才把退避归零：TCP 连上但服务端不认（401）时不能当成功
        _attempt = 0;
        onStateChanged?.call(true);
      case 'ping':
        _socket?.send(jsonEncode({'type': 'pong'}));
      case 'item':
        // 只有 item 帧才碰 decoded['item']；载荷不合法就静默丢弃（不能当成事件通知）
        final raw = decoded['item'];
        if (raw is! Map<String, dynamic>) return;
        final item = PushItem.fromJson(raw);
        if (item.id > 0) onItem(item);
      case 'notice':
        // 纯提示帧：交给界面弹一句，不产生条目、不触发跳转。
        // 这个分支**绝不读 decoded['item']**：服务端将来给 notice 带预览条目也不能走条目那条路。
        final text = (decoded['text'] as String?)?.trim();
        if (text != null && text.isNotEmpty) onNotice?.call(text);
    }
  }

  void _onSocketDown(PushSocket socket) {
    // 旧连接迟到的关闭事件不能把新连接也一起判死
    if (!identical(_socket, socket)) return;
    _socket = null;
    unawaited(_frames?.cancel());
    _frames = null;
    onStateChanged?.call(false);
    _scheduleRetry();
  }

  void _scheduleRetry() {
    if (!_started) return;
    _retry?.cancel();
    final delay = _backoff(_attempt);
    _attempt = min(_attempt + 1, 20);
    _retry = Timer(delay, () {
      _retry = null;
      unawaited(_connect());
    });
  }

  Future<void> _detachSocket({required bool notify}) async {
    final socket = _socket;
    _socket = null;
    await _frames?.cancel();
    _frames = null;
    if (socket != null) await socket.close();
    if (notify) onStateChanged?.call(false);
  }
}
