import 'package:material_ui/material_ui.dart';
import '../app_config.dart';

import '../design/tokens.dart';

/// 错误态：把接口返回 / 抛出的原文原样显示，并给重试与改地址两个出口。
///
/// 这里刻意不做「加载失败，请稍后重试」这种兜底文案——
/// 排查时看不出到底是连不上、404 还是响应不是 JSON，只能靠抓包。
class ErrorView extends StatelessWidget {
  const ErrorView({
    super.key,
    required this.title,
    required this.message,
    this.onRetry,
    this.onEditBaseUrl,
    this.extraAction,
  });

  final String title;
  final String message;
  final Future<void> Function()? onRetry;
  final VoidCallback? onEditBaseUrl;
  final Widget? extraAction;

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    return ListView(
      padding: const EdgeInsets.fromLTRB(AppSpace.xl, AppSpace.xxl, AppSpace.xl, AppSpace.xl),
      children: [
        Center(child: Icon(Icons.cloud_off, size: 40, color: colors.ink300)),
        const SizedBox(height: AppSpace.md),
        Text(
          title,
          textAlign: TextAlign.center,
          style: AppType.rowTitle.copyWith(color: colors.ink950),
        ),
        const SizedBox(height: AppSpace.xs),
        Text(
          '下面是接口返回 / 抛出的原文，未做任何包装。',
          textAlign: TextAlign.center,
          style: AppType.body.copyWith(color: colors.ink500),
        ),
        const SizedBox(height: AppSpace.lg),
        // 原文不截断：这段文本的唯一用途就是把根因（连不上 / 401 / 不是 JSON）交给人看。
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(AppSpace.md),
          decoration: BoxDecoration(color: colors.surfaceSubtle, borderRadius: AppRadius.mdAll),
          child: SelectableText(
            message,
            style: AppType.meta.copyWith(fontFamily: 'monospace', color: colors.ink600),
          ),
        ),
        const SizedBox(height: AppSpace.xl),
        Wrap(
          alignment: WrapAlignment.center,
          spacing: AppSpace.md,
          runSpacing: AppSpace.sm,
          children: [
            if (onRetry != null)
              FilledButton(
                onPressed: () => onRetry!(),
                child: const Text('重试'),
              ),
            if (onEditBaseUrl != null)
              TextButton(
                onPressed: onEditBaseUrl,
                child: const Text('修改接口地址'),
              ),
            ?extraAction,
          ],
        ),
      ],
    );
  }
}

/// 改接口地址的弹窗。
///
/// controller 由它自己持有：如果在 `showDialog` 返回后立刻 dispose，
/// 关闭动画还在用这个 controller，会触发 `_dependents.isEmpty` 断言红屏。
class BaseUrlDialog extends StatefulWidget {
  const BaseUrlDialog({super.key, required this.initialValue});

  final String initialValue;

  static Future<String?> show(BuildContext context, String current) {
    return showDialog<String>(
      context: context,
      builder: (context) => BaseUrlDialog(initialValue: current),
    );
  }

  @override
  State<BaseUrlDialog> createState() => _BaseUrlDialogState();
}

class _BaseUrlDialogState extends State<BaseUrlDialog> {
  late final TextEditingController _controller;

  @override
  void initState() {
    _controller.addListener(_onTextChanged);
    super.initState();
    _controller = TextEditingController(text: widget.initialValue);
  }

  @override
  void dispose() {
    _controller.removeListener(_onTextChanged);
    _controller.dispose();
    super.dispose();
  }
  void _onTextChanged() => setState(() {});

  void _submit() => Navigator.of(context).pop(_controller.text);

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    return AlertDialog(
      title: const Text('接口地址'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextField(
            controller: _controller,
            autofocus: true,
            keyboardType: TextInputType.url,
            style: AppType.body.copyWith(color: colors.ink950),
            decoration: const InputDecoration(
              labelText: '服务地址',
              hintText: 'http://10.0.2.2:8788',
            ),
            onSubmitted: (_) => _submit(),
          ),
          const SizedBox(height: AppSpace.md),
          Text(
            '模拟器用 10.0.2.2 访问宿主机的 127.0.0.1；真机填局域网 IP。\n换地址会退出当前登录（不同站点的会话不通用）。',
            style: AppType.body.copyWith(color: colors.ink500),
          ),
          if (AppConfig.isPublicCleartextUrl(_controller.text)) ...[
            const SizedBox(height: AppSpace.sm),
            Text(
              '提示：当前是公网明文 HTTP 地址，建议改用 HTTPS 以防传输被窃听。局域网/本机地址仍支持 HTTP。',
              style: AppType.meta.copyWith(color: colors.code),
            ),
          ],
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('取消')),
        FilledButton(onPressed: _submit, child: const Text('保存并重载')),
      ],
    );
  }
}
