import 'dart:async';

import 'package:radar/api.dart';
import 'package:radar/feed_query.dart';
import 'package:radar/models.dart';

/// 测试用的假接口：记录调用、按需返回数据或抛错，不碰网络。
class FakeRadarApi implements RadarApi {
  FakeRadarApi({
    this.siteMode = 'selfhost',
    List<RadarItem>? items,
    Taxonomy? taxonomy,
  })  : itemList = items ?? const [],
        taxonomyData = taxonomy ?? fakeTaxonomy();

  @override
  String get baseUrl => 'http://radar.test';

  String siteMode;
  List<RadarItem> itemList;
  Taxonomy taxonomyData;
  /// `fetchTaxonomyJson()` 的原始回包；null 时回落到 [fakeTaxonomyJson]。
  Map<String, dynamic>? taxonomyJsonOverride;
  bool loggedIn = false;
  AppUser? user;

  /// 站点配了哪些第三方登录方式（登录页据此决定显示几个入口）。
  bool oauthConfigured = false;
  bool githubConfigured = false;
  int minTrustLevel = 0;

  /// 站点开了登录墙（LOGIN_REQUIRED=1）：游客拿 bootstrap 能成，但 taxonomy 是 401。
  bool loginWall = false;
  bool loginEnabled = true;

  /// `taxonomy()` 被调了几次：用来断言「登录墙下的游客不该去拉词表」。
  int taxonomyCalls = 0;

  /// 第三方登录换会话时收到的交接码与 PKCE verifier，按顺序记录。
  final List<String> exchangedCodes = [];
  final List<String> exchangedVerifiers = [];

  /// 抛错开关：设置后对应接口直接抛 [ApiFailure]。
  String? bootstrapError;
  /// 抛非 [ApiFailure]（模拟 `_json` 直接抛 HttpException / SocketException 这类未包装异常）。
  Object? bootstrapThrow;
  String? taxonomyError;
  String? itemsError;
  /// 设置后 `patchState` 一律抛这个错误；[patchFailIds] 只让指定条目失败。
  String? patchError;
  Set<int> patchFailIds = <int>{};
  /// `item(id)` 的额外钩子：验证 drain 串行/重入。
  Future<void> Function(int id)? onItemFetch;

  /// 每个条目的详情（`item(id)` 用）；缺省时按 [itemList] 里那条返回。
  final Map<int, RadarItem> details = {};

  final List<FeedQuery> itemQueries = [];
  final List<String> loggedOutCalls = [];
  final List<({String username, String password})> loginCalls = [];
  final List<({int id, bool? starred, bool? read, bool? hidden})> patches = [];

  /// 让 `items()` 挂起，用来验证「旧响应不覆盖新结果」。
  final List<Completer<void>> itemGates = [];

  @override
  Future<SiteBootstrap> bootstrap() async {
    if (bootstrapThrow != null) throw bootstrapThrow!;
    if (bootstrapError != null) throw ApiFailure(bootstrapError!);
    return SiteBootstrap(
      siteMode: siteMode,
      loginEnabled: loginEnabled,
      // 登录墙只对「没登录的访客」生效，和真服务端一致
      loginRequired: loginWall && !loggedIn,
      isAdmin: false,
      user: loggedIn ? (user ?? const AppUser(id: 1, username: 'tester', name: '测试账号')) : null,
      guestHiddenCategories: siteMode == 'public' ? const ['pan', 'course'] : const [],
      oauthConfigured: oauthConfigured,
      githubConfigured: githubConfigured,
      minTrustLevel: minTrustLevel,
    );
  }

  @override
  Future<Taxonomy> taxonomy() async {
    taxonomyCalls += 1;
    // 登录墙生效时，真服务端对游客的 /api/taxonomy 是 401；这里照实模拟，
    // 好让「首屏顺序」这类问题在测试里就能暴露，而不是只在真机上
    if (loginWall && !loggedIn) {
      throw const ApiFailure('HTTP 401 Unauthorized\nhttp://radar.test/api/taxonomy\n\n登录后才能访问', status: 401);
    }
    if (taxonomyError != null) throw ApiFailure(taxonomyError!);
    return taxonomyData;
  }

