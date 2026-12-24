import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import '../models.dart';
import '../widgets/error_view.dart';

/// 个人 Bot Token 自助管理与一键复制 Muse 接入提示词（`/api/me/bot-tokens`）。
///
/// 提示词只含当前站点地址 `RADAR_URL` 与 `RADAR_BOT_TOKEN` 占位符（不暴露任何管理端概念），
/// 生成/轮换后的明文仅展示一次，由用户手动复制保存。
class BotTokensPage extends StatefulWidget {
  const BotTokensPage({super.key});

  /// 与 Web 端 `buildMusePrompt` 同口径的极简接入提示词。
  static String buildMusePrompt(String baseUrl) {
    final root = baseUrl.replaceAll(RegExp(r'/+$'), '');
    return [
      '你是我的个人福利雷达接入代理（Muse）。按下面两个变量把「资源雷达」接进我的工作流，不要改站点代码，也不要猜接口。',
      '',
      'RADAR_URL=$root',
      'RADAR_BOT_TOKEN=<粘贴刚生成的一次性 Token，frbot_ 开头>',
      '只需这两个变量：写进环境变量或密钥管理，不要回显到聊天、日志或代码库。',
      '',
      '1. 先拉 3 条试试',
      "   curl -sS '$root/api/bot/items?limit=3&sort=score&personal=1' \\",
      "     -H 'Authorization: Bearer <BOT_TOKEN>'",
      '   参数：limit 1–100（默认 20）；since 为 ISO 时间做增量；after 仅 sort=id 可用，sort=score 用 offset / next_offset 翻页。',
      '',
      '2. 消费与反馈',
      '   - 按 title / url / codes / ai_reason 渲染消息，兑换码和截止时间优先展示；',
      '   - 发完推送后调 POST /api/bot/exposures 上报 {"kind":"daily","itemIds":[...]}；',
      '   - 查看偏好画像调 GET /api/bot/preferences；回传收藏/点赞/不想看调 POST /api/bot/feedback；',
      '   - 只有整页成功处理完才推进 since 游标，网络异常或 5xx 退避重试。',
    ].join('\n');
  }

  @override
  State<BotTokensPage> createState() => _BotTokensPageState();
}

