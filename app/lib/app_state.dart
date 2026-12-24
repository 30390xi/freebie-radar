import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'app_config.dart';
import 'auth_links.dart';
import 'feed_query.dart';
import 'models.dart';
import 'push_notifications.dart';
import 'push_socket.dart';
import 'storage.dart';


/// 「新条目提醒」的真实有效状态：区分「用户主动关闭」与「系统通知权限未授予」。
enum PushAlertState { disabledByUser, permissionDenied, waitingLogin, active }
/// 通知快捷动作成功后的状态变更事件：只用来刷新前台 UI（收藏 → applyItemState，
/// 关闭 → removeItem），不携带导航语义，与 [AppState.pushOpenItems] 分开。
class PushItemStateChanged {
  const PushItemStateChanged({required this.itemId, required this.action});

  final int itemId;

  /// 已成功执行的快捷动作：`star` / `hide`。
  final String action;
}

/// 创建长连接客户端；测试注入假连接时替换它。
typedef PushSocketFactory = PushSocketClient Function({
  required String baseUrl,
  required SessionCookieStore session,
  required void Function(PushItem item) onItem,
});

/// 全局状态：接口地址、站点身份、词表/频道、游客已读。
///
/// 只有「跨页面共享」的东西放这里；一页列表的加载、分页、筛选在 `FeedController`，
/// 详情页自己的状态在详情页。这样下拉刷新不会牵动别的页面重建。

class AppState extends ChangeNotifier {
  AppState({
    required this.prefs,
    required String baseUrl,
    RadarApi Function(String baseUrl, SessionCookieStore session)? apiFactory,
    SessionCookieStore Function(String siteKey)? sessionFactory,
    PkceVerifierStore Function(String siteKey)? verifierFactory,
    PushNotificationHost? pushHost,
    PushSocketFactory? pushSocketFactory,
  })  : _apiFactory = apiFactory ?? _defaultApiFactory,
        _sessionFactory = sessionFactory ?? _defaultSessionFactory,
        _verifierFactory = verifierFactory ?? _defaultVerifierFactory,
        _pushHost = pushHost ?? AndroidPushNotificationHost(),
        _pushSocketFactory = pushSocketFactory ?? _defaultPushSocketFactory,
        _baseUrl = AppConfig.normalize(baseUrl) {
    _rebuildApi();
  }

  /// 从本地偏好里读接口地址后建状态；读不到就用编译期默认值。
  static Future<AppState> create({
    LocalPrefs? prefs,
    RadarApi Function(String, SessionCookieStore)? apiFactory,
    SessionCookieStore Function(String)? sessionFactory,
    PkceVerifierStore Function(String)? verifierFactory,
  }) async {
    final store = prefs ?? LocalPrefs(PrefsKeyValueStore());
    final saved = await store.readBaseUrl();
    return AppState(
      prefs: store,
      baseUrl: saved == null || saved.isEmpty ? AppConfig.defaultBaseUrl : saved,
      apiFactory: apiFactory,
      sessionFactory: sessionFactory,
      verifierFactory: verifierFactory,
    );
  }

  /// 启动时把本地存过的接口地址同步过来。
  ///
  /// 先按编译期默认值同步建状态（首帧不用等 prefs），再切到用户改过的地址；
  /// 没存过就什么都不做，避免白跑一次 `changeBaseUrl`。
  Future<void> applyStoredBaseUrl() async {
    final saved = await prefs.readBaseUrl();
    if (saved == null || saved.isEmpty) return;
    await changeBaseUrl(saved);
  }

  static RadarApi _defaultApiFactory(String baseUrl, SessionCookieStore session) =>
      HttpRadarApi(baseUrl: baseUrl, session: session);

  static SessionCookieStore _defaultSessionFactory(String siteKey) =>
      SecureSessionStore(key: 'radar_session|$siteKey');

  /// PKCE verifier 按站点分开存：A 站发起的登录不能在 B 站兑换。
  static PkceVerifierStore _defaultVerifierFactory(String siteKey) =>
      SecurePkceVerifierStore(key: 'radar_pkce|$siteKey');

  static PushSocketClient _defaultPushSocketFactory({
    required String baseUrl,
    required SessionCookieStore session,
    required void Function(PushItem item) onItem,
  }) =>
      PushSocketClient(baseUrl: baseUrl, session: session, onItem: onItem);

