import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'app_config.dart';
import 'feed_query.dart';
import 'models.dart';

/// 接口失败。
///
/// [message] 是给用户直接看的原文，不加「请稍后重试」这类兜底话术，
/// 免得排查时看不出到底是连不上、401 还是响应不是 JSON。
class ApiFailure implements Exception {
  const ApiFailure(this.message, {this.status, this.needLogin = false, this.uri, this.code});

  final String message;
  final int? status;

  /// 服务端明确说「需要登录」（`{error, needLogin:true}` 或 401）。
  final bool needLogin;

  /// 服务端在错误体里给的机器可读 code（如 `channel_locked`）。有它就别去猜文案。
  final String? code;
  final Uri? uri;

  @override
  String toString() => message;
}

/// 会话 Cookie 的持久化位置。
///
/// 只存 `radar_session` 这个不透明的会话 ID，**不存密码**；
/// 实现放在安全存储里（见 storage.dart 的 [SecureKeyValueStore]）。
abstract class SessionCookieStore {
  Future<String?> read();

  Future<void> write(String? sessionId);
}

/// 测试与降级用：只放内存，进程结束就没了。
class MemorySessionCookieStore implements SessionCookieStore {
  MemorySessionCookieStore([this._value]);

  String? _value;

  @override
  Future<String?> read() async => _value;

  @override
  Future<void> write(String? sessionId) async => _value = sessionId;
}

/// App 需要的那几个接口。抽成接口是为了 widget 测试能注入假数据、不碰真网络。
abstract class RadarApi {
  String get baseUrl;

  /// 站点形态、登录开关、当前身份。
  Future<SiteBootstrap> bootstrap();

  /// 分类 / 形态 / 获取方式的中文名与运行时频道配置。
  Future<Taxonomy> taxonomy();
  /// `/api/taxonomy` 原始回包：页面要读 `channels[].labelStyle`（models.dart 的 Taxonomy 不含它）。
  Future<Map<String, dynamic>> fetchTaxonomyJson();

  Future<ItemPage> items(FeedQuery query);

  Future<RadarItem> item(int id);

  /// 来源筛选用的下拉项（公开接口）。
  Future<List<SourceOption>> sources();

  /// 账号密码登录。[password] 只在这一次请求里出现，不落盘。
  Future<AppUser> login(String username, String password);

  /// 第三方登录（LINUX DO / GitHub）的最后一步：拿 deep link 里的一次性交接码换会话。
  ///
  /// [verifier] 是发起登录时生成的 PKCE verifier：服务端只认「交得出 verifier 且 hash
  /// 与 challenge 对得上」的调用方，这样 `radar://` 链接被别的 App 抢走也换不出会话。
  Future<AppUser> completeThirdPartyLogin(String code, String verifier);

  Future<void> logout();

  /// 写个人状态：收藏 / 已读 / 关闭（hidden）。
  Future<ItemState> patchState(int id, {bool? starred, bool? read, bool? hidden});

  /// 个人推送配置（App 通道）。未登录时服务端回 401（`needLogin`）。
  Future<MyPushConfig> getMyPush();

  /// 改个人推送配置。
  ///
  /// 回包里的 `settings` 是**服务端落库后的实际值**（阈值夹紧、五项覆盖都以它为准），
  /// `adopted` 表示这次请求是否真的从全站复制了规则 —— 界面要按回包回填，别信自己提交的草稿。
  Future<MyPushConfig> patchMyPush(Map<String, dynamic> patch);

  /// `/api/me/push` 原始回包（GET / PATCH 同形状）：页面要读 `settings.channelFilters`。
  Future<Map<String, dynamic>> pushConfigJson({Map<String, dynamic>? patch});
  /// 按当前设置试算命中条数；[limit] 由服务端夹紧到 1..12。
  Future<PushPreview> previewMyPush({int limit = 12});

  /// 今日热点报告（`GET /api/hot`）。
  Future<HotReport> hot({int hours = 24, String scope = 'all'});