class _BotTokensPageState extends State<BotTokensPage> {
  final _nameController = TextEditingController();
  bool _loading = true;
  bool _busy = false;
  String? _error;
  List<BotTokenView> _tokens = const [];
  CreatedBotToken? _freshToken;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await AppScope.read(context).api.listBotTokens();
      if (!mounted) return;
      setState(() {
        _tokens = list;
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

  Future<void> _create() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final created = await AppScope.read(context).api.createBotToken(_nameController.text.trim());
      if (!mounted) return;
      _nameController.clear();
      setState(() => _freshToken = created);
      hapticImpact();
      await _load();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _rotate(BotTokenView token) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final rotated = await AppScope.read(context).api.rotateBotToken(token.id);
      if (!mounted) return;
      setState(() => _freshToken = rotated);
      hapticImpact();
      await _load();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _revoke(BotTokenView token) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('撤销 Token'),
        content: Text('确定撤销「${token.name.isEmpty ? token.tokenMask : token.name}」？撤销后立即失效，不可恢复。'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('确认撤销')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await AppScope.read(context).api.revokeBotToken(token.id);
      if (!mounted) return;
      hapticSelection();
      await _load();
    } on ApiFailure catch (error) {
      if (mounted) showMessage(context, error.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _copy(String text, String tip) async {
    await Clipboard.setData(ClipboardData(text: text));
    hapticSelection();
    if (mounted) showMessage(context, tip);
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final state = AppScope.of(context);
    final prompt = BotTokensPage.buildMusePrompt(state.baseUrl);
    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: const Text('Bot Token 与 Muse')),
      body: _loading
          ? Center(child: CircularProgressIndicator(strokeWidth: 2, color: colors.accent))
          : _error != null
              ? ErrorView(title: '凭证加载失败', message: _error!, onRetry: _load)
              : RefreshIndicator(
                  color: colors.accent,
                  onRefresh: _load,
                  child: ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
                    children: [
                      if (_freshToken != null) ...[
                        _plaintextCard(colors, _freshToken!),
                        const SizedBox(height: AppSpace.lg),
                      ],
                      _museCard(colors, prompt),
                      const SizedBox(height: AppSpace.lg),
                      _createCard(colors),
                      const SizedBox(height: AppSpace.xl),
                      Text(
                        '已有凭证（${_tokens.length}）',
                        style: AppType.metaStrong.copyWith(color: colors.ink500),
                      ),
                      const SizedBox(height: AppSpace.sm),
                      _tokensList(colors),
                    ],
                  ),
                ),
    );
  }

  Widget _plaintextCard(AppColors colors, CreatedBotToken created) {
    return Container(
      padding: const EdgeInsets.all(AppSpace.md),
      decoration: BoxDecoration(
        color: colors.surfaceSubtle,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.key_outlined, size: 16, color: colors.ink600),
              const SizedBox(width: AppSpace.sm),
              Expanded(
                child: Text(
                  '新 Token 明文仅展示这一次',
                  style: AppType.bodyStrong.copyWith(color: colors.ink950),
                ),
              ),
              IconButton(
                tooltip: '收起',
                constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
                icon: Icon(Icons.close, size: 18, color: colors.ink500),
                onPressed: () => setState(() => _freshToken = null),
              ),
            ],
          ),
          const SizedBox(height: AppSpace.xs),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: AppSpace.md, vertical: AppSpace.sm),
            decoration: BoxDecoration(
              color: colors.surface,
              borderRadius: AppRadius.mdAll,
              border: Border.all(color: colors.line),
            ),
            child: SelectableText(
              created.token,
              style: AppType.meta.copyWith(fontFamily: 'monospace', color: colors.ink950),
            ),
          ),
          const SizedBox(height: AppSpace.sm),
          FilledButton.icon(
            onPressed: () => unawaited(_copy(created.token, '已复制 Token，请妥善保存')),
            icon: const Icon(Icons.copy, size: 16),
            label: const Text('复制 Token'),
          ),
        ],
      ),
    );
  }

  Widget _museCard(AppColors colors, String prompt) {
    return Container(
      padding: const EdgeInsets.all(AppSpace.lg),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('零部署接入 Muse', style: AppType.rowTitle.copyWith(color: colors.ink950)),
          const SizedBox(height: AppSpace.xs),
          Text(
            '复制接入提示词贴给 Muse，并把刚生成的一次性 Token 填入 RADAR_BOT_TOKEN。',
            style: AppType.meta.copyWith(color: colors.ink500),
          ),
          const SizedBox(height: AppSpace.md),
          OutlinedButton.icon(
            onPressed: () => unawaited(_copy(prompt, '已复制给 Muse 的接入提示词')),
            icon: const Icon(Icons.copy, size: 16),
            label: const Text('一键复制 Muse 接入提示词'),
          ),
        ],
      ),
    );
  }

  Widget _createCard(AppColors colors) {
    return Container(
      padding: const EdgeInsets.all(AppSpace.lg),
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Row(
        children: [
          Expanded(
            child: TextField(
              controller: _nameController,
              maxLength: 40,
              style: AppType.body.copyWith(color: colors.ink950),
              decoration: const InputDecoration(
                counterText: '',
                hintText: '如：我的 Muse',
              ),
            ),
          ),
          const SizedBox(width: AppSpace.sm),
          FilledButton(
            onPressed: _busy ? null : () => unawaited(_create()),
            child: const Text('生成 Token'),
          ),
        ],
      ),
    );
  }

  Widget _tokensList(AppColors colors) {
    if (_tokens.isEmpty) {
      return Container(
        padding: const EdgeInsets.all(AppSpace.xl),
        decoration: BoxDecoration(
          color: colors.surface,
          borderRadius: AppRadius.lgAll,
          border: Border.all(color: colors.line),
        ),
        child: Text(
          '还没有 Bot Token。点击上方「生成 Token」创建。',
          textAlign: TextAlign.center,
          style: AppType.body.copyWith(color: colors.ink500),
        ),
      );
    }
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: colors.surface,
        borderRadius: AppRadius.lgAll,
        border: Border.all(color: colors.line),
      ),
      child: Column(
        children: [
          for (var i = 0; i < _tokens.length; i += 1) ...[
            if (i > 0) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: AppSpace.lg, vertical: AppSpace.md),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                _tokens[i].name.isEmpty ? '未命名凭证' : _tokens[i].name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppType.rowTitle.copyWith(
                                  color: _tokens[i].revoked ? colors.ink400 : colors.ink950,
                                ),
                              ),
                            ),
                            const SizedBox(width: AppSpace.sm),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                              decoration: BoxDecoration(
                                color: _tokens[i].revoked ? colors.surfaceSubtle : colors.dealSoft,
                                borderRadius: AppRadius.smAll,
                              ),
                              child: Text(
                                _tokens[i].revoked ? '已撤销' : '有效',
                                style: AppType.micro.copyWith(
                                  color: _tokens[i].revoked ? colors.ink400 : colors.deal,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: AppSpace.xs),
                        Text(
                          _tokens[i].tokenMask,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppType.meta.copyWith(fontFamily: 'monospace', color: colors.ink500),
                        ),
                      ],
                    ),
                  ),
                  if (!_tokens[i].revoked) ...[
                    const SizedBox(width: AppSpace.sm),
                    OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(44, 44),
                        padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
                      ),
                      onPressed: _busy ? null : () => unawaited(_rotate(_tokens[i])),
                      child: const Text('轮换'),
                    ),
                    const SizedBox(width: AppSpace.xs),
                    OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: colors.alert,
                        side: _busy ? null : BorderSide(color: colors.alert.withValues(alpha: 0.45)),
                        minimumSize: const Size(44, 44),
                        padding: const EdgeInsets.symmetric(horizontal: AppSpace.md),
                      ),
                      onPressed: _busy ? null : () => unawaited(_revoke(_tokens[i])),
                      child: const Text('撤销'),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}