  final LocalPrefs prefs;
  final RadarApi Function(String baseUrl, SessionCookieStore session) _apiFactory;
  final SessionCookieStore Function(String siteKey) _sessionFactory;
  final PkceVerifierStore Function(String siteKey) _verifierFactory;
  final PushNotificationHost _pushHost;
  final PushSocketFactory _pushSocketFactory;

  String _baseUrl;
  late RadarApi _api;
  late SessionCookieStore _session;
  late PkceVerifierStore _verifiers;

  Taxonomy? _taxonomy;
  String? _taxonomyError;
  SiteBootstrap? _bootstrap;
  String? _bootstrapError;
  Set<int> _guestReadIds = <int>{};
  String? _lastPreset;
  List<SourceOption>? _sources;
  String? _sourcesError;
  bool _loading = true;
  bool _pushAlertsEnabled = false;
  PushPermissionStatus _pushPermission = PushPermissionStatus.unknown;
  bool _pushBlockedByPermission = false;
  ThemeMode _themeMode = ThemeMode.system;
  bool _pushCatchUpRan = false;
  int _lastSeenPushItemId = 0;
  PushSocketClient? _pushSocket;
  final StreamController<int> _pushOpenItems = StreamController<int>.broadcast();
  final StreamController<String> _pushNotices = StreamController<String>.broadcast();
  final StreamController<PushItemStateChanged> _pushItemStateChanges = StreamController<PushItemStateChanged>.broadcast();
  final StreamController<PushItem> _pushNewItems = StreamController<PushItem>.broadcast();
  int? _queuedPushItemId;
  final List<PushItemStateChanged> _queuedPushItemActions = <PushItemStateChanged>[];

  String get baseUrl => _baseUrl;

  RadarApi get api => _api;

  /// 会话存储的命名空间：用接口地址区分不同站点。
  String get siteKey => _baseUrl.toLowerCase();

  Taxonomy? get taxonomy => _taxonomy;

  String? get taxonomyError => _taxonomyError;

  SiteBootstrap? get bootstrap => _bootstrap;

  String? get bootstrapError => _bootstrapError;

  Set<int> get guestReadIds => _guestReadIds;

  /// 上次停留的频道；换设备/重启后接着看。
  String? get lastPreset => _lastPreset;

  Future<void> rememberPreset(String preset) async {
    if (_lastPreset == preset) return;
    _lastPreset = preset;
    await prefs.writeLastPreset(preset);
  }

  List<SourceOption>? get sources => _sources;

  String? get sourcesError => _sourcesError;

  bool get loading => _loading;

  /// 「新条目提醒」开关（设备级）。开着且已登录时才会维持长连接与前台服务。
  bool get pushAlertsEnabled => _pushAlertsEnabled;
  /// 实时读取的系统通知权限状态。
  PushPermissionStatus get pushPermission => _pushPermission;

  /// 用户尝试开启提醒但被系统通知权限拒绝 / 权限在系统设置里被撤回。
  bool get pushBlockedByPermission => _pushBlockedByPermission;

  /// 综合「用户偏好 / 系统通知权限 / 登录态」后的真实提醒状态。
  PushAlertState get pushAlertState {
    if (_pushBlockedByPermission) return PushAlertState.permissionDenied;
    if (!_pushAlertsEnabled) return PushAlertState.disabledByUser;
    if (_pushPermission == PushPermissionStatus.denied) return PushAlertState.permissionDenied;
    if (!isLoggedIn) return PushAlertState.waitingLogin;
    return PushAlertState.active;
  }

  /// 外观主题模式（浅色 / 深色 / 跟随系统），设备级持久化。
  ThemeMode get themeMode => _themeMode;

  Future<void> setThemeMode(ThemeMode mode) async {
    if (_themeMode == mode) return;
    _themeMode = mode;
    await prefs.writeThemeModeName(switch (mode) {
      ThemeMode.light => 'light',
      ThemeMode.dark => 'dark',
      ThemeMode.system => null,
    });
    notifyListeners();
  }

