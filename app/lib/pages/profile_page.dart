import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../update_check.dart';
import '../widgets/press_scale.dart';
import '../widgets/error_view.dart';
import '../widgets/segmented_switch.dart';
import 'login_page.dart';
import 'push_settings_page.dart';
import 'block_rules_page.dart';
import 'bot_tokens_page.dart';
import 'change_password_page.dart';
import 'subscriptions_page.dart';

/// 从「我的」回列表时要顺带切过去的固定视图。
///
/// 收藏/已关闭是列表的固定视图（口径在服务端），不是两个详情页；
/// 所以这里只把用户的意图带回去，由 `FeedPage` 复用现成的 `_selectPreset`。
enum ProfileAction { starred, hidden }

/// 我的：账号、阅读、提醒、站点、关于。
///
/// 这些入口原先塞在 AppBar 右上角的 `PopupMenuButton` 里，一项都放不下副标题；
/// 改成真正的页面后，每一项都能带一句说明，也不用把「关于」和「退出登录」
/// 混在同一个下拉菜单里。
class ProfilePage extends StatefulWidget {
  const ProfilePage({super.key, this.embedded = false, this.onOpenPreset});

  /// 嵌在 4 Tab 底栏壳内时，登录/退出/跳转固定视图不执行 pop。
  final bool embedded;

  /// 在嵌入模式下把「我的收藏/已关闭」等固定视图切回雷达 Tab。
  final ValueChanged<String>? onOpenPreset;

  /// 构建时由 `--dart-define=APP_VERSION` 注入（见 app-release.yml）；没注入时退回 1.0.0。
  static const version = String.fromEnvironment('APP_VERSION', defaultValue: '1.0.0');
  static const homepage = 'https://github.com/ZiChuanLan/freebie-radar';

  @override
  State<ProfilePage> createState() => _ProfilePageState();
}

class _ProfilePageState extends State<ProfilePage> {
  bool _busy = false;
  bool _checking = false;