  @override
  Future<ItemPage> items(FeedQuery query) async {
    itemQueries.add(query);
    if (itemGates.isNotEmpty) {
      await itemGates.removeAt(0).future;
    }
    if (itemsError != null) throw ApiFailure(itemsError!);
    // 和真服务端一样按 offset/limit 切片：不然分页逻辑在测试里根本没被走到。
    final start = query.offset.clamp(0, itemList.length);
    final end = (start + query.limit).clamp(start, itemList.length);
    return ItemPage(
      total: itemList.length,
      items: itemList.sublist(start, end),
      offset: query.offset,
      limit: query.limit,
    );
  }

  @override
  Future<RadarItem> item(int id) async {
    if (onItemFetch != null) await onItemFetch!(id);
    final detail = details[id];
    if (detail != null) return detail;
    for (final candidate in itemList) {
      if (candidate.id == id) return candidate;
    }
    throw ApiFailure('HTTP 404 Not Found\n/api/items/$id');
  }

  @override
  Future<List<SourceOption>> sources() async {
    return const [SourceOption(id: 'epic-free', name: 'Epic 喜加一', items: 12)];
  }

  @override
  Future<AppUser> login(String username, String password) async {
    loginCalls.add((username: username, password: password));
    if (password == 'wrong') throw const ApiFailure('HTTP 401 Unauthorized\n/api/auth/password/login\n\n用户名或密码错误');
    loggedIn = true;
    final logged = AppUser(id: 1, username: username);
    user = logged;
    return logged;
  }

  @override
  Future<AppUser> completeThirdPartyLogin(String code, String verifier) async {
    exchangedCodes.add(code);
    exchangedVerifiers.add(verifier);
    if (code == 'expired') {
      throw const ApiFailure('HTTP 401 Unauthorized\nhttp://radar.test/api/auth/app/exchange\n\n登录凭证已过期，请重新登录');
    }
    loggedIn = true;
    final logged = AppUser(id: 9, username: 'oauth-user');
    user = logged;
    return logged;
  }

  /// 模拟「登出请求网络失败」：与真实现一致，本地会话照样先清掉，再把异常抛出去。
  String? logoutError;

  @override
  Future<void> logout() async {
    loggedOutCalls.add('logout');
    loggedIn = false;
    user = null;
    if (logoutError != null) throw ApiFailure(logoutError!);
  }

  @override
  Future<ItemState> patchState(int id, {bool? starred, bool? read, bool? hidden}) async {
    patches.add((id: id, starred: starred, read: read, hidden: hidden));
    if (patchError != null) throw ApiFailure(patchError!);
    if (patchFailIds.contains(id)) throw ApiFailure('HTTP 500\n/api/me/items/$id\n\n内部错误');
    if (!loggedIn) throw const ApiFailure('需要登录', status: 401, needLogin: true);
    return ItemState(id: id, starred: starred ?? false, read: read ?? false, hidden: hidden ?? false);
  }

  /* -------------------- 个人推送（App 通道） -------------------- */

  /// 出厂默认的五项口径，与服务端 `DEFAULT_SETTINGS` 一致（GET 回包里的 `defaults`）。
  MyPushSettings pushDefaults = const MyPushSettings(
    kinds: ['freebie'],
    obtainModes: ['free'],
    categories: [],
    instantScore: 70,
    batchScore: 60,
  );

  MyPushSettings pushSettings = const MyPushSettings(
    kinds: ['freebie'],
    obtainModes: ['free'],
    categories: [],
    instantScore: 70,
    batchScore: 60,
    deliverVia: 'app',
    enabled: false,
  );

