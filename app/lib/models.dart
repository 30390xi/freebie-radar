/// 接口返回的数据结构。字段名与 `src/server/routes.ts` 的 `LIST_COLUMNS` / `shape()`
/// 逐字对应，不做本地改名，免得以后对不上。
library;

/// 服务端存的是 `Date.toISOString()`（UTC），统一转成本地时区再展示。
DateTime? parseTime(Object? raw) {
  if (raw is! String || raw.isEmpty) return null;
  return DateTime.tryParse(raw)?.toLocal();
}

List<String> _stringList(Object? raw) {
  if (raw is! List) return const [];
  return raw.whereType<String>().toList(growable: false);
}

/// 词表里 key 对应的中文名；查不到就退回 key 本身（分类是新加的时候不至于显示空白）。
String _labelOf(List<LabeledKey> table, String? key) {
  if (key == null || key.isEmpty) return '';
  for (final entry in table) {
    if (entry.key == key) return entry.label;
  }
  return key;
}

/// `GET /api/items` 与 `GET /api/items/:id` 的单条福利。
class RadarItem {
  const RadarItem({
    required this.id,
    required this.title,
    required this.sourceId,
    this.category,
    this.kind,
    this.obtain,
    this.url,
    this.imageUrl,
    this.summary,
    this.content,
    this.author,
    this.tags = const [],
    this.codes = const [],
    this.price,
    this.isFree = false,
    this.score,
    this.publishedAt,
    this.firstSeenAt,
    this.expiresAt,
    this.status = 'active',
    this.starred = false,
    this.liked = false,
    this.read = false,
    this.blockedBy,
    this.dupCount = 1,
    this.aiReason,
  });

  final int id;
  final String title;
  final String sourceId;
  final String? category;
  final String? kind;
  final String? obtain;
  final String? url;
  final String? imageUrl;
  final String? summary;

  /// 正文快照。列表接口不返回这一列（详情才有），所以详情加载前是 null。
  final String? content;
  final String? author;
  final List<String> tags;
  final List<String> codes;
  final double? price;
  final bool isFree;
  final int? score;

  /// 发布时间；源头没给发布时间时退化成首次入库时间。
  final DateTime? publishedAt;
  final DateTime? firstSeenAt;
  final DateTime? expiresAt;

  /// active / ignored / expired / review …… 登录用户关闭条目后服务端会回 ignored。
  final String status;

  /// 当前访问者自己的状态（游客恒为 false，服务端对公开站会把全局状态清零）。
  final bool starred;
  final bool liked;
  final bool read;
  final String? blockedBy;

  /// 「N 个来源」：同一福利被多个源报道时服务端合并后的条数。
  final int dupCount;
  final String? aiReason;

  /// 列表/详情展示用的时间：优先发布时间。
  DateTime? get displayTime => publishedAt ?? firstSeenAt;

  bool get isHidden => status == 'ignored';

  factory RadarItem.fromJson(Map<String, dynamic> json) {
    final ai = json['ai'];
    String? aiReason;
    if (ai is Map) {
      final reason = ai['reason'];
      if (reason is String && reason.trim().isNotEmpty) aiReason = reason.trim();
    }
    final price = json['price'];
    return RadarItem(
      id: (json['id'] as num?)?.toInt() ?? 0,
      title: (json['title'] as String?)?.trim() ?? '',
      sourceId: (json['source_id'] as String?) ?? '',
      category: _nullIfEmpty(json['category'] as String?),
      kind: _nullIfEmpty(json['kind'] as String?),
      obtain: _nullIfEmpty(json['obtain'] as String?),
      url: _nullIfEmpty(json['url'] as String?),
      imageUrl: _nullIfEmpty(json['image_url'] as String?),
      summary: _nullIfEmpty(json['summary'] as String?),
      content: _nullIfEmpty(json['content'] as String?),
      author: _nullIfEmpty(json['author'] as String?),
      tags: _stringList(json['tags']),
      codes: _stringList(json['codes']),
      price: price is num ? price.toDouble() : double.tryParse('${price ?? ''}'),
      // SQLite 里 is_free 是 0/1，也可能是 true/false，两种都接受。
      isFree: json['is_free'] == 1 || json['is_free'] == true,
      score: (json['score'] as num?)?.toInt(),
      publishedAt: parseTime(json['published_at']),
      firstSeenAt: parseTime(json['first_seen_at']),
      expiresAt: parseTime(json['expires_at']),
      status: (json['status'] as String?) ?? 'active',
      starred: json['starred'] == true,
      liked: json['liked'] == true,
      read: json['read'] == true,
      blockedBy: _nullIfEmpty(json['blockedBy'] as String?),
      dupCount: (json['dupCount'] as num?)?.toInt() ?? 1,
      aiReason: aiReason,
    );
  }