  /// 实时向原生层核对通知权限（如从系统设置返回后调用）。
  Future<PushPermissionStatus> refreshPushPermission() async {
    final status = await _pushHost.checkNotificationPermission();
    var changed = status != _pushPermission;
    _pushPermission = status;
    if (status == PushPermissionStatus.granted && _pushBlockedByPermission) {
      _pushBlockedByPermission = false;
      changed = true;
    } else if (status == PushPermissionStatus.denied && _pushAlertsEnabled) {
      _pushBlockedByPermission = true;
      _pushAlertsEnabled = false;
      await prefs.writePushAlertsEnabled(false);
      await _stopPushAlerts();
      changed = true;
    }
    if (changed) notifyListeners();
    return status;
  }

  /// 打开系统「应用通知设置」页。
  Future<bool> openNotificationSettings() => _pushHost.openNotificationSettings();

  /// 点系统通知要打开的条目 id；由根导航订阅（见 main.dart）。
  Stream<int> get pushOpenItems => _pushOpenItems.stream;

  /// 服务端推来的纯提示帧（`notice`）：只用来弹一句提示，没有条目、没有 id。
  /// 推送设置页订阅它弹 SnackBar；不接 `pushOpenItems`，永远不会跳详情。
  Stream<String> get pushNotices => _pushNotices.stream;

  /// 通知快捷动作（收藏 / 关闭）成功后的状态变更；列表页订阅后同步本地行。
  Stream<PushItemStateChanged> get pushItemStateChanges => _pushItemStateChanges.stream;

  /// 长连接推来的新条目；列表页订阅后做静默增量刷新（不切骨架、不清空旧行）。
  Stream<PushItem> get pushNewItems => _pushNewItems.stream;

  /// 冷启动时通知点击可能早于订阅者：这里取一次排队的 id。
  int? takeQueuedPushItem() {
    final id = _queuedPushItemId;
    _queuedPushItemId = null;
    return id;
  }

  /// 冷启动时通知快捷动作可能早于列表订阅：把排队的事件一次取空。
  List<PushItemStateChanged> takeQueuedPushItemActions() {
    final queued = List<PushItemStateChanged>.of(_queuedPushItemActions);
    _queuedPushItemActions.clear();
    return queued;
  }

  AppUser? get user => _bootstrap?.user;

  bool get isLoggedIn => user != null;

  /// 登录墙生效且当前没登录：整站数据都取不到，只能先登录。
  bool get loginRequired => (_bootstrap?.loginRequired ?? false) && !isLoggedIn && !(_bootstrap?.isAdmin ?? false);

  /// 站点关了登录时，登录入口也没意义。
  bool get loginEnabled => _bootstrap?.loginEnabled ?? true;

  /// 首屏要用的三件事都拿到了才让列表去取数。
  bool get ready => !_loading && _taxonomy != null && _bootstrap != null;

  /// 首次加载：先游客偏好，再站点信息，最后按身份决定要不要拉词表。
  ///
  /// 顺序不能换也不能并行：站点开了登录墙（`LOGIN_REQUIRED=1`）时，未登录访客请求
  /// `/api/taxonomy` 会被 401，并行拉会让首屏先落到「初始化失败」而不是登录页。
  Future<void> start() async {
    _loading = true;
    notifyListeners();
    await _loadThemeMode();
    await _loadGuestRead();
    await _loadBootstrap();
    await _syncTaxonomy(force: false);
    await _initPushAlerts();
    _loading = false;
    notifyListeners();
    await _syncPushAlerts();
  }

  /// 把原生侧冷启动留下的通知快捷动作按顺序执行。未登录时不抽干队列：
  /// bootstrap 失败/会话过期时抽干会永久丢掉动作，等 reload / 登录成功后再 drain。
  ///
  /// 顺序 await：多条动作按入队顺序执行，且不并发写接口；单条失败在
  /// [_runNotificationAction] 内部吞掉，不阻断后续。
  bool _drainingNotificationActions = false;

  Future<void> _drainPendingNotificationActions() async {
    if (!isLoggedIn) return;
    if (_drainingNotificationActions) return;
    _drainingNotificationActions = true;
    try {
      while (true) {
        final PendingNotificationAction? pending;
        try {
          pending = await _pushHost.takePendingNotificationAction();
        } on Object {
          // 取队列失败（平台异常）：结束本轮 drain，剩余动作留给下次触发
          break;
        }
        if (pending == null) break;
        await _runNotificationAction(pending.itemId, pending.action);
      }
    } finally {
      _drainingNotificationActions = false;
    }
  }

