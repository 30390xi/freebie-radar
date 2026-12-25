import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../channel_taxonomy.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../models.dart';
import 'login_page.dart';

/// 个人设置里的「新条目提醒」。
///
/// 这一页只做三件事：开关（起 Android 前台服务 + 维持 `GET /api/push/ws` 长连接）、
/// 内容子集（形态 / 分类 / 最低分），以及两个不写设置的按钮（试算、复制全站规则）。
///
/// 判定逻辑与阈值一律在服务端：App 只把用户的选择 PATCH 上去，再按**回包**回填 ——
/// 服务端会夹紧 `batchScore ≤ instantScore`，也会在复制全站规则时整份覆盖五项。
///
/// 字段名：即时门槛是 `instantScore`（`minScore` 只存在于专题路由 `PushRoute`，App 不碰）；
/// `batchScore`（攒批门槛）由服务端夹紧，这里不暴露。
class PushSettingsPage extends StatefulWidget {
  const PushSettingsPage({super.key});

  /// 6 种形态全部露出：抽奖 / 试用 / 推广不许因为「不够干净」被藏起来。
  static const obtainKeys = ['free', 'conditional', 'lottery', 'trial', 'promo', 'paid'];

  /// 词表拿不到时的兜底中文名（正常一律用 `/api/taxonomy` 的 obtains）。
  static const obtainFallback = {
    'free': '直接白嫖',
    'conditional': '有条件',
    'lottery': '抽奖',
    'trial': '试用/限时',
    'promo': '推广/广告',
    'paid': '需付费',
  };

  @override
  State<PushSettingsPage> createState() => _PushSettingsPageState();
}

class _PushSettingsPageState extends State<PushSettingsPage> {
  bool _loading = true;
  String? _error;

  MyPushSettings? _settings;
  MyPushSettings? _defaults;

  Set<String> _obtainModes = <String>{};
  Set<String> _categories = <String>{};
  int _instantScore = 0;
  List<PushChannelFilter> _channelFilters = const [];
  ChannelTaxonomy? _channelTaxonomy;
  bool _advancedOpen = false;

  bool _busy = false;
  int _patchSeq = 0;

  /// 服务端当前的投递通道（GET 回包的 `channel`，PATCH 回包退回 `settings.deliverVia`）。
  String _channel = 'telegram';

  /// 服务端配置行上的开关键（`config.enabled`）。别拿 `settings.enabled`：出厂默认是 true。
  bool _serverEnabled = false;

  /// 最近一次 PATCH 的失败：需要按 `code`（如 `channel_locked`）自救的流程用它。
  ApiFailure? _lastFailure;

  PushPreview? _preview;
  String? _previewError;

  StreamSubscription<String>? _notices;
  bool _started = false;

  /// 服务端「开着推送换通道」被拒时的错误码（`{error, code}`），用来触发「关 → 切 → 开」自救。
  static const _channelLockedCode = 'channel_locked';