  /// 「全站规则」：`copyFromGlobal` 与「复制全站规则」按钮的取值来源。
  MyPushSettings globalPush = const MyPushSettings(
    kinds: ['freebie', 'deal'],
    obtainModes: ['free', 'conditional', 'lottery', 'trial', 'promo', 'paid'],
    categories: ['game', 'software'],
    instantScore: 88,
    batchScore: 66,
    deliverVia: 'app',
    enabled: true,
  );

  /// 收到的 PATCH 体（按顺序），用来断言「提交了哪些键」。
  final List<Map<String, dynamic>> pushPatches = [];

  /// 当前保存的频道过滤项（`channelFilters`）。
  List<Map<String, dynamic>> pushChannelFilters = const [];
  int pushGets = 0;
  int previewCalls = 0;

  /// 试算候选条目的分数：命中数 = 不低于 `instantScore` 的条数，改阈值时数字会变。
  List<int> previewScores = const [95, 92, 88, 84, 80, 76, 72, 68, 64, 60];

  /// 试算返回的攒批条数与 `caps.batchIntervalMin`（0 = 攒批功能关着）。
  int previewBatchTotal = 10;
  int previewBatchIntervalMin = 30;

  void _requireLoginForPush() {
    if (loggedIn) return;
    throw const ApiFailure(
      'HTTP 401 Unauthorized\nhttp://radar.test/api/me/push\n\n需要登录后才能配置个人推送',
      status: 401,
      needLogin: true,
    );
  }

  List<String> _patchedList(Object? raw, List<String> fallback) =>
      raw is List ? raw.whereType<String>().toList(growable: false) : fallback;

  @override
  Future<MyPushConfig> getMyPush() async {
    pushGets += 1;
    _requireLoginForPush();
    return MyPushConfig(
      settings: pushSettings,
      defaults: pushDefaults,
      channel: pushSettings.deliverVia,
      enabled: pushSettings.enabled,
    );
  }

  @override
  Future<MyPushConfig> patchMyPush(Map<String, dynamic> patch) async {
    pushPatches.add(Map<String, dynamic>.from(patch));
    _requireLoginForPush();
    final cur = pushSettings;
    final nextEnabled = (patch['enabled'] as bool?) ?? cur.enabled;
    final nextVia = (patch['deliverVia'] as String?) ?? cur.deliverVia;
    // 服务端强护栏：开着推送换通道一律 400（任何方向）。App 的流程必须自己拆两步。
    if (nextVia != cur.deliverVia && nextEnabled) {
      throw const ApiFailure(
        'HTTP 400 Bad Request\nhttp://radar.test/api/me/push\n\n'
        '请先关闭推送 → 切换通道 → 再开启推送（通道在开启状态下不能直接切换）',
        status: 400,
        code: 'channel_locked',
      );
    }
    // 服务端语义：copyFromGlobal 与通道无关，整份覆盖五项；不改通道也不改开关。
    final adopted = patch['copyFromGlobal'] == true;
    final rules = adopted ? globalPush : cur;
    final instant =
        adopted ? rules.instantScore : ((patch['instantScore'] as num?)?.toInt() ?? rules.instantScore);
    var batch = adopted ? rules.batchScore : ((patch['batchScore'] as num?)?.toInt() ?? rules.batchScore);
    if (!adopted && patch['instantScore'] != null && patch['batchScore'] == null) {
      // 与服务端一致：只改即时门槛时按出厂比例（batchScore/instantScore = 60/70）重算攒批门槛
      batch = (instant * pushDefaults.batchScore / pushDefaults.instantScore).round();
    }
    if (batch > instant) batch = instant;

    if (patch.containsKey('channelFilters')) {
      final rawFilters = patch['channelFilters'];
      pushChannelFilters = rawFilters is List
          ? rawFilters.whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList(growable: false)
          : const [];
    }
    pushSettings = MyPushSettings(
      kinds: adopted ? rules.kinds : _patchedList(patch['kinds'], cur.kinds),
      obtainModes: adopted ? rules.obtainModes : _patchedList(patch['obtainModes'], cur.obtainModes),
      categories: adopted ? rules.categories : _patchedList(patch['categories'], cur.categories),
      instantScore: instant,
      batchScore: batch,
      deliverVia: nextVia,
      enabled: nextEnabled,
    );
    return MyPushConfig(
      settings: pushSettings,
      adopted: adopted,
      defaults: pushDefaults,
      channel: nextVia,
      enabled: nextEnabled,
    );
  }

