import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../models.dart';
import '../widgets/error_view.dart';
import '../widgets/press_scale.dart';
import 'item_detail_page.dart';

/// 检索 Tab：外部资源检索（`/api/external/providers` 与 `/api/external/search`）。
///
/// 结果来自第三方搜索源、永不写入站点 `items` 表；若上游链接命中库内已有条目，
/// 卡片会标记「库内已有」并可直接跳进现有详情页。
class SearchPage extends StatefulWidget {
  const SearchPage({super.key});

  @override
  State<SearchPage> createState() => _SearchPageState();
}

class _SearchPageState extends State<SearchPage> with AutomaticKeepAliveClientMixin {
  final _queryController = TextEditingController();

  bool _providersLoading = true;
  String? _providersError;
  List<ExternalProviderInfo> _providers = const [];
  final Set<String> _selectedProviderIds = <String>{};

  bool _searching = false;
  String? _searchError;
  String _lastQuery = '';
  ExternalSearchResponse? _response;
  final List<ExternalProviderResult> _streamed = <ExternalProviderResult>[];

  bool _started = false;

  @override
  bool get wantKeepAlive => true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    unawaited(_loadProviders());
  }

  @override
  void dispose() {
    _queryController.dispose();
    super.dispose();
  }

  Future<void> _loadProviders() async {
    final api = AppScope.read(context).api;
    setState(() {
      _providersLoading = true;
      _providersError = null;
    });
    try {
      final list = await api.externalProviders();
      if (!mounted) return;
      setState(() {
        _providers = list.where((p) => p.enabled).toList(growable: false);
        _selectedProviderIds.removeWhere((id) => !_providers.any((p) => p.id == id));
        _providersLoading = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _providersError = error.message;
        _providersLoading = false;
      });
    }
  }

  Future<void> _runSearch({bool refresh = false}) async {
    final q = _queryController.text.trim();
    if (q.isEmpty) {
      showMessage(context, '请先输入要检索的关键词');
      return;
    }
    final api = AppScope.read(context).api;
    setState(() {
      _searching = true;
      _searchError = null;
      _lastQuery = q;
      _response = null;
      _streamed.clear();
    });
    try {
      final result = await api.externalSearch(
        q,
        providerIds: _selectedProviderIds.toList(growable: false),
        refresh: refresh,
        onProvider: (provider) {
          if (!mounted) return;
          setState(() => _streamed.add(provider));
        },
      );
      if (!mounted) return;
      setState(() {
        _response = result;
        _searching = false;
      });
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _searchError = error.message;
        _searching = false;
      });
    }
  }

  Future<void> _openHit(ExternalHit hit) async {
    final existingId = hit.existingItemId;
    if (existingId != null && existingId > 0) {
      try {
        final full = await AppScope.read(context).api.item(existingId);
        if (!mounted) return;
        await Navigator.of(context).push<void>(
          MaterialPageRoute<void>(
            builder: (_) => ItemDetailPage(
              item: full,
              onChanged: (_, {removed = false, restored = false}) {},
            ),
          ),
        );
        return;
      } on ApiFailure {
        // 库内条目已不可见时退回打开原始外链
      }
    }
    if (!await openExternalUrl(hit.url) && mounted) {
      showMessage(context, '无法打开这个链接：\n${hit.url}');
    }
  }

  Future<void> _copyCode(String code) async {
    await Clipboard.setData(ClipboardData(text: code));
    if (mounted) showMessage(context, '已复制提取码：$code');
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final colors = AppColors.of(context);
    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: const Text('检索')),
      body: Column(
        children: [
          Container(
            color: colors.surface,
            padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _searchBar(colors),
                const SizedBox(height: AppSpace.sm),
                _providerBar(colors),
              ],
            ),
          ),
          if (_searching) LinearProgressIndicator(minHeight: 2, color: colors.accent),
          Divider(height: 1, thickness: 1, color: colors.line),
          Expanded(child: _buildBody(colors)),
        ],
      ),
    );
  }

  Widget _searchBar(AppColors colors) {
    return Row(
      children: [
        Expanded(
          child: Container(
            height: 44,
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
            decoration: BoxDecoration(
              color: colors.surfaceSubtle,
              borderRadius: AppRadius.mdAll,
            ),
            child: Row(
              children: [
                Icon(Icons.search, size: 18, color: colors.ink400),
                const SizedBox(width: AppSpace.sm),
                Expanded(
                  child: TextField(
                    controller: _queryController,
                    textInputAction: TextInputAction.search,
                    onChanged: (_) => setState(() {}),
                    onSubmitted: (_) => unawaited(_runSearch()),
                    style: AppType.body.copyWith(color: colors.ink950, height: 1.2),
                    cursorColor: colors.accent,
                    decoration: InputDecoration(
                      isCollapsed: true,
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      hintText: '搜索外部资源、游戏、书籍或网盘',
                      hintStyle: AppType.body.copyWith(color: colors.ink400, height: 1.2),
                    ),
                  ),
                ),
                if (_queryController.text.isNotEmpty)
                  IconButton(
                    tooltip: '清空',
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
                    icon: Icon(Icons.close, size: 18, color: colors.ink400),
                    onPressed: () {
                      _queryController.clear();
                      setState(() {});
                    },
                  ),
              ],
            ),
          ),
        ),
        const SizedBox(width: AppSpace.sm),
        FilledButton(
          onPressed: _searching ? null : () => unawaited(_runSearch()),
          child: const Text('搜索'),
        ),
      ],
    );
  }

  Widget _providerBar(AppColors colors) {
    if (_providersLoading) {
      return Text('正在加载检索源…', style: AppType.meta.copyWith(color: colors.ink400));
    }
    if (_providersError != null) {
      return Row(
        children: [
          Expanded(
            child: Text(
              '检索源加载失败',
              style: AppType.meta.copyWith(color: colors.alert),
            ),
          ),
          TextButton(onPressed: _loadProviders, child: const Text('重试')),
        ],
      );
    }
    if (_providers.isEmpty) {
      return Text('站点暂未启用外部检索源', style: AppType.meta.copyWith(color: colors.ink400));
    }
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          _sourceChip(
            colors,
            label: '全部来源',
            selected: _selectedProviderIds.isEmpty,
            onTap: () {
              hapticSelection();
              setState(_selectedProviderIds.clear);
            },
          ),
          for (final provider in _providers) ...[
            const SizedBox(width: AppSpace.sm),
            _sourceChip(
              colors,
              label: provider.label.isEmpty ? provider.id : provider.label,
              selected: _selectedProviderIds.contains(provider.id),
              onTap: () {
                hapticSelection();
                setState(() {
                  if (_selectedProviderIds.contains(provider.id)) {
                    _selectedProviderIds.remove(provider.id);
                  } else {
                    _selectedProviderIds.add(provider.id);
                  }
                });
              },
            ),
          ],
        ],
      ),
    );
  }

  Widget _sourceChip(
    AppColors colors, {
    required String label,
    required bool selected,
    required VoidCallback onTap,
  }) {
    return SizedBox(
      height: 44,
      child: Center(
        child: ChoiceChip(
          label: Text(label),
          selected: selected,
          onSelected: (_) => onTap(),
          showCheckmark: false,
          backgroundColor: colors.surfaceSubtle,
          selectedColor: colors.accentSoft,
          side: BorderSide(color: selected ? colors.accent : colors.line),
          labelStyle: AppType.meta.copyWith(
            fontFamily: 'Roboto',
            color: selected ? colors.accent : colors.ink600,
            fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
          ),
          materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
          visualDensity: VisualDensity.compact,
        ),
      ),
    );
  }

  Widget _buildBody(AppColors colors) {
    if (_searchError != null && _streamed.isEmpty) {
      return ErrorView(
        title: '外部检索失败',
        message: _searchError!,
        onRetry: () => _runSearch(refresh: true),
      );
    }
    final activeResults = _response?.providers ?? _streamed;
    if (_lastQuery.isEmpty && activeResults.isEmpty) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.xl, 80, AppSpace.xl, AppSpace.xl),
        children: [
          Center(child: Icon(Icons.travel_explore_outlined, size: 40, color: colors.ink300)),
          const SizedBox(height: AppSpace.md),
          Text(
            '跨源即时检索',
            textAlign: TextAlign.center,
            style: AppType.rowTitle.copyWith(color: colors.ink950),
          ),
          const SizedBox(height: AppSpace.xs),
          Text(
            '结果实时来自已启用的外部搜索源，不会写入站内列表。',
            textAlign: TextAlign.center,
            style: AppType.body.copyWith(color: colors.ink500),
          ),
        ],
      );
    }
    final hits = [
      for (final p in activeResults)
        if (p.ok) ...p.hits,
    ];
    final failed = activeResults.where((p) => !p.ok).toList(growable: false);
    if (!_searching && hits.isEmpty && failed.isEmpty) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.xl, 80, AppSpace.xl, AppSpace.xl),
        children: [
          Center(child: Icon(Icons.search_off_outlined, size: 40, color: colors.ink300)),
          const SizedBox(height: AppSpace.md),
          Text(
            '没有找到「$_lastQuery」相关结果',
            textAlign: TextAlign.center,
            style: AppType.rowTitle.copyWith(color: colors.ink950),
          ),
          const SizedBox(height: AppSpace.xs),
          Text(
            '试试更短的关键词，或切换来源后刷新重试。',
            textAlign: TextAlign.center,
            style: AppType.body.copyWith(color: colors.ink500),
          ),
          const SizedBox(height: AppSpace.xl),
          Center(
            child: OutlinedButton(
              onPressed: () => _runSearch(refresh: true),
              child: const Text('跳过缓存重试'),
            ),
          ),
        ],
      );
    }

    return RefreshIndicator(
      color: colors.accent,
      onRefresh: () => _runSearch(refresh: true),
      child: ListView(
        key: const PageStorageKey<String>('external-search-list'),
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          Text(
            _searching
                ? '正在检索「$_lastQuery」…已完成 ${activeResults.length} 个源 · ${hits.length} 条结果'
                : '共 ${activeResults.length} 个源完成 · ${hits.length} 条结果',
            style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
          ),
          if (failed.isNotEmpty) ...[
            const SizedBox(height: AppSpace.sm),
            Container(
              padding: const EdgeInsets.all(AppSpace.md),
              decoration: BoxDecoration(
                color: colors.alertSoft,
                borderRadius: AppRadius.mdAll,
                border: Border.all(color: colors.alert.withValues(alpha: 0.25)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final p in failed)
                    Text(
                      '${p.label.isEmpty ? p.provider : p.label}：${p.error ?? '检索失败'}',
                      style: AppType.meta.copyWith(color: colors.alert),
                    ),
                ],
              ),
            ),
          ],
          if (hits.isNotEmpty) ...[
            const SizedBox(height: AppSpace.md),
            Container(
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                color: colors.surface,
                borderRadius: AppRadius.lgAll,
                border: Border.all(color: colors.line),
              ),
              child: Column(
                children: [
                  for (var i = 0; i < hits.length; i += 1) ...[
                    if (i > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
                    _hitCard(colors, hits[i]),
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _hitCard(AppColors colors, ExternalHit hit) {
    final hasCode = hit.extractCode != null && hit.extractCode!.isNotEmpty;
    final inDb = hit.existingItemId != null && hit.existingItemId! > 0;
    return PressScale(
      child: InkWell(
        onTap: () {
          hapticSelection();
          unawaited(_openHit(hit));
        },
        child: Padding(
          padding: const EdgeInsets.all(AppSpace.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(
                      hit.title.isEmpty ? hit.url : hit.title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: AppType.rowTitle.copyWith(color: colors.ink950),
                    ),
                  ),
                  const SizedBox(width: AppSpace.sm),
                  Icon(Icons.open_in_new, size: 16, color: colors.ink400),
                ],
              ),
              if (hit.summary != null && hit.summary!.isNotEmpty) ...[
                const SizedBox(height: AppSpace.xs),
                Text(
                  hit.summary!,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: AppType.body.copyWith(color: colors.ink500),
                ),
              ],
              const SizedBox(height: AppSpace.sm),
              Wrap(
                spacing: AppSpace.sm,
                runSpacing: AppSpace.xs,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  _badge(
                    colors,
                    hit.providerLabel.isEmpty ? hit.provider : hit.providerLabel,
                    bg: colors.surfaceSubtle,
                    fg: colors.ink600,
                  ),
                  if (inDb) _badge(colors, '库内已有', bg: colors.dealSoft, fg: colors.deal),
                  if (hit.size != null && hit.size!.isNotEmpty)
                    _badge(colors, hit.size!, bg: colors.surfaceSubtle, fg: colors.ink500),
                  if (hasCode)
                    InkWell(
                      onTap: () => unawaited(_copyCode(hit.extractCode!)),
                      borderRadius: AppRadius.smAll,
                      child: _badge(
                        colors,
                        '提取码 ${hit.extractCode}',
                        bg: colors.codeSoft,
                        fg: colors.code,
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _badge(AppColors colors, String label, {required Color bg, required Color fg}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
      decoration: BoxDecoration(color: bg, borderRadius: AppRadius.smAll),
      child: Text(label, style: AppType.micro.copyWith(color: fg)),
    );
  }
}
