import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../content_html.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../format.dart';
import '../models.dart';
import '../widgets/item_thumb.dart';
import '../widgets/item_tile.dart';
import 'login_page.dart';

/// 详情页对列表的回写：状态变了就立刻同步回列表，不靠返回时传值
/// （返回键是系统行为，拿不到结果就容易丢）。
typedef ItemChanged = void Function(RadarItem item, {bool removed, bool restored});

/// 条目详情：标题、事实卡、正文、兑换码、AI 判定理由，
/// 以及收藏 / 已读 / 关闭三个个人状态动作。
///
/// 正文用 [RichContentView] 渲染：不塞 WebView，外来 HTML 只按白名单取样式。
class ItemDetailPage extends StatefulWidget {
  const ItemDetailPage({
    super.key,
    required this.item,
    required this.onChanged,
    this.onOpenUrl,
    this.onShare,
  });

  /// 列表里那一行（摘要被截到 200 字），进页面后再拉一次完整详情。
  final RadarItem item;
  final ItemChanged onChanged;

  /// 打开外部链接；测试里注入替身，正式运行时用系统浏览器。
  final Future<bool> Function(String url)? onOpenUrl;

  /// 分享「标题 + 原文链接」；测试里注入替身，正式运行时走系统分享表。
  final Future<bool> Function(String title, String url)? onShare;

  @override
  State<ItemDetailPage> createState() => _ItemDetailPageState();
}

class _ItemDetailPageState extends State<ItemDetailPage> {
  late RadarItem _item = widget.item;
  bool _loading = true;
  String? _detailError;
  bool _busy = false;
  bool _aiExpanded = false;

  @override
  void initState() {
    super.initState();
    _loadDetail();
  }

  /// 拉完整详情（列表接口把摘要截到 200 字，正文快照也只有详情才有）。
  Future<void> _loadDetail() async {
    final api = AppScope.read(context).api;
    setState(() {
      _loading = true;
      _detailError = null;
    });
    try {
      final full = await api.item(_item.id);
      if (!mounted) return;
      setState(() {
        _item = full;
        _loading = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _detailError = error.message;
        _loading = false;
      });
    }
  }

  Future<void> _guarded(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } on ApiFailure catch (error) {
      if (!mounted) return;
      if (error.needLogin) {
        showLoginPrompt(context, action: '这个操作', onLogin: _openLogin);
      } else {
        showMessage(context, error.message);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openLogin() async {
    final ok = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const LoginPage()),
    );
    if (ok == true && mounted) {
      // 登录后重新拉一次：收藏/已读状态现在是服务端的了。
      await _loadDetail();
    }
  }

  void _toggleStar() {
    _guarded(() async {
      final state = AppScope.read(context);
      if (!state.isLoggedIn) {
        showLoginPrompt(context, action: '收藏', onLogin: _openLogin);
        return;
      }
      final next = !_item.starred;
      hapticImpact();
      final result = await state.setStarred(_item, next);
      if (!mounted) return;
      setState(() => _item = _item.copyWith(starred: result?.starred ?? next));
      widget.onChanged(_item);
    });
  }

  void _toggleRead() {
    _guarded(() async {
      final state = AppScope.read(context);
      final next = !state.isRead(_item);
      hapticImpact();
      final result = await state.setRead(_item, next);
      if (!mounted) return;
      setState(() => _item = _item.copyWith(read: result?.read ?? next));
      widget.onChanged(_item);
    });
  }

  void _close() {
    _guarded(() async {
      final state = AppScope.read(context);
      if (!state.isLoggedIn) {
        showLoginPrompt(context, action: '关闭条目', onLogin: _openLogin);
        return;
      }
      // 先把 messenger 与回调抓在手里：pop 之后这个 State 已卸载，widget 不再可靠。
      final messenger = ScaffoldMessenger.of(context);
      final onChanged = widget.onChanged;
      hapticImpact();
      final result = await state.setHidden(_item, true);
      if (!mounted) return;
      setState(() => _item = _item.copyWith(status: (result?.hidden ?? true) ? 'ignored' : 'active'));
      onChanged(_item, removed: true);
      Navigator.of(context).pop();
      final item = _item.copyWith(status: 'active');
      showUndoMessageOn(messenger, '已关闭这条', () async {
        hapticImpact();
        try {
          await state.setHidden(item, false);
          onChanged(item, restored: true);
        } on ApiFailure catch (error) {
          showMessageOn(messenger, error.message);
        }
      });
    });
  }

