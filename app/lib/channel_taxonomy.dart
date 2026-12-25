/// `/api/taxonomy` 的频道口径与推送 `channelFilters` 的纯数据模型（无 UI 依赖，方便单测）。
///
/// `models.dart` 的 `ChannelConfig` 没有 `labelStyle`，而「重要新闻」频道的栏目名
/// （综合资讯 / 科技前沿 / 经济/商业…）由它决定；这里从原始 JSON 单独解析一份，
/// 不改 models.dart 的既有类型。
library;

/// 与 `src/shared/taxonomy.ts` 的 `NEWS_CATEGORY_LABEL` 逐字一致。
const Map<String, String> newsCategoryLabels = {
  'finance': '经济/商业',
  'stock': '股票/市场',
  'tech': '科技前沿',
  'ai': 'AI 前沿',
  'dev': '开发工程',
  'opensource': '开源生态',
  'security': '安全/漏洞',
  'cloud': '云与架构',
  'vps': '主机/网络',
  'hardware': '硬件数码',
  'software': '软件/应用',
  'game': '游戏动态',
  'design': '设计体验',
  'edu': '教育/考试',
  'pan': '网盘资源',
  'course': '网课/教程',
  'news': '综合资讯',
  'bankcard': '银行卡/支付',
  'other': '其它资讯',
};

List<String> _stringList(Object? raw) =>
    raw is List ? raw.whereType<String>().map((s) => s.trim()).where((s) => s.isNotEmpty).toList(growable: false) : const [];

class ChannelInfo {
  const ChannelInfo({
    required this.key,
    required this.label,
    required this.categories,
    required this.exclude,
    required this.visible,
    required this.order,
    required this.labelStyle,
  });

  final String key;
  final String label;
  final List<String> categories;
  final List<String> exclude;
  final bool visible;
  final int order;
  final String labelStyle;

  factory ChannelInfo.fromJson(Map<String, dynamic> json) => ChannelInfo(
        key: (json['key'] as String?) ?? '',
        label: (json['label'] as String?) ?? '',
        categories: _stringList(json['categories']),
        exclude: _stringList(json['exclude']),
        visible: json['visible'] != false,
        order: (json['order'] as num?)?.toInt() ?? 0,
        labelStyle: ((json['labelStyle'] as String?) ?? 'category').trim(),
      );
}

class ChannelTaxonomy {
  const ChannelTaxonomy({required this.channels, required this.categoryLabels});

  final List<ChannelInfo> channels;
  final Map<String, String> categoryLabels;

  factory ChannelTaxonomy.fromJson(Map<String, dynamic> json) {
    final channelsRaw = json['channels'];
    final channels = channelsRaw is List
        ? channelsRaw.whereType<Map<String, dynamic>>().map(ChannelInfo.fromJson).toList(growable: false)
        : const <ChannelInfo>[];
    final labels = <String, String>{};
    final categoriesRaw = json['categories'];
    if (categoriesRaw is List) {
      for (final item in categoriesRaw.whereType<Map<String, dynamic>>()) {
        final key = (item['key'] as String?)?.trim() ?? '';
        final label = (item['label'] as String?)?.trim() ?? '';
        if (key.isNotEmpty) labels[key] = label.isEmpty ? key : label;
      }
    }
    return ChannelTaxonomy(channels: channels, categoryLabels: labels);
  }

  List<ChannelInfo> get visibleChannels {
    final list = channels.where((ch) => ch.visible).toList()..sort((a, b) => a.order.compareTo(b.order));
    return list;
  }

  ChannelInfo? channelByKey(String key) {
    for (final channel in channels) {
      if (channel.key == key) return channel;
    }
    return null;
  }

  /// 该频道的栏目 key（`categories − exclude`）。
  List<String> categoriesForChannel(String key) {
    final channel = channelByKey(key);
    if (channel == null) return const [];
    final excluded = channel.exclude.toSet();
    return channel.categories.where((c) => !excluded.contains(c)).toList(growable: false);
  }

  /// 栏目显示名：`labelStyle == 'news'` 的频道用资讯栏目名（「综合资讯」「科技前沿」…），
  /// 与首页 `categoryLabelForPreset` 一致；否则用 taxonomy 的分类名。
  String categoryLabelForChannel(String category, String channelKey) {
    if (channelByKey(channelKey)?.labelStyle == 'news') {
      return newsCategoryLabels[category] ?? categoryLabels[category] ?? category;
    }
    return categoryLabels[category] ?? category;
  }
}

/// 推送的频道过滤项：`channel` 是首页频道 key；`categories` 为空数组 = 该频道全部栏目。
class PushChannelFilter {
  const PushChannelFilter({required this.channel, required this.categories});

  final String channel;
  final List<String> categories;

  Map<String, dynamic> toJson() => {'channel': channel, 'categories': categories};

  static List<PushChannelFilter> listFromJson(Object? raw) {
    if (raw is! List) return const [];
    final out = <PushChannelFilter>[];
    for (final item in raw.whereType<Map<String, dynamic>>()) {
      final channel = (item['channel'] as String?)?.trim() ?? '';
      if (channel.isEmpty) continue;
      out.add(PushChannelFilter(channel: channel, categories: _stringList(item['categories'])));
    }
    return out;
  }
}