  /// 启动时的推送状态恢复：开关偏好、通知点击留下的 item id、常驻通知上的「关闭提醒」。
  Future<void> _initPushAlerts() async {
    _pushAlertsEnabled = await prefs.readPushAlertsEnabled();
    _lastSeenPushItemId = await prefs.readLastSeenPushItemId();
    _pushPermission = await _pushHost.checkNotificationPermission();
    if (_pushPermission == PushPermissionStatus.denied && _pushAlertsEnabled) {
      _pushBlockedByPermission = true;
      _pushAlertsEnabled = false;
      await prefs.writePushAlertsEnabled(false);
    }
    _pushHost.setOnOpenItem(_openPushItem);
    _pushHost.setOnDisabledByUser(() => unawaited(setPushAlertsEnabled(false)));
    _pushHost.setOnNotificationAction(_handleNotificationAction);
    // 冷启动前可能连着点了好几条通知：原生侧是队列，这里按顺序取空，
    // 只取一个会让先点的那条永远打不开。
    while (true) {
      final pending = await _pushHost.takePendingItemId();
      if (pending == null) break;
      _openPushItem(pending);
    }
    // 不等 drain：队列里的动作要走网络（每条两次 15s 超时），不能卡住启动首屏
    unawaited(_drainPendingNotificationActions());
    if (await _pushHost.takeDisabledByUser()) {
      _pushAlertsEnabled = false;
      await prefs.writePushAlertsEnabled(false);
    }
  }

  Future<void> _loadThemeMode() async {
    final name = await prefs.readThemeModeName();
    _themeMode = switch (name) {
      'light' => ThemeMode.light,
      'dark' => ThemeMode.dark,
      _ => ThemeMode.system,
    };
  }

  Future<void> _loadGuestRead() async {
    _guestReadIds = await prefs.readGuestReadIds(siteKey);
    _lastPreset = await prefs.readLastPreset();
  }

  Future<void> _loadBootstrap() async {
    try {
      _bootstrap = await _api.bootstrap();
      _bootstrapError = null;
    } on ApiFailure catch (error) {
      _bootstrap = null;
      _bootstrapError = error.message;
    }
  }

  Future<void> _loadTaxonomy() async {
    try {
      _taxonomy = await _api.taxonomy();
      _taxonomyError = null;
    } on ApiFailure catch (error) {
      _taxonomy = null;
      _taxonomyError = error.message;
    }
  }

  /// 词表只在「不是登录墙下的游客」时才取：
  /// 那种状态下接口是 401，提前拉等于给自己造一个假错误。
  Future<void> _syncTaxonomy({required bool force}) async {
    if (loginRequired) {
      _taxonomy = null;
      _taxonomyError = null;
      return;
    }
    if (force || _taxonomy == null) await _loadTaxonomy();
  }

  /// 重试首屏（详情/列表取数失败时也用它兜一次）。
  Future<void> reload() async {
    _loading = true;
    notifyListeners();
    await _loadBootstrap();
    await _syncTaxonomy(force: true);
    _loading = false;
    notifyListeners();
    unawaited(_drainPendingNotificationActions());
  }

  /// 登录成功后刷新身份（`isAdmin`、游客隐藏分类都在 bootstrap 里）。
  Future<AppUser> login(String username, String password) async {
    final user = await _api.login(username, password);
    await _refreshAfterLogin();
    return user;
  }

  /// 登录之后的收尾：身份与登录墙状态变了，词表可能还一次都没拉过（登录墙下的游客没资格拉）。
  Future<void> _refreshAfterLogin() async {
    await _loadBootstrap();
    await _syncTaxonomy(force: false);
    notifyListeners();
    await _syncPushAlerts();
    // 登录页 _submitting 等的是 login() 返回，不能被队列动作的网络耗时卡住
    unawaited(_drainPendingNotificationActions());
  }

  /// 发起第三方登录：生成 PKCE 凭据、把 verifier 落盘，返回要交给系统浏览器的地址。
  ///
  /// verifier 必须落盘（secure storage）而不是只放内存：浏览器授权期间系统可能把 App 杀掉，
  /// 冷启动由 deep link 拉起来时还要拿它去兑换。
  ///
  /// 注意这里**不是重入安全的**：两次并发调用会各写一个 verifier，后者覆盖前者。
  /// 串行化由调用方负责（登录页在第一个 await 之前就置位「正在发起」，连点只会发一次）。
  Future<String> beginThirdPartyLogin(String provider) async {
    final pair = createPkcePair();
    await _verifiers.write(pair.verifier);
    return buildThirdPartyLoginUrl(_baseUrl, provider, pair.challenge);
  }