  RadarItem copyWith({
    bool? starred,
    bool? read,
    String? status,
  }) {
    return RadarItem(
      id: id,
      title: title,
      sourceId: sourceId,
      category: category,
      kind: kind,
      obtain: obtain,
      url: url,
      imageUrl: imageUrl,
      summary: summary,
      content: content,
      author: author,
      tags: tags,
      codes: codes,
      price: price,
      isFree: isFree,
      score: score,
      publishedAt: publishedAt,
      firstSeenAt: firstSeenAt,
      expiresAt: expiresAt,
      status: status ?? this.status,
      starred: starred ?? this.starred,
      liked: liked,
      read: read ?? this.read,
      blockedBy: blockedBy,
      dupCount: dupCount,
      aiReason: aiReason,
    );
  }
}

String? _nullIfEmpty(String? value) {
  final text = value?.trim();
  return text == null || text.isEmpty ? null : text;
}

/// `PATCH /api/me/items/:id` 的回包：只含调用方自己的状态位。
class ItemState {
  const ItemState({
    required this.id,
    required this.starred,
    required this.read,
    required this.hidden,
  });

  final int id;
  final bool starred;
  final bool read;
  final bool hidden;

  factory ItemState.fromJson(Map<String, dynamic> json) {
    return ItemState(
      id: (json['id'] as num?)?.toInt() ?? 0,
      starred: json['starred'] == true,
      read: json['read'] == true,
      hidden: json['hidden'] == true,
    );
  }
}

/// `GET /api/items` 的一页。
class ItemPage {
  const ItemPage({
    required this.total,
    required this.items,
    required this.offset,
    required this.limit,
  });

  final int total;
  final List<RadarItem> items;
  final int offset;
  final int limit;

  factory ItemPage.fromJson(Object? decoded) {
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('响应不是 JSON 对象');
    }
    final items = decoded['items'];
    if (items is! List) throw const FormatException('响应里没有 items 数组');
    return ItemPage(
      total: (decoded['total'] as num?)?.toInt() ?? 0,
      offset: (decoded['offset'] as num?)?.toInt() ?? 0,
      limit: (decoded['limit'] as num?)?.toInt() ?? 0,
      items: items
          .whereType<Map<String, dynamic>>()
          .map(RadarItem.fromJson)
          .toList(growable: false),
    );
  }
}

/// `/api/taxonomy` 里带 key + 中文名的词表项。
class LabeledKey {
  const LabeledKey({required this.key, required this.label});

  final String key;
  final String label;

  factory LabeledKey.fromJson(Map<String, dynamic> json) => LabeledKey(
        key: (json['key'] as String?) ?? '',
        label: (json['label'] as String?) ?? '',
      );
}

/// 运行时频道配置（`settings.channels`）。`visible` 为假的频道不进 tab，
/// 但服务端仍按 key 接受 `?preset=`。
class ChannelConfig {
  const ChannelConfig({
    required this.key,
    required this.label,
    required this.categories,
    required this.exclude,
    required this.visible,
    required this.order,
  });

  final String key;
  final String label;
  final List<String> categories;
  final List<String> exclude;
  final bool visible;
  final int order;

  factory ChannelConfig.fromJson(Map<String, dynamic> json) => ChannelConfig(
        key: (json['key'] as String?) ?? '',
        label: (json['label'] as String?) ?? '',
        categories: _stringList(json['categories']),
        exclude: _stringList(json['exclude']),
        visible: json['visible'] != false,
        order: (json['order'] as num?)?.toInt() ?? 0,
      );
}