  /// 控件只有在「已登录 + 已经拿到服务端设置」时才可操作：
  /// 拿一份假数据让用户改，改完再 PATCH 回去，比禁用更糟。
  bool get _enabled => AppScope.read(context).isLoggedIn && _settings != null;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    // notice 帧（服务端「测试消息」用它）只该弹一句提示：不是条目、不跳详情。
    _notices = AppScope.read(context).pushNotices.listen((text) {
      if (!mounted) return;
      showMessage(context, text);
    });
    unawaited(_load());
  }

  @override
  void dispose() {
    unawaited(_notices?.cancel() ?? Future<void>.value());
    super.dispose();
  }

  Future<void> _load() async {
    final state = AppScope.read(context);
    if (!state.isLoggedIn) {
      // 未登录不发请求：服务端只会回 401，刷新一次错误没有意义
      if (mounted) setState(() => _loading = false);
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = state.api;
      final raw = await api.pushConfigJson();
      final cfg = MyPushConfig.fromJson(raw);
      ChannelTaxonomy? channelTaxonomy;
      try {
        channelTaxonomy = ChannelTaxonomy.fromJson(await api.fetchTaxonomyJson());
      } catch (_) {
        channelTaxonomy = null;
      }
      if (!mounted) return;
      setState(() {
        if (channelTaxonomy != null) _channelTaxonomy = channelTaxonomy;
        _apply(cfg, raw);
        _loading = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.message;
      });
    }
  }

  void _apply(MyPushConfig cfg, [Map<String, dynamic>? raw]) {
    _settings = cfg.settings;
    final settingsRaw = raw?['settings'];
    if (settingsRaw is Map<String, dynamic>) {
      _channelFilters = PushChannelFilter.listFromJson(settingsRaw['channelFilters']);
    }
    _defaults = cfg.defaults ?? _defaults;
    _obtainModes = cfg.settings.obtainModes.toSet();
    _categories = cfg.settings.categories.toSet();
    _instantScore = cfg.settings.instantScore;
    _channel = cfg.channel ?? cfg.settings.deliverVia;
    _serverEnabled = cfg.enabled;
  }

  /// PATCH 之后一律按回包回填：服务端会夹紧阈值、也会整份覆盖复制的五项。
  ///
  /// [report] 为 false 时不弹错误 —— 需要按错误码（如 `channel_locked`）自己处理的流程用。
  Future<MyPushConfig?> _patch(Map<String, dynamic> patch, {bool report = true}) async {
    if (!mounted) return null;
    final api = AppScope.read(context).api;
    final seq = ++_patchSeq;
    _lastFailure = null;
    setState(() => _busy = true);
    try {
      final raw = await api.pushConfigJson(patch: patch);
      final cfg = MyPushConfig.fromJson(raw);
      if (!mounted) return cfg;
      // 连续拖滑块时只采纳最后一次回包，先到的旧值不能把新值盖回去
      if (seq == _patchSeq) setState(() => _apply(cfg, raw));
      // 已经看过试算的话顺手刷新，让「命中 N 条」跟着新设置变
      if (_preview != null) await _refreshPreview();
      return cfg;
    } on ApiFailure catch (error) {
      _lastFailure = error;
      if (report && mounted) showMessage(context, error.message);
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _toggleAlerts(bool value) async {
    if (!_enabled) {
      showMessage(context, '先登录再配置推送');
      return;
    }
    if (value) {
      await _enableAlerts();
    } else {
      await _disableAlerts();
    }
  }

  /// 开启提醒。
  ///
  /// 服务端的通道护栏是「开着推送不许换通道」（任何方向），所以换通道必须拆成两步：
  /// **先关 → 再切 → 再开**，每一步都给可见反馈。页面把这三步替用户串起来。
  Future<void> _enableAlerts() async {
    // 首次开启：用户还没动过筛选口径（与服务端 `defaults` 逐项相等）时顺手复制全站规则。
    // 出厂默认只有「直接白嫖」一种形态，不复制的话一开开关反而比网页少收。
    // 已经调过阈值的人不替他覆盖 —— 那是他自己的规则，要覆盖有「复制全站规则」按钮。
    final defaults = _defaults;
    final firstTime = defaults == null || (_settings?.sameRulesAs(defaults) ?? true);

    if (_channel != 'app') {
      // 原通道正在推的时候切走会立刻停掉它，必须先让用户点头；取消则开关回弹、不发请求
      if (_serverEnabled && await _confirmSwitchToApp() != true) return;
      if (!await _moveToAppChannel()) return;
    }

    var cfg = await _patch({'enabled': true, if (firstTime) 'copyFromGlobal': true}, report: false);
    if (cfg == null && _lastFailure?.code == _channelLockedCode) {
      // 兜底：通道被别处改过之类的竞态，服务端会回 channel_locked。
      // 这时替用户把「关 → 切 → 再开」做完，而不是把错误原文丢给他自己悟。
      if (!await _moveToAppChannel()) return;
      cfg = await _patch({'enabled': true, if (firstTime) 'copyFromGlobal': true}, report: false);
    }
    if (cfg == null) {
      _reportFailure('开启失败');
      return;
    }
    if (!mounted) return;
    await AppScope.read(context).setPushAlertsEnabled(true);
    if (!mounted) return;
    showMessage(context, '已开启提醒');
  }

  /// 关 → 切到 app。两步都必须成功；任一步失败就停在那一步并显示服务端原文。
  Future<bool> _moveToAppChannel() async {
    if (_serverEnabled) {
      final paused = await _patch({'enabled': false}, report: false);
      if (paused == null) {
        _reportFailure('暂停推送失败');
        return false;
      }
      if (mounted) showMessage(context, '已暂停推送');
    }
    final switched = await _patch({'deliverVia': 'app'}, report: false);
    if (switched == null) {
      _reportFailure('切换通道失败');
      return false;
    }
    if (mounted) showMessage(context, '已切到 App 通知');
    return true;
  }

  /// 非 app → app 的二次确认：换通道会立刻改变投递去向，不能只是「顺手」发生。
  Future<bool?> _confirmSwitchToApp() {
    final from = _channelLabel(_channel);
    return showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('切到 App 通知？'),
        content: Text('开启 App 提醒需要把推送通道从 $from 切到 App，切换后 $from 不再推送。继续？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('继续')),
        ],
      ),
    );
  }

  Future<void> _disableAlerts() async {
    // 先停本机：常驻通知与长连接立刻消失
    await AppScope.read(context).setPushAlertsEnabled(false);
    // 只对 app 通道写 enabled:false —— 别的通道不归这个页面管，更不能顺手改通道
    if (_channel != 'app') return;
    await _patch({'enabled': false});
  }

  void _reportFailure(String fallback) {
    if (!mounted) return;
    showMessage(context, _lastFailure?.message ?? fallback);
  }

  String _channelLabel(String channel) {
    switch (channel) {
      case 'app':
        return 'App 通知';
      case 'webhook':
        return 'Webhook';
      default:
        return 'Telegram';
    }
  }

  List<String> get _orderedObtains =>
      [for (final key in PushSettingsPage.obtainKeys) if (_obtainModes.contains(key)) key];

  Future<void> _toggleObtain(String key, bool selected) async {
    if (!_enabled) return;
    final next = {..._obtainModes};
    if (selected) {
      next.add(key);
    } else {
      next.remove(key);
    }
    if (next.isEmpty) {
      // 空数组在服务端是「不限（全部形态）」——默认只要 free 的人手滑取消最后一个，
      // 就会静默变成「连需付费/推广都推」。所以这里先拦一下：要「不限」得明确表达。
      showMessage(context, '至少保留一种形态（一个都不勾在服务端等于「不限」）');
      return;
    }
    setState(() => _obtainModes = next);
    await _patch({'obtainModes': _orderedObtains});
  }

  Future<void> _toggleCategory(String key, bool selected) async {
    if (!_enabled) return;
    final next = {..._categories};
    if (selected) {
      next.add(key);
    } else {
      next.remove(key);
    }
    setState(() => _categories = next);
    await _patch({'categories': next.toList()});
  }

  Future<void> _selectAllCategories(bool all) async {
    if (!_enabled) return;
    final keys = _categoryKeys.toList();
    final next = all ? keys.toSet() : <String>{};
    setState(() => _categories = next);
    // 空数组在服务端是「不限」，所以「全不选」不等于「一条都不推」
    await _patch({'categories': next.toList()});
  }

  PushChannelFilter? _channelEntry(String key) {
    for (final entry in _channelFilters) {
      if (entry.channel == key) return entry;
    }
    return null;
  }

  Future<void> _selectChannelsMode() async {
    if (!_enabled) return;
    final channels = _channelTaxonomy?.visibleChannels ?? const <ChannelInfo>[];
    if (channels.isEmpty) {
      showMessage(context, '频道列表还没加载出来，稍后再试');
      return;
    }
    final next = [for (final ch in channels) PushChannelFilter(channel: ch.key, categories: const [])];
    setState(() => _channelFilters = next);
    await _patch({'channelFilters': [for (final f in next) f.toJson()]});
  }

  Future<void> _resetChannelFilters() async {
    if (!_enabled) return;
    setState(() => _channelFilters = const []);
    await _patch({'channelFilters': <Map<String, dynamic>>[]});
  }

  Future<void> _toggleChannel(String key, bool selected) async {
    if (!_enabled) return;
    final next = [..._channelFilters];
    if (selected) {
      if (next.any((f) => f.channel == key)) return;
      next.add(PushChannelFilter(channel: key, categories: const []));
    } else {
      next.removeWhere((f) => f.channel == key);
      if (next.isEmpty) {
        showMessage(context, '这是最后一个接收频道；如需全部推送请点右上角「恢复不限」');
        return;
      }
    }
    setState(() => _channelFilters = next);
    await _patch({'channelFilters': [for (final f in next) f.toJson()]});
  }

  Future<void> _toggleChannelCategory(String channelKey, String category, bool selected) async {
    if (!_enabled) return;
    final index = _channelFilters.indexWhere((f) => f.channel == channelKey);
    if (index < 0) return;
    final allKeys = _channelTaxonomy?.categoriesForChannel(channelKey) ?? const <String>[];
    if (allKeys.isEmpty) return;
    final entry = _channelFilters[index];
    final current = entry.categories.isEmpty ? [...allKeys] : [...entry.categories];
    final nextCats = [...current];
    if (selected) {
      if (!nextCats.contains(category)) nextCats.add(category);
      if (nextCats.length >= allKeys.length) {
        nextCats.clear();
      } else {
        nextCats.sort((a, b) => allKeys.indexOf(a).compareTo(allKeys.indexOf(b)));
      }
    } else {
      nextCats.remove(category);
      if (nextCats.isEmpty) {
        showMessage(context, '至少保留一个栏目；想全部栏目请点「全选栏目」');
        return;
      }
    }
    final next = [..._channelFilters];
    next[index] = PushChannelFilter(channel: channelKey, categories: nextCats);
    setState(() => _channelFilters = next);
    await _patch({'channelFilters': [for (final f in next) f.toJson()]});
  }

  Future<void> _selectAllChannelCategories(String channelKey) async {
    if (!_enabled) return;
    final index = _channelFilters.indexWhere((f) => f.channel == channelKey);
    if (index < 0) return;
    final next = [..._channelFilters];
    next[index] = PushChannelFilter(channel: channelKey, categories: const []);
    setState(() => _channelFilters = next);
    await _patch({'channelFilters': [for (final f in next) f.toJson()]});
  }

  Future<void> _commitScore(double value) async {
    if (!_enabled) return;
    final score = value.round();
    setState(() => _instantScore = score);
    await _patch({'instantScore': score});
  }

  Future<void> _refreshPreview() async {
    if (!_enabled) return;
    final api = AppScope.read(context).api;
    setState(() => _previewError = null);
    try {
      final preview = await api.previewMyPush(limit: 12);
      if (!mounted) return;
      setState(() => _preview = preview);
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _preview = null;
        _previewError = error.message;
      });
    }
  }

  Future<void> _copyFromGlobal() async {
    if (!_enabled) {
      showMessage(context, '先登录再配置推送');
      return;
    }
    // 只发 copyFromGlobal：复制规则与通道无关，**绝不能**顺手带 deliverVia ——
    // 那就成了「开着推送切通道」，服务端会直接回 channel_locked（Telegram 用户会突然停推）。
    final cfg = await _patch({'copyFromGlobal': true});
    if (cfg == null || !mounted) return;
    if (!cfg.adopted) {
      showMessage(context, '服务端没有执行复制，设置未改动');
      return;
    }
    showMessage(
      context,
      '已复制全站规则：用当前全站规则覆盖了我的设置（可反复执行）。\n'
      '这是拷贝，不是跟随：全站以后改了不会自动同步。',
    );
  }

  List<String> get _categoryKeys =>
      (AppScope.read(context).taxonomy?.categories ?? const <LabeledKey>[]).map((item) => item.key).toList();

  String _obtainLabel(String key) {
    final label = AppScope.read(context).taxonomy?.labelOfObtain(key) ?? '';
    if (label.isEmpty || label == key) return PushSettingsPage.obtainFallback[key] ?? key;
    return label;
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final state = AppScope.of(context);
    final enabled = state.isLoggedIn && _settings != null;

    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: const Text('新条目提醒')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          _alertsCard(colors, state, enabled),
          const SizedBox(height: AppSpace.lg),
          if (!state.isLoggedIn) ...[
            _loginHint(colors),
            const SizedBox(height: AppSpace.lg),
          ],
          if (_loading)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: AppSpace.xl),
              child: Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2))),
            )
          else if (_error != null)
            _errorCard(colors, _error!)
          else ...[
            _channelCard(colors, enabled),
            const SizedBox(height: AppSpace.lg),
            if (_channelFilters.isEmpty) ...[
              _obtainsCard(colors, enabled),
              const SizedBox(height: AppSpace.lg),
              _categoriesCard(colors, enabled, state.taxonomy),
            ] else ...[
              _advancedToggle(colors, enabled),
              if (_advancedOpen) ...[
                const SizedBox(height: AppSpace.lg),
                _obtainsCard(colors, enabled),
              ],
            ],
            const SizedBox(height: AppSpace.lg),
            _scoreCard(colors, enabled),
            const SizedBox(height: AppSpace.lg),
            _actionsRow(colors, enabled),
            if (_preview != null || _previewError != null) ...[
              const SizedBox(height: AppSpace.lg),
              _previewCard(colors),
            ],
          ],
        ],
      ),
    );
  }

  Widget _alertsCard(AppColors colors, AppState state, bool enabled) {
    return _panel(
      colors,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text('新条目提醒', style: AppType.rowLabel.copyWith(color: colors.ink950)),
              ),
              Switch(
                value: state.pushAlertsEnabled,
                onChanged: enabled ? (value) => unawaited(_toggleAlerts(value)) : null,
              ),
            ],
          ),
          Text(
            '保持一条后台连接；有新条目时发系统通知，点通知直接打开条目。',
            style: AppType.meta.copyWith(color: colors.ink500),
          ),
          if (state.pushAlertState == PushAlertState.permissionDenied) ...[
            const SizedBox(height: AppSpace.sm),
            Container(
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
                          '系统通知权限未授予，无法弹出提醒。',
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
                    onPressed: () => unawaited(state.openNotificationSettings()),
                    icon: const Icon(Icons.settings_outlined, size: 16),
                    label: const Text('去系统设置开启通知'),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: AppSpace.xs),
          // 通道必须可见：换通道会立刻改变投递去向，不能靠猜
          Row(
            children: [
              Text('当前通道', style: AppType.micro.copyWith(color: colors.ink400)),
              const SizedBox(width: AppSpace.sm),
              Text(
                _channelLabel(_channel),
                style: AppType.micro.copyWith(color: colors.ink600, fontWeight: FontWeight.w600),
              ),
            ],
          ),
          const SizedBox(height: AppSpace.sm),
          Divider(height: 1, thickness: 1, color: colors.line),
          const SizedBox(height: AppSpace.sm),
          // 离线不补发：必须在界面上让用户看见，否则「关了 App 怎么没收到」会反复出现
          _note(colors, '关着 App 期间产生的条目不补推：连接只在本进程里，离线时命中的条目不会在下次打开时补发。'),
          _note(colors, '系统通知可以单独静音（系统设置里关掉「新条目提醒」通道）；进程被杀期间收不到，国产 ROM 要加电池白名单。'),
        ],
      ),
    );
  }

  /// 登录入口：登录态由 AppState 广播，成功后本页自己重取设置，不用退页重进。
  Future<void> _login() async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const LoginPage()),
    );
    if (!mounted) return;
    if (ok == true) unawaited(_load());
  }

  Widget _loginHint(AppColors colors) {
    return _panel(
      colors,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.lock_outline, size: 18, color: colors.ink500),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('先登录再配置推送', style: AppType.bodyStrong.copyWith(color: colors.ink950)),
                const SizedBox(height: 2),
                Text(
                  '登录后可为本机选择要接收的推送内容，形态、分类和最低分存到账号上。',
                  style: AppType.meta.copyWith(color: colors.ink500),
                ),
              ],
            ),
          ),
          const SizedBox(width: AppSpace.md),
          FilledButton(onPressed: _busy ? null : _login, child: const Text('登录')),
        ],
      ),
    );
  }

  Widget _errorCard(AppColors colors, String message) {
    return _panel(
      colors,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('推送设置加载失败', style: AppType.bodyStrong.copyWith(color: colors.alert)),
          const SizedBox(height: AppSpace.sm),
          Text(message, style: AppType.meta.copyWith(color: colors.ink600)),
          const SizedBox(height: AppSpace.md),
          OutlinedButton(onPressed: () => unawaited(_load()), child: const Text('重试')),
        ],
      ),
    );
  }

  Widget _channelCard(AppColors colors, bool enabled) {
    final taxonomy = _channelTaxonomy;
    final channels = taxonomy?.visibleChannels ?? const <ChannelInfo>[];
    final selected = _channelFilters.isNotEmpty;
    final hasSettings = _settings != null;
    return _section(
      colors,
      title: '接收频道',
      trailing: Text(
        !hasSettings
            ? '—'
            : selected
                ? '已选 ${_channelFilters.length} 个频道'
                : '不限频道',
        style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
      ),
      caption: '按首页顶部频道选择要推的内容；点进频道可只勾其中几个栏目。',
      child: !hasSettings
          ? Text('登录后可选择接收频道。', style: AppType.meta.copyWith(color: colors.ink400))
          : !selected
              ? Container(
                  padding: const EdgeInsets.fromLTRB(AppSpace.md, AppSpace.xs, AppSpace.xs, AppSpace.xs),
                  decoration: BoxDecoration(color: colors.surfaceSubtle, borderRadius: AppRadius.mdAll),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '当前未单独指定频道（走默认范围）',
                          style: AppType.meta.copyWith(color: colors.ink600),
                        ),
                      ),
                      TextButton(
                        onPressed: enabled ? () => unawaited(_selectChannelsMode()) : null,
                        style: TextButton.styleFrom(
                          minimumSize: const Size(44, 30),
                          padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        child: const Text('按首页频道选择'),
                      ),
                    ],
                  ),
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text('已按首页频道筛选', style: AppType.meta.copyWith(color: colors.ink600)),
                        ),
                        TextButton(
                          onPressed: enabled ? () => unawaited(_resetChannelFilters()) : null,
                          style: TextButton.styleFrom(
                            minimumSize: const Size(44, 28),
                            padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm),
                            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          ),
                          child: const Text('恢复不限'),
                        ),
                      ],
                    ),
                    if (channels.isEmpty)
                      Text('频道列表还没加载出来，稍后重试。', style: AppType.meta.copyWith(color: colors.ink400))
                    else
                      for (final ch in channels) _channelRow(colors, enabled, ch, taxonomy!),
                  ],
                ),
    );
  }

  Widget _channelRow(AppColors colors, bool enabled, ChannelInfo channel, ChannelTaxonomy taxonomy) {
    final entry = _channelEntry(channel.key);
    final isSelected = entry != null;
    final allKeys = taxonomy.categoriesForChannel(channel.key);
    final allSelected = entry != null && entry.categories.isEmpty;
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              _chip(
                colors,
                label: channel.label.isEmpty ? channel.key : channel.label,
                selected: isSelected,
                onSelected: enabled ? (value) => unawaited(_toggleChannel(channel.key, value)) : null,
              ),
              if (isSelected) ...[
                const Spacer(),
                TextButton(
                  onPressed: enabled ? () => unawaited(_selectAllChannelCategories(channel.key)) : null,
                  style: TextButton.styleFrom(
                    minimumSize: const Size(44, 28),
                    padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  child: const Text('全选栏目'),
                ),
              ],
            ],
          ),
          if (isSelected && allKeys.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(left: AppSpace.sm, top: AppSpace.xs),
              child: Wrap(
                spacing: AppSpace.sm,
                runSpacing: AppSpace.sm,
                children: [
                  for (final key in allKeys)
                    _chip(
                      colors,
                      label: taxonomy.categoryLabelForChannel(key, channel.key),
                      selected: allSelected || (entry.categories.contains(key)),
                      onSelected: enabled ? (value) => unawaited(_toggleChannelCategory(channel.key, key, value)) : null,
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _advancedToggle(AppColors colors, bool enabled) {
    return _panel(
      colors,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text('高级微调', style: AppType.rowLabel.copyWith(color: colors.ink950))),
              TextButton(
                onPressed: () => setState(() => _advancedOpen = !_advancedOpen),
                style: TextButton.styleFrom(
                  minimumSize: const Size(44, 28),
                  padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                child: Text(_advancedOpen ? '收起' : '展开形态'),
              ),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            '频道自带内容范围；最低分仍按下方设置生效。',
            style: AppType.meta.copyWith(color: colors.ink500),
          ),
        ],
      ),
    );
  }

  Widget _obtainsCard(AppColors colors, bool enabled) {
    final total = PushSettingsPage.obtainKeys.length;
    final empty = _obtainModes.isEmpty;
    // 还没拿到服务端设置（未登录 / 加载中）时不能显示「不限」：那时我们并不知道用户的配置，
    // 和分类一样用「已选 — / N」，不然会凭空宣称「你是不限」。
    final hasSettings = _settings != null;
    return _section(
      colors,
      title: '形态',
      // [] 在服务端是「不限」，不是「一个都不推」：必须显式这么写，
      // 否则用户看到「一个都没勾」会点一下反而把范围从「全部」收窄成单选。
      trailing: Text(
        !hasSettings
            ? '已选 — / $total'
            : empty
                ? '不限（全部形态）'
                : '已选 ${_obtainModes.length} / $total',
        style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
      ),
      caption: hasSettings && empty
          ? '一个都不勾 = 不限（全部形态），不是「一条都不推」。'
          : '只推勾上的形态；取消最后一个会先拦一下，避免手滑变成「什么都推」。',
      child: Wrap(
        spacing: AppSpace.sm,
        runSpacing: AppSpace.sm,
        children: [
          for (final key in PushSettingsPage.obtainKeys)
            _chip(
              colors,
              label: _obtainLabel(key),
              selected: _obtainModes.contains(key),
              onSelected: enabled ? (value) => unawaited(_toggleObtain(key, value)) : null,
            ),
        ],
      ),
    );
  }

  Widget _categoriesCard(AppColors colors, bool enabled, Taxonomy? taxonomy) {
    final categories = taxonomy?.categories ?? const <LabeledKey>[];
    final total = categories.length;
    final selectedCount = _categories.length;
    final hasSettings = _settings != null;
    final countLabel = !hasSettings
        ? '已选 — / $total'
        : selectedCount == 0
            ? '未指定（全部）'
            : '已选 $selectedCount / $total';

    return _section(
      colors,
      title: '分类',
      trailing: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(countLabel, style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular)),
          const SizedBox(width: AppSpace.xs),
          TextButton(
            onPressed: enabled ? () => unawaited(_selectAllCategories(true)) : null,
            style: TextButton.styleFrom(
              minimumSize: const Size(44, 28),
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: const Text('全选'),
          ),
          TextButton(
            onPressed: enabled ? () => unawaited(_selectAllCategories(false)) : null,
            style: TextButton.styleFrom(
              minimumSize: const Size(56, 28),
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: const Text('清空选择'),
          ),
        ],
      ),
      caption: '未单独勾选分类表示不限分类；想精确限定请用上方「接收频道」按首页频道挑选。',
      child: categories.isEmpty
          ? Text('词表还没加载出来，稍后重试。', style: AppType.meta.copyWith(color: colors.ink400))
          : Wrap(
              spacing: AppSpace.sm,
              runSpacing: AppSpace.sm,
              children: [
                for (final item in categories)
                  _chip(
                    colors,
                    label: item.label.isEmpty ? item.key : item.label,
                    selected: _categories.contains(item.key),
                    onSelected: enabled ? (value) => unawaited(_toggleCategory(item.key, value)) : null,
                  ),
              ],
            ),
    );
  }

  Widget _scoreCard(AppColors colors, bool enabled) {
    return _section(
      colors,
      title: '最低分',
      trailing: Text(
        _settings == null ? '—' : '$_instantScore 分',
        style: AppType.bodyStrong.copyWith(color: colors.ink950, fontFeatures: AppType.tabular),
      ),
      caption: '低于这个分不即时提醒。',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Slider(
            value: _instantScore.toDouble().clamp(0, 100),
            min: 0,
            max: 100,
            divisions: 20,
            label: '$_instantScore',
            onChanged: enabled ? (value) => setState(() => _instantScore = value.round()) : null,
            onChangeEnd: enabled ? (value) => unawaited(_commitScore(value)) : null,
          ),
          Row(
            children: [
              Text('0', style: AppType.micro.copyWith(color: colors.ink400)),
              const Spacer(),
              Text('100', style: AppType.micro.copyWith(color: colors.ink400)),
            ],
          ),
        ],
      ),
    );
  }

  Widget _actionsRow(AppColors colors, bool enabled) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: enabled && !_busy ? () => unawaited(_refreshPreview()) : null,
                icon: const Icon(Icons.percent, size: 18),
                label: const Text('试算'),
              ),
            ),
            const SizedBox(width: AppSpace.md),
            Expanded(
              child: FilledButton.icon(
                onPressed: enabled && !_busy ? () => unawaited(_copyFromGlobal()) : null,
                icon: const Icon(Icons.download_outlined, size: 18),
                label: const Text('复制全站规则'),
              ),
            ),
          ],
        ),
        const SizedBox(height: AppSpace.sm),
        Text(
          '复制：用当前全站规则覆盖我的设置（可反复执行）。这是拷贝，不是跟随 —— 全站以后改了不会自动同步。',
          style: AppType.meta.copyWith(color: colors.ink400),
        ),
      ],
    );
  }

  /// 试算卡片。
  ///
  /// 标题把「即时」和「攒批」**分开写**，不合成一个总数：合成「共 13 条」会被读成
  /// 「马上会收到 13 条」，而攒批要等 `batchIntervalMin` 才会发出去，分开写才不骗人。
  /// 也不要用 `matched` 当标题 —— 那是「通过规则筛选」的条数，不随最低分变
  /// （服务端 `decide` 在它之后才跑），拿它当标题会让用户拖完滑块以为试算坏了。
  ///
  /// `batchIntervalMin === 0` 表示**攒批功能关着**，不是「这批没命中」，
  /// 所以那种情况写「攒批已关闭」，绝不能写「攒批 0 条」。
  Widget _previewCard(AppColors colors) {
    final preview = _preview;
    final batchClosed = preview?.batchIntervalMin == 0;
    final headline = preview == null
        ? ''
        : batchClosed
            ? '即时 ${preview.instantTotal} 条 · 攒批已关闭'
            : '即时 ${preview.instantTotal} 条 · 攒批 ${preview.batchTotal} 条';
    return _panel(
      colors,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (preview != null) ...[
            Text(headline, style: AppType.bodyStrong.copyWith(color: colors.ink950)),
            const SizedBox(height: 2),
            Text(
              '通过筛选 ${preview.matched} / 扫描 ${preview.scanned} 条',
              style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
            ),
            const SizedBox(height: AppSpace.sm),
            Text(
              '口径：按规则命中算，不等于一定推送 —— 实际还受每小时频控、免打扰时段、攒批与去重影响；'
              '限时/兑换码类条目先经过获取方式判定，不受最低分影响。',
              style: AppType.meta.copyWith(color: colors.ink500),
            ),
          ] else
            Text(
              _previewError ?? '试算失败',
              style: AppType.meta.copyWith(color: colors.alert),
            ),
        ],
      ),
    );
  }

  /// 设置项卡片：标题 + 右侧附属控件 + 一句话说明 + 内容。静态面板零阴影，靠 1px 线分块。
  Widget _section(
    AppColors colors, {
    required String title,
    String? caption,
    Widget? trailing,
    required Widget child,
  }) {
    return _panel(
      colors,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(title, style: AppType.rowLabel.copyWith(color: colors.ink950))),
              ?trailing,
            ],
          ),
          if (caption != null) ...[
            const SizedBox(height: 2),
            Text(caption, style: AppType.meta.copyWith(color: colors.ink500)),
          ],
          const SizedBox(height: AppSpace.md),
          child,
        ],
      ),
    );
  }

  Widget _panel(AppColors colors, {required Widget child}) {
    return Container(
      padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.md),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: child,
    );
  }

  /// 多选项 chip：选中态用 accentSoft 底，未选中用 surfaceSubtle；不画阴影、不加勾选图标，
  /// 靠底色与描边区分（和列表/筛选面板同一套语言）。
  Widget _chip(AppColors colors, {required String label, required bool selected, ValueChanged<bool>? onSelected}) {
    return FilterChip(
      label: Text(
        label,
        style: AppType.meta.copyWith(
          color: onSelected == null
              ? colors.ink300
              : selected
                  ? colors.accent
                  : colors.ink600,
          fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
        ),
      ),
      selected: selected,
      onSelected: onSelected,
      showCheckmark: false,
      backgroundColor: colors.surfaceSubtle,
      selectedColor: colors.accentSoft,
      disabledColor: colors.surfaceSubtle,
      side: BorderSide(color: selected ? colors.accent : colors.line),
      shape: const RoundedRectangleBorder(borderRadius: AppRadius.smAll),
      visualDensity: VisualDensity.compact,
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm, vertical: 2),
      labelPadding: const EdgeInsets.symmetric(horizontal: 2),
    );
  }

  Widget _note(AppColors colors, String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.xs),
      child: Text(text, style: AppType.meta.copyWith(color: colors.ink400)),
    );
  }
}