  Map<String, dynamic> _pushConfigJson(MyPushConfig cfg, {bool adopted = false}) => {
        'config': {'enabled': cfg.enabled, 'settings': _settingsJson(cfg.settings)},
        'settings': _settingsJson(cfg.settings),
        'adopted': adopted,
        'defaults': cfg.defaults == null ? null : _settingsJson(cfg.defaults!),
        'channel': cfg.channel,
      };

  Map<String, dynamic> _settingsJson(MyPushSettings settings) => {
        'kinds': settings.kinds,
        'obtainModes': settings.obtainModes,
        'categories': settings.categories,
        'instantScore': settings.instantScore,
        'batchScore': settings.batchScore,
        'deliverVia': settings.deliverVia,
        'enabled': settings.enabled,
        'channelFilters': pushChannelFilters,
      };

  @override
  Future<Map<String, dynamic>> pushConfigJson({Map<String, dynamic>? patch}) async {
    if (patch == null) return _pushConfigJson(await getMyPush());
    final cfg = await patchMyPush(patch);
    return _pushConfigJson(cfg, adopted: patch['copyFromGlobal'] == true);
  }

  @override
  Future<Map<String, dynamic>> fetchTaxonomyJson() async => taxonomyJsonOverride ?? fakeTaxonomyJson();

  @override
  Future<PushPreview> previewMyPush({int limit = 12}) async {
    previewCalls += 1;
    _requireLoginForPush();
    // 与服务端语义一致：`matched` 是「通过规则筛选」的条数（不随最低分变），
    // `instantTotal` 才是够格即时推送的条数（最低分一动它就变）。
    final instant = previewScores.where((score) => score >= pushSettings.instantScore).length;
    return PushPreview(
      matched: previewScores.length,
      scanned: previewScores.length,
      instantTotal: instant,
      batchTotal: previewBatchTotal,
      batchIntervalMin: previewBatchIntervalMin,
    );
  }

  // ── Phase 4 新增接口的假数据与记录 ──────────────────────────────────────────

  HotReport hotReport = const HotReport(windowHours: 24, scope: 'all', scanned: 0);
  String? hotError;
  final List<({int hours, String scope})> hotCalls = [];

  List<DigestSummary> digestList = const [];
  final Map<String, DigestDetail> digestDetails = {};
  String? digestsError;

  List<ExternalProviderInfo> providerList = const [
    ExternalProviderInfo(id: 'demo-search', label: '示例检索源', builtin: true, enabled: true),
  ];
  ExternalSearchResponse externalResult = const ExternalSearchResponse();
  String? externalError;
  final List<({String query, List<String> providerIds, bool refresh})> externalCalls = [];

  List<UserSubscription> subscriptionList = [];
  final List<String> addedSubscriptions = [];
  final List<int> deletedSubscriptions = [];

  List<UserBlockRule> blockRuleList = [];
  int totalBlocked = 0;
  final List<String> addedBlockRules = [];
  final List<({int id, bool enabled})> toggledBlockRules = [];
  final List<int> deletedBlockRules = [];

  final List<({String? currentPassword, String newPassword})> passwordCalls = [];
  String? passwordError;

  List<BotTokenView> botTokenList = [];
  int _nextBotTokenId = 1;
  final List<String> createdBotTokenNames = [];
  final List<int> rotatedBotTokenIds = [];
  final List<int> revokedBotTokenIds = [];

  @override
  Future<HotReport> hot({int hours = 24, String scope = 'all'}) async {
    hotCalls.add((hours: hours, scope: scope));
    if (hotError != null) throw ApiFailure(hotError!);
    return hotReport;
  }

