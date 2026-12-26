import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// GitHub Release 检查更新。
///
/// 拉一次 `releases?per_page=20`，按接口顺序找最近一个真正带 APK 的正式 Release
/// （跳过 draft / prerelease 以及没有 APK 的纯站点发版），把它的版本和本地版本比一比。
/// 不缓存、不轮询，用户点「检查更新」才请求（见 profile_page.dart）。
///
/// GitHub API 要求带 `User-Agent`，否则直接 403，所以请求里显式设了一个。
const String releasesListApi =
    'https://api.github.com/repos/ZiChuanLan/freebie-radar/releases?per_page=20';
const String releasesPageUrl =
    'https://github.com/ZiChuanLan/freebie-radar/releases';
const Duration releaseCheckTimeout = Duration(seconds: 8);

/// 一次 Release 里 App 关心的三样东西。
class LatestRelease {
  const LatestRelease({
    required this.tagName,
    required this.htmlUrl,
    required this.body,
  });

  /// 形如 `v1.14.0`。
  final String tagName;

  /// Release 页面，点「前往下载」用它打开。
  final String htmlUrl;

  /// 更新说明原文，可能为空串。
  final String body;

  factory LatestRelease.fromJson(Map<String, dynamic> json) {
    final tag = json['tag_name'];
    final url = json['html_url'];
    if (tag is! String || url is! String) {
      throw const FormatException('GitHub Release 回包缺少 tag_name / html_url');
    }
    final body = json['body'];
    return LatestRelease(
      tagName: tag,
      htmlUrl: url,
      body: body is String ? body : '',
    );
  }
}

/// 从 `releases` 列表里挑出最近一个带 APK 的正式 Release。
///
/// 跳过 draft / prerelease，以及 assets 里没有 `.apk` 的纯站点 Release；
/// 全部都不满足时抛 [FormatException]，由调用方统一给「检查更新失败」的提示。
LatestRelease pickLatestRelease(dynamic decoded) {
  if (decoded is! List) {
    throw const FormatException('GitHub Release 回包不是 JSON 数组');
  }
  for (final item in decoded) {
    if (item is! Map<String, dynamic>) continue;
    if (!_hasApkAsset(item)) continue;
    return LatestRelease.fromJson(item);
  }
  throw const FormatException('最近 20 条 GitHub Release 里没有带 APK 的正式版本');
}

bool _hasApkAsset(Map<String, dynamic> json) {
  if (json['draft'] == true || json['prerelease'] == true) return false;
  final assets = json['assets'];
  if (assets is! List) return false;
  return assets.any((asset) =>
      asset is Map &&
      asset['name'] is String &&
      (asset['name'] as String).endsWith('.apk'));
}

/// 拉取最近一个带 APK 的正式 Release。失败（连不上 / 超时 / 非 2xx / 不是合法 JSON /
/// 列表里没有带 APK 的 Release）就抛异常，由调用方统一给「检查更新失败」的提示，
/// 不在这里加工话术。
Future<LatestRelease> fetchLatestRelease({
  Duration timeout = releaseCheckTimeout,
}) async {
  final client = HttpClient()..connectionTimeout = timeout;
  try {
    final request = await client.openUrl('GET', Uri.parse(releasesListApi));
    request.followRedirects = false;
    request.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');
    request.headers.set(HttpHeaders.userAgentHeader, 'freebie-radar-app');

    final response = await request.close().timeout(timeout);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw FormatException('GitHub Release 接口返回 HTTP ${response.statusCode}');
    }

    final text = await response.transform(utf8.decoder).join();
    return pickLatestRelease(jsonDecode(text));
  } finally {
    client.close(force: true);
  }
}

/// 语义化版本比较：去掉 `v` 前缀，按 major.minor.patch 逐段比。
///
/// 返回值：远端 > 本地为正、相等为 0、远端 < 本地为负。
/// 段里非数字的部分（如 `1.0.0-beta`）只取其中的整数，取不到记 0，
/// 保证 `1.10.0` 比 `1.9.0` 大（按数值不是按字符串）。
int compareVersions(String remote, String local) {
  final remoteParts = _trimPrefix(remote).split('.');
  final localParts = _trimPrefix(local).split('.');
  for (var i = 0; i < 3; i++) {
    final rc = i < remoteParts.length ? _component(remoteParts[i]) : 0;
    final lc = i < localParts.length ? _component(localParts[i]) : 0;
    if (rc != lc) return rc.compareTo(lc);
  }
  return 0;
}

/// 远端版本是否比本地新。
bool isNewer(String remoteTag, String localVersion) =>
    compareVersions(remoteTag, localVersion) > 0;

String _trimPrefix(String version) =>
    version.trim().replaceFirst(RegExp(r'^[vV]'), '');

int _component(String part) {
  final match = RegExp(r'\d+').firstMatch(part);
  return match == null ? 0 : int.parse(match.group(0)!);
}