/// 站点的词表与频道：分类 / 形态 / 获取方式的中文名只从这里取，
/// 不在 App 里另抄一份（抄了就会和后台配置漂移）。
class Taxonomy {
  const Taxonomy({
    required this.categories,
    required this.kinds,
    required this.obtains,
    required this.channels,
  });

  final List<LabeledKey> categories;
  final List<LabeledKey> kinds;
  final List<LabeledKey> obtains;
  final List<ChannelConfig> channels;

  /// 可见频道，按服务端下发的 order 排序。
  List<ChannelConfig> get visibleChannels {
    final list = channels.where((ch) => ch.visible).toList()..sort((a, b) => a.order.compareTo(b.order));
    return list;
  }

  /// 按 key 找频道（含 `visible:false` 的，服务端仍按 key 接受 `?preset=`）。
  ChannelConfig? channelByKey(String key) {
    for (final channel in channels) {
      if (channel.key == key) return channel;
    }
    return null;
  }

  String labelOfCategory(String? key) => _labelOf(categories, key);
  String labelOfKind(String? key) => _labelOf(kinds, key);
  String labelOfObtain(String? key) => _labelOf(obtains, key);

  factory Taxonomy.fromJson(Map<String, dynamic> json) {
    List<LabeledKey> labels(Object? raw) {
      if (raw is! List) return const [];
      return raw.whereType<Map<String, dynamic>>().map(LabeledKey.fromJson).toList(growable: false);
    }

    final channelsRaw = json['channels'];
    return Taxonomy(
      categories: labels(json['categories']),
      kinds: labels(json['kinds']),
      obtains: labels(json['obtains']),
      channels: channelsRaw is List
          ? channelsRaw.whereType<Map<String, dynamic>>().map(ChannelConfig.fromJson).toList(growable: false)
          : const [],
    );
  }
}

/// `/api/site/bootstrap` 里的当前用户。
class AppUser {
  const AppUser({
    required this.id,
    required this.username,
    this.name,
    this.avatarUrl,
  });

  final int id;
  final String username;
  final String? name;
  final String? avatarUrl;

  String get displayName {
    final nick = name?.trim();
    return nick == null || nick.isEmpty ? username : nick;
  }

  factory AppUser.fromJson(Map<String, dynamic> json) => AppUser(
        id: (json['id'] as num?)?.toInt() ?? 0,
        username: (json['username'] as String?) ?? '',
        name: (json['name'] as String?)?.trim(),
        avatarUrl: (json['avatarUrl'] as String?)?.trim(),
      );
}

/// `/api/site/bootstrap`：站点形态、登录开关、当前身份、游客隐藏分类。
class SiteBootstrap {
  const SiteBootstrap({
    required this.siteMode,
    required this.loginEnabled,
    required this.loginRequired,
    required this.isAdmin,
    required this.user,
    required this.guestHiddenCategories,
    this.oauthConfigured = false,
    this.githubConfigured = false,
    this.minTrustLevel = 0,
  });

  final String siteMode;
  final bool loginEnabled;
  final bool loginRequired;
  final bool isAdmin;
  final AppUser? user;

  /// 公开站对未登录访客隐藏的分类（默认 pan/course）。App 不自己猜这个词表。
  final List<String> guestHiddenCategories;

  /// 站点是否配了 LINUX DO / GitHub 的 OAuth 凭证：没配就不显示对应的登录入口，
  /// 免得用户点进去被重定向到一个只有一行错误提示的网页。
  final bool oauthConfigured;
  final bool githubConfigured;

  /// LINUX DO 最低信任等级：只用来把服务端的拒绝翻译成具体文案。
  final int minTrustLevel;

  bool get isPublicSite => siteMode == 'public';

  bool get isLoggedIn => user != null;