  /// 日报/周报归档列表（`GET /api/digests`）。
  Future<List<DigestSummary>> digests();

  /// 日报/周报详情（`GET /api/digests/:date`）。
  Future<DigestDetail> digest(String date);

  /// 外部检索源列表（`GET /api/external/providers`）。
  Future<List<ExternalProviderInfo>> externalProviders();

  /// 外部检索（`GET /api/external/search`，SSE 流式逐源返回）。
  Future<ExternalSearchResponse> externalSearch(
    String query, {
    List<String> providerIds = const [],
    bool refresh = false,
    void Function(ExternalProviderResult result)? onProvider,
  });

  /// 个人关注词列表（`GET /api/me/subscriptions`）。
  Future<List<UserSubscription>> getSubscriptions();

  /// 新增个人关注词（`POST /api/me/subscriptions`）。
  Future<List<UserSubscription>> addSubscription(String keyword);

  /// 删除个人关注词（`DELETE /api/me/subscriptions/:id`）。
  Future<List<UserSubscription>> deleteSubscription(int id);

  /// 个人屏蔽规则列表（`GET /api/me/block-rules`）。
  Future<BlockRulesOverview> getBlockRules();

  /// 新增个人屏蔽词（`POST /api/me/block-rules`）。
  Future<void> addBlockRule(String pattern, {String scope = 'all'});

  /// 启停个人屏蔽词（`PATCH /api/me/block-rules/:id`）。
  Future<void> toggleBlockRule(int id, bool enabled);

  /// 删除个人屏蔽词（`DELETE /api/me/block-rules/:id`）。
  Future<void> deleteBlockRule(int id);

  /// 设置/修改账号密码（`POST /api/auth/password/set`），返回被踢掉的其他会话数。
  Future<int> setPassword({String? currentPassword, required String newPassword});

  /// 列出本人 Bot Token（`GET /api/me/bot-tokens`）。
  Future<List<BotTokenView>> listBotTokens();

  /// 创建本人 Bot Token（`POST /api/me/bot-tokens`）。
  Future<CreatedBotToken> createBotToken(String name);

  /// 轮换本人 Bot Token（`POST /api/me/bot-tokens/:id/rotate`）。
  Future<CreatedBotToken> rotateBotToken(int id);

  /// 撤销本人 Bot Token（`POST /api/me/bot-tokens/:id/revoke`）。
  Future<void> revokeBotToken(int id);
}


/// 真的走 HTTP 的实现。
///
/// 会话是 `radar_session` Cookie（服务端 `auth.ts` 的 `createSession`），
/// 这里手动收发 Cookie 头：dart:io 的 `Cookie` 会按 `Secure` 属性过滤，
/// 而本地调试就是 http，所以不交给它。
class HttpRadarApi implements RadarApi {
  HttpRadarApi({
    required String baseUrl,
    required this.session,
    this.timeout = const Duration(seconds: 15),
  }) : _baseUrl = AppConfig.normalize(baseUrl);

  static const sessionCookieName = 'radar_session';

  final SessionCookieStore session;
  final Duration timeout;
  final String _baseUrl;
  String? _sessionId;
  bool _sessionLoaded = false;

  @override
  String get baseUrl => _baseUrl;

  @override
  Future<SiteBootstrap> bootstrap() async {
    return SiteBootstrap.fromJson(await _json('GET', '/api/site/bootstrap'));
  }

  @override
  Future<Taxonomy> taxonomy() async {
    return Taxonomy.fromJson(await _json('GET', '/api/taxonomy'));
  }

  @override
  Future<Map<String, dynamic>> fetchTaxonomyJson() async {
    return _json('GET', '/api/taxonomy');
  }

  @override
  Future<ItemPage> items(FeedQuery query) async {
    final decoded = await _json('GET', '/api/items', query: query.toParams());
    try {
      return ItemPage.fromJson(decoded);
    } on FormatException catch (error) {
      throw ApiFailure('响应格式不对：${error.message}\n$_lastUri');
    }
  }

