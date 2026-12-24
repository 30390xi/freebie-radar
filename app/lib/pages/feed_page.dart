import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feed_controller.dart';
import '../feed_query.dart';
import '../feedback.dart';
import '../models.dart';
import '../push_socket.dart';
import '../widgets/error_view.dart';
import '../widgets/feed_skeleton.dart';
import '../widgets/item_tile.dart';
import 'filter_sheet.dart';
import 'item_detail_page.dart';
import 'login_page.dart';
import 'profile_page.dart';

/// 首屏：频道条 + 搜索 + 筛选 + 列表。
///
/// 频道不写死在 App 里，全部来自 `/api/taxonomy` 的运行时频道配置；
/// 频道默认查询口径（真福利只要近 7 天、网盘只看 pan/course ……）也由服务端按 `preset` 展开，
/// 这里只负责把用户显式选的条件拼进查询串。
class FeedPage extends StatefulWidget {
  const FeedPage({super.key, this.embedded = false, this.presetRequest});

  /// 嵌在 4 Tab 底栏壳内时隐藏右上角重复的「我的」按钮。
  final bool embedded;

  /// 由「我的」等跨 Tab 入口触发切换固定视图（收藏/已关闭）。
  final ValueNotifier<({int seq, String preset})?>? presetRequest;

  @override
  State<FeedPage> createState() => _FeedPageState();
}