  factory SiteBootstrap.fromJson(Map<String, dynamic> json) {
    final user = json['user'];
    return SiteBootstrap(
      siteMode: (json['siteMode'] as String?) ?? 'selfhost',
      loginEnabled: json['loginEnabled'] != false,
      loginRequired: json['loginRequired'] == true,
      isAdmin: json['isAdmin'] == true,
      user: user is Map<String, dynamic> ? AppUser.fromJson(user) : null,
      guestHiddenCategories: _stringList(json['guestHiddenCategories']),
      // 老服务端不发这两个字段：缺省不显示第三方入口（宁可不显示，也别给一个走不通的按钮）
      oauthConfigured: json['oauthConfigured'] == true,
      githubConfigured: json['githubConfigured'] == true,
      minTrustLevel: (json['minTrustLevel'] as num?)?.toInt() ?? 0,
    );
  }
}

/// `/api/sources` 的公开字段，只用来做来源筛选的下拉。
class SourceOption {
  const SourceOption({required this.id, required this.name, required this.items});

  final String id;
  final String name;
  final int items;

  factory SourceOption.fromJson(Map<String, dynamic> json) => SourceOption(
        id: (json['id'] as String?) ?? '',
        name: ((json['name'] as String?) ?? '').trim(),
        items: (json['items'] as num?)?.toInt() ?? 0,
      );
}

/// `/api/me/push` 里 App 端会碰的那几项个人推送设置。
///
/// 字段名与服务端 `PushSettings` 逐字对应，尤其是**即时门槛叫 [instantScore]**：
/// `minScore` 只存在于专题路由 `PushRoute`，App 里任何地方都不该出现 `minScore`。
/// [batchScore]（攒批门槛）由服务端按「不许高于即时门槛」夹紧，App 不暴露它。
class MyPushSettings {
  const MyPushSettings({
    this.kinds = const [],
    this.obtainModes = const [],
    this.categories = const [],
    this.instantScore = 0,
    this.batchScore = 0,
    this.deliverVia = 'telegram',
    this.enabled = false,
  });

  final List<String> kinds;
  final List<String> obtainModes;

  /// 空数组的语义是**不限**（服务端 `checkPushFilter` 对空集合直接放行），
  /// 不是「一个都不推」——界面上必须写清楚。
  final List<String> categories;
  final int instantScore;
  final int batchScore;
  final String deliverVia;
  final bool enabled;

  /// 五项筛选口径是否与 [other] 逐项相等（字符串列表按集合比，顺序无关）。
  ///
  /// 只用来回答「用户是不是还没动过筛选口径」：没动过才在首次开启 App 通知时
  /// 顺带复制全站规则（此时没有任何东西可丢）；已经调过阈值的人不替他覆盖。
  bool sameRulesAs(MyPushSettings other) {
    bool sameSet(List<String> a, List<String> b) => a.length == b.length && a.every(b.contains);

    return sameSet(kinds, other.kinds) &&
        sameSet(obtainModes, other.obtainModes) &&
        sameSet(categories, other.categories) &&
        instantScore == other.instantScore &&
        batchScore == other.batchScore;
  }

  factory MyPushSettings.fromJson(Map<String, dynamic> json) => MyPushSettings(
        kinds: _stringList(json['kinds']),
        obtainModes: _stringList(json['obtainModes']),
        categories: _stringList(json['categories']),
        instantScore: (json['instantScore'] as num?)?.toInt() ?? 0,
        batchScore: (json['batchScore'] as num?)?.toInt() ?? 0,
        deliverVia: ((json['deliverVia'] as String?) ?? 'telegram').trim(),
        enabled: json['enabled'] == true,
      );
}

/// `/api/me/push`（GET 与 PATCH 同一个回包形状的公共部分）。
class MyPushConfig {
  const MyPushConfig({
    required this.settings,
    this.adopted = false,
    this.defaults,
    this.channel,
    this.enabled = false,
  });

  final MyPushSettings settings;

  /// PATCH 回执：**本次请求**是否真的把五项规则从全站复制了过来。
  /// GET 回包里没有这个字段，恒为 `false`。
  final bool adopted;

  /// GET 回包里的出厂默认值；用它判断「用户还没自定义过」。
  final MyPushSettings? defaults;

  /// 服务端的真实投递通道（GET 回包的 `channel`）。PATCH 回包没有这个字段时退回
  /// [MyPushSettings.deliverVia] —— 服务端里两者就是同一个值。
  final String? channel;