  @override
  Future<RadarItem> item(int id) async {
    return RadarItem.fromJson(await _json('GET', '/api/items/$id'));
  }

  @override
  Future<List<SourceOption>> sources() async {
    final decoded = await _json('GET', '/api/sources');
    final list = decoded['sources'];
    if (list is! List) throw ApiFailure('响应里没有 sources 数组\n$_lastUri');
    return list
        .whereType<Map<String, dynamic>>()
        .map(SourceOption.fromJson)
        .where((source) => source.id.isNotEmpty)
        .toList(growable: false);
  }

  @override
  Future<AppUser> login(String username, String password) async {
    final decoded = await _json(
      'POST',
      '/api/auth/password/login',
      body: {'username': username, 'password': password},
    );
    final user = decoded['user'];
    if (user is! Map<String, dynamic>) {
      throw ApiFailure('登录回包里没有 user\n$_lastUri');
    }
    return AppUser.fromJson(user);
  }

  @override
  Future<AppUser> completeThirdPartyLogin(String code, String verifier) async {
    final decoded = await _json(
      'POST',
      '/api/auth/app/exchange',
      body: {'code': code, 'verifier': verifier},
    );
    final user = decoded['user'];
    if (user is! Map<String, dynamic>) {
      throw ApiFailure('登录回包里没有 user\n$_lastUri');
    }
    return AppUser.fromJson(user);
  }

  @override
  Future<void> logout() async {
    try {
      await _json('POST', '/api/auth/logout');
    } finally {
      // 服务端会顺手清 Cookie；网络断了也要把本地会话丢掉，不然会一直拿旧 ID 请求。
      await _applySession(null);
    }
  }

  @override
  Future<ItemState> patchState(int id, {bool? starred, bool? read, bool? hidden}) async {
    final body = <String, Object?>{};
    if (starred != null) body['starred'] = starred;
    if (read != null) body['read'] = read;
    if (hidden != null) body['status'] = hidden ? 'ignored' : 'active';
    if (body.isEmpty) throw const ApiFailure('没有要写的状态');
    final decoded = await _json('PATCH', '/api/me/items/$id', body: body);
    return ItemState.fromJson(decoded);
  }


  @override
  Future<MyPushConfig> getMyPush() async {
    return MyPushConfig.fromJson(await _json('GET', '/api/me/push'));
  }

  @override
  Future<MyPushConfig> patchMyPush(Map<String, dynamic> patch) async {
    if (patch.isEmpty) throw const ApiFailure('没有要写的推送设置');
    return MyPushConfig.fromJson(await _json('PATCH', '/api/me/push', body: patch));
  }

  @override
  Future<Map<String, dynamic>> pushConfigJson({Map<String, dynamic>? patch}) async {
    if (patch != null && patch.isEmpty) throw const ApiFailure('没有要写的推送设置');
    return _json(patch == null ? 'GET' : 'PATCH', '/api/me/push', body: patch);
  }

  @override
  Future<PushPreview> previewMyPush({int limit = 12}) async {
    return PushPreview.fromJson(
      await _json('GET', '/api/me/push/preview', query: {'limit': '$limit'}),
    );
  }

  @override
  Future<HotReport> hot({int hours = 24, String scope = 'all'}) async {
    return HotReport.fromJson(
      await _json('GET', '/api/hot', query: {'hours': '$hours', 'scope': scope}),
    );
  }

  @override
  Future<List<DigestSummary>> digests() async {
    final decoded = await _json('GET', '/api/digests');
    final list = decoded['digests'];
    if (list is! List) return const [];
    return list.whereType<Map<String, dynamic>>().map(DigestSummary.fromJson).toList(growable: false);
  }

  @override
  Future<DigestDetail> digest(String date) async {
    return DigestDetail.fromJson(await _json('GET', '/api/digests/${Uri.encodeComponent(date)}'));
  }

