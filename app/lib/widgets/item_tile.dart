import 'package:material_ui/material_ui.dart';

import '../design/tokens.dart';
import '../format.dart';
import '../feedback.dart';
import '../models.dart';
import 'item_thumb.dart';
import 'press_scale.dart';

/// 标题与元信息共用的左侧缩进槽：状态点 6 + 间距 8 = 14。
///
/// 标题行的点占这个槽（已读时点透明、槽位保留），元信息行整体再缩进同样宽度，
/// 这样「标题首字 / 元信息首字 / 语义徽标」的左边缘落在同一条竖线上。
const double _textSlot = 14;

/// 语义徽标的固定槽宽：「有条件」约 45，留 3dp 余量不让它撑破。
const double _badgeSlot = 48;

/// 量宽与真实排版之间的安全余量（见 `_metaRow`）。
const double _fitSlack = 8;

/// 列表里的一行。
///
/// 信息密度按「标题两行 + 一行元信息」控制：未读用标题字重 + 左侧小圆点，
/// 收藏星与时间在右侧，语义徽标（免费 / 有条件）只占一个，不再堆四色药丸。
class ItemTile extends StatelessWidget {
  const ItemTile({
    super.key,
    required this.item,
    required this.read,
    required this.categoryLabel,
    required this.onTap,
    this.onToggleStar,
    this.now,
    this.showDivider = true,
  });

  final RadarItem item;
  final bool read;
  final String categoryLabel;
  final VoidCallback onTap;
  final VoidCallback? onToggleStar;
  final DateTime? now;