  /// 服务端配置行上的 `enabled`：**不要**用 [MyPushSettings.enabled] 判断，
  /// 出厂默认里那一位是 `true`，而「有没有一份开着的配置」只能看 `config.enabled`。
  final bool enabled;

  factory MyPushConfig.fromJson(Map<String, dynamic> json) {
    final rawSettings = json['settings'];
    final rawDefaults = json['defaults'];
    final rawConfig = json['config'];
    final settings = rawSettings is Map<String, dynamic> ? MyPushSettings.fromJson(rawSettings) : const MyPushSettings();
    final rawChannel = (json['channel'] as String?)?.trim();
    final configEnabled = rawConfig is Map<String, dynamic> ? rawConfig['enabled'] : null;
    return MyPushConfig(
      settings: settings,
      adopted: json['adopted'] == true,
      defaults: rawDefaults is Map<String, dynamic> ? MyPushSettings.fromJson(rawDefaults) : null,
      channel: rawChannel == null || rawChannel.isEmpty ? settings.deliverVia : rawChannel,
      enabled: configEnabled is bool ? configEnabled : settings.enabled,
    );
  }
}

/// `GET /api/me/push/preview`：按当前设置试算的命中情况。
///
/// 口径提醒：这是「按规则命中算」的数字，**不等于一定推送** —— 实际还受每小时频控、
/// 免打扰时段、攒批与去重影响（服务端 `sendableInstant` / `deferred` 才是真会发的）。
class PushPreview {
  const PushPreview({
    this.matched = 0,
    this.scanned = 0,
    this.instantTotal = 0,
    this.batchTotal = 0,
    this.batchIntervalMin,
  });

  /// 通过规则筛选的条数（`previewUserPush` 的 `matched`）：**不随最低分变**，
  /// 因为服务端的 `decide` 是在它之后才跑的。
  final int matched;
  final int scanned;

  /// 够格即时推送的条数：最低分一动它就变。
  final int instantTotal;

  /// 进入攒批的条数（有 `batchIntervalMin` 延迟，不是马上收到）。
  final int batchTotal;

  /// `caps.batchIntervalMin`：0 = 攒批功能关着（不是「这批没命中」）。
  /// 缺失时为 null，界面上按「有攒批」处理，不误报「攒批已关闭」。
  final int? batchIntervalMin;

  factory PushPreview.fromJson(Map<String, dynamic> json) {
    final caps = json['caps'];
    final rawInterval = caps is Map<String, dynamic> ? caps['batchIntervalMin'] : null;
    return PushPreview(
      matched: (json['matched'] as num?)?.toInt() ?? 0,
      scanned: (json['scanned'] as num?)?.toInt() ?? 0,
      instantTotal: (json['instantTotal'] as num?)?.toInt() ?? 0,
      batchTotal: (json['batchTotal'] as num?)?.toInt() ?? 0,
      batchIntervalMin: (rawInterval as num?)?.toInt(),
    );
  }
}

/// `/api/hot` 的词频项。
class HotWord {
  const HotWord({required this.word, required this.count, this.prev = 0, this.delta = 0});

  final String word;
  final int count;
  final int prev;
  final int delta;

  factory HotWord.fromJson(Map<String, dynamic> json) => HotWord(
        word: (json['w'] as String?) ?? '',
        count: (json['n'] as num?)?.toInt() ?? 0,
        prev: (json['prev'] as num?)?.toInt() ?? 0,
        delta: (json['delta'] as num?)?.toInt() ?? 0,
      );
}

/// `/api/hot` 的分类/形态分布项。
class HotBucket {
  const HotBucket({required this.key, required this.count, this.prev = 0, this.delta = 0});

  final String key;
  final int count;
  final int prev;
  final int delta;

  factory HotBucket.fromJson(Map<String, dynamic> json) => HotBucket(
        key: (json['key'] as String?) ?? '',
        count: (json['n'] as num?)?.toInt() ?? 0,
        prev: (json['prev'] as num?)?.toInt() ?? 0,
        delta: (json['delta'] as num?)?.toInt() ?? 0,
      );
}