  /// 第三方登录的最后一步：deep link 里的一次性交接码 + 本地 verifier 换会话。
  ///
  /// 换完必须重新拉 bootstrap：`isAdmin`、游客隐藏分类、登录墙状态都在那份回包里，
  /// 只把用户对象塞进内存会让「已登录但界面还按游客渲染」。
  Future<AppUser> completeThirdPartyLogin(String code) async {
    final verifier = await _verifiers.take();
    if (verifier == null || verifier.isEmpty) {
      throw const ApiFailure('这次登录的 PKCE 凭据已丢失，请重新点一次登录。');
    }
    final user = await _api.completeThirdPartyLogin(code, verifier);
    await _refreshAfterLogin();
    return user;
  }

  /// 站点要求的 LINUX DO 最低信任等级：只用来把服务端的拒绝写成具体文案。
  int get minTrustLevel => _bootstrap?.minTrustLevel ?? 0;

  Future<void> logout() async {
    try {
      await _api.logout();
    } finally {
      // `HttpRadarApi.logout` 在 finally 里清掉本地 Cookie 后仍会把网络异常抛出来：
      // 不管请求成没成，本地都已经是登出态，清理必须照做，否则断网退出会把
      // 旧账号的前台服务与长连接留在后台。
      //
      // 第一句直接停推送，不用 `_syncPushAlerts()`：它按 `isLoggedIn` 判断，
      // 而这里 `_bootstrap` 还留着旧用户，调用它等于什么都不做。
      await _stopPushAlerts();
      try {
        await _loadBootstrap();
      } catch (error) {
        // `_json` 抛的是 HttpException / SocketException，`_loadBootstrap` 只接了
        // ApiFailure；拉不到身份就按游客处理，不能让旧账号继续留在界面上。
        _bootstrap = null;
        _bootstrapError = error is ApiFailure ? error.message : '登出后刷新身份失败';
      }
      try {
        // 登出后如果站点有登录墙，词表就又变成「游客不该取」的状态
        await _syncTaxonomy(force: false);
      } catch (_) {
        _taxonomy = null;
      }
      notifyListeners();
    }
  }

  /// 换接口地址：持久化 + 换一套 API/会话/游客偏好。旧站点的状态一律不沿用。
  ///
  /// 旧站点排队的通知快捷动作按条目 id 在新站点毫无意义，换站前清空原生队列，
  /// 避免 reload() 里的 drain 把它们执行到新站点上。
  Future<void> changeBaseUrl(String raw) async {
    final next = AppConfig.normalize(raw);
    if (next.isEmpty || next == _baseUrl) return;
    await _stopPushAlerts();
    await _pushHost.clearPendingNotificationActions();
    _queuedPushItemActions.clear();
    _baseUrl = next;
    await prefs.writeBaseUrl(next);
    _rebuildApi();
    _taxonomy = null;
    _bootstrap = null;
    _sources = null;
    _guestReadIds = <int>{};
    await _loadGuestRead();
    notifyListeners();
    await reload();
    await _syncPushAlerts();
  }

  void _rebuildApi() {
    _session = _sessionFactory(siteKey);
    _verifiers = _verifierFactory(siteKey);
    _api = _apiFactory(_baseUrl, _session);
  }

  /* ------------------------------------------------------------------ *
   * App 长连接推送（后台服务 + WebSocket + 通知点击）
   * ------------------------------------------------------------------ */

  /// 打开/关闭「新条目提醒」：持久化偏好，然后按登录态启停前台服务与长连接。
  Future<void> setPushAlertsEnabled(bool enabled) async {
    if (!enabled) _pushBlockedByPermission = false;
    if (_pushAlertsEnabled == enabled && !(enabled && _pushBlockedByPermission)) {
      if (enabled) await _syncPushAlerts();
      return;
    }
    _pushAlertsEnabled = enabled;
    await prefs.writePushAlertsEnabled(enabled);
    notifyListeners();
    await _syncPushAlerts();
  }

