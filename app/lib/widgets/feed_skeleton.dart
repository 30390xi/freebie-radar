import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../design/tokens.dart';

/// 首屏骨架：5 行占位，1.2s 呼吸一次。
///
/// 自己写而不是引包：整块只有三根灰条 + 一个缩略图方块，
/// 而 spinner 会让人以为「卡住了」，骨架至少说明"马上就来"。
class FeedSkeleton extends StatefulWidget {
  const FeedSkeleton({super.key, this.rows = 5});

  final int rows;

  @override
  State<FeedSkeleton> createState() => _FeedSkeletonState();
}

class _FeedSkeletonState extends State<FeedSkeleton> {
  Timer? _breath;
  bool _dim = false;
  bool? _reduceMotion;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduce = MediaQuery.disableAnimationsOf(context);
    if (reduce == _reduceMotion) return;
    _reduceMotion = reduce;
    _breath?.cancel();
    _breath = null;
    _dim = false;
    if (reduce) return;
    // 600ms 翻转一次 → 一个呼吸周期 1.2s。
    _breath = Timer.periodic(AppMotion.breath, (_) {
      if (mounted) setState(() => _dim = !_dim);
    });
  }

  @override
  void dispose() {
    _breath?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    return IgnorePointer(
      child: AnimatedOpacity(
        opacity: _dim ? 0.45 : 1,
        duration: AppMotion.of(context, AppMotion.breath),
        curve: AppMotion.ease,
        child: ListView.builder(
          physics: const NeverScrollableScrollPhysics(),
          itemCount: widget.rows,
          itemBuilder: (context, index) => _skeletonRow(colors, showDivider: index < widget.rows - 1),
        ),
      ),
    );
  }

  Widget _skeletonRow(AppColors colors, {required bool showDivider}) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.md, AppSpace.lg, AppSpace.md),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _block(colors, width: 56, height: 56, radius: AppRadius.mdAll),
              const SizedBox(width: AppSpace.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    FractionallySizedBox(
                      alignment: Alignment.centerLeft,
                      widthFactor: 0.92,
                      child: _block(colors, height: 14),
                    ),
                    const SizedBox(height: AppSpace.sm),
                    FractionallySizedBox(
                      alignment: Alignment.centerLeft,
                      widthFactor: 0.64,
                      child: _block(colors, height: 14),
                    ),
                    const SizedBox(height: AppSpace.md),
                    FractionallySizedBox(
                      alignment: Alignment.centerLeft,
                      widthFactor: 0.44,
                      child: _block(colors, height: 10),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (showDivider) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
      ],
    );
  }

  Widget _block(AppColors colors, {double? width, required double height, BorderRadius? radius}) {
    return Container(
      width: width,
      height: height,
      decoration: BoxDecoration(
        color: colors.surfaceSubtle,
        borderRadius: radius ?? AppRadius.smAll,
      ),
    );
  }
}