/// `/api/hot` 的精选榜单条目。
class HotTopItem {
  const HotTopItem({
    required this.id,
    required this.title,
    required this.sourceId,
    this.url,
    this.category,
    this.kind,
    this.obtain,
    this.score = 0,
    this.quality,
    this.dupCount = 1,
  });

  final int id;
  final String title;
  final String sourceId;
  final String? url;
  final String? category;
  final String? kind;
  final String? obtain;
  final int score;
  final int? quality;
  final int dupCount;

  factory HotTopItem.fromJson(Map<String, dynamic> json) => HotTopItem(
        id: (json['id'] as num?)?.toInt() ?? 0,
        title: (json['title'] as String?)?.trim() ?? '',
        sourceId: (json['source_id'] as String?) ?? '',
        url: _nullIfEmpty(json['url'] as String?),
        category: _nullIfEmpty(json['category'] as String?),
        kind: _nullIfEmpty(json['kind'] as String?),
        obtain: _nullIfEmpty(json['obtain'] as String?),
        score: (json['score'] as num?)?.toInt() ?? 0,
        quality: (json['quality'] as num?)?.toInt(),
        dupCount: (json['dupCount'] as num?)?.toInt() ?? 1,
      );

  /// 转成最小 [RadarItem] 以便直接复用详情页跳转。
  RadarItem toRadarItem() => RadarItem(
        id: id,
        title: title,
        sourceId: sourceId,
        category: category,
        kind: kind,
        obtain: obtain,
        url: url,
        score: score,
        dupCount: dupCount,
      );
}

/// `GET /api/hot` 响应。
class HotReport {
  const HotReport({
    required this.windowHours,
    required this.scope,
    required this.scanned,
    this.prevScanned = 0,
    this.rawScanned = 0,
    this.words = const [],
    this.categories = const [],
    this.kinds = const [],
    this.top = const [],
    this.topNews = const [],
  });

  final int windowHours;
  final String scope;
  final int scanned;
  final int prevScanned;
  final int rawScanned;
  final List<HotWord> words;
  final List<HotBucket> categories;
  final List<HotBucket> kinds;
  final List<HotTopItem> top;
  final List<HotTopItem> topNews;

  factory HotReport.fromJson(Map<String, dynamic> json) {
    List<T> parseList<T>(Object? raw, T Function(Map<String, dynamic>) builder) {
      if (raw is! List) return const [];
      return raw.whereType<Map<String, dynamic>>().map(builder).toList(growable: false);
    }

    return HotReport(
      windowHours: (json['windowHours'] as num?)?.toInt() ?? 24,
      scope: (json['scope'] as String?) ?? 'all',
      scanned: (json['scanned'] as num?)?.toInt() ?? 0,
      prevScanned: (json['prevScanned'] as num?)?.toInt() ?? 0,
      rawScanned: (json['rawScanned'] as num?)?.toInt() ?? 0,
      words: parseList(json['words'], HotWord.fromJson),
      categories: parseList(json['categories'], HotBucket.fromJson),
      kinds: parseList(json['kinds'], HotBucket.fromJson),
      top: parseList(json['top'], HotTopItem.fromJson),
      topNews: parseList(json['topNews'], HotTopItem.fromJson),
    );
  }
}

/// `GET /api/digests` 列表项。
class DigestSummary {
  const DigestSummary({
    required this.date,
    required this.kind,
    required this.count,
    this.createdAt,
    this.pushedAt,
  });

  final String date;
  final String kind;
  final int count;
  final DateTime? createdAt;
  final DateTime? pushedAt;

  bool get isWeekly => kind == 'weekly' || date.contains('~');

  factory DigestSummary.fromJson(Map<String, dynamic> json) => DigestSummary(
        date: (json['date'] as String?) ?? '',
        kind: (json['kind'] as String?) ?? 'daily',
        count: (json['count'] as num?)?.toInt() ?? 0,
        createdAt: parseTime(json['created_at']),
        pushedAt: parseTime(json['pushed_at']),
      );
}

/// `GET /api/digests/:date` 详情。
class DigestDetail {
  const DigestDetail({
    required this.date,
    required this.text,
    required this.count,
    this.items = const [],
    this.createdAt,
    this.pushedAt,
  });

