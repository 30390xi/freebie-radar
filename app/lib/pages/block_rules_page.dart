import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../models.dart';
import '../widgets/error_view.dart';

/// 个人屏蔽规则管理（`/api/me/block-rules`）。
///
/// 按服务端契约，个人屏蔽仅支持关键词模式。
class BlockRulesPage extends StatefulWidget {
  const BlockRulesPage({super.key});

  @override
  State<BlockRulesPage> createState() => _BlockRulesPageState();
}

class _BlockRulesPageState extends State<BlockRulesPage> {
  final _inputController = TextEditingController();
  bool _loading = true;
  bool _busy = false;
  String? _error;
  BlockRulesOverview _overview = const BlockRulesOverview();

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _inputController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await AppScope.read(context).api.getBlockRules();
      if (!mounted) return;
      setState(() {
        _overview = data;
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

  Future<void> _add() async {
    final pattern = _inputController.text.trim();
    if (pattern.isEmpty || _busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.addBlockRule(pattern);
      if (!mounted) return;
      _inputController.clear();
      hapticImpact();
      await _load();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _toggle(UserBlockRule rule, bool enabled) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.toggleBlockRule(rule.id, enabled);
      if (!mounted) return;
      hapticSelection();
      await _load();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete(UserBlockRule rule) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.deleteBlockRule(rule.id);
      if (!mounted) return;
      hapticSelection();
      await _load();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: const Text('屏蔽词')),
      body: Column(
        children: [
          Container(
            color: colors.surface,
            padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _inputController,
                        textInputAction: TextInputAction.done,
                        maxLength: 80,
                        onSubmitted: (_) => unawaited(_add()),
                        style: AppType.body.copyWith(color: colors.ink950),
                        decoration: const InputDecoration(
                          counterText: '',
                          hintText: '输入要屏蔽的关键词',
                        ),
                      ),
                    ),
                    const SizedBox(width: AppSpace.sm),
                    FilledButton(
                      onPressed: _busy ? null : () => unawaited(_add()),
                      child: const Text('添加'),
                    ),
                  ],
                ),
                if (!_loading && _error == null) ...[
                  const SizedBox(height: AppSpace.sm),
                  Text(
                    '当前规则共拦下 ${_overview.totalBlocked} 条活跃内容（仅支持关键词模式）',
                    style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
                  ),
                ],
              ],
            ),
          ),
          Divider(height: 1, thickness: 1, color: colors.line),
          Expanded(child: _buildBody(colors)),
        ],
      ),
    );
  }

  Widget _buildBody(AppColors colors) {
    if (_loading) {
      return Center(child: CircularProgressIndicator(strokeWidth: 2, color: colors.accent));
    }
    if (_error != null) {
      return ErrorView(title: '屏蔽规则加载失败', message: _error!, onRetry: _load);
    }
    final rules = _overview.rules;
    if (rules.isEmpty) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.xl, 80, AppSpace.xl, AppSpace.xl),
        children: [
          Center(child: Icon(Icons.block_outlined, size: 40, color: colors.ink300)),
          const SizedBox(height: AppSpace.md),
          Text('还没有屏蔽规则', textAlign: TextAlign.center, style: AppType.rowTitle.copyWith(color: colors.ink950)),
          const SizedBox(height: AppSpace.xs),
          Text(
            '命中屏蔽词的内容会在你的列表与日报中隐藏。',
            textAlign: TextAlign.center,
            style: AppType.body.copyWith(color: colors.ink500),
          ),
        ],
      );
    }
    return RefreshIndicator(
      color: colors.accent,
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          Container(
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(
              color: colors.surface,
              borderRadius: AppRadius.lgAll,
              border: Border.all(color: colors.line),
            ),
            child: Column(
              children: [
                for (var i = 0; i < rules.length; i += 1) ...[
                  if (i > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.sm, AppSpace.xs, AppSpace.sm),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                rules[i].pattern,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppType.rowLabel.copyWith(
                                  color: rules[i].enabled ? colors.ink950 : colors.ink400,
                                ),
                              ),
                              Text(
                                '命中 ${rules[i].hits} 条',
                                style: AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular),
                              ),
                            ],
                          ),
                        ),
                        Switch(
                          value: rules[i].enabled,
                          onChanged: _busy ? null : (val) => unawaited(_toggle(rules[i], val)),
                        ),
                        IconButton(
                          tooltip: '删除 ${rules[i].pattern}',
                          icon: Icon(Icons.delete_outline, size: 20, color: colors.ink400),
                          onPressed: _busy ? null : () => unawaited(_delete(rules[i])),
                        ),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