  @override
  Future<List<ExternalProviderInfo>> externalProviders() async {
    final decoded = await _json('GET', '/api/external/providers');
    final list = decoded['providers'];
    if (list is! List) return const [];
    return list.whereType<Map<String, dynamic>>().map(ExternalProviderInfo.fromJson).toList(growable: false);
  }

  @override
  Future<ExternalSearchResponse> externalSearch(
    String query, {
    List<String> providerIds = const [],
    bool refresh = false,
    void Function(ExternalProviderResult result)? onProvider,
  }) async {
    final base = AppConfig.normalize(_baseUrl);
    final params = <String, String>{
      'q': query.trim(),
      if (providerIds.isNotEmpty) 'providers': providerIds.join(','),
      if (refresh) 'refresh': '1',
    };
    final uri = Uri.parse('$base/api/external/search').replace(queryParameters: params);
    _lastUri = uri;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
    final results = <ExternalProviderResult>[];
    var totalHits = 0;
    var existingCount = 0;
    try {
      final sessionId = await _loadSessionId();
      final request = await client.openUrl('GET', uri);
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'text/event-stream');
      if (sessionId != null) {
        request.headers.set(HttpHeaders.cookieHeader, '$sessionCookieName=$sessionId');
      }
      final response = await request.close().timeout(const Duration(seconds: 50));
      await _captureSession(response);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        final text = await response.transform(utf8.decoder).join();
        throw ApiFailure(
          _describeFailure(response.statusCode, response.reasonPhrase, uri, text),
          status: response.statusCode,
          needLogin: response.statusCode == 401 || _bodySaysNeedLogin(text),
          code: _errorCode(text),
          uri: uri,
        );
      }
      var currentEvent = '';
      final buffer = StringBuffer();
      void flushFrame() {
        final data = buffer.toString().trim();
        buffer.clear();
        final eventName = currentEvent;
        currentEvent = '';
        if (data.isEmpty) return;
        final Object? decoded;
        try {
          decoded = jsonDecode(data);
        } on FormatException {
          return;
        }
        if (decoded is! Map<String, dynamic>) return;
        if (eventName == 'error') {
          final msg = (decoded['error'] as String?)?.trim() ?? '外部检索出错';
          throw ApiFailure(msg, uri: uri);
        }
        final type = decoded['type'];
        if (type == 'provider' && decoded['value'] is Map<String, dynamic>) {
          final parsed = ExternalProviderResult.fromJson(decoded['value'] as Map<String, dynamic>);
          results.add(parsed);
          onProvider?.call(parsed);
        } else if (type == 'done') {
          totalHits = (decoded['hits'] as num?)?.toInt() ?? totalHits;
          existingCount = (decoded['existing'] as num?)?.toInt() ?? existingCount;
        }
      }