  final String date;
  final String text;
  final int count;
  final List<RadarItem> items;
  final DateTime? createdAt;
  final DateTime? pushedAt;

  factory DigestDetail.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'];
    return DigestDetail(
      date: (json['date'] as String?) ?? '',
      text: (json['text'] as String?) ?? '',
      count: (json['count'] as num?)?.toInt() ?? 0,
      items: rawItems is List
          ? rawItems.whereType<Map<String, dynamic>>().map(RadarItem.fromJson).toList(growable: false)
          : const [],
      createdAt: parseTime(json['created_at']),
      pushedAt: parseTime(json['pushed_at']),
    );
  }
}

/// `GET /api/external/providers` 列表项。
class ExternalProviderInfo {
  const ExternalProviderInfo({
    required this.id,
    required this.label,
    this.builtin = false,
    this.enabled = true,
  });

  final String id;
  final String label;
  final bool builtin;
  final bool enabled;

  factory ExternalProviderInfo.fromJson(Map<String, dynamic> json) => ExternalProviderInfo(
        id: (json['id'] as String?) ?? '',
        label: (json['label'] as String?) ?? '',
        builtin: json['builtin'] == true,
        enabled: json['enabled'] != false,
      );
}

/// 外部检索单条命中（结果永不落库）。
class ExternalHit {
  const ExternalHit({
    required this.title,
    required this.url,
    required this.provider,
    required this.providerLabel,
    this.summary,
    this.imageUrl,
    this.publishedAt,
    this.tags = const [],
    this.extractCode,
    this.size,
    this.existingItemId,
  });

  final String title;
  final String url;
  final String provider;
  final String providerLabel;
  final String? summary;
  final String? imageUrl;
  final DateTime? publishedAt;
  final List<String> tags;
  final String? extractCode;
  final String? size;
  final int? existingItemId;

  factory ExternalHit.fromJson(Map<String, dynamic> json) => ExternalHit(
        title: (json['title'] as String?)?.trim() ?? '',
        url: (json['url'] as String?)?.trim() ?? '',
        provider: (json['provider'] as String?) ?? '',
        providerLabel: (json['providerLabel'] as String?) ?? '',
        summary: _nullIfEmpty(json['summary'] as String?),
        imageUrl: _nullIfEmpty(json['imageUrl'] as String?),
        publishedAt: parseTime(json['publishedAt']),
        tags: _stringList(json['tags']),
        extractCode: _nullIfEmpty(json['extractCode'] as String?),
        size: _nullIfEmpty(json['size'] as String?),
        existingItemId: (json['existingItemId'] as num?)?.toInt(),
      );
}

/// SSE 单帧 `type: "provider"` 的载荷。
class ExternalProviderResult {
  const ExternalProviderResult({
    required this.provider,
    required this.label,
    required this.ok,
    this.hits = const [],
    this.error,
    this.cached = false,
    this.elapsedMs,
  });

  final String provider;
  final String label;
  final bool ok;
  final List<ExternalHit> hits;
  final String? error;
  final bool cached;
  final int? elapsedMs;

  factory ExternalProviderResult.fromJson(Map<String, dynamic> json) {
    final rawHits = json['hits'];
    return ExternalProviderResult(
      provider: (json['provider'] as String?) ?? '',
      label: (json['label'] as String?) ?? '',
      ok: json['ok'] == true,
      hits: rawHits is List
          ? rawHits.whereType<Map<String, dynamic>>().map(ExternalHit.fromJson).toList(growable: false)
          : const [],
      error: _nullIfEmpty(json['error'] as String?),
      cached: json['cached'] == true,
      elapsedMs: (json['elapsedMs'] as num?)?.toInt(),
    );
  }
}

/// 一次外部检索汇总。
class ExternalSearchResponse {
  const ExternalSearchResponse({
    this.providers = const [],
    this.totalHits = 0,
    this.existingCount = 0,
  });

  final List<ExternalProviderResult> providers;
  final int totalHits;
  final int existingCount;

  List<ExternalHit> get allHits => [
        for (final p in providers)
          if (p.ok) ...p.hits,
      ];
}

