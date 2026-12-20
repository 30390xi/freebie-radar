import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// GitHub Release 检查更新。
///
/// 只做一件事：拉一次 `releases/latest`，把远端版本和本地版本比一比。
/// 不缓存、不轮询，用户点「检查更新」才请求（见 profile_page.dart）。
///
/// GitHub API 要求带 `User-Agent`，否则直接 403，所以请求里显式设了一个。
const String releasesLatestApi =
    'https://api.github.com/repos/ZiChuanLan/freebie-radar/releases/latest';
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

/// 拉取最新的 Release。失败（连不上 / 超时 / 非 2xx / 不是合法 JSON）就抛异常，
/// 由调用方统一给「检查更新失败」的提示，不在这里加工话术。
Future<LatestRelease> fetchLatestRelease({
  Duration timeout = releaseCheckTimeout,
}) async {
  final client = HttpClient()..connectionTimeout = timeout;
  try {
    final request = await client.openUrl('GET', Uri.parse(releasesLatestApi));
    request.followRedirects = false;
    request.headers.set(HttpHeaders.acceptHeader, 'application/vnd.github+json');
    request.headers.set(HttpHeaders.userAgentHeader, 'freebie-radar-app');

    final response = await request.close().timeout(timeout);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw FormatException('GitHub Release 接口返回 HTTP ${response.statusCode}');
    }

    final text = await response.transform(utf8.decoder).join();
    final decoded = jsonDecode(text);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('GitHub Release 回包不是 JSON 对象');
    }
    return LatestRelease.fromJson(decoded);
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
