import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:radar/api.dart';
import 'package:radar/app_config.dart';
import 'package:radar/app_state.dart';
import 'package:radar/main.dart';
import 'package:radar/models.dart';
import 'package:radar/pages/block_rules_page.dart';
import 'package:radar/pages/bot_tokens_page.dart';
import 'package:radar/pages/change_password_page.dart';
import 'package:radar/pages/subscriptions_page.dart';
import 'package:radar/push_notifications.dart';
import 'package:radar/storage.dart';

import 'support/fake_api.dart';

Future<AppState> _pumpApp(
  WidgetTester tester,
  FakeRadarApi api, {
  MemoryKeyValueStore? store,
  NoopPushNotificationHost? host,
}) async {
  final state = AppState(
    prefs: LocalPrefs(store ?? MemoryKeyValueStore()),
    baseUrl: 'http://radar.test',
    apiFactory: (_, _) => api,
    sessionFactory: (_) => MemorySessionCookieStore(),
    pushHost: host ?? NoopPushNotificationHost(),
  );
  await tester.pumpWidget(RadarApp(state: state));
  await tester.pumpAndSettle();
  return state;
}

void main() {
  group('明文 HTTP 安全策略', () {
    test('区分本机/RFC1918 局域网与公网明文 HTTP', () {
      expect(AppConfig.isLanOrLocalUrl('http://localhost:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://127.0.0.1:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://10.0.2.2:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://10.20.30.40:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://172.16.0.1:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://172.31.255.254:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://192.168.1.20:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://nas.local:8788'), isTrue);
      expect(AppConfig.isLanOrLocalUrl('http://radar.lan:8788'), isTrue);

      expect(AppConfig.isPublicCleartextUrl('http://192.168.1.20:8788'), isFalse);
      expect(AppConfig.isPublicCleartextUrl('http://172.32.0.1:8788'), isTrue);
      expect(AppConfig.isPublicCleartextUrl('http://example.com'), isTrue);
      expect(AppConfig.isPublicCleartextUrl('https://example.com'), isFalse);
      expect(AppConfig.isPublicCleartextUrl('https://radar.zichuanlan.top'), isFalse);
    });
  });

  group('ThemeMode 持久化与即时切换', () {
    testWidgets('三档切换写入 LocalPrefs 并在重启后恢复', (tester) async {
      final store = MemoryKeyValueStore();
      final api = FakeRadarApi(items: [fakeItem()]);
      final state = await _pumpApp(tester, api, store: store);
      expect(state.themeMode, ThemeMode.system);

      await tester.tap(find.text('我的'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.widgetWithText(ChoiceChip, '深色'));
      await tester.tap(find.widgetWithText(ChoiceChip, '深色'));
      await tester.pumpAndSettle();

      expect(state.themeMode, ThemeMode.dark);
      expect(await LocalPrefs(store).readThemeModeName(), 'dark');
      final matApp = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(matApp.themeMode, ThemeMode.dark);

      // 模拟重启
      final reloaded = AppState(
        prefs: LocalPrefs(store),
        baseUrl: 'http://radar.test',
        apiFactory: (_, _) => api,
        sessionFactory: (_) => MemorySessionCookieStore(),
      );
      await reloaded.start();
      expect(reloaded.themeMode, ThemeMode.dark);

      await reloaded.setThemeMode(ThemeMode.light);
      expect(await LocalPrefs(store).readThemeModeName(), 'light');
      await reloaded.setThemeMode(ThemeMode.system);
      expect(await LocalPrefs(store).readThemeModeName(), isNull);
    });
  });

  group('pushAlertsEnabled 与系统通知权限区分', () {
    testWidgets('权限被拒时显示「去系统设置开启通知」并在恢复后清除阻塞态', (tester) async {
      final api = FakeRadarApi(items: [fakeItem()])..loggedIn = true;
      final host = NoopPushNotificationHost()
        ..startResult = false
        ..permissionStatus = PushPermissionStatus.denied;
      final state = await _pumpApp(tester, api, host: host);
      expect(state.pushAlertState, PushAlertState.disabledByUser);

      await state.setPushAlertsEnabled(true);
      await tester.pumpAndSettle();

      expect(state.pushAlertsEnabled, isFalse);
      expect(state.pushBlockedByPermission, isTrue);
      expect(state.pushAlertState, PushAlertState.permissionDenied);

      await tester.tap(find.text('我的'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.text('去系统设置开启通知'),
        200,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('系统通知权限未授予'), findsOneWidget);
      await tester.tap(find.text('去系统设置开启通知'));
      await tester.pumpAndSettle();
      expect(host.openSettingsCalls, 1);

      // 模拟用户从系统设置授权后回到 App
      host.permissionStatus = PushPermissionStatus.granted;
      await state.resumePushConnection();
      await tester.pumpAndSettle();
      expect(state.pushBlockedByPermission, isFalse);
      expect(state.pushAlertState, PushAlertState.disabledByUser);
    });
  });

  group('4 Tab 底栏与状态保持', () {
    testWidgets('懒加载非首屏 Tab，切换后保留筛选与搜索状态，且支持从我的跳回固定视图', (tester) async {
      final api = FakeRadarApi(items: [fakeItem(id: 1, title: 'Alan Wake 2 限免')])..loggedIn = true;
      await _pumpApp(tester, api);

      expect(api.hotCalls, isEmpty, reason: '冷启动未访问精选 Tab 时不该提前拉 /api/hot');

      await tester.tap(find.text('重要新闻'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Alan');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();

      await tester.tap(find.text('精选'));
      await tester.pumpAndSettle();
      expect(api.hotCalls, hasLength(1));

      await tester.tap(find.text('雷达'));
      await tester.pumpAndSettle();
      final field = tester.widget<TextField>(find.byType(TextField));
      expect(field.controller?.text, 'Alan');
      expect(api.itemQueries.last.preset, 'news');

      // 从「我的 → 我的收藏」跳回雷达 Tab 并切至 starred
      await tester.tap(find.text('我的'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('我的收藏'));
      await tester.pumpAndSettle();
      expect(api.itemQueries.last.preset, 'starred');
    });
  });

  group('精选分段与检索页', () {
    testWidgets('今日热点与每日精选分段切换并打开归档详情', (tester) async {
      final api = FakeRadarApi(items: [fakeItem()])
        ..hotReport = const HotReport(
          windowHours: 24,
          scope: 'all',
          scanned: 120,
          rawScanned: 180,
          words: [HotWord(word: 'epic', count: 12, delta: 5)],
          top: [HotTopItem(id: 1, title: '热点神价：软件终身版', sourceId: 'epic-free', category: 'software', score: 92)],
        )
        ..digestList = [
          DigestSummary(date: '2026-12-23', kind: 'daily', count: 3, pushedAt: DateTime(2026, 12, 23, 21)),
        ]
        ..digestDetails['2026-12-23'] = DigestDetail(
          date: '2026-12-23',
          text: '今日精选 3 条高分福利。',
          count: 1,
          items: [fakeItem(id: 1, title: '归档条目：年度会员')],
        );
      await _pumpApp(tester, api);

      await tester.tap(find.text('精选'));
      await tester.pumpAndSettle();
      expect(find.text('热点神价：软件终身版'), findsOneWidget);
      expect(find.text('epic'), findsOneWidget);

      await tester.tap(find.text('每日精选'));
      await tester.pumpAndSettle();
      expect(find.text('2026-12-23'), findsOneWidget);

      await tester.tap(find.text('2026-12-23'));
      await tester.pumpAndSettle();
      expect(find.text('今日精选 3 条高分福利。'), findsOneWidget);
      expect(find.text('归档条目：年度会员'), findsOneWidget);
    });

    testWidgets('外部检索传参并渲染结果卡片与提取码', (tester) async {
      final api = FakeRadarApi()
        ..providerList = const [
          ExternalProviderInfo(id: 'pan-a', label: '网盘源A', enabled: true),
          ExternalProviderInfo(id: 'gal-b', label: '资源源B', enabled: true),
        ]
        ..externalResult = const ExternalSearchResponse(
          totalHits: 1,
          existingCount: 1,
          providers: [
            ExternalProviderResult(
              provider: 'pan-a',
              label: '网盘源A',
              ok: true,
              hits: [
                ExternalHit(
                  title: '外部检索命中：Rust 电子书',
                  url: 'https://example.com/rust',
                  provider: 'pan-a',
                  providerLabel: '网盘源A',
                  summary: 'PDF 合集',
                  extractCode: 'ab12',
                  existingItemId: 1,
                ),
              ],
            ),
          ],
        );
      await _pumpApp(tester, api);

      await tester.tap(find.text('检索'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(ChoiceChip, '网盘源A'));
      await tester.enterText(find.byType(TextField), 'Rust');
      await tester.tap(find.widgetWithText(FilledButton, '搜索'));
      await tester.pumpAndSettle();

      expect(api.externalCalls.single.query, 'Rust');
      expect(api.externalCalls.single.providerIds, ['pan-a']);
      expect(find.text('外部检索命中：Rust 电子书'), findsOneWidget);
      expect(find.text('库内已有'), findsOneWidget);
      expect(find.text('提取码 ab12'), findsOneWidget);
    });
  });

  group('我的页各子功能', () {
    testWidgets('关注词增删、屏蔽词增删启停、Bot Token 与修改密码调用 FakeApi', (tester) async {
      final api = FakeRadarApi()..loggedIn = true;
      final state = AppState(
        prefs: LocalPrefs(MemoryKeyValueStore()),
        baseUrl: 'http://radar.test',
        apiFactory: (_, _) => api,
        sessionFactory: (_) => MemorySessionCookieStore(),
      );
      await state.start();

      // 1) 关注词
      await tester.pumpWidget(
        AppScope(state: state, child: const MaterialApp(home: SubscriptionsPage())),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Steam');
      await tester.tap(find.widgetWithText(FilledButton, '添加'));
      await tester.pumpAndSettle();
      expect(api.addedSubscriptions, ['Steam']);
      expect(find.text('Steam'), findsOneWidget);
      await tester.tap(find.byTooltip('删除 Steam'));
      await tester.pumpAndSettle();
      expect(api.deletedSubscriptions, [1]);

      // 2) 屏蔽词
      await tester.pumpWidget(
        AppScope(state: state, child: const MaterialApp(home: BlockRulesPage())),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), '广告');
      await tester.tap(find.widgetWithText(FilledButton, '添加'));
      await tester.pumpAndSettle();
      expect(api.addedBlockRules, ['广告']);
      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(api.toggledBlockRules.single, (id: 1, enabled: false));
      await tester.tap(find.byTooltip('删除 广告'));
      await tester.pumpAndSettle();
      expect(api.deletedBlockRules, [1]);

      // 3) Bot Token 与 Muse 提示词
      await tester.pumpWidget(
        AppScope(state: state, child: const MaterialApp(home: BotTokensPage())),
      );
      await tester.pumpAndSettle();
      final prompt = BotTokensPage.buildMusePrompt('http://radar.test');
      expect(prompt, contains('RADAR_URL=http://radar.test'));
      expect(prompt, contains('RADAR_BOT_TOKEN='));
      expect(prompt.contains('ADMIN_TOKEN'), isFalse);

      await tester.enterText(find.byType(TextField), '我的 Muse');
      await tester.tap(find.widgetWithText(FilledButton, '生成 Token'));
      await tester.pumpAndSettle();
      expect(api.createdBotTokenNames, ['我的 Muse']);
      expect(find.text('新 Token 明文仅展示这一次'), findsOneWidget);
      expect(find.textContaining('frbot_fake_1_secret'), findsOneWidget);

      await tester.ensureVisible(find.widgetWithText(OutlinedButton, '轮换'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(OutlinedButton, '轮换'));
      await tester.pumpAndSettle();
      expect(api.rotatedBotTokenIds, [1]);
      expect(find.textContaining('frbot_rotated_1_secret'), findsOneWidget);

      await tester.ensureVisible(find.widgetWithText(TextButton, '撤销'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, '撤销'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, '确认撤销'));
      await tester.pumpAndSettle();
      expect(api.revokedBotTokenIds, [1]);

      // 4) 修改密码
      await tester.pumpWidget(
        AppScope(
          state: state,
          child: MaterialApp(
            home: Builder(
              builder: (context) => Scaffold(
                body: Center(
                  child: TextButton(
                    onPressed: () => Navigator.of(context).push<bool>(
                      MaterialPageRoute<bool>(builder: (_) => const ChangePasswordPage()),
                    ),
                    child: const Text('去改密'),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('去改密'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).at(0), 'oldpass123');
      await tester.enterText(find.byType(TextField).at(1), 'newpass123');
      await tester.enterText(find.byType(TextField).at(2), 'newpass123');
      await tester.tap(find.widgetWithText(FilledButton, '保存新密码'));
      await tester.pumpAndSettle();
      expect(api.passwordCalls.single.currentPassword, 'oldpass123');
      expect(api.passwordCalls.single.newPassword, 'newpass123');
    });
  });
}
