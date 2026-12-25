import 'package:flutter_test/flutter_test.dart';
import 'package:radar/api.dart';
import 'package:radar/app_state.dart';
import 'package:radar/storage.dart';

import 'package:radar/feed_query.dart';
import 'package:radar/models.dart';
import 'support/fake_api.dart';

import 'package:radar/auth_links.dart';
void main() {
  test('换接口地址：换一套 API 与会话，旧站点的会话/游客已读不跟过去', () async {
    final store = MemoryKeyValueStore();
    final apis = <String, FakeRadarApi>{};
    final sessions = <String, MemorySessionCookieStore>{};
    final state = AppState(
      prefs: LocalPrefs(store),
      baseUrl: 'http://a.test',
      apiFactory: (baseUrl, _) => apis.putIfAbsent(baseUrl, FakeRadarApi.new),
      sessionFactory: (siteKey) => sessions.putIfAbsent(siteKey, MemorySessionCookieStore.new),
    );
    await state.start();

    // A 站：先有会话和一条本地已读。
    await sessions['http://a.test']!.write('session-of-a');
    await state.setRead(fakeItem(id: 7), true);
    expect(state.guestReadIds, {7});

    await state.changeBaseUrl('http://b.test/'); // 尾斜杠要被 normalize 掉
    expect(state.baseUrl, 'http://b.test');
    expect(state.api, same(apis['http://b.test']));
    expect(await sessions['http://b.test']!.read(), isNull);
    expect(state.guestReadIds, isEmpty);
    // A 站的记录仍然在，切回去还能读到。
    expect(await LocalPrefs(store).readGuestReadIds('http://a.test'), {7});
  });

  test('登录/登出切换身份；登录失败不改变登录态', () async {
    final api = FakeRadarApi();
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore(),
    );
    await state.start();
    expect(state.isLoggedIn, isFalse);
    expect(state.isRead(fakeItem(read: true)), isFalse, reason: '游客不看服务端的 starred/read');

    await expectLater(
      state.login('lan', 'wrong'),
      throwsA(isA<ApiFailure>().having((error) => error.message, 'message', contains('用户名或密码错误'))),
    );
    expect(state.isLoggedIn, isFalse);

    await state.login('lan', 'secret');
    expect(state.isLoggedIn, isTrue);
    expect(state.user?.username, 'lan');
    expect(state.isRead(fakeItem(read: true)), isTrue, reason: '登录后以服务端状态为准');

    await state.logout();
    expect(state.isLoggedIn, isFalse);
    expect(api.loggedOutCalls, ['logout']);
  });

  test('登录墙：bootstrap 说需要登录且没有身份时才拦', () async {
    final api = FakeRadarApi(siteMode: 'public');
    // FakeRadarApi 的 loginRequired 是 false，这里用一个直接返回 true 的子类替身。
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => _LoginRequiredApi(api),
      sessionFactory: (_) => MemorySessionCookieStore(),
    );
    await state.start();
    expect(state.loginRequired, isTrue);

    await state.login('lan', 'secret');
    expect(state.loginRequired, isFalse);
  });

  test('第三方登录：verifier 落盘并随兑换发出去；用过一次就报凭据丢失（PKCE 防重放）', () async {
    final api = FakeRadarApi();
    final verifiers = MemoryPkceVerifierStore();
    final state = AppState(
      prefs: LocalPrefs(MemoryKeyValueStore()),
      baseUrl: 'http://radar.test',
      apiFactory: (_, _) => api,
      sessionFactory: (_) => MemorySessionCookieStore(),
      verifierFactory: (_) => verifiers,
    );
    await state.start();

    final url = Uri.parse(await state.beginThirdPartyLogin('linuxdo'));
    expect(url.path, '/api/auth/linuxdo/login');
    expect(url.queryParameters['app'], '1');
    expect(url.queryParameters['challenge'], hasLength(43));

    final user = await state.completeThirdPartyLogin('one-time');
    expect(user.username, 'oauth-user');
    expect(state.isLoggedIn, isTrue);
    expect(api.exchangedCodes, ['one-time']);
    expect(api.exchangedVerifiers.single, hasLength(43));

    // 同一条 deep link 再来一次：本地 verifier 已经用掉，兑换请求根本不该发出去
    await expectLater(
      state.completeThirdPartyLogin('one-time'),
      throwsA(isA<ApiFailure>().having((error) => error.message, 'message', contains('PKCE'))),
    );
    expect(api.exchangedCodes, ['one-time'], reason: '没有 verifier 就不该打兑换接口');
  });
}