  Future<void> _login() async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const LoginPage()),
    );
    if (!mounted) return;
    // 登录成功就回列表：登录态由 AppState 广播，列表自己会重取；
    // 停在这一页只会让用户以为「怎么还在原处」。
    if (ok == true && !widget.embedded) Navigator.of(context).pop();
  }

  Future<void> _logout() async {
    if (_busy) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    String? failure;
    try {
      await AppScope.read(context).logout();
    } on ApiFailure catch (error) {
      // 本地会话已经清掉了，只是服务端没确认：把原文说出来，再按游客回列表。
      failure = error.message;
    }
    if (!mounted) return;
    if (failure != null) showMessageOn(messenger, failure);
    if (!widget.embedded) navigator.pop();
  }

  Future<void> _openHomepage() async {
    if (!await openExternalUrl(ProfilePage.homepage)) {
      if (mounted) showMessage(context, '没有应用能打开这个链接：\n${ProfilePage.homepage}');
    }
  }

  Future<void> _openBaseUrl() async {
    final state = AppScope.read(context);
    final value = await BaseUrlDialog.show(context, state.baseUrl);
    if (value == null || !mounted) return;
    await state.changeBaseUrl(value);
  }

  Future<void> _openPushSettings() async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(builder: (_) => const PushSettingsPage()),
    );
  }


  Future<void> _checkUpdate() async {
    if (_checking) return;
    setState(() => _checking = true);
    try {
      final release = await fetchLatestRelease();
      if (!mounted) return;
      if (isNewer(release.tagName, ProfilePage.version)) {
        _showUpdateDialog(release);
      } else {
        showMessage(context, '已是最新版本 ${release.tagName}');
      }
    } on Object {
      if (!mounted) return;
      _showCheckFailed();
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _showUpdateDialog(LatestRelease release) async {
    final colors = AppColors.of(context);
    final body = release.body.length > 600
        ? release.body.substring(0, 600)
        : release.body;
    final goDownload = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: colors.surface,
        title: Text(
          '发现新版本 ${release.tagName}',
          style: AppType.rowLabel.copyWith(color: colors.ink950),
        ),
        content: SingleChildScrollView(
          child: Text(
            body.isEmpty ? '（无更新说明）' : body,
            style: AppType.body.copyWith(color: colors.ink600),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('稍后'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('前往下载'),
          ),
        ],
      ),
    );
    if (goDownload == true) {
      final ok = await openExternalUrl(release.htmlUrl);
      if (!ok && mounted) {
        showMessage(context, '没有应用能打开这个链接：\n${release.htmlUrl}');
      }
    }
  }

  Future<void> _showCheckFailed() async {
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        content: const Text('检查更新失败，可前往 GitHub Releases 查看'),
        action: SnackBarAction(
          label: '前往 Releases',
          onPressed: () => openExternalUrl(releasesPageUrl),
        ),
        duration: const Duration(seconds: 8),
      ),
    );
  }
  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final state = AppScope.of(context);
    final loggedIn = state.isLoggedIn;

    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: const Text('我的')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          _account(colors, state),
          if (loggedIn) ...[
            const SizedBox(height: AppSpace.xl),
            _group(
              colors,
              '阅读',
              [
                _row(
                  colors,
                  icon: Icons.star_border,
                  title: '我的收藏',
                  onTap: () {
                    if (widget.embedded && widget.onOpenPreset != null) {
                      widget.onOpenPreset!('starred');
                    } else {
                      Navigator.of(context).pop(ProfileAction.starred);
                    }
                  },
                ),
                _row(
                  colors,
                  icon: Icons.visibility_off_outlined,
                  title: '已关闭',
                  onTap: () {
                    if (widget.embedded && widget.onOpenPreset != null) {
                      widget.onOpenPreset!('hidden');
                    } else {
                      Navigator.of(context).pop(ProfileAction.hidden);
                    }
                  },
                ),
              ],
            ),
            const SizedBox(height: AppSpace.xl),
            _group(
              colors,
              '个性化与接入',
              [
                _row(
                  colors,
                  icon: Icons.bookmark_border,
                  title: '关注词',
                  subtitle: '管理优先提醒的关键词',
                  onTap: () => Navigator.of(context).push<void>(
                    MaterialPageRoute<void>(builder: (_) => const SubscriptionsPage()),
                  ),
                ),
                _row(
                  colors,
                  icon: Icons.block_outlined,
                  title: '屏蔽词',
                  subtitle: '过滤不想看到的关键词',
                  onTap: () => Navigator.of(context).push<void>(
                    MaterialPageRoute<void>(builder: (_) => const BlockRulesPage()),
                  ),
                ),
                _row(
                  colors,
                  icon: Icons.smart_toy_outlined,
                  title: 'Bot Token / Muse',
                  subtitle: '生成凭证与一键复制接入提示词',
                  onTap: () => Navigator.of(context).push<void>(
                    MaterialPageRoute<void>(builder: (_) => const BotTokensPage()),
                  ),
                ),
                _row(
                  colors,
                  icon: Icons.password_outlined,
                  title: '修改密码',
                  subtitle: '设置或更新登录密码',
                  onTap: () => Navigator.of(context).push<void>(
                    MaterialPageRoute<void>(builder: (_) => const ChangePasswordPage()),
                  ),
                ),
              ],
            ),
          ],
          const SizedBox(height: AppSpace.xl),
          _group(
            colors,
            '提醒',
            [_reminderRow(colors, state)],
          ),
          const SizedBox(height: AppSpace.xl),
          _group(
            colors,
            '外观',
            [_themeRow(colors, state)],
          ),
          const SizedBox(height: AppSpace.xl),
          _group(
            colors,
            '站点',
            [
              _row(
                colors,
                icon: Icons.dns_outlined,
                title: '接口地址',
                subtitle: _hostOf(state.baseUrl),
                onTap: _openBaseUrl,
              ),
            ],
          ),
          const SizedBox(height: AppSpace.xl),
          _group(
            colors,
            '关于',
            [
              _row(
                colors,
                icon: Icons.tag,
                title: '版本',
                trailing: Text(
                  ProfilePage.version,
                  style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
                ),
              ),

              _row(
                colors,
                icon: Icons.system_update,
                title: '检查更新',
                subtitle: '查看 GitHub 是否有新版本',
                onTap: _checking ? null : _checkUpdate,
                trailing: _checking
                    ? CircularProgressIndicator(
                        strokeWidth: 2, color: colors.ink400,
                      )
                    : null,
              ),
              _row(colors, icon: Icons.code, title: '项目主页', onTap: _openHomepage),
              _row(
                colors,
                icon: Icons.description_outlined,
                title: '开源许可',
                onTap: () => showLicensePage(
                  context: context,
                  applicationName: '资源雷达',
                  applicationVersion: ProfilePage.version,
                ),
              ),
            ],
          ),
          if (loggedIn) ...[
            const SizedBox(height: AppSpace.xl),
            Container(
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: colors.surface,
                borderRadius: AppRadius.lgAll,
                border: Border.all(color: colors.line),
              ),
              child: PressScale(
                child: InkWell(
                  onTap: _busy ? null : _logout,
                  child: SizedBox(
                    height: 48,
                    child: Center(
                      child: Text(
                        '退出登录',
                        style: AppType.bodyStrong.copyWith(color: colors.alert),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// 账号块：未登录给一条「登录」出口，登录后给头像首字 + 退出登录。
  Widget _account(AppColors colors, AppState state) {
    final user = state.user;
    if (user == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpace.xl),
        child: Row(
          children: [
            Container(
              width: 48,
              height: 48,
              decoration: BoxDecoration(color: colors.surfaceSubtle, shape: BoxShape.circle),
              child: Icon(Icons.person_outline, size: 24, color: colors.ink400),
            ),
            const SizedBox(width: AppSpace.md),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('未登录', style: AppType.screenTitle.copyWith(color: colors.ink950)),
                  const SizedBox(height: AppSpace.xs),
                  Text(
                    '登录后可跨设备同步收藏与已读',
                    style: AppType.body.copyWith(color: colors.ink500),
                  ),
                ],
              ),
            ),
            const SizedBox(width: AppSpace.md),
            if (state.loginEnabled) FilledButton(onPressed: _busy ? null : _login, child: const Text('登录')),
          ],
        ),
      );
    }

    final name = user.displayName;
    final initial = name.isEmpty ? '?' : name.characters.first;
    return Padding(
      padding: const EdgeInsets.only(top: AppSpace.xl, bottom: AppSpace.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 48,
                height: 48,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: colors.accentSoft, shape: BoxShape.circle),
                child: Text(initial, style: AppType.itemTitle.copyWith(color: colors.accent)),
              ),
              const SizedBox(width: AppSpace.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppType.screenTitle.copyWith(color: colors.ink950)),
                    const SizedBox(height: AppSpace.xs),
                    Text('已登录', style: AppType.meta.copyWith(color: colors.ink500)),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  /// 区分「用户主动关闭」与「系统通知权限未授予」，后者直接提供去系统设置入口。
  Widget _reminderRow(AppColors colors, AppState state) {
    final alertState = state.pushAlertState;
    final on = state.pushAlertsEnabled;
    final subtitle = switch (alertState) {
      PushAlertState.permissionDenied => '系统通知权限未授予，无法弹出通知',
      PushAlertState.waitingLogin => '开关已开启，登录后建立提醒连接',
      PushAlertState.active => '已开启：保持后台连接，有新条目时发系统通知',
      PushAlertState.disabledByUser => !state.isLoggedIn
          ? '选择本机接收哪些推送内容（需登录）'
          : '已关闭，开启后有新条目时发系统通知',
    };
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        _row(
          colors,
          icon: alertState == PushAlertState.permissionDenied
              ? Icons.notifications_off_outlined
              : Icons.notifications_none,
          title: '新条目提醒',
          subtitle: subtitle,
          onTap: _openPushSettings,
          trailing: Switch(
            value: on,
            onChanged: (value) => state.setPushAlertsEnabled(value),
          ),
        ),
        if (alertState == PushAlertState.permissionDenied)
          Padding(
            padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.md),
            child: Container(
              padding: const EdgeInsets.all(AppSpace.md),
              decoration: BoxDecoration(
                color: colors.alertSoft,
                borderRadius: AppRadius.mdAll,
                border: Border.all(color: colors.alert.withValues(alpha: 0.25)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.notifications_off_outlined, size: 18, color: colors.alert),
                      const SizedBox(width: AppSpace.sm),
                      Expanded(
                        child: Text(
                          '系统已禁止通知权限，请在系统设置中允许通知。',
                          style: AppType.meta.copyWith(color: colors.alert, height: 1.5),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: AppSpace.md),
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: colors.alert,
                      side: BorderSide(color: colors.alert.withValues(alpha: 0.45)),
                      backgroundColor: colors.surface,
                      minimumSize: const Size.fromHeight(44),
                    ),
                    onPressed: () => state.openNotificationSettings(),
                    icon: const Icon(Icons.settings_outlined, size: 16),
                    label: const Text('去系统设置开启通知'),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget _themeRow(AppColors colors, AppState state) {
    final current = state.themeMode;
    return Padding(
      padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.palette_outlined, size: 20, color: colors.ink600),
              const SizedBox(width: AppSpace.md),
              Text('外观主题', style: AppType.rowLabel.copyWith(color: colors.ink950)),
            ],
          ),
          const SizedBox(height: AppSpace.md),
          SegmentedSwitch(
            labels: const ['跟随系统', '浅色', '深色'],
            selectedIndex: switch (current) {
              ThemeMode.system => 0,
              ThemeMode.light => 1,
              ThemeMode.dark => 2,
            },
            onChanged: (index) {
              hapticSelection();
              state.setThemeMode(const [ThemeMode.system, ThemeMode.light, ThemeMode.dark][index]);
            },
          ),
        ],
      ),
    );
  }

  /// 分组名 + 一张「surface 卡 + 1px 行分隔线」的容器。静态面板零阴影。
  Widget _group(AppColors colors, String title, List<Widget> rows) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(left: AppSpace.xs, bottom: AppSpace.sm),
          child: Text(title, style: AppType.micro.copyWith(color: colors.ink400, letterSpacing: 0.4)),
        ),
        Container(
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            color: colors.surface,
            borderRadius: AppRadius.lgAll,
            border: Border.all(color: colors.line),
          ),
          child: Column(
            children: [
              for (var index = 0; index < rows.length; index += 1) ...[
                if (index > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
                rows[index],
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _row(
    AppColors colors, {
    required IconData icon,
    required String title,
    String? subtitle,
    Widget? trailing,
    VoidCallback? onTap,
  }) {
    final showChevron = onTap != null && trailing == null;
    return PressScale(
      child: InkWell(
        onTap: onTap == null
            ? null
            : () {
                hapticSelection();
                onTap();
              },
      child: SizedBox(
        height: 56,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
          child: Row(
            children: [
              Icon(icon, size: 20, color: colors.ink600),
              const SizedBox(width: AppSpace.md),
              Expanded(
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: AppType.rowLabel.copyWith(color: colors.ink950)),
                    if (subtitle != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(
                          subtitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppType.meta.copyWith(color: colors.ink400),
                        ),
                      ),
                  ],
                ),
              ),
              if (trailing != null) ...[const SizedBox(width: AppSpace.sm), trailing],
              if (showChevron) ...[
                const SizedBox(width: AppSpace.xs),
                Icon(Icons.chevron_right, size: 18, color: colors.ink400),
              ],
            ],
          ),
        ),
      ),
      ),
    );
  }

  /// 只要 host（带非默认端口）：整串 URL 挤成两行比一行 host 难认。
  String _hostOf(String baseUrl) {
    final uri = Uri.tryParse(baseUrl);
    final host = uri?.host ?? '';
    if (host.isEmpty) return baseUrl;
    return uri!.hasPort ? '$host:${uri.port}' : host;
  }
}
