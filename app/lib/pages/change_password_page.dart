import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';

/// 设置 / 修改账号密码（`POST /api/auth/password/set`）。
class ChangePasswordPage extends StatefulWidget {
  const ChangePasswordPage({super.key});

  @override
  State<ChangePasswordPage> createState() => _ChangePasswordPageState();
}

class _ChangePasswordPageState extends State<ChangePasswordPage> {
  final _currentController = TextEditingController();
  final _newController = TextEditingController();
  final _confirmController = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _currentController.dispose();
    _newController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final current = _currentController.text;
    final next = _newController.text;
    final confirm = _confirmController.text;
    if (next.length < 8) {
      setState(() => _error = '新密码至少需要 8 位');
      return;
    }
    if (next != confirm) {
      setState(() => _error = '两次输入的新密码不一致');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    try {
      final revoked = await AppScope.read(context).api.setPassword(
            currentPassword: current.isEmpty ? null : current,
            newPassword: next,
          );
      if (!mounted) return;
      hapticImpact();
      showMessageOn(
        messenger,
        revoked > 0 ? '密码已更新，已下线 $revoked 个其他会话' : '密码已更新',
      );
      navigator.pop(true);
    } on ApiFailure catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.message;
        _busy = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    return Scaffold(
      backgroundColor: colors.canvas,
      appBar: AppBar(title: const Text('修改密码')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.xxl),
        children: [
          Container(
            padding: const EdgeInsets.all(AppSpace.lg),
            decoration: BoxDecoration(
              color: colors.surface,
              borderRadius: AppRadius.lgAll,
              border: Border.all(color: colors.line),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '第三方登录账号首次设置密码可留空「当前密码」；保存后其他设备会话将自动下线。',
                  style: AppType.meta.copyWith(color: colors.ink500),
                ),
                const SizedBox(height: AppSpace.lg),
                TextField(
                  controller: _currentController,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: '当前密码（首次设置可留空）'),
                ),
                const SizedBox(height: AppSpace.md),
                TextField(
                  controller: _newController,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: '新密码'),
                ),
                const SizedBox(height: AppSpace.md),
                TextField(
                  controller: _confirmController,
                  obscureText: true,
                  onSubmitted: (_) => unawaited(_submit()),
                  decoration: const InputDecoration(labelText: '确认新密码'),
                ),
                if (_error != null) ...[
                  const SizedBox(height: AppSpace.md),
                  Text(_error!, style: AppType.meta.copyWith(color: colors.alert)),
                ],
                const SizedBox(height: AppSpace.xl),
                FilledButton(
                  onPressed: _busy ? null : () => unawaited(_submit()),
                  child: Text(_busy ? '保存中…' : '保存新密码'),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