  /// 前台恢复时核对系统通知权限，并跳过退避立即重连（网络切换同理）。
  Future<void> resumePushConnection() async {
    await refreshPushPermission();
    if (!_pushAlertsEnabled || !isLoggedIn) return;
    await _pushSocket?.reconnectNow();
  }
  /// 让「前台服务 + 长连接」跟当前身份对齐：登录且开关打开才跑，其余情况全部停掉。
  Future<void> _syncPushAlerts() async {
    if (!_pushAlertsEnabled || !isLoggedIn) {
      await _stopPushAlerts();
      return;
    }
    // 通知权限被拒 / 前台服务起不来时如实回 false：开关必须跟着回到关闭，
    // 否则用户会以为「已开启」，实际上一条通知都发不出来。
    final started = await _pushHost.start();
    if (!started) {
      final permission = await _pushHost.checkNotificationPermission();
      _pushPermission = permission;
      _pushBlockedByPermission = permission == PushPermissionStatus.denied;
      _pushAlertsEnabled = false;
      await prefs.writePushAlertsEnabled(false);
      notifyListeners();
      await _stopPushAlerts();
      return;
    }
    _pushPermission = PushPermissionStatus.granted;
    _pushBlockedByPermission = false;
    final socket = _pushSocket ??= _pushSocketFactory(
      baseUrl: _baseUrl,
      session: _session,
      onItem: _onPushItem,
    );
    // notice 帧的回调挂在这里而不是工厂签名里：注入假连接的测试不用跟着改，
    // 而且「谁负责显示」只有一个答案（AppState 的 pushNotices 流）。
    socket.onNotice = _onPushNotice;
    await socket.start();
    if (!_pushCatchUpRan) {
      _pushCatchUpRan = true;
      // 进程被杀期间没有连接：启动时用现有接口补一次「有没有漏」
      unawaited(_catchUpPushItems());
    }
  }

  Future<void> _stopPushAlerts() async {
    final socket = _pushSocket;
    _pushSocket = null;
    _pushCatchUpRan = false;
    await socket?.stop();
    await _pushHost.stop();
  }

  /// 纯提示帧：只转给订阅者弹提示，不碰通知、不记 id、不跳详情。
  void _onPushNotice(String text) {
    if (_pushNotices.isClosed) return;
    _pushNotices.add(text);
  }

  void _onPushItem(PushItem item) {
    unawaited(_pushHost.notify(PushNotification(
      itemId: item.id,
      title: item.title,
      body: _pushBody(item),
    )));
    unawaited(_rememberPushItem(item.id));
    if (!_pushNewItems.isClosed) _pushNewItems.add(item);
  }

  String _pushBody(PushItem item) {
    final parts = [item.category, item.obtain]
        .whereType<String>()
        .map((value) => value.trim())
        .where((value) => value.isNotEmpty)
        .toList(growable: false);
    return parts.isEmpty ? '点击查看详情' : '${parts.join(' · ')} · 点击查看详情';
  }

  Future<void> _rememberPushItem(int id) async {
    if (id <= _lastSeenPushItemId) return;
    _lastSeenPushItemId = id;
    await prefs.writeLastSeenPushItemId(id);
  }

  /// 启动兜底：拉一页最新条目，比上次通知过的 id 新就发一条汇总通知（点它打开最新那条）。
  Future<void> _catchUpPushItems() async {
    if (!_pushAlertsEnabled || !isLoggedIn) return;
    try {
      final page = await _api.items(const FeedQuery(preset: 'all', limit: 20, sort: FeedSort.newest));
      final fresh = page.items.where((item) => item.id > _lastSeenPushItemId).toList(growable: false);
      if (fresh.isEmpty) return;
      final newest = fresh.first;
      await _pushHost.notify(PushNotification(
        itemId: newest.id,
        title: '错过 ${fresh.length} 条更新',
        body: newest.title,
      ));
      var maxId = _lastSeenPushItemId;
      for (final item in fresh) {
        if (item.id > maxId) maxId = item.id;
      }
      _lastSeenPushItemId = maxId;
      await prefs.writeLastSeenPushItemId(maxId);
    } on ApiFailure {
      // 启动兜底失败不阻塞首屏；下次回前台 / 下一次通知会补上
    }
  }

  void _openPushItem(int itemId) {
    if (itemId <= 0) return;
    if (_pushOpenItems.hasListener) {
      _pushOpenItems.add(itemId);
    } else {
      // 冷启动：通知点击早于根导航订阅，排队等 main.dart 取
      _queuedPushItemId = itemId;
    }
  }