  Future<void> _openOriginal() async {
    final url = _item.url;
    if (url == null) {
      showMessage(context, '这条没有原文链接（只有摘要与正文快照）');
      return;
    }
    final opener = widget.onOpenUrl ?? openExternalUrl;
    final ok = await opener(url);
    if (!mounted) return;
    if (!ok) {
      showMessage(context, '没有应用能打开这个链接：\n$url');
      return;
    }
    final state = AppScope.read(context);
    if (!state.isRead(_item)) {
      try {
        final result = await state.setRead(_item, true);
        if (!mounted) return;
        setState(() => _item = _item.copyWith(read: result?.read ?? true));
        widget.onChanged(_item);
      } on ApiFailure catch (error) {
        if (mounted) showMessage(context, error.message);
      }
    }
  }

  Future<void> _share() async {
    final url = _item.url?.trim();
    if (url == null || url.isEmpty) {
      showMessage(context, '这条没有原文链接');
      return;
    }
    final sharer = widget.onShare ?? shareItem;
    final ok = await sharer(_item.title, url);
    if (!mounted) return;
    if (!ok) {
      showMessage(context, '没有应用能分享这个链接：\n$url');
    }
  }

  Future<void> _openLinkFromBody(String url) async {
    final ok = await (widget.onOpenUrl ?? openExternalUrl)(url);
    if (!ok && mounted) showMessage(context, '没有应用能打开这个链接：\n$url');
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final state = AppScope.of(context);
    final taxonomy = state.taxonomy;
    final read = state.isRead(_item);
    final categoryLabel = taxonomy?.labelOfCategory(_item.category) ?? (_item.category ?? '');
    final facts = _factCells(taxonomy);

    return Scaffold(
      backgroundColor: colors.surface,
      appBar: AppBar(
        title: Text(_item.sourceId),
        actions: [
          IconButton(
            tooltip: '重新载入详情',
            onPressed: _loading ? null : _loadDetail,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.xl),
        children: [
          if (_loading) Padding(
            padding: const EdgeInsets.only(bottom: AppSpace.md),
            child: LinearProgressIndicator(minHeight: 2, color: colors.accent),
          ),
          if (_detailError != null) _errorCard(colors, _detailError!),
          Text(_item.title, maxLines: 4, overflow: TextOverflow.ellipsis, style: AppType.itemTitle.copyWith(color: colors.ink950)),
          const SizedBox(height: AppSpace.sm),
          _metaLine(colors, categoryLabel, read),
          if (facts.isNotEmpty) ...[
            const SizedBox(height: AppSpace.md),
            _factsCard(colors, facts),
          ],
          if (_item.imageUrl != null) ...[
            const SizedBox(height: AppSpace.lg),
            // 与列表行同 tag：进入/返回时缩略图共享飞行，页面切换不再是纯位移。
            Hero(
              tag: ItemThumb.heroTagFor(_item.id),
              flightShuttleBuilder: (_, _, _, _, _) => ItemThumb.flightShuttle(_item.imageUrl!),
              child: ClipRRect(
                borderRadius: AppRadius.mdAll,
                child: Image.network(
                  _item.imageUrl!,
                  width: double.infinity,
                  height: 200,
                  // 竖版活动图用 topCenter 裁：从顶部开始才看得到标题，不是中间那块。
                  alignment: Alignment.topCenter,
                  fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => const SizedBox.shrink(),
                ),
              ),
            ),
          ],
          if (_item.tags.isNotEmpty) ...[
            const SizedBox(height: AppSpace.lg),
            _tags(colors),
          ],
          if (_item.codes.isNotEmpty) ...[
            const SizedBox(height: AppSpace.lg),
            _codes(colors),
          ],
          const SizedBox(height: AppSpace.xl),
          RichContentView(
            _item.summary,
            baseStyle: AppType.readBody.copyWith(color: colors.ink600),
            onLinkTap: _openLinkFromBody,
          ),
          if (_item.content != null && _item.content != _item.summary) ...[
            const SizedBox(height: AppSpace.xl),
            _sectionLabel(colors, '正文快照'),
            RichContentView(
              _item.content,
              baseStyle: AppType.readBody.copyWith(color: colors.ink600),
              onLinkTap: _openLinkFromBody,
            ),
          ],
          if (_item.aiReason != null) ...[
            const SizedBox(height: AppSpace.lg),
            _aiPanel(colors, _item.aiReason!),
          ],
          if (_item.url != null) ...[
            const SizedBox(height: AppSpace.xl),
            _sectionLabel(colors, '原文链接'),
            InkWell(
              onTap: _openOriginal,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: AppSpace.xs),
                child: Text(
                  _item.url!,
                  style: AppType.body.copyWith(color: colors.accent),
                ),
              ),
            ),
          ],
        ],
      ),
      bottomNavigationBar: _actionBar(colors, read),
    );
  }

  /// 分类 / 形态 / 时间 + 个人状态，一行元信息（时间不再占事实卡的位置）。
  Widget _metaLine(AppColors colors, String categoryLabel, bool read) {
    final parts = <String>[
      if (categoryLabel.isNotEmpty) categoryLabel,
      if (_item.kind != null) kindLabel(_item.kind!),
      formatDateTime(_item.displayTime ?? DateTime.now()),
      if (read) '已读',
      if (_item.isHidden) '已关闭',
    ];
    // 每段都是独立 Text：状态词（已读 / 已关闭）要能被单独读到，
    // 拼成一整串之后「已读」就只剩语义、没有独立的文字节点了。
    return Wrap(
      spacing: AppSpace.sm,
      runSpacing: AppSpace.xs,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        for (var index = 0; index < parts.length; index += 1) ...[
          if (index > 0) Text('·', style: AppType.meta.copyWith(color: colors.ink300)),
          Text(parts[index], style: AppType.meta.copyWith(color: colors.ink400, fontFeatures: AppType.tabular)),
        ],
      ],
    );
  }

  /// 事实卡：获取方式 / 价值 / 评分 / 截止时间，有哪个显示哪个。
  List<(String, String)> _factCells(Taxonomy? taxonomy) {
    final price = _item.price;
    return [
      if (_item.obtain != null) ('获取方式', taxonomy?.labelOfObtain(_item.obtain) ?? _item.obtain!),
      if (_item.isFree)
        ('价值', '免费')
      else if (price != null && price > 0)
        ('价格', formatPrice(price)),
      if (_item.score != null) ('评分', '${_item.score}'),
      if (_item.expiresAt != null) ('截止时间', formatDate(_item.expiresAt!)),
    ];
  }

  Widget _factsCard(AppColors colors, List<(String, String)> cells) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpace.lg),
      decoration: BoxDecoration(color: colors.canvas, borderRadius: AppRadius.lgAll),
      // 3 格以上等分（横平竖直好扫），只剩 2 格时按内容宽度排：
      // 两格各占半屏会在中间留一大块空洞，看着像没加载完。
      child: cells.length >= 3 ? _factGrid(colors, cells) : _factFlow(colors, cells),
    );
  }

  /// 等分三列，超过 3 格换行。
  Widget _factGrid(AppColors colors, List<(String, String)> cells) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final gap = AppSpace.xl.toDouble();
        final cellWidth = (constraints.maxWidth - gap * 2) / 3;
        return Wrap(
          spacing: gap,
          runSpacing: AppSpace.lg,
          children: [
            for (final cell in cells) SizedBox(width: cellWidth, child: _factCell(colors, cell)),
          ],
        );
      },
    );
  }

  /// 少于 3 格：每格按内容宽度排，最小 96 宽，列间距 24。
  Widget _factFlow(AppColors colors, List<(String, String)> cells) {
    return Wrap(
      spacing: AppSpace.xl,
      runSpacing: AppSpace.md,
      children: [
        for (final cell in cells)
          ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 96),
            child: _factCell(colors, cell),
          ),
      ],
    );
  }

  Widget _factCell(AppColors colors, (String, String) cell) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(cell.$1, style: AppType.micro.copyWith(color: colors.ink400)),
        const SizedBox(height: 2),
        Text(
          cell.$2,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: AppType.rowLabel.copyWith(
            fontWeight: FontWeight.w600,
            color: colors.ink950,
            fontFeatures: AppType.tabular,
          ),
        ),
      ],
    );
  }

  /// 标签不再套灰药丸，一行靛蓝文字；超过 6 个只显示前 6 个 + 余量。
  Widget _tags(AppColors colors) {
    const maxShown = 6;
    final shown = _item.tags.take(maxShown).toList(growable: false);
    final rest = _item.tags.length - shown.length;
    return Wrap(
      spacing: AppSpace.md,
      runSpacing: AppSpace.xs,
      children: [
        for (final tag in shown)
          Text('#$tag', style: AppType.meta.copyWith(color: colors.accent, fontWeight: FontWeight.w500)),
        if (rest > 0) Text('+$rest', style: AppType.meta.copyWith(color: colors.ink400)),
      ],
    );
  }

  Widget _codes(AppColors colors) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(AppSpace.lg),
      decoration: BoxDecoration(color: colors.codeSoft, borderRadius: AppRadius.lgAll),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var index = 0; index < _item.codes.length; index += 1) ...[
            if (index > 0) const SizedBox(height: AppSpace.sm),
            Row(
              children: [
                Expanded(
                  child: SelectableText(
                    _item.codes[index],
                    style: AppType.rowLabel.copyWith(
                      fontFamily: 'monospace',
                      color: colors.code,
                      fontFeatures: AppType.tabular,
                    ),
                  ),
                ),
                TextButton(
                  onPressed: () async {
                    await Clipboard.setData(ClipboardData(text: _item.codes[index]));
                    if (mounted) showMessage(context, '已复制：${_item.codes[index]}');
                  },
                  child: const Text('复制'),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  /// AI 判定：默认收起，展开才显示理由（本地状态，不写回 AppState）。
  ///
  /// 判定的结论（保留 / 剔除）在 App 侧没有字段可读——`RadarItem` 只解析了
  /// `ai.reason`。要显示结论得改 `models.dart`，属于业务数据边界，本次不动。
  Widget _aiPanel(AppColors colors, String reason) {
    return Container(
      decoration: BoxDecoration(
        color: colors.canvas,
        borderRadius: AppRadius.lgAll,
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            onTap: () => setState(() => _aiExpanded = !_aiExpanded),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.md),
              child: Row(
                children: [
                  Text('AI 判定', style: AppType.bodyStrong.copyWith(color: colors.ink950)),
                  const Spacer(),
                  Text(
                    _aiExpanded ? '收起' : '判定理由',
                    style: AppType.meta.copyWith(color: colors.ink500),
                  ),
                  const SizedBox(width: AppSpace.xs),
                  AnimatedSwitcher(
                    duration: AppMotion.of(context, AppMotion.standard),
                    switchInCurve: AppMotion.ease,
                    switchOutCurve: AppMotion.ease,
                    transitionBuilder: (child, animation) => RotationTransition(
                      turns: Tween<double>(begin: 0.5, end: 1).animate(animation),
                      child: child,
                    ),
                    child: Icon(
                      _aiExpanded ? Icons.expand_less : Icons.expand_more,
                      key: ValueKey<bool>(_aiExpanded),
                      size: 18,
                      color: colors.ink400,
                    ),
                  ),
                ],
              ),
            ),
          ),
          AnimatedSize(
            duration: AppMotion.of(context, AppMotion.standard),
            curve: AppMotion.ease,
            alignment: Alignment.topCenter,
            child: _aiExpanded
                ? Padding(
                    padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.lg),
                    child: Text(reason, style: AppType.meta.copyWith(color: colors.ink500)),
                  )
                : const SizedBox(width: double.infinity),
          ),
        ],
      ),
    );
  }

  Widget _sectionLabel(AppColors colors, String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.sm),
      child: Text(text, style: AppType.micro.copyWith(color: colors.ink400, letterSpacing: 0.4)),
    );
  }

  Widget _errorCard(AppColors colors, String message) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(top: AppSpace.md, bottom: AppSpace.md),
      padding: const EdgeInsets.all(AppSpace.md),
      decoration: BoxDecoration(color: colors.canvas, borderRadius: AppRadius.lgAll),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('详情没取到，下面是原文：', style: AppType.body.copyWith(color: colors.ink950)),
          const SizedBox(height: AppSpace.xs),
          SelectableText(
            message,
            style: AppType.meta.copyWith(fontFamily: 'monospace', color: colors.alert),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(onPressed: _loadDetail, child: const Text('重试')),
          ),
        ],
      ),
    );
  }

  Widget _actionBar(AppColors colors, bool read) {
    return Container(
      decoration: BoxDecoration(
        color: colors.surface,
        border: Border(top: BorderSide(color: colors.line)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(AppSpace.sm, AppSpace.sm, AppSpace.lg, AppSpace.sm),
          child: Row(
            children: [
              _actionButton(
                colors,
                icon: _item.starred ? Icons.star : Icons.star_border,
                label: _item.starred ? '取消收藏' : '收藏',
                highlighted: _item.starred,
                onTap: _busy ? null : _toggleStar,
              ),
              _actionButton(
                colors,
                icon: read ? Icons.mark_email_read : Icons.mark_email_unread_outlined,
                label: read ? '标记未读' : '标记已读',
                highlighted: read,
                onTap: _busy ? null : _toggleRead,
              ),
              _actionButton(
                colors,
                icon: Icons.visibility_off_outlined,
                label: '关闭',
                onTap: _busy ? null : _close,
              ),
              _actionButton(
                colors,
                icon: Icons.share,
                label: '分享',
                onTap: _busy ? null : _share,
              ),
              const SizedBox(width: AppSpace.sm),
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
                    ),
                    onPressed: _busy ? null : _openOriginal,
                    icon: const Icon(Icons.open_in_new, size: 18),
                    label: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text('打开原文', maxLines: 1, softWrap: false, overflow: TextOverflow.ellipsis),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// 竖排小动作：宽 56、最小高 48（放大字号时随内容长高，不硬顶出 48），图标 22 + 11 号标签。
  /// 宽 56 是基线值：4 字标签在 360 宽、1.2× 字号下要排得下，压窄会纵向溢出；
  /// 标签单行省略，放大字号下不折行。
  Widget _actionButton(
    AppColors colors, {
    required IconData icon,
    required String label,
    required VoidCallback? onTap,
    bool highlighted = false,
  }) {
    final color = onTap == null
        ? colors.ink300
        : highlighted
            ? colors.accent
            : colors.ink500;
    return SizedBox(
      width: 56,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: InkResponse(
          onTap: onTap,
          radius: 24,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              AnimatedSwitcher(
                duration: AppMotion.of(context, AppMotion.standard),
                switchInCurve: AppMotion.ease,
                switchOutCurve: AppMotion.ease,
                transitionBuilder: (child, animation) => FadeTransition(
                  opacity: animation,
                  child: ScaleTransition(
                    scale: Tween<double>(begin: 0.85, end: 1).animate(animation),
                    child: child,
                  ),
                ),
                child: Icon(icon, key: ValueKey<IconData>(icon), size: 22, color: color),
              ),
              const SizedBox(height: 2),
              // 4 字标签（取消收藏/标记已读）在 360 宽 + 1.5× 字号下 56 宽排不下，
              // 走 scaleDown 缩字号而不是 ellipsis 截断。
              FittedBox(
                fit: BoxFit.scaleDown,
                child: AnimatedSwitcher(
                  duration: AppMotion.of(context, AppMotion.standard),
                  switchInCurve: AppMotion.ease,
                  switchOutCurve: AppMotion.ease,
                  child: Text(
                    label,
                    key: ValueKey<String>(label),
                    maxLines: 1,
                    softWrap: false,
                    overflow: TextOverflow.ellipsis,
                    style: AppType.micro.copyWith(color: color),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