/// 让 bootstrap 报「需要登录」的包装：其余接口照旧走 [FakeRadarApi]。
class _LoginRequiredApi implements RadarApi {
  _LoginRequiredApi(this.inner);

  final FakeRadarApi inner;

  @override
  String get baseUrl => inner.baseUrl;

  @override
  Future<SiteBootstrap> bootstrap() async {
    final base = await inner.bootstrap();
    return SiteBootstrap(
      siteMode: base.siteMode,
      loginEnabled: base.loginEnabled,
      loginRequired: base.user == null,
      isAdmin: base.isAdmin,
      user: base.user,
      guestHiddenCategories: base.guestHiddenCategories,
    );
  }

  @override
  Future<Taxonomy> taxonomy() => inner.taxonomy();

  @override
  Future<Map<String, dynamic>> fetchTaxonomyJson() => inner.fetchTaxonomyJson();

  @override
  Future<ItemPage> items(FeedQuery query) => inner.items(query);

  @override
  Future<RadarItem> item(int id) => inner.item(id);

  @override
  Future<List<SourceOption>> sources() => inner.sources();

  @override
  Future<AppUser> login(String username, String password) => inner.login(username, password);

  @override
  Future<AppUser> completeThirdPartyLogin(String code, String verifier) =>
      inner.completeThirdPartyLogin(code, verifier);

  @override
  Future<void> logout() => inner.logout();

  @override
  Future<ItemState> patchState(int id, {bool? starred, bool? read, bool? hidden}) =>
      inner.patchState(id, starred: starred, read: read, hidden: hidden);

  @override
  Future<MyPushConfig> getMyPush() => inner.getMyPush();

  @override
  Future<MyPushConfig> patchMyPush(Map<String, dynamic> patch) => inner.patchMyPush(patch);

  @override
  Future<Map<String, dynamic>> pushConfigJson({Map<String, dynamic>? patch}) => inner.pushConfigJson(patch: patch);

  @override
  Future<PushPreview> previewMyPush({int limit = 12}) => inner.previewMyPush(limit: limit);

  @override
  Future<HotReport> hot({int hours = 24, String scope = 'all'}) => inner.hot(hours: hours, scope: scope);

  @override
  Future<List<DigestSummary>> digests() => inner.digests();

  @override
  Future<DigestDetail> digest(String date) => inner.digest(date);

  @override
  Future<List<ExternalProviderInfo>> externalProviders() => inner.externalProviders();

  @override
  Future<ExternalSearchResponse> externalSearch(
    String query, {
    List<String> providerIds = const [],
    bool refresh = false,
    void Function(ExternalProviderResult result)? onProvider,
  }) =>
      inner.externalSearch(query, providerIds: providerIds, refresh: refresh, onProvider: onProvider);

  @override
  Future<List<UserSubscription>> getSubscriptions() => inner.getSubscriptions();

  @override
  Future<List<UserSubscription>> addSubscription(String keyword) => inner.addSubscription(keyword);

  @override
  Future<List<UserSubscription>> deleteSubscription(int id) => inner.deleteSubscription(id);

  @override
  Future<BlockRulesOverview> getBlockRules() => inner.getBlockRules();

  @override
  Future<void> addBlockRule(String pattern, {String scope = 'all'}) => inner.addBlockRule(pattern, scope: scope);

  @override
  Future<void> toggleBlockRule(int id, bool enabled) => inner.toggleBlockRule(id, enabled);

  @override
  Future<void> deleteBlockRule(int id) => inner.deleteBlockRule(id);

  @override
  Future<int> setPassword({String? currentPassword, required String newPassword}) =>
      inner.setPassword(currentPassword: currentPassword, newPassword: newPassword);

  @override
  Future<List<BotTokenView>> listBotTokens() => inner.listBotTokens();

  @override
  Future<CreatedBotToken> createBotToken(String name) => inner.createBotToken(name);

  @override
  Future<CreatedBotToken> rotateBotToken(int id) => inner.rotateBotToken(id);

  @override
  Future<void> revokeBotToken(int id) => inner.revokeBotToken(id);
}
