import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../models.dart';
import '../widgets/error_view.dart';
import '../widgets/item_tile.dart';
import '../widgets/press_scale.dart';
import 'item_detail_page.dart';

/// 精选 Tab：顶部分段控件切换「今日热点」（`/api/hot`）与「每日精选」（`/api/digests`）。
class CuratedPage extends StatefulWidget {
  const CuratedPage({super.key, this.initialSegment = 0});

  /// 0 = 今日热点，1 = 每日精选（供测试与截图脚本直接定位分段）。
  final int initialSegment;

  @override
  State<CuratedPage> createState() => _CuratedPageState();
}

class _CuratedPageState extends State<CuratedPage> with AutomaticKeepAliveClientMixin {
  late int _segment = widget.initialSegment.clamp(0, 1);

  bool _hotLoading = true;
  String? _hotError;
  HotReport? _hotReport;

  bool _digestsLoading = false;
  String? _digestsError;
  List<DigestSummary>? _digests;

  bool _started = false;

  @override
  bool get wantKeepAlive => true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (_segment == 0) {
      unawaited(_loadHot());
    } else {
      unawaited(_loadDigests());
    }
  }

  Future<void> _loadHot() async {
    final api = AppScope.read(context).api;
    setState(() {
      _hotLoading = true;
      _hotError = null;
    });
    try {
      final report = await api.hot(hours: 24, scope: 'all');
      if (!mounted) return;
      setState(() {
        _hotReport = report;
        _hotLoading = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _hotError = error.message;
        _hotLoading = false;
      });
    }
  }

  Future<void> _loadDigests() async {
    final api = AppScope.read(context).api;
    setState(() {
      _digestsLoading = true;
      _digestsError = null;
    });
    try {
      final list = await api.digests();
      if (!mounted) return;
      setState(() {
        _digests = list;
        _digestsLoading = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _digestsError = error.message;
        _digestsLoading = false;
      });
    }
  }

  void _selectSegment(int index) {
    if (_segment == index) return;
    hapticSelection();
    setState(() => _segment = index);
    if (index == 0 && _hotReport == null && _hotError == null) {
      unawaited(_loadHot());
    } else if (index == 1 && _digests == null && _digestsError == null) {
      unawaited(_loadDigests());
    }
  }

  Future<void> _refreshCurrent() => _segment == 0 ? _loadHot() : _loadDigests();

  Future<void> _openHotItem(HotTopItem hotItem) async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => ItemDetailPage(
          item: hotItem.toRadarItem(),
          onChanged: (_, {removed = false, restored = false}) {},
        ),
      ),
    );
  }

  Future<void> _openDigest(DigestSummary summary) async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => DigestDetailPage(summary: summary),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final colors = AppColors.of(context);
    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(
        title: const Text('精选'),
        actions: [
          IconButton(
            tooltip: '刷新',
            icon: const Icon(Icons.refresh),
            onPressed: _refreshCurrent,
          ),
          const SizedBox(width: AppSpace.xs),
        ],
      ),
      body: Column(
        children: [
          Container(
            color: colors.surface,
            padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.md),
            child: _SegmentedSwitch(
              labels: const ['今日热点', '每日精选'],
              selectedIndex: _segment,
              onChanged: _selectSegment,
            ),
          ),
          Divider(height: 1, thickness: 1, color: colors.line),
          Expanded(
            child: IndexedStack(
              index: _segment,
              children: [
                _buildHot(colors),
                _buildDigests(colors),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildHot(AppColors colors) {
    if (_hotLoading && _hotReport == null) {
      return Center(child: CircularProgressIndicator(strokeWidth: 2, color: colors.accent));
    }
    if (_hotError != null && _hotReport == null) {
      return ErrorView(
        title: '热点加载失败',
        message: _hotError!,
        onRetry: _loadHot,
      );
    }
    final report = _hotReport;
    if (report == null || (report.top.isEmpty && report.topNews.isEmpty && report.words.isEmpty)) {
      return _EmptyRefreshView(
        icon: Icons.local_fire_department_outlined,
        title: '暂时没有热点汇总',
        subtitle: '等待服务端采集更多条目后再试。',
        onRetry: _loadHot,
      );
    }
    final state = AppScope.of(context);
    return RefreshIndicator(
      color: colors.accent,
      onRefresh: _loadHot,
      child: ListView(
        key: const PageStorageKey<String>('curated-hot-list'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          _hotSummaryCard(colors, report),
          if (report.words.isNotEmpty) ...[
            const SizedBox(height: AppSpace.xl),
            _sectionHeader(colors, '热词', trailing: '近 ${report.windowHours} 小时'),
            const SizedBox(height: AppSpace.sm),
            _wordWrap(colors, report.words.take(16).toList(growable: false)),
          ],
          if (report.top.isNotEmpty) ...[
            const SizedBox(height: AppSpace.xl),
            _sectionHeader(colors, '最值得抢', trailing: '${report.top.length} 条'),
            const SizedBox(height: AppSpace.sm),
            _hotItemCard(colors, state, report.top, isNews: false),
          ],
          if (report.topNews.isNotEmpty) ...[
            const SizedBox(height: AppSpace.xl),
            _sectionHeader(colors, '热点新闻与资讯', trailing: '${report.topNews.length} 条'),
            const SizedBox(height: AppSpace.sm),
            _hotItemCard(colors, state, report.topNews, isNews: true),
          ],
        ],
      ),
    );
  }

  Widget _hotSummaryCard(AppColors colors, HotReport report) {
    return Container(
      padding: const EdgeInsets.all(AppSpace.lg),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Row(
        children: [
          _statCell(colors, '去重条目', '${report.scanned}'),
          _verticalLine(colors),
          _statCell(colors, '原始采集', '${report.rawScanned}'),
          _verticalLine(colors),
          _statCell(colors, '统计窗口', '${report.windowHours}h'),
        ],
      ),
    );
  }

  Widget _statCell(AppColors colors, String label, String value) {
    return Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: AppType.micro.copyWith(color: colors.ink400)),
          const SizedBox(height: AppSpace.xs),
          Text(
            value,
            style: AppType.screenTitle.copyWith(color: colors.ink950, fontFeatures: AppType.tabular),
          ),
        ],
      ),
    );
  }

  Widget _verticalLine(AppColors colors) => Container(
        width: 1,
        height: 28,
        margin: const EdgeInsets.symmetric(horizontal: AppSpace.md),
        color: colors.line,
      );

  Widget _wordWrap(AppColors colors, List<HotWord> words) {
    return Container(
      padding: const EdgeInsets.all(AppSpace.md),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Wrap(
        spacing: AppSpace.sm,
        runSpacing: AppSpace.sm,
        children: [
          for (final w in words)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm, vertical: 6),
              decoration: BoxDecoration(
                color: w.delta > 0 ? colors.accentSoft : colors.surfaceSubtle,
                borderRadius: AppRadius.smAll,
                border: Border.all(color: w.delta > 0 ? colors.accent.withValues(alpha: 0.25) : colors.line),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    w.word,
                    style: AppType.metaStrong.copyWith(color: w.delta > 0 ? colors.accent : colors.ink700),
                  ),
                  const SizedBox(width: AppSpace.xs),
                  Text(
                    '${w.count}',
                    style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _hotItemCard(AppColors colors, AppState state, List<HotTopItem> items, {required bool isNews}) {
    final badgeBg = isNews ? colors.accentSoft : colors.dealSoft;
    final badgeFg = isNews ? colors.accent : colors.deal;
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Column(
        children: [
          for (var i = 0; i < items.length; i += 1) ...[
            if (i > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
            _hotRow(colors, state, items[i], rank: i + 1, badgeBg: badgeBg, badgeFg: badgeFg),
          ],
        ],
      ),
    );
  }

  Widget _hotRow(
    AppColors colors,
    AppState state,
    HotTopItem item, {
    required int rank,
    required Color badgeBg,
    required Color badgeFg,
  }) {
    final catLabel = state.taxonomy?.labelOfCategory(item.category) ?? (item.category ?? '');
    final metaParts = <String>[
      item.sourceId,
      if (catLabel.isNotEmpty) catLabel,
      if (item.dupCount > 1) '${item.dupCount} 个来源',
    ];
    return PressScale(
      child: InkWell(
        onTap: () {
          hapticSelection();
          unawaited(_openHotItem(item));
        },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 60),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.md),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: 22,
                  child: Text(
                    '$rank',
                    style: AppType.bodyStrong.copyWith(
                      color: rank <= 3 ? colors.accent : colors.ink400,
                      fontFeatures: AppType.tabular,
                    ),
                  ),
                ),
                const SizedBox(width: AppSpace.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        item.title.isEmpty ? '(无标题)' : item.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: AppType.rowTitle.copyWith(color: colors.ink950),
                      ),
                      const SizedBox(height: AppSpace.xs),
                      Text(
                        metaParts.join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppType.meta.copyWith(color: colors.ink400),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: AppSpace.sm),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                  decoration: BoxDecoration(color: badgeBg, borderRadius: AppRadius.smAll),
                  child: Text(
                    '${item.score}',
                    style: AppType.micro.copyWith(color: badgeFg, fontFeatures: AppType.tabular),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildDigests(AppColors colors) {
    if (_digestsLoading && _digests == null) {
      return Center(child: CircularProgressIndicator(strokeWidth: 2, color: colors.accent));
    }
    if (_digestsError != null && _digests == null) {
      return ErrorView(
        title: '归档加载失败',
        message: _digestsError!,
        onRetry: _loadDigests,
      );
    }
    final list = _digests ?? const <DigestSummary>[];
    if (list.isEmpty) {
      return _EmptyRefreshView(
        icon: Icons.calendar_today_outlined,
        title: '还没有精选归档',
        subtitle: '服务端生成日报或周报后会出现在这里。',
        onRetry: _loadDigests,
      );
    }
    return RefreshIndicator(
      color: colors.accent,
      onRefresh: _loadDigests,
      child: ListView(
        key: const PageStorageKey<String>('curated-digests-list'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          _sectionHeader(colors, '日期归档', trailing: '共 ${list.length} 期'),
          const SizedBox(height: AppSpace.sm),
          Container(
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              color: colors.surface,
              borderRadius: AppRadius.lgAll,
              border: Border.all(color: colors.line),
            ),
            child: Column(
              children: [
                for (var i = 0; i < list.length; i += 1) ...[
                  if (i > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
                  _digestRow(colors, list[i]),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _digestRow(AppColors colors, DigestSummary summary) {
    final isWeekly = summary.isWeekly;
    return PressScale(
      child: InkWell(
        onTap: () {
          hapticSelection();
          unawaited(_openDigest(summary));
        },
        child: SizedBox(
          height: 58,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg),
            child: Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                  decoration: BoxDecoration(
                    color: isWeekly ? colors.accentSoft : colors.surfaceSubtle,
                    borderRadius: AppRadius.smAll,
                  ),
                  child: Text(
                    isWeekly ? '周报' : '日报',
                    style: AppType.micro.copyWith(color: isWeekly ? colors.accent : colors.ink600),
                  ),
                ),
                const SizedBox(width: AppSpace.md),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        summary.date,
                        style: AppType.rowTitle.copyWith(color: colors.ink950, fontFeatures: AppType.tabular),
                      ),
                      Text(
                        '${summary.count} 条 · ${summary.pushedAt != null ? '已推送' : '归档'}',
                        style: AppType.meta.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
                      ),
                    ],
                  ),
                ),
                Icon(Icons.chevron_right, size: 18, color: colors.ink400),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _sectionHeader(AppColors colors, String title, {String? trailing}) {
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: AppType.metaStrong.copyWith(color: colors.ink500, letterSpacing: 0.3),
          ),
        ),
        if (trailing != null)
          Text(
            trailing,
            style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
          ),
      ],
    );
  }
}

/// 简洁的 iOS 风格分段控件：1px 浅灰底槽 + 白色滑动高亮块。
class _SegmentedSwitch extends StatelessWidget {
  const _SegmentedSwitch({
    required this.labels,
    required this.selectedIndex,
    required this.onChanged,
  });

  final List<String> labels;
  final int selectedIndex;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final duration = AppMotion.of(context, AppMotion.standard);
    return Container(
      height: 44,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: colors.surfaceSubtle,
        borderRadius: AppRadius.mdAll,
        border: Border.all(color: colors.line),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final width = constraints.maxWidth / labels.length;
          return Stack(
            children: [
              AnimatedPositioned(
                duration: duration,
                curve: AppMotion.ease,
                left: width * selectedIndex,
                top: 0,
                bottom: 0,
                width: width,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: colors.surface,
                    borderRadius: AppRadius.smAll,
                    border: Border.all(color: colors.line),
                  ),
                ),
              ),
              Row(
                children: [
                  for (var i = 0; i < labels.length; i += 1)
                    Expanded(
                      child: Semantics(
                        button: true,
                        selected: i == selectedIndex,
                        label: labels[i],
                        excludeSemantics: true,
                        child: InkWell(
                          borderRadius: AppRadius.smAll,
                          onTap: () => onChanged(i),
                          child: Center(
                            child: Text(
                              labels[i],
                              style: AppType.bodyStrong.copyWith(
                                color: i == selectedIndex ? colors.ink950 : colors.ink500,
                                fontWeight: i == selectedIndex ? FontWeight.w600 : FontWeight.w400,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ],
          );
        },
      ),
    );
  }
}

/// 日报/周报详情页：展示服务端按当前访客可见性重拼后的摘要正文与关联条目。
class DigestDetailPage extends StatefulWidget {
  const DigestDetailPage({super.key, required this.summary});

  final DigestSummary summary;

  @override
  State<DigestDetailPage> createState() => _DigestDetailPageState();
}

class _DigestDetailPageState extends State<DigestDetailPage> {
  bool _loading = true;
  String? _error;
  DigestDetail? _detail;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final api = AppScope.read(context).api;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final detail = await api.digest(widget.summary.date);
      if (!mounted) return;
      setState(() {
        _detail = detail;
        _loading = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.message;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final state = AppScope.of(context);
    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: Text('${widget.summary.date} ${widget.summary.isWeekly ? '周报' : '日报'}')),
      body: _loading
          ? Center(child: CircularProgressIndicator(strokeWidth: 2, color: colors.accent))
          : _error != null
              ? ErrorView(title: '精选加载失败', message: _error!, onRetry: _load)
              : ListView(
                  padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
                  children: [
                    if ((_detail?.text ?? '').trim().isNotEmpty) ...[
                      Container(
                        padding: const EdgeInsets.all(AppSpace.lg),
                        decoration: BoxDecoration(
                          color: colors.surface,
                          borderRadius: AppRadius.lgAll,
                          border: Border.all(color: colors.line),
                        ),
                        child: SelectableText(
                          _detail!.text.trim(),
                          style: AppType.body.copyWith(color: colors.ink700),
                        ),
                      ),
                      const SizedBox(height: AppSpace.xl),
                    ],
                    if ((_detail?.items ?? const []).isNotEmpty) ...[
                      Text(
                        '收录条目（${_detail!.items.length}）',
                        style: AppType.metaStrong.copyWith(color: colors.ink500),
                      ),
                      const SizedBox(height: AppSpace.sm),
                      Container(
                        clipBehavior: Clip.antiAlias,
                        decoration: BoxDecoration(
                          color: colors.surface,
                          borderRadius: AppRadius.lgAll,
                          border: Border.all(color: colors.line),
                        ),
                        child: Column(
                          children: [
                            for (var i = 0; i < _detail!.items.length; i += 1)
                              ItemTile(
                                item: _detail!.items[i],
                                read: state.isRead(_detail!.items[i]),
                                categoryLabel: state.taxonomy?.labelOfCategory(_detail!.items[i].category) ??
                                    (_detail!.items[i].category ?? ''),
                                showDivider: i < _detail!.items.length - 1,
                                onTap: () => Navigator.of(context).push<void>(
                                  MaterialPageRoute<void>(
                                    builder: (_) => ItemDetailPage(
                                      item: _detail!.items[i],
                                      onChanged: (_, {removed = false, restored = false}) {},
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ] else if ((_detail?.text ?? '').trim().isEmpty)
                      _EmptyRefreshView(
                        icon: Icons.article_outlined,
                        title: '本期暂无可见条目',
                        subtitle: '部分条目可能已过期、删除或对当前身份隐藏。',
                        onRetry: _load,
                      ),
                  ],
                ),
    );
  }
}

class _EmptyRefreshView extends StatelessWidget {
  const _EmptyRefreshView({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onRetry,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(AppSpace.xl, 80, AppSpace.xl, AppSpace.xl),
      children: [
        Center(child: Icon(icon, size: 40, color: colors.ink300)),
        const SizedBox(height: AppSpace.md),
        Text(title, textAlign: TextAlign.center, style: AppType.rowTitle.copyWith(color: colors.ink950)),
        const SizedBox(height: AppSpace.xs),
        Text(subtitle, textAlign: TextAlign.center, style: AppType.body.copyWith(color: colors.ink500)),
        const SizedBox(height: AppSpace.xl),
        Center(child: OutlinedButton(onPressed: () => onRetry(), child: const Text('重新加载'))),
      ],
    );
  }
}
