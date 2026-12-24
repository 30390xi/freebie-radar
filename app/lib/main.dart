import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'api.dart';
import 'app_config.dart';
import 'app_state.dart';
import 'auth_links.dart';
import 'pages/app_shell.dart';
import 'pages/item_detail_page.dart';
import 'pages/login_page.dart';
import 'storage.dart';
import 'theme.dart';
import 'widgets/error_view.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const RadarApp());
}

/// 资源雷达 Android 客户端。
///
/// 启动顺序：读本地偏好（接口地址 / 游客已读）→ 拉 `/api/site/bootstrap` 与 `/api/taxonomy`
/// → 首屏。没拿到站点信息或频道配置时不进列表：拿出厂频道硬猜会让「切了频道但列表不对」
/// 这种问题变得很难查。
class RadarApp extends StatefulWidget {
  const RadarApp({super.key, this.state, this.links});

  /// 测试注入用；为空时按本地偏好现场创建。
  final AppState? state;

  /// 冷启动时接手登录回调的来源（测试注入用）；为空时走平台通道。
  final AuthLinkSource? links;
  @override
  State<RadarApp> createState() => _RadarAppState();
}

class _RadarAppState extends State<RadarApp> with WidgetsBindingObserver {
  final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();
  AppState? _state;
  StreamSubscription<int>? _pushItems;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _boot();
  }

  /// 前台恢复：后台期间连接可能已被系统或代理掐断，跳过退避立即重连。
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    unawaited(_state?.resumePushConnection() ?? Future<void>.value());
  }

  Future<void> _boot() async {
    final injected = widget.state;
    if (injected != null) {
      setState(() => _state = injected);
      _listenPushItems(injected);
      await injected.start();
      await _consumeAuthLink(injected);
      return;
    }

    // 先同步建一个默认站点的 AppState：首帧就能渲染出 AppScope + MaterialApp，
    // 结构从第一帧起保持稳定。否则「先空 MaterialApp、后有状态换 AppScope」会让
    // 带 GlobalKey 的 Navigator 被复用，停留在第一帧的启动页（长连接/通知要这个 key）。
    final state = AppState(prefs: LocalPrefs(PrefsKeyValueStore()), baseUrl: AppConfig.defaultBaseUrl);
    setState(() => _state = state);
    _listenPushItems(state);
    // 本地存过别的接口地址再切过去；没存过就是默认值，不额外发请求
    await state.applyStoredBaseUrl();
    await state.start();
    await _consumeAuthLink(state);
  }

  /// 冷启动也可能由登录回调的 deep link 触发：浏览器里授权完，系统可能已经把 App 杀了。
  /// App 还活着时由登录页自己轮询（见 LoginPage 的 _pollPendingLink），这里只补冷启动这一条。
  /// 换失败就静默：用户重新点一次登录即可，没必要在首屏弹一个他没法处理的错误。
  Future<void> _consumeAuthLink(AppState state) async {
    try {
      final link = await (widget.links ?? const PlatformAuthLinkSource()).takePending();
      if (link == null) return;
      final callback = parseAuthCallback(link);
      if (callback == null || !callback.hasCode) return;
      await state.completeThirdPartyLogin(callback.code!);
    } on ApiFailure catch (error) {
      debugPrint('登录回调没接上：${error.message}');
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _pushItems?.cancel();
    if (widget.state == null) _state?.dispose();
    super.dispose();
  }

  /// 订阅「点通知打开条目」：走现有详情页，不新造一套导航。
  void _listenPushItems(AppState state) {
    _pushItems?.cancel();
    _pushItems = state.pushOpenItems.listen((id) => unawaited(_openItemById(id)));
    final queued = state.takeQueuedPushItem();
    if (queued != null) unawaited(_openItemById(queued));
  }

  Future<void> _openItemById(int id) async {
    final state = _state;
    if (state == null) return;
    try {
      final item = await state.api.item(id);
      if (!mounted) return;
      // 冷启动时首帧可能还没建好 Navigator
      var navigator = _navigatorKey.currentState;
      if (navigator == null) {
        await WidgetsBinding.instance.endOfFrame;
        navigator = _navigatorKey.currentState;
      }
      if (navigator == null) return;
      await navigator.push(MaterialPageRoute<void>(
        builder: (_) => ItemDetailPage(
          item: item,
          // 从通知进来的详情页没有列表上下文，状态改动由详情页自己负责展示
          onChanged: (_, {removed = false, restored = false}) {},
        ),
      ));
    } on ApiFailure catch (error) {
      debugPrint('打开推送条目 $id 失败：${error.message}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = _state;
    Widget buildApp(ThemeMode mode) => MaterialApp(
          navigatorKey: _navigatorKey,
          title: '资源雷达',
          debugShowCheckedModeBanner: false,
          theme: buildTheme(Brightness.light),
          darkTheme: buildTheme(Brightness.dark),
          themeMode: mode,
          // 目前只有中文界面，固定 zh_CN，免得 Material 自带文案落回英文。
          locale: const Locale('zh', 'CN'),
          supportedLocales: const [Locale('zh', 'CN')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          home: state == null ? const _Splash(message: '正在启动…') : const RootScreen(),
        );
    if (state == null) return buildApp(ThemeMode.system);
    // AppScope 必须在 MaterialApp **之上**：push 出来的路由（详情、登录）是 Navigator 的子节点，
    // 不是 home 的后代；挂在 home 里面的话，新路由就读不到 AppState。
    return AppScope(
      state: state,
      child: ListenableBuilder(
        listenable: state,
        builder: (_, _) => buildApp(state.themeMode),
      ),
    );
  }
}

/// 首屏前的分流：加载中 / 初始化失败 / 登录墙 / 正常列表。
class RootScreen extends StatelessWidget {
  const RootScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final state = AppScope.of(context);
    if (state.loading) {
      return _Splash(message: '正在连接 ${state.baseUrl}');
    }
    // 顺序有讲究：登录墙下的游客本来就不该有词表（`/api/taxonomy` 会 401），
    // 所以先按 bootstrap 判「要不要登录」，再要求词表。反过来的话首屏会先落到「初始化失败」。
    if (state.bootstrap == null) {
      final error = state.bootstrapError;
      return Scaffold(
        appBar: AppBar(title: const Text('资源雷达')),
        body: ErrorView(
          title: '初始化失败',
          message: error ?? '站点信息没有取到，也没有错误原文（不应该发生）',
          onRetry: state.reload,
          onEditBaseUrl: () => _editBaseUrl(context, state),
        ),
      );
    }
    if (state.loginRequired) return const LoginGate();
    if (state.taxonomy == null) {
      final error = state.taxonomyError;
      return Scaffold(
        appBar: AppBar(title: const Text('资源雷达')),
        body: ErrorView(
          title: '初始化失败',
          message: error ?? '频道配置没有取到，也没有错误原文（不应该发生）',
          onRetry: state.reload,
          onEditBaseUrl: () => _editBaseUrl(context, state),
        ),
      );
    }
    // baseUrl 变了就换一个 FeedController：旧站点的频道与条目一概不留。
    return AppShell(key: ValueKey('shell-${state.baseUrl}'));
  }

  Future<void> _editBaseUrl(BuildContext context, AppState state) async {
    final value = await BaseUrlDialog.show(context, state.baseUrl);
    if (value == null) return;
    await state.changeBaseUrl(value);
  }
}

/// 站点开了登录墙（LOGIN_REQUIRED=1）时，未登录访客连列表接口都取不到。
class LoginGate extends StatelessWidget {
  const LoginGate({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final state = AppScope.of(context);
    return Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.lock_outline, size: 44, color: theme.colorScheme.primary),
              const SizedBox(height: 16),
              Text('这个站点需要登录', style: theme.textTheme.titleLarge),
              const SizedBox(height: 8),
              Text(
                '登录后才能浏览条目。',
                style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
              ),
              const SizedBox(height: 24),
              FilledButton(
                onPressed: () async {
                  await Navigator.of(context).push<bool>(
                    MaterialPageRoute(builder: (_) => const LoginPage()),
                  );
                },
                child: const Text('登录'),
              ),
              const SizedBox(height: 12),
              Text(
                state.baseUrl,
                style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(),
            const SizedBox(height: 16),
            Text(message, style: theme.textTheme.bodySmall?.copyWith(color: theme.colorScheme.onSurfaceVariant)),
          ],
        ),
      ),
    );
  }
}