  @override
  Future<List<DigestSummary>> digests() async {
    if (digestsError != null) throw ApiFailure(digestsError!);
    return digestList;
  }

  @override
  Future<DigestDetail> digest(String date) async {
    if (digestsError != null) throw ApiFailure(digestsError!);
    return digestDetails[date] ?? DigestDetail(date: date, text: '', count: 0);
  }

  @override
  Future<List<ExternalProviderInfo>> externalProviders() async {
    if (externalError != null) throw ApiFailure(externalError!);
    return providerList;
  }

  @override
  Future<ExternalSearchResponse> externalSearch(
    String query, {
    List<String> providerIds = const [],
    bool refresh = false,
    void Function(ExternalProviderResult result)? onProvider,
  }) async {
    externalCalls.add((query: query, providerIds: providerIds, refresh: refresh));
    if (externalError != null) throw ApiFailure(externalError!);
    for (final provider in externalResult.providers) {
      onProvider?.call(provider);
    }
    return externalResult;
  }

  @override
  Future<List<UserSubscription>> getSubscriptions() async {
    _requireLoginForPush();
    return List<UserSubscription>.unmodifiable(subscriptionList);
  }

  @override
  Future<List<UserSubscription>> addSubscription(String keyword) async {
    _requireLoginForPush();
    addedSubscriptions.add(keyword);
    final nextId = subscriptionList.isEmpty ? 1 : subscriptionList.last.id + 1;
    subscriptionList = [
      ...subscriptionList,
      UserSubscription(id: nextId, keyword: keyword.trim(), createdAt: DateTime(2026, 12, 24)),
    ];
    return List<UserSubscription>.unmodifiable(subscriptionList);
  }

  @override
  Future<List<UserSubscription>> deleteSubscription(int id) async {
    _requireLoginForPush();
    deletedSubscriptions.add(id);
    subscriptionList = subscriptionList.where((s) => s.id != id).toList();
    return List<UserSubscription>.unmodifiable(subscriptionList);
  }

  @override
  Future<BlockRulesOverview> getBlockRules() async {
    _requireLoginForPush();
    return BlockRulesOverview(rules: List<UserBlockRule>.unmodifiable(blockRuleList), totalBlocked: totalBlocked);
  }

  @override
  Future<void> addBlockRule(String pattern, {String scope = 'all'}) async {
    _requireLoginForPush();
    addedBlockRules.add(pattern);
    final nextId = blockRuleList.isEmpty ? 1 : blockRuleList.last.id + 1;
    blockRuleList = [
      ...blockRuleList,
      UserBlockRule(id: nextId, pattern: pattern.trim(), scope: scope, enabled: true, createdAt: DateTime(2026, 12, 24)),
    ];
  }

  @override
  Future<void> toggleBlockRule(int id, bool enabled) async {
    _requireLoginForPush();
    toggledBlockRules.add((id: id, enabled: enabled));
    blockRuleList = blockRuleList
        .map((r) => r.id == id
            ? UserBlockRule(
                id: r.id,
                pattern: r.pattern,
                mode: r.mode,
                scope: r.scope,
                enabled: enabled,
                hits: r.hits,
                createdAt: r.createdAt,
              )
            : r)
        .toList();
  }

  @override
  Future<void> deleteBlockRule(int id) async {
    _requireLoginForPush();
    deletedBlockRules.add(id);
    blockRuleList = blockRuleList.where((r) => r.id != id).toList();
  }

  @override
  Future<int> setPassword({String? currentPassword, required String newPassword}) async {
    _requireLoginForPush();
    passwordCalls.add((currentPassword: currentPassword, newPassword: newPassword));
    if (passwordError != null) throw ApiFailure(passwordError!);
    return 1;
  }

  @override
  Future<List<BotTokenView>> listBotTokens() async {
    _requireLoginForPush();
    return List<BotTokenView>.unmodifiable(botTokenList);
  }