  /// 最后一行不画分隔线（分隔线左缩进 16，右到屏幕边缘）。
  final bool showDivider;

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final badge = _badgeSpec(context, colors);
    // 徽标列固定 48 宽（「有条件」约 45），跨行左边缘成一条竖线；
    // 没有徽标的行也留空槽，时间才能一直右对齐在同一条线上。

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        PressScale(
          child: InkWell(
            onTap: () {
              hapticSelection();
              onTap();
            },
            child: Padding(
              padding: const EdgeInsets.fromLTRB(AppSpace.lg, AppSpace.rowY, AppSpace.md, AppSpace.rowY),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // 缩略图槽位恒定：有图 / 无图 / 加载失败都是 48×48 圆角 8，
                  // 行高和文字起始位置不随「这条有没有配图」变化。
                  // 带图条目参与 Hero 飞行，和详情页共享同一张图。
                  ItemThumb(
                    imageUrl: item.imageUrl,
                    category: item.category,
                    kind: item.kind,
                    heroTag: item.imageUrl == null ? null : ItemThumb.heroTagFor(item.id),
                  ),
                  const SizedBox(width: AppSpace.md),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _titleRow(context, colors),
                        const SizedBox(height: AppSpace.xs),
                        Padding(
                          padding: const EdgeInsets.only(left: _textSlot),
                          child: _metaRow(context, colors, badge),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: AppSpace.xs),
                  _star(context, colors),
                ],
              ),
            ),
          ),
        ),
        if (showDivider) Divider(height: 1, thickness: 1, indent: AppSpace.lg, color: colors.line),
      ],
    );
  }

  Widget _titleRow(BuildContext context, AppColors colors) {
    final duration = AppMotion.of(context, AppMotion.standard);
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // 圆点与标题首行垂直居中：行高 21 - 点 6 ≈ 8。
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: SizedBox(
            width: 6,
            height: 6,
            child: AnimatedContainer(
              duration: duration,
              curve: AppMotion.ease,
              decoration: BoxDecoration(
                color: read ? Colors.transparent : colors.accent,
                shape: BoxShape.circle,
              ),
            ),
          ),
        ),
        const SizedBox(width: AppSpace.sm),
        Expanded(
          // 已读/未读切换时字重与颜色平滑过渡，不做硬切。
          child: AnimatedDefaultTextStyle(
            duration: duration,
            curve: AppMotion.ease,
            style: DefaultTextStyle.of(context).style.merge(
                  read
                      ? AppType.rowTitleRead.copyWith(color: colors.ink500)
                      : AppType.rowTitle.copyWith(color: colors.ink950),
                ),
            child: Text(
              item.title.isEmpty ? '(无标题)' : item.title,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ),
      ],
    );
  }

  /// 元信息行：来源 · 分类 · 形态（放不下时按 形态 → 分类 → 来源 的顺序整段丢），
  /// 右侧语义徽标与相对时间。丢段而不是截断，是为了不出现「来源 · 分类 · …」这种
  /// 挂在分隔符上的省略号 —— 读起来像界面坏了。
  Widget _metaRow(BuildContext context, AppColors colors, _BadgeSpec? badge) {
    final style = AppType.meta.copyWith(color: colors.ink400);
    final timeStyle = AppType.micro.copyWith(color: colors.ink400, fontFeatures: AppType.tabular);
    final timeText = formatTime(item.displayTime, now: now);

    return LayoutBuilder(
      builder: (context, constraints) {
        final timeWidth = _measure(context, timeText, timeStyle);
        // 徽标槽宽随系统字号缩放（`_badgeSlot` 是 1.0× 的度量）：写死 48 时
        // 1.3× 的「有条件」只分到 48 宽，会折成两行把整行顶高。
        // 实际宽度取「缩放后的槽宽」和「文字实际宽度 + 内边距」的较大者，
        // 元信息据此让位，既不会压字也不会溢出。
        final scaler = MediaQuery.textScalerOf(context);
        final slot = scaler.scale(_badgeSlot);
        final pillWidth = badge == null ? 0.0 : _measure(context, badge.label, AppType.micro) + 12;
        final badgeWidth = badge == null ? 0.0 : (pillWidth > slot ? pillWidth : slot);
        final badgeSpace = badge == null ? 0.0 : badgeWidth + AppSpace.sm;
        // 留 8 的余量：TextPainter 量到的宽度和 Text 真正排版会差一两个像素，
        // 不留余量时「刚放得下」的那一段仍会被 Text 自己的省略号切断，
        // 于是又冒出「来源 · …」——多丢一段比断在分隔符后面强。
        final available = constraints.maxWidth - timeWidth - AppSpace.sm - badgeSpace - _fitSlack;
        final label = _fitMeta(context, available, style);
        return Row(
          children: [
            Expanded(
              child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: style),
            ),
            if (badge != null) ...[
              const SizedBox(width: AppSpace.sm),
              // 下限是缩放后的槽宽，字号变大时徽标自然变宽而不是折行。
              ConstrainedBox(
                constraints: BoxConstraints(minWidth: slot),
                child: Align(alignment: Alignment.centerLeft, child: _pill(badge)),
              ),
            ],
            const SizedBox(width: AppSpace.sm),
            Text(timeText, style: timeStyle),
          ],
        );
      },
    );
  }

  /// 从最完整的串开始逐段试，直到连「时间 + 徽标 + 间距」一起放得下。
  /// 段序是 [来源, 分类, 形态, 来源数]，所以丢弃顺序自然是 来源数 → 形态 → 分类 → 只剩来源；
  /// 只剩来源还放不下时不再补分隔符，交给 Text 自己省略。
  String _fitMeta(BuildContext context, double available, TextStyle style) {
    final segments = <String>[
      item.sourceId,
      if (categoryLabel.isNotEmpty) categoryLabel,
      if (item.kind != null) kindLabel(item.kind!),
      if (item.dupCount > 1) '${item.dupCount} 个来源',
    ];
    for (var keep = segments.length; keep > 1; keep -= 1) {
      final candidate = segments.take(keep).join(' · ');
      if (_measure(context, candidate, style) <= available) return candidate;
    }
    return segments.first;
  }

  double _measure(BuildContext context, String text, TextStyle style) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      maxLines: 1,
      textDirection: TextDirection.ltr,
      textScaler: MediaQuery.textScalerOf(context),
    )..layout();
    return painter.width;
  }

  /// 星标热区 44×44（图标 24），和列表行左内边距一起保证「手指够得着」。
  Widget _star(BuildContext context, AppColors colors) {
    return SizedBox(
      width: 44,
      height: 44,
      child: Tooltip(
        message: item.starred ? '取消收藏' : '收藏',
        child: InkResponse(
          onTap: onToggleStar == null
              ? null
              : () {
                  hapticImpact();
                  onToggleStar!();
                },
          radius: 22,
          // 星标状态变化淡入 + 轻微缩放，不硬切图标。
          child: AnimatedSwitcher(
            duration: AppMotion.of(context, AppMotion.standard),
            switchInCurve: AppMotion.ease,
            switchOutCurve: AppMotion.ease,
            transitionBuilder: (child, animation) => FadeTransition(
              opacity: animation,
              child: ScaleTransition(
                scale: Tween<double>(begin: 0.8, end: 1).animate(animation),
                child: child,
              ),
            ),
            child: Icon(
              item.starred ? Icons.star : Icons.star_border,
              key: ValueKey<bool>(item.starred),
              size: 24,
              // 星标是本行唯一的操作按钮：ink300 在白底只有 1.47:1（深色 2.32:1），
              // 达不到非文字控件 3:1 的下限；ink400 是 5.09 / 6.20，仍未收藏态但看得见。
              color: item.starred ? colors.accent : colors.ink400,
            ),
          ),
        ),
      ),
    );
  }

  /// 语义徽标最多一个：免费 > 有条件 > 抽奖。
  ///
  /// 「免费」是主语义，沿用 dealSoft；「有条件 / 抽奖」只是限定条件，
  /// 浅色用 8% 同色底（实底会比标题还抢眼），深色沿用 tokens 里的 14% 值。
  _BadgeSpec? _badgeSpec(BuildContext context, AppColors colors) {
    if (item.isFree) return _BadgeSpec('免费', colors.deal, colors.dealSoft);
    final soft = Theme.of(context).brightness == Brightness.dark
        ? colors.codeSoft
        : colors.code.withValues(alpha: 0.08);
    return switch (item.obtain) {
      'conditional' => _BadgeSpec('有条件', colors.code, soft),
      'lottery' => _BadgeSpec('抽奖', colors.code, soft),
      _ => null,
    };
  }

  Widget _pill(_BadgeSpec spec) {
    // padding 6/2 是组件内部度量（和 6px 状态点一样），不占间距刻度。
    // 文字锁单行：字号放大时让徽标变宽，绝不折行把列表行顶高。
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(color: spec.background, borderRadius: AppRadius.smAll),
      child: Text(
        spec.label,
        maxLines: 1,
        softWrap: false,
        style: AppType.micro.copyWith(color: spec.foreground),
      ),
    );
  }

}

class _BadgeSpec {
  const _BadgeSpec(this.label, this.foreground, this.background);

  final String label;
  final Color foreground;
  final Color background;
}

/// 内容形态的中文名。词表在 /api/taxonomy 里，这里只做兜底（taxonomy 拿不到时视图仍可用）。
String kindLabel(String key) {
  return switch (key) {
    'freebie' => '白嫖福利',
    'deal' => '特价好价',
    'opensource' => '开源项目',
    'news' => '重要新闻',
    'info' => '行业资讯',
    _ => key,
  };
}