      await for (final line in response.transform(utf8.decoder).transform(const LineSplitter())) {
        if (line.isEmpty) {
          flushFrame();
        } else if (line.startsWith('event:')) {
          currentEvent = line.substring(6).trim();
        } else if (line.startsWith('data:')) {
          if (buffer.isNotEmpty) buffer.writeln();
          buffer.write(line.substring(5).trimLeft());
        }
      }
      if (buffer.isNotEmpty) flushFrame();
      final computedHits = results.fold<int>(0, (sum, r) => sum + (r.ok ? r.hits.length : 0));
      return ExternalSearchResponse(
        providers: results,
        totalHits: totalHits > 0 ? totalHits : computedHits,
        existingCount: existingCount,
      );
    } on ApiFailure {
      rethrow;
    } on SocketException catch (error) {
      final reason = error.osError == null ? error.message : '${error.message}（${error.osError!.message}）';
      throw ApiFailure('连不上 $uri\n$reason', uri: uri);
    } on TimeoutException {
      throw ApiFailure('外部检索超时：$uri', uri: uri);
    } on HandshakeException catch (error) {
      throw ApiFailure('TLS 握手失败：$uri\n$error', uri: uri);
    } finally {
      client.close(force: true);
    }
  }

  List<UserSubscription> _parseSubscriptions(Map<String, dynamic> decoded) {
    final list = decoded['subscriptions'];
    if (list is! List) return const [];
    return list.whereType<Map<String, dynamic>>().map(UserSubscription.fromJson).toList(growable: false);
  }

  @override
  Future<List<UserSubscription>> getSubscriptions() async {
    return _parseSubscriptions(await _json('GET', '/api/me/subscriptions'));
  }

  @override
  Future<List<UserSubscription>> addSubscription(String keyword) async {
    return _parseSubscriptions(
      await _json('POST', '/api/me/subscriptions', body: {'keyword': keyword.trim()}),
    );
  }

  @override
  Future<List<UserSubscription>> deleteSubscription(int id) async {
    return _parseSubscriptions(await _json('DELETE', '/api/me/subscriptions/$id'));
  }

  @override
  Future<BlockRulesOverview> getBlockRules() async {
    return BlockRulesOverview.fromJson(await _json('GET', '/api/me/block-rules'));
  }

  @override
  Future<void> addBlockRule(String pattern, {String scope = 'all'}) async {
    await _json('POST', '/api/me/block-rules', body: {'pattern': pattern.trim(), 'scope': scope});
  }

  @override
  Future<void> toggleBlockRule(int id, bool enabled) async {
    await _json('PATCH', '/api/me/block-rules/$id', body: {'enabled': enabled});
  }

  @override
  Future<void> deleteBlockRule(int id) async {
    await _json('DELETE', '/api/me/block-rules/$id');
  }

  @override
  Future<int> setPassword({String? currentPassword, required String newPassword}) async {
    final body = <String, Object?>{
      'newPassword': newPassword,
      if (currentPassword != null && currentPassword.isNotEmpty) 'currentPassword': currentPassword,
    };
    final decoded = await _json('POST', '/api/auth/password/set', body: body);
    return (decoded['revokedSessions'] as num?)?.toInt() ?? 0;
  }

  @override
  Future<List<BotTokenView>> listBotTokens() async {
    final decoded = await _json('GET', '/api/me/bot-tokens');
    final list = decoded['tokens'];
    if (list is! List) return const [];
    return list.whereType<Map<String, dynamic>>().map(BotTokenView.fromJson).toList(growable: false);
  }

  @override
  Future<CreatedBotToken> createBotToken(String name) async {
    return CreatedBotToken.fromJson(
      await _json('POST', '/api/me/bot-tokens', body: {'name': name.trim()}),
    );
  }

  @override
  Future<CreatedBotToken> rotateBotToken(int id) async {
    return CreatedBotToken.fromJson(await _json('POST', '/api/me/bot-tokens/$id/rotate'));
  }

  @override
  Future<void> revokeBotToken(int id) async {
    await _json('POST', '/api/me/bot-tokens/$id/revoke');
  }
  Uri? _lastUri;

  Future<Map<String, dynamic>> _json(
    String method,
    String path, {
    Map<String, String>? query,
    Object? body,
  }) async {
    final base = AppConfig.normalize(_baseUrl);
    final uri = Uri.parse('$base$path').replace(
      queryParameters: query == null || query.isEmpty ? null : query,
    );
    _lastUri = uri;
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);

    try {
      final sessionId = await _loadSessionId();
      final request = await client.openUrl(method, uri);
      // 不跟跳转：接口返回 302 通常是被反代或登录墙改写到了别的页面，
      // 跟过去只会把 HTML 当 JSON 解析，错误信息全丢。让它以 3xx 原样报出来。
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (sessionId != null) {
        request.headers.set(HttpHeaders.cookieHeader, '$sessionCookieName=$sessionId');
      }
      if (body != null) {
        request.headers.contentType = ContentType.json;
        request.add(utf8.encode(jsonEncode(body)));
      }

      final response = await request.close().timeout(timeout);
      await _captureSession(response);

      final text = await response.transform(utf8.decoder).join();
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiFailure(
          _describeFailure(response.statusCode, response.reasonPhrase, uri, text),
          status: response.statusCode,
          needLogin: response.statusCode == 401 || _bodySaysNeedLogin(text),
          code: _errorCode(text),
          uri: uri,
        );
      }
      if (text.trim().isEmpty) return const <String, dynamic>{};

      final Object? decoded;
      try {
        decoded = jsonDecode(text);
      } on FormatException catch (error) {
        throw ApiFailure('响应不是合法 JSON\n$uri\n\n${error.message}\n\n${snippet(text)}', uri: uri);
      }
      if (decoded is! Map<String, dynamic>) {
        throw ApiFailure('响应不是 JSON 对象\n$uri\n\n${snippet(text)}', uri: uri);
      }
      return decoded;
    } on ApiFailure {
      rethrow;
    } on SocketException catch (error) {
      final reason = error.osError == null ? error.message : '${error.message}（${error.osError!.message}）';
      throw ApiFailure('连不上 $uri\n$reason', uri: uri);
    } on TimeoutException {
      throw ApiFailure('请求超时：$uri', uri: uri);
    } on HandshakeException catch (error) {
      throw ApiFailure('TLS 握手失败：$uri\n$error', uri: uri);
    } finally {
      client.close(force: true);
    }
  }

  /// 服务端的错误体是 `{error: "...", needLogin?: true}`，把 `error` 原文贴出来。
  String _describeFailure(int status, String? reason, Uri uri, String body) {
    final message = _errorMessage(body);
    final head = 'HTTP $status ${reason ?? ''}'.trimRight();
    return message == null ? '$head\n$uri\n\n${snippet(body)}' : '$head\n$uri\n\n$message';
  }

  String? _errorMessage(String body) {
    final text = body.trim();
    if (!text.startsWith('{')) return null;
    try {
      final decoded = jsonDecode(text);
      if (decoded is Map && decoded['error'] is String) {
        final error = (decoded['error'] as String).trim();
        return error.isEmpty ? null : error;
      }
    } on FormatException {
      return null;
    }
    return null;
  }

  /// 服务端错误体里的机器可读 `code`（例如 `channel_locked`）。有它就别猜中文文案。
  String? _errorCode(String body) {
    final text = body.trim();
    if (!text.startsWith('{')) return null;
    try {
      final decoded = jsonDecode(text);
      if (decoded is Map && decoded['code'] is String) {
        final code = (decoded['code'] as String).trim();
        return code.isEmpty ? null : code;
      }
    } on FormatException {
      return null;
    }
    return null;
  }

  bool _bodySaysNeedLogin(String body) {
    if (!body.contains('needLogin')) return false;
    return true;
  }

  Future<String?> _loadSessionId() async {
    if (!_sessionLoaded) {
      _sessionId = await session.read();
      _sessionLoaded = true;
    }
    return _sessionId;
  }

  /// 从 `set-cookie` 里取出会话 ID：登录成功就记住，登出（Max-Age=0）就清掉。
  Future<void> _captureSession(HttpClientResponse response) async {
    final raw = response.headers[HttpHeaders.setCookieHeader];
    if (raw == null) return;
    for (final header in raw) {
      final first = header.split(';').first.trim();
      final eq = first.indexOf('=');
      if (eq <= 0) continue;
      if (first.substring(0, eq).trim() != sessionCookieName) continue;
      final value = first.substring(eq + 1).trim();
      final expired = header.toLowerCase().contains('max-age=0');
      if (value.isEmpty || expired) {
        if (_sessionId != null) await _applySession(null);
        return;
      }
      if (value == _sessionId) return;
      await _applySession(value);
      return;
    }
  }

  Future<void> _applySession(String? sessionId) async {
    _sessionId = sessionId;
    _sessionLoaded = true;
    await session.write(sessionId);
  }
}

/// 错误态里贴一小段原始响应体，够定位又不至于刷屏。
String snippet(String body) {
  final text = body.trim();
  if (text.isEmpty) return '(响应体为空)';
  return text.length <= 300 ? text : '${text.substring(0, 300)}…';
}