  @override
  Future<CreatedBotToken> createBotToken(String name) async {
    _requireLoginForPush();
    createdBotTokenNames.add(name);
    final id = _nextBotTokenId++;
    final token = 'frbot_fake_${id}_secret';
    final view = BotTokenView(
      id: id,
      name: name.trim().isEmpty ? '我的 Bot' : name.trim(),
      tokenMask: 'frbot_...ecret',
      userId: 1,
      createdAt: DateTime(2026, 12, 24),
    );
    botTokenList = [view, ...botTokenList];
    return CreatedBotToken(token: token, view: view);
  }

  @override
  Future<CreatedBotToken> rotateBotToken(int id) async {
    _requireLoginForPush();
    rotatedBotTokenIds.add(id);
    final token = 'frbot_rotated_${id}_secret';
    final existing = botTokenList.firstWhere(
      (t) => t.id == id,
      orElse: () => BotTokenView(id: id, name: 'Bot', tokenMask: 'frbot_...ecret'),
    );
    final view = BotTokenView(
      id: existing.id,
      name: existing.name,
      tokenMask: 'frbot_...rot$id',
      userId: existing.userId,
      createdAt: existing.createdAt,
    );
    botTokenList = botTokenList.map((t) => t.id == id ? view : t).toList();
    return CreatedBotToken(token: token, view: view);
  }

  @override
  Future<void> revokeBotToken(int id) async {
    _requireLoginForPush();
    revokedBotTokenIds.add(id);
    botTokenList = botTokenList
        .map((t) => t.id == id
            ? BotTokenView(
                id: t.id,
                name: t.name,
                tokenMask: t.tokenMask,
                userId: t.userId,
                createdAt: t.createdAt,
                revokedAt: DateTime(2026, 12, 24),
                revoked: true,
              )
            : t)
        .toList();
  }
}

/// 与 `/api/taxonomy` 真实回包同构的最小子集。
Map<String, dynamic> fakeTaxonomyJson() => {
      'categories': [
        {'key': 'game', 'label': '游戏'},
        {'key': 'software', 'label': '软件'},
      ],
      'kinds': [
        {'key': 'freebie', 'label': '白嫖福利'},
        {'key': 'news', 'label': '重要新闻'},
      ],
      'obtains': [
        {'key': 'free', 'label': '直接白嫖'},
        {'key': 'conditional', 'label': '有条件'},
        {'key': 'lottery', 'label': '抽奖'},
        {'key': 'trial', 'label': '试用/限时'},
        {'key': 'promo', 'label': '推广/广告'},
        {'key': 'paid', 'label': '需付费'},
      ],
      'channels': [
        {
          'key': 'verified',
          'label': '真福利',
          'categories': ['game', 'software'],
          'exclude': <String>[],
          'visible': true,
          'order': 0,
        },
        {
          'key': 'news',
          'label': '重要新闻',
          'categories': ['news'],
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
        },
      ],
    };

/// 与 `/api/taxonomy` 真实回包同构的最小子集。
Taxonomy fakeTaxonomy() => Taxonomy.fromJson(fakeTaxonomyJson());

/// 一条与真实 `/api/items` 回包字段一致的条目。
RadarItem fakeItem({
  int id = 1,
  String title = 'Epic 喜加一：Alan Wake 2',
  String? category = 'game',
  String? kind = 'freebie',
  String? summary = '限时免费领取，截止到本周末。',
  String? content,
  List<String> tags = const ['epic', '限免'],
  DateTime? publishedAt,
  bool starred = false,
  bool read = false,
}) {
  return RadarItem(
    id: id,
    title: title,
    sourceId: 'epic-free',
    category: category,
    kind: kind,
    url: 'https://store.epicgames.com/p/alan-wake-2',
    summary: summary,
    content: content,
    tags: tags,
    publishedAt: publishedAt ?? DateTime(2026, 12, 10, 9, 30),
    starred: starred,
    read: read,
  );
}