  @override
  void dispose() {
    final socket = _pushSocket;
    _pushSocket = null;
    unawaited(socket?.stop() ?? Future<void>.value());
    unawaited(_pushHost.stop());
    unawaited(_pushOpenItems.close());
    unawaited(_pushNotices.close());
    unawaited(_pushItemStateChanges.close());
    unawaited(_pushNewItems.close());
    super.dispose();
  }

  /// 来源筛选的下拉数据，成功一次就缓存。
  Future<void> loadSources({bool force = false}) async {
    if (_sources != null && !force) return;
    try {
      final list = await _api.sources();
      _sources = list.where((source) => source.items > 0).toList()
        ..sort((a, b) => b.items.compareTo(a.items));
      _sourcesError = null;
    } on ApiFailure catch (error) {
      _sources = null;
      _sourcesError = error.message;
    }
    notifyListeners();
  }

  /// 条目是否已读：登录用户看服务端，游客看本地。
  bool isRead(RadarItem item) => isLoggedIn ? item.read : _guestReadIds.contains(item.id);

  /// 标记已读/未读。返回服务端状态；游客只落本地，返回 null。
  Future<ItemState?> setRead(RadarItem item, bool read) async {
    if (!isLoggedIn) {
      await _writeGuestRead(item.id, read);
      if (read) await _cancelPush(item.id);
      return null;
    }
    final state = await _api.patchState(item.id, read: read);
    if (read) await _cancelPush(item.id);
    return state;
  }

  /// 读后清掉本机通知；失败不影响已读主流程。
  Future<void> _cancelPush(int id) async {
    try {
      await _pushHost.cancel(id);
    } on Object {
      // 通知宿主不可用：忽略
    }
  }

  void _handleNotificationAction(int id, String action) {
    unawaited(_runNotificationAction(id, action));
  }

  /// 通知快捷动作：按 id 取条目后执行收藏 / 关闭，成功后清通知；失败或未登录静默降级。
  Future<void> _runNotificationAction(int id, String action) async {
    if (id <= 0 || !isLoggedIn) return;
    if (action != 'star' && action != 'hide') return;
    try {
      final item = await _api.item(id);
      switch (action) {
        case 'star':
          await setStarred(item, true);
        case 'hide':
          await setHidden(item, true);
      }
      await _cancelPush(id);
      if (!_pushItemStateChanges.isClosed) {
        final event = PushItemStateChanged(itemId: id, action: action);
        if (_pushItemStateChanges.hasListener) {
          _pushItemStateChanges.add(event);
        } else {
          // 冷启动：动作早于列表订阅，排队等 FeedPage 订阅后取空
          _queuedPushItemActions.add(event);
        }
      }
    } on Object {
      // 未登录 / 权限失效 / 网络或条目不存在：静默降级，不弹提示也不造登录引导
    }
  }

  Future<ItemState?> setStarred(RadarItem item, bool starred) async {
    _requireLogin('收藏');
    return _api.patchState(item.id, starred: starred);
  }

  Future<ItemState?> setHidden(RadarItem item, bool hidden) async {
    _requireLogin('关闭条目');
    return _api.patchState(item.id, hidden: hidden);
  }

  void _requireLogin(String action) {
    if (isLoggedIn) return;
    throw ApiFailure('$action需要登录后才能同步到账号', needLogin: true);
  }

  Future<void> _writeGuestRead(int id, bool read) async {
    final next = {..._guestReadIds};
    if (read) {
      next.add(id);
    } else {
      next.remove(id);
    }
    if (next.length == _guestReadIds.length && next.containsAll(_guestReadIds)) return;
    _guestReadIds = next;
    await prefs.writeGuestReadIds(siteKey, next);
    notifyListeners();
  }
}

/// 让页面拿到 [AppState]，并在它变化时重建。
class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);

  static AppState of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<AppScope>();
    assert(scope != null, 'AppScope 不在祖先上：页面必须在 RadarApp 之内使用');
    return scope!.notifier!;
  }

  /// 只想拿对象、不想跟着重建时用（比如按钮回调里）。
  static AppState read(BuildContext context) {
    final scope = context.getInheritedWidgetOfExactType<AppScope>();
    assert(scope != null, 'AppScope 不在祖先上：页面必须在 RadarApp 之内使用');
    return scope!.notifier!;
  }
}