class _FeedPageState extends State<FeedPage> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  late final AppState _state;
  late final FeedController _controller;
  final _searchController = TextEditingController();
  final _scrollController = ScrollController();
  final _channelScrollController = ScrollController();

  /// 每个频道一个 GlobalKey：选中项要能被滚进视口（首帧进入时也一样）。
  final Map<String, GlobalKey> _pillKeys = <String, GlobalKey>{};
  Timer? _debounce;
  StreamSubscription<PushItemStateChanged>? _pushStateSub;
  final List<PushItemStateChanged> _pendingPushActions = <PushItemStateChanged>[];
  bool _initialLoadDone = false;
  bool _lastLoggedIn = false;
  StreamSubscription<PushItem>? _pushNewSub;
  /// 推送新增 / 撤销恢复的条目 id：这些行用淡入上移入场，其余行不参与动画。
  final Set<int> _freshIds = <int>{};

  @override
  void initState() {
    super.initState();
    _state = AppScope.read(context);
    _lastLoggedIn = _state.isLoggedIn;
    _state.addListener(_onAppStateChanged);
    widget.presetRequest?.addListener(_onPresetRequest);
    _pushStateSub = _state.pushItemStateChanges.listen(_onPushItemStateChanged);
    _pushNewSub = _state.pushNewItems.listen(_onPushNewItem);
    _controller = FeedController(
      api: _state.api,
      initialQuery: FeedQuery(preset: _initialPreset(), limit: 20),
    );
    _scrollController.addListener(_onScroll);
    // 冷启动时动作事件可能早于这里订阅：先取空排队事件，等首次列表加载完再重放
    // （在空列表上改状态/删行都是 no-op，直接调会丢掉）。
    _pendingPushActions.addAll(_state.takeQueuedPushItemActions());
    // 首次 load 被切频道/刷新取代或失败时不重放：只由最终胜出并成功的那次加载触发；
    // 未成功前 _onPushItemStateChanged 继续排队，下次成功时统一重放。
    _controller.addListener(_onControllerChanged);
    _controller.load();
    _state.rememberPreset(_controller.query.preset);
    // 首帧就把上次停留的频道滚进视口：横向滚走的频道条会让用户以为没选中。
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _revealPreset(_controller.query.preset);
    });
  }

  /// 上次停留的频道；不在当前频道配置里就落到第一个可见频道。
  String _initialPreset() {
    final taxonomy = _state.taxonomy;
    final channels = taxonomy?.visibleChannels ?? const <ChannelConfig>[];
    final saved = _state.lastPreset;
    final allowed = {
      ...channels.map((channel) => channel.key),
      ...FixedView.values.map((view) => view.key),
    };
    if (saved != null && allowed.contains(saved)) return saved;
    return channels.isNotEmpty ? channels.first.key : FixedView.all.key;
  }

  @override
  void dispose() {
    widget.presetRequest?.removeListener(_onPresetRequest);
    _state.removeListener(_onAppStateChanged);
    _controller.removeListener(_onControllerChanged);
    _pushStateSub?.cancel();
    _pushNewSub?.cancel();
    _debounce?.cancel();
    _scrollController.dispose();
    _channelScrollController.dispose();
    _searchController.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onPresetRequest() {
    final req = widget.presetRequest?.value;
    if (req == null || !mounted) return;
    unawaited(_selectPreset(req.preset));
  }
  /// 登录/登出后服务端的个人状态口径变了，重取一次列表。
  void _onAppStateChanged() {
    if (_lastLoggedIn == _state.isLoggedIn) return;
    _lastLoggedIn = _state.isLoggedIn;
    // 收藏/已关闭这两个固定视图只对登录用户有意义，登出后回到默认频道。
    final preset = _controller.query.preset;
    final view = FixedView.byKey(preset);
    if (view != null && view.needLogin && !_state.isLoggedIn) {
      final channels = _state.taxonomy?.visibleChannels ?? const <ChannelConfig>[];
      _controller.updateQuery(
        _controller.query.copyWith(preset: channels.isNotEmpty ? channels.first.key : FixedView.all.key, offset: 0),
      );
      return;
    }
    _controller.refresh();
  }

  /// 列表加载成功（loading=false 且无错误）才标记首次加载完成并重放排队动作；
  /// 失败或被取代时继续排队，等下一次成功加载。
  void _onControllerChanged() {
    if (_initialLoadDone) return;
    if (_controller.loading || _controller.error != null) return;
    _initialLoadDone = true;
    _flushPendingPushActions();
  }

  void _flushPendingPushActions() {
    if (_pendingPushActions.isEmpty) return;
    final pending = List<PushItemStateChanged>.of(_pendingPushActions);
    _pendingPushActions.clear();
    for (final event in pending) {
      _applyPushStateChange(event);
    }
  }

  /// 通知快捷动作成功后同步当前列表：收藏改状态，关闭直接移除（服务端已按 hidden 过滤）。
  void _onPushItemStateChanged(PushItemStateChanged event) {
    if (!mounted) return;
    if (!_initialLoadDone) {
      // 首次列表还没回来（或被取代/失败）：落在空列表上等于丢掉，排队等加载完重放
      _pendingPushActions.add(event);
      return;
    }
    _applyPushStateChange(event);
  }

  void _applyPushStateChange(PushItemStateChanged event) {
    if (event.action == 'hide') {
      _controller.removeItem(event.itemId);
    } else if (event.action == 'star') {
      _controller.applyItemState(event.itemId, starred: true);
    }
  }

  /// 推送到达：只刷新普通频道列表（固定视图 / 搜索 / 筛选下口径不同，不插行）；
  /// 走静默刷新，旧行保留到新结果回来，新增行淡入，不切骨架不闪屏。
  void _onPushNewItem(PushItem item) {
    if (!mounted) return;
    final query = _controller.query;
    if (FixedView.byKey(query.preset) != null || query.hasFilters) return;
    _freshIds.add(item.id);
    unawaited(_controller.refreshSilently());
  }

  void _onScroll() {
    if (!_scrollController.hasClients) return;
    final position = _scrollController.position;
    if (position.pixels >= position.maxScrollExtent - 400) {
      _controller.loadMore();
    }
  }

  Future<void> _selectPreset(String key) async {
    if (key == _controller.query.preset) return;
    final view = FixedView.byKey(key);
    if (view != null && view.needLogin && !_state.isLoggedIn) {
      showLoginPrompt(context, action: view.label, onLogin: _openLogin);
      return;
    }
    // 先把选中项滚进视口再取数：等 `updateQuery` 的响应回来才滚动的话，
    // 慢网络下用户会盯着一排「没选中」的频道等好几秒。
    _freshIds.clear();
    _revealPreset(key);
    await _state.rememberPreset(key);
    if (!mounted) return;
    await _controller.updateQuery(_controller.query.copyWith(preset: key, offset: 0));
  }

  /// 把某个频道滚进视口并留出两侧余量；已经可见时几乎只是原地微调。
  void _revealPreset(String key) {
    final pillContext = _pillKeys[key]?.currentContext;
    if (pillContext == null) return;
    // 页面可能在这一帧之内被换掉（换接口地址会换整棵 FeedPage），
    // 滚动动画中途被销毁是正常的，不需要把异常抛到 zone 里。
    Scrollable.ensureVisible(
      pillContext,
      alignment: 0.5,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOutCubic,
    ).catchError((Object _) {});
  }

  void _onSearchChanged(String text) {
    _debounce?.cancel();
    // 输入停 350ms 再发请求：逐字请求会把后端打满，而且响应顺序还可能乱。
    _debounce = Timer(const Duration(milliseconds: 350), () {
      if (!mounted) return;
      _freshIds.clear();
      _controller.updateQuery(_controller.query.copyWith(search: text, offset: 0));
    });
  }

  Future<void> _openFilters() async {
    final taxonomy = _state.taxonomy;
    if (taxonomy == null) return;
    final next = await FilterSheet.show(
      context,
      query: _controller.query,
      taxonomy: taxonomy,
    );
    if (next == null || !mounted) return;
    _freshIds.clear();
    await _controller.updateQuery(next);
  }

  Future<void> _openLogin() async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const LoginPage()),
    );
    if (ok == true && mounted) {
      // 登录页里已经刷新过 bootstrap，这里把列表按新身份重取。
      await _controller.refresh();
    }
  }

  /// 账号入口：真正的页面（登录 / 退出 / 提醒 / 接口地址 / 关于都在里面）。
  Future<void> _openProfile() async {
    final action = await Navigator.of(context).push<ProfileAction>(
      MaterialPageRoute<ProfileAction>(builder: (_) => const ProfilePage()),
    );
    if (!mounted || action == null) return;
    // 收藏/已关闭是固定视图：在「我的」里点了就回列表并切过去，
    // 复用同一个 _selectPreset，不另造一套导航。
    switch (action) {
      case ProfileAction.starred:
        await _selectPreset(FixedView.starred.key);
      case ProfileAction.hidden:
        await _selectPreset(FixedView.hidden.key);
    }
  }

  Future<void> _toggleStar(RadarItem item) async {
    if (!_state.isLoggedIn) {
      showLoginPrompt(context, action: '收藏', onLogin: _openLogin);
      return;
    }
    try {
      final result = await _state.setStarred(item, !item.starred);
      if (!mounted || result == null) return;
      _controller.applyItemState(item.id, starred: result.starred);
    } on ApiFailure catch (error) {
      if (!mounted) return;
      if (error.needLogin) {
        showLoginPrompt(context, action: '收藏', onLogin: _openLogin);
      } else {
        showMessage(context, error.message);
      }
    }
  }

  Future<void> _openItem(RadarItem item) async {
    // 撤销关闭时要插回原位置，先把下标记下来（关掉后列表就找不到它了）。
    final index = _controller.items.indexWhere((it) => it.id == item.id);
    // 记录进详情页时的 preset：5s 内切频道再撤销不能插进切换后的频道，
    // 「已关闭」视图里再关闭撤销也不能把条目以 active 插回已关闭列表。
    final presetAtOpen = _controller.query.preset;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ItemDetailPage(
          item: item,
          onChanged: (updated, {removed = false, restored = false}) {
            if (restored) {
              // 跨频道/「已关闭」视图里撤销都不插回：条目状态与当前列表口径不一致。
              if (_controller.query.preset != presetAtOpen) return;
              if (presetAtOpen == FixedView.hidden.key) return;
              _freshIds.add(updated.id);
              _controller.restoreItem(updated, index: index < 0 ? null : index);
            } else if (removed) {
              _controller.removeItem(updated.id);
            } else {
              _controller.applyItemState(
                updated.id,
                starred: updated.starred,
                read: updated.read,
                status: updated.status,
              );
            }
          },
        ),
      ),
    );
  }

  Future<void> _openBaseUrlDialog() async {
    final value = await BaseUrlDialog.show(context, _state.baseUrl);
    if (value == null || !mounted) return;
    await _state.changeBaseUrl(value);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final colors = AppColors.of(context);
    final taxonomy = _state.taxonomy;
    final channels = taxonomy?.visibleChannels ?? const <ChannelConfig>[];

    return Scaffold(
      appBar: AppBar(
        title: const Text('资源雷达'),
        actions: widget.embedded
            ? null
            : [
                IconButton(
                  tooltip: '我的',
                  icon: const Icon(Icons.account_circle_outlined),
                  onPressed: _openProfile,
                ),
                const SizedBox(width: AppSpace.xs),
              ],
      ),
      // 整块 body 跟着 controller 重建：频道条的选中态、搜索框、列表都读同一个 query，
      // 只包列表的话切频道后频道条高亮会停在旧频道上（看起来像没切）。
      body: ColoredBox(
        color: colors.surface,
        child: ListenableBuilder(
          listenable: _controller,
          builder: (context, _) => Column(
            children: [
              _channelBar(colors, channels),
              _searchRow(colors),
              Divider(height: 1, thickness: 1, color: colors.line),
              Expanded(child: _buildList(colors)),
            ],
          ),
        ),
      ),
    );
  }

  /// 紧凑药丸：高 32、圆角 8，整条区域 44 高（触控够高），选中项滚进视口。
  Widget _channelBar(AppColors colors, List<ChannelConfig> channels) {
    final preset = _controller.query.preset;
    final entries = <({String key, String label})>[
      for (final channel in channels) (key: channel.key, label: channel.label),
      // 固定视图：口径由服务端 FIXED_VIEW_DEFAULTS 决定，不是频道。
      if (_state.isLoggedIn) ...[
        (key: FixedView.starred.key, label: FixedView.starred.label),
        (key: FixedView.hidden.key, label: FixedView.hidden.label),
      ],
    ];
    // 药丸视觉高度是 32×scale，上下各留 6 给热区；整条高度取 max(44, 药丸 + 12)，
    // 1.0× 正好 44（视觉 32 / 触控 44），放大字号时整条跟着长高，不截断药丸。
    final scaler = MediaQuery.textScalerOf(context);
    final pillHeight = scaler.scale(32);
    final barHeight = pillHeight + 12 > 44 ? pillHeight + 12 : 44.0;
    return SizedBox(
      height: barHeight,
      child: ListView.separated(
        controller: _channelScrollController,
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
        itemCount: entries.length,
        separatorBuilder: (_, _) => const SizedBox(width: AppSpace.sm),
        itemBuilder: (context, index) {
          final entry = entries[index];
          return _channelPill(
            colors,
            key: _pillKeys.putIfAbsent(entry.key, GlobalKey.new),
            label: entry.label,
            selected: entry.key == preset,
            onTap: () => _selectPreset(entry.key),
          );
        },
      ),
    );
  }

  Widget _channelPill(
    AppColors colors, {
    required GlobalKey key,
    required String label,
    required bool selected,
    required VoidCallback onTap,
  }) {
    final scaler = MediaQuery.textScalerOf(context);
    final pillHeight = scaler.scale(32);
    return Semantics(
      // TalkBack 要能念出「当前频道」：只给 InkWell 的话读屏只知道它可点。
      button: true,
      selected: selected,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      child: SizedBox(
        key: key,
        // 外层是热区（≥44），药丸本体只有 32×scale，视觉不再被热区撑胖。
        height: pillHeight + 12 > 44 ? pillHeight + 12 : 44,
        child: InkWell(
          onTap: () {
            hapticSelection();
            onTap();
          },
          borderRadius: AppRadius.mdAll,
          child: Center(
            child: Container(
              // 写死高度（不再用 alignment）：alignment 会让容器撑满外层热区，
              // 1.0× 时药丸就变成 44 高，设计稿的 32 丢掉。
              key: const ValueKey('channel-pill'),
              height: pillHeight,
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
              decoration: BoxDecoration(
                color: selected ? colors.accentSoft : Colors.transparent,
                borderRadius: AppRadius.mdAll,
              ),
              child: Center(
                child: Text(
                  label,
                  maxLines: 1,
                  softWrap: false,
                  style: AppType.body.copyWith(
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                    color: selected ? colors.accent : colors.ink500,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _searchRow(AppColors colors) {
    final hasFilters = _controller.query.hasFilters;
    return Padding(
      padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.sm, AppSpace.lg, AppSpace.sm),
      child: Row(
        children: [
          Expanded(child: _searchField(colors)),
          const SizedBox(width: AppSpace.sm),
          // 热区 44×44（见 delta A 的触控下限），视觉方块仍是 40×40。
          SizedBox(
            width: 44,
            height: 44,
            child: Tooltip(
              message: '筛选',
              child: InkWell(
                onTap: () {
                  hapticSelection();
                  _openFilters();
                },
                borderRadius: AppRadius.mdAll,
                child: Center(
                  child: Stack(
                    clipBehavior: Clip.none,
                    children: [
                      Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: hasFilters ? colors.accentSoft : colors.surfaceSubtle,
                          borderRadius: AppRadius.mdAll,
                        ),
                        child: Icon(
                          Icons.tune,
                          size: 20,
                          color: hasFilters ? colors.accent : colors.ink600,
                        ),
                      ),
                      // 有筛选时只点一个小圆点，不再挂数字 Badge。
                      if (hasFilters)
                        Positioned(
                          top: 6,
                          right: 6,
                          child: Container(
                            width: 6,
                            height: 6,
                            decoration: BoxDecoration(color: colors.accent, shape: BoxShape.circle),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _searchField(AppColors colors) {
    return Container(
      height: 40,
      padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
      decoration: BoxDecoration(color: colors.surfaceSubtle, borderRadius: AppRadius.mdAll),
      child: Row(
        children: [
          Icon(Icons.search, size: 18, color: colors.ink400),
          const SizedBox(width: AppSpace.sm),
          Expanded(
            child: TextField(
              controller: _searchController,
              textInputAction: TextInputAction.search,
              onChanged: _onSearchChanged,
              onSubmitted: (text) {
                _debounce?.cancel();
                _controller.updateQuery(_controller.query.copyWith(search: text, offset: 0));
              },
              style: AppType.body.copyWith(color: colors.ink950, height: 1.2),
              cursorColor: colors.accent,
              cursorHeight: 16,
              decoration: InputDecoration(
                isCollapsed: true,
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                hintText: '搜索标题与摘要',
                hintStyle: AppType.body.copyWith(color: colors.ink400, height: 1.2),
              ),
            ),
          ),
          if (_searchController.text.isNotEmpty)
            Tooltip(
              message: '清空',
              child: InkResponse(
                radius: 18,
                onTap: () {
                  _searchController.clear();
                  _onSearchChanged('');
                  setState(() {});
                },
                child: Icon(Icons.close, size: 18, color: colors.ink400),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildList(AppColors colors) {
    final Widget child;
    // 首屏（还没有任何条目）才铺骨架：切频道/下拉刷新时保留旧行，
    // 骨架闪一下比看见旧数据更难看。
    if (_controller.loading && _controller.items.isEmpty) {
      child = const FeedSkeleton(key: ValueKey('feed-skeleton'));
    } else if (_controller.error != null) {
      child = ErrorView(
        key: const ValueKey('feed-error'),
        title: '加载失败',
        message: _controller.error!,
        onRetry: _controller.refresh,
        onEditBaseUrl: _openBaseUrlDialog,
      );
    } else if (_controller.items.isEmpty) {
      child = RefreshIndicator(
        key: const ValueKey('feed-empty'),
        color: colors.accent,
        backgroundColor: colors.surface,
        onRefresh: _controller.refresh,
        child: _emptyState(colors),
      );
    } else {
      child = RefreshIndicator(
        key: const ValueKey('feed-list'),
        color: colors.accent,
        backgroundColor: colors.surface,
        onRefresh: _controller.refresh,
        child: ListView.builder(
          key: const PageStorageKey<String>('feed-scroll-list'),
          controller: _scrollController,
          physics: const AlwaysScrollableScrollPhysics(),
          itemCount: _controller.items.length + 1,
          itemBuilder: (context, index) {
            if (index == _controller.items.length) return _footer(colors);
            return _tile(_controller.items[index], index);
          },
        ),
      );
    }
    // 骨架 / 错误 / 空态 / 列表之间淡入淡出，状态切换不硬切。
    return AnimatedSwitcher(
      duration: AppMotion.of(context, AppMotion.standard),
      switchInCurve: AppMotion.ease,
      switchOutCurve: AppMotion.ease,
      child: child,
    );
  }

  Widget _tile(RadarItem item, int index) {
    final tile = ItemTile(
      item: item,
      read: _state.isRead(item),
      categoryLabel: _state.taxonomy?.labelOfCategory(item.category) ?? (item.category ?? ''),
      showDivider: index < _controller.items.length - 1,
      onTap: () => _openItem(item),
      onToggleStar: () => _toggleStar(item),
    );
    if (!_freshIds.contains(item.id)) return tile;
    // 推送新增 / 撤销恢复的行：淡入 + 轻微上移，列表不整体跳动。
    return TweenAnimationBuilder<double>(
      key: ValueKey('fresh-${item.id}'),
      tween: Tween<double>(begin: 0, end: 1),
      duration: AppMotion.of(context, AppMotion.standard),
      curve: AppMotion.ease,
      builder: (context, value, child) => Opacity(
        opacity: value,
        child: Transform.translate(offset: Offset(0, (1 - value) * 8), child: child),
      ),
      child: tile,
    );
  }

  Widget _footer(AppColors colors) {
    if (_controller.loadingMore) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 20),
        child: Center(
          child: SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2, color: colors.accent),
          ),
        ),
      );
    }
    if (_controller.hasMore) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: AppSpace.md),
        child: Center(
          child: TextButton(onPressed: _controller.loadMore, child: const Text('加载更多')),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 20),
      child: Center(
        child: Text(
          '已经到底了 · 共 ${_controller.total} 条',
          style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
        ),
      ),
    );
  }

  /// 空列表不等于出错：可能是频道本身没内容，也可能是这个频道的分类对游客隐藏。
  Widget _emptyState(AppColors colors) {
    final taxonomy = _state.taxonomy;
    final preset = _controller.query.preset;
    final channel = taxonomy?.channelByKey(preset);
    final hidden = _state.bootstrap?.guestHiddenCategories ?? const <String>[];
    final allHidden = channel != null &&
        channel.categories.isNotEmpty &&
        !_state.isLoggedIn &&
        channel.categories.every(hidden.contains);

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(AppSpace.xl, 80, AppSpace.xl, AppSpace.xl),
      children: [
        Center(child: Icon(Icons.inbox_outlined, size: 40, color: colors.ink300)),
        const SizedBox(height: AppSpace.md),
        Text(
          allHidden ? '这个频道的内容对未登录访客不公开' : '没有匹配的条目',
          textAlign: TextAlign.center,
          style: AppType.rowTitle.copyWith(color: colors.ink950),
        ),
        const SizedBox(height: AppSpace.xs),
        Text(
          allHidden
              ? '站点把「${hidden.join('、')}」这几类内容对游客隐藏了，登录后可见。'
              : '换个频道、清掉筛选条件，或者下拉刷新试试。',
          textAlign: TextAlign.center,
          style: AppType.body.copyWith(color: colors.ink500),
        ),
        if (allHidden) ...[
          const SizedBox(height: AppSpace.xl),
          Center(child: FilledButton(onPressed: _openLogin, child: const Text('登录'))),
        ],
        if (_controller.query.hasFilters) ...[
          const SizedBox(height: AppSpace.xl),
          Center(
            child: TextButton.icon(
              onPressed: () => _controller.updateQuery(
                FeedQuery(preset: preset, limit: _controller.query.limit),
              ),
              icon: const Icon(Icons.filter_alt_off, size: 18),
              label: const Text('清空筛选'),
            ),
          ),
        ],
      ],
    );
  }
}