/// `/api/me/subscriptions` 单条个人关注词。
class UserSubscription {
  const UserSubscription({
    required this.id,
    required this.keyword,
    this.createdAt,
    this.lastHitAt,
  });

  final int id;
  final String keyword;
  final DateTime? createdAt;
  final DateTime? lastHitAt;

  factory UserSubscription.fromJson(Map<String, dynamic> json) => UserSubscription(
        id: (json['id'] as num?)?.toInt() ?? 0,
        keyword: (json['keyword'] as String?) ?? '',
        createdAt: parseTime(json['created_at']),
        lastHitAt: parseTime(json['last_hit_at']),
      );
}

/// `/api/me/block-rules` 单条个人屏蔽词。
class UserBlockRule {
  const UserBlockRule({
    required this.id,
    required this.pattern,
    this.mode = 'keyword',
    this.scope = 'all',
    this.enabled = true,
    this.hits = 0,
    this.createdAt,
  });

  final int id;
  final String pattern;
  final String mode;
  final String scope;
  final bool enabled;
  final int hits;
  final DateTime? createdAt;

  factory UserBlockRule.fromJson(Map<String, dynamic> json) => UserBlockRule(
        id: (json['id'] as num?)?.toInt() ?? 0,
        pattern: (json['pattern'] as String?) ?? '',
        mode: (json['mode'] as String?) ?? 'keyword',
        scope: (json['scope'] as String?) ?? 'all',
        enabled: json['enabled'] == true || json['enabled'] == 1,
        hits: (json['hits'] as num?)?.toInt() ?? 0,
        createdAt: parseTime(json['created_at']),
      );
}

/// `GET /api/me/block-rules` 响应。
class BlockRulesOverview {
  const BlockRulesOverview({
    this.rules = const [],
    this.totalBlocked = 0,
    this.useGlobalBlocks = true,
  });

  final List<UserBlockRule> rules;
  final int totalBlocked;
  final bool useGlobalBlocks;

  factory BlockRulesOverview.fromJson(Map<String, dynamic> json) {
    final raw = json['rules'];
    return BlockRulesOverview(
      rules: raw is List
          ? raw.whereType<Map<String, dynamic>>().map(UserBlockRule.fromJson).toList(growable: false)
          : const [],
      totalBlocked: (json['totalBlocked'] as num?)?.toInt() ?? 0,
      useGlobalBlocks: json['useGlobalBlocks'] != false,
    );
  }
}

/// `/api/me/bot-tokens` 列表项（永远不含明文）。
class BotTokenView {
  const BotTokenView({
    required this.id,
    required this.name,
    required this.tokenMask,
    this.userId,
    this.createdAt,
    this.revokedAt,
    this.lastUsedAt,
    this.revoked = false,
  });

  final int id;
  final String name;
  final String tokenMask;
  final int? userId;
  final DateTime? createdAt;
  final DateTime? revokedAt;
  final DateTime? lastUsedAt;
  final bool revoked;

  factory BotTokenView.fromJson(Map<String, dynamic> json) => BotTokenView(
        id: (json['id'] as num?)?.toInt() ?? 0,
        name: (json['name'] as String?) ?? '',
        tokenMask: (json['tokenMask'] as String?) ?? '',
        userId: (json['userId'] as num?)?.toInt(),
        createdAt: parseTime(json['createdAt']),
        revokedAt: parseTime(json['revokedAt']),
        lastUsedAt: parseTime(json['lastUsedAt']),
        revoked: json['revoked'] == true,
      );
}

/// 创建 / 轮换 Bot Token 响应（`token` 明文仅此一次返回）。
class CreatedBotToken {
  const CreatedBotToken({required this.token, required this.view});

  final String token;
  final BotTokenView view;

  factory CreatedBotToken.fromJson(Map<String, dynamic> json) => CreatedBotToken(
        token: (json['token'] as String?) ?? '',
        view: json['view'] is Map<String, dynamic>
            ? BotTokenView.fromJson(json['view'] as Map<String, dynamic>)
            : const BotTokenView(id: 0, name: '', tokenMask: ''),
      );
}

