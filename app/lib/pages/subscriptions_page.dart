import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../models.dart';
import '../widgets/error_view.dart';

/// 个人关注词管理（`/api/me/subscriptions`）。
class SubscriptionsPage extends StatefulWidget {
  const SubscriptionsPage({super.key});

  @override
  State<SubscriptionsPage> createState() => _SubscriptionsPageState();
}

class _SubscriptionsPageState extends State<SubscriptionsPage> {
  final _inputController = TextEditingController();
  bool _loading = true;
  bool _busy = false;
  String? _error;
  List<UserSubscription> _items = const [];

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
      final list = await AppScope.read(context).api.getSubscriptions();
      if (!mounted) return;
      setState(() {
        _items = list;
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
    final keyword = _inputController.text.trim();
    if (keyword.isEmpty || _busy) return;
    setState(() => _busy = true);
    try {
      final list = await AppScope.read(context).api.addSubscription(keyword);
      if (!mounted) return;
      _inputController.clear();
      setState(() => _items = list);
      hapticImpact();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _delete(UserSubscription sub) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final list = await AppScope.read(context).api.deleteSubscription(sub.id);
      if (!mounted) return;
      setState(() => _items = list);
      hapticSelection();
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
      appBar: AppBar(title: const Text('关注词')),
      body: Column(
        children: [
          Container(
            color: colors.surface,
            padding: const EdgeInsets.fromLTRB(AppSpace.lg, 0, AppSpace.lg, AppSpace.md),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _inputController,
                    textInputAction: TextInputAction.done,
                    maxLength: 40,
                    onSubmitted: (_) => unawaited(_add()),
                    style: AppType.body.copyWith(color: colors.ink950),
                    decoration: const InputDecoration(
                      counterText: '',
                      hintText: '输入关键词，如 Epic / Steam / 会员',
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
      return ErrorView(title: '关注词加载失败', message: _error!, onRetry: _load);
    }
    if (_items.isEmpty) {
      return ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.xl, 80, AppSpace.xl, AppSpace.xl),
        children: [
          Center(child: Icon(Icons.bookmark_border, size: 40, color: colors.ink300)),
          const SizedBox(height: AppSpace.md),
          Text('还没有关注词', textAlign: TextAlign.center, style: AppType.rowTitle.copyWith(color: colors.ink950)),
          const SizedBox(height: AppSpace.xs),
          Text(
            '添加你关心的游戏、品牌或工具关键词，命中时会优先提醒。',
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
                for (var i = 0; i < _items.length; i += 1) ...[
                  if (i > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
                  SizedBox(
                    height: 56,
                    child: Padding(
                      padding: const EdgeInsets.only(left: AppSpace.lg, right: AppSpace.sm),
                      child: Row(
                        children: [
                          Icon(Icons.tag, size: 18, color: colors.accent),
                          const SizedBox(width: AppSpace.md),
                          Expanded(
                            child: Text(
                              _items[i].keyword,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: AppType.rowLabel.copyWith(color: colors.ink950),
                            ),
                          ),
                          IconButton(
                            tooltip: '删除 ${_items[i].keyword}',
                            icon: Icon(Icons.delete_outline, size: 20, color: colors.ink400),
                            onPressed: _busy ? null : () => unawaited(_delete(_items[i])),
                          ),
                        ],
                      ),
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
