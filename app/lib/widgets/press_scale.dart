import 'package:material_ui/material_ui.dart';

import '../design/tokens.dart';

/// 按压缩放（默认 0.98）。只负责视觉，不拦截点击：子级 [InkWell] / [InkResponse]
/// 照常收到 onTap。用 [Listener] 而不是 GestureDetector，避免和子级手势竞技场冲突。
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.scale = 0.98});

  final Widget child;
  final double scale;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _pressed = false;

  void _setPressed(bool value) {
    if (_pressed == value) return;
    setState(() => _pressed = value);
  }

  @override
  Widget build(BuildContext context) {
    final disabled = MediaQuery.disableAnimationsOf(context);
    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _setPressed(true),
      onPointerUp: (_) => _setPressed(false),
      onPointerCancel: (_) => _setPressed(false),
      child: AnimatedScale(
        scale: _pressed && !disabled ? widget.scale : 1.0,
        duration: AppMotion.of(context, AppMotion.instant),
        curve: AppMotion.ease,
        child: widget.child,
      ),
    );
  }
}
