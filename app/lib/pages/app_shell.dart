import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import '../design/tokens.dart';
import '../feedback.dart';
import 'curated_page.dart';
import 'feed_page.dart';
import 'profile_page.dart';
import 'search_page.dart';

/// 4 个一级底栏 Tab 壳：雷达 / 精选 / 检索 / 我的。
///
/// 用 [IndexedStack] 保活各个 Tab 的滚动位置与筛选状态；
/// 同时按首次访问懒挂载非首屏 Tab，避免冷启动同时发出无关请求。
class AppShell extends StatefulWidget {
  const AppShell({super.key, this.initialIndex = 0});

  /// 默认停在「雷达」Tab；测试与截图脚本可传入其他初始 Tab。
  final int initialIndex;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  late int _index = widget.initialIndex.clamp(0, 3);
  late final Set<int> _visited = <int>{0, _index};
  final ValueNotifier<({int seq, String preset})?> _presetRequest =
      ValueNotifier<({int seq, String preset})?>(null);
  int _presetSeq = 0;

  @override
  void dispose() {
    _presetRequest.dispose();
    super.dispose();
  }

  void _selectTab(int next) {
    if (_index == next) return;
    hapticSelection();
    setState(() {
      _index = next;
      _visited.add(next);
    });
  }

  void _openFeedPreset(String preset) {
    _presetSeq += 1;
    _presetRequest.value = (seq: _presetSeq, preset: preset);
    _selectTab(0);
  }

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final state = AppScope.of(context);
    final siteKey = state.baseUrl;

    return Scaffold(
      body: IndexedStack(
        index: _index,
        children: [
          FeedPage(
            key: ValueKey('feed-$siteKey'),
            embedded: true,
            presetRequest: _presetRequest,
          ),
          _visited.contains(1)
              ? CuratedPage(key: ValueKey('curated-$siteKey'))
              : const SizedBox.shrink(),
          _visited.contains(2)
              ? SearchPage(key: ValueKey('search-$siteKey'))
              : const SizedBox.shrink(),
          _visited.contains(3)
              ? ProfilePage(
                  key: ValueKey('profile-$siteKey'),
                  embedded: true,
                  onOpenPreset: _openFeedPreset,
                )
              : const SizedBox.shrink(),
        ],
      ),
      bottomNavigationBar: DecoratedBox(
        decoration: BoxDecoration(
          color: colors.surface,
          border: Border(top: BorderSide(color: colors.line)),
        ),
        child: SafeArea(
          top: false,
          child: SizedBox(
            height: 58,
            child: Row(
              children: [
                _NavTab(
                  label: '雷达',
                  icon: Icons.radar_outlined,
                  selectedIcon: Icons.radar,
                  selected: _index == 0,
                  onTap: () => _selectTab(0),
                ),
                _NavTab(
                  label: '精选',
                  icon: Icons.local_fire_department_outlined,
                  selectedIcon: Icons.local_fire_department,
                  selected: _index == 1,
                  onTap: () => _selectTab(1),
                ),
                _NavTab(
                  label: '检索',
                  icon: Icons.search_outlined,
                  selectedIcon: Icons.search,
                  selected: _index == 2,
                  onTap: () => _selectTab(2),
                ),
                _NavTab(
                  label: '我的',
                  icon: Icons.person_outline,
                  selectedIcon: Icons.person,
                  selected: _index == 3,
                  onTap: () => _selectTab(3),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _NavTab extends StatelessWidget {
  const _NavTab({
    required this.label,
    required this.icon,
    required this.selectedIcon,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final IconData selectedIcon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = AppColors.of(context);
    final duration = AppMotion.of(context, AppMotion.instant);
    final activeColor = colors.accent;
    final inactiveColor = colors.ink400;
    return Expanded(
      child: Semantics(
        button: true,
        selected: selected,
        label: label,
        excludeSemantics: true,
        child: InkResponse(
          onTap: onTap,
          radius: 28,
          containedInkWell: true,
          highlightShape: BoxShape.rectangle,
          child: SizedBox(
            height: 58,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                AnimatedSwitcher(
                  duration: duration,
                  child: Icon(
                    selected ? selectedIcon : icon,
                    key: ValueKey<bool>(selected),
                    size: 22,
                    color: selected ? activeColor : inactiveColor,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppType.micro.copyWith(
                    color: selected ? activeColor : inactiveColor,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
