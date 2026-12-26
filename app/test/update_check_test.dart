import 'package:flutter_test/flutter_test.dart';
import 'package:radar/update_check.dart';

void main() {
  group('compareVersions', () {
    test('去掉 v 前缀，按 major.minor.patch 逐段比', () {
      expect(compareVersions('v1.14.0', '1.0.0'), greaterThan(0));
      expect(compareVersions('1.14.0', 'v1.14.0'), isZero);
      expect(compareVersions('v1.0.0', '1.14.0'), lessThan(0));
    });

    test('按数值比较，1.10.0 大于 1.9.0', () {
      expect(compareVersions('1.10.0', '1.9.0'), greaterThan(0));
      expect(compareVersions('1.2.0', '1.10.0'), lessThan(0));
    });

    test('段缺省或含非数字时不崩', () {
      expect(compareVersions('1.0', '1.0.0'), isZero);
      expect(compareVersions('v1.0.0-beta', '1.0.0'), isZero);
    });
  });

  group('isNewer', () {
    test('远端比本地新才为真', () {
      expect(isNewer('v1.14.0', '1.0.0'), isTrue);
      expect(isNewer('v1.0.0', '1.0.0'), isFalse);
      expect(isNewer('v0.9.0', '1.0.0'), isFalse);
    });
  });

  group('LatestRelease.fromJson', () {
    test('解析 tag_name / html_url / body', () {
      final release = LatestRelease.fromJson({
        'tag_name': 'v1.14.0',
        'html_url': 'https://example.test/rel',
        'body': '更新说明',
      });
      expect(release.tagName, 'v1.14.0');
      expect(release.htmlUrl, 'https://example.test/rel');
      expect(release.body, '更新说明');
    });

    test('body 缺失时给空串', () {
      final release = LatestRelease.fromJson({
        'tag_name': 'v1.0.0',
        'html_url': 'https://example.test/rel',
      });
      expect(release.body, isEmpty);
    });

    test('缺少 tag_name / html_url 抛异常', () {
      expect(
        () => LatestRelease.fromJson({'tag_name': 'v1.0.0'}),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => LatestRelease.fromJson({'html_url': 'x'}),
        throwsA(isA<FormatException>()),
      );
    });
  });

  group('pickLatestRelease', () {
    test('跳过无 APK 的更高版本纯 Web Release，选后面带 APK 的版本', () {
      final picked = pickLatestRelease([
        _release('v1.17.0'), // 纯站点发版，没有 assets
        _release('v1.16.3', assets: [
          {'name': 'radar-1.16.3-universal.apk'},
        ]),
      ]);
      expect(picked.tagName, 'v1.16.3');
      expect(isNewer(picked.tagName, '1.16.3'), isFalse);
    });

    test('多条都带 APK 时选列表里第一个（最新）的', () {
      final picked = pickLatestRelease([
        _release('v1.17.0'), // 无 APK
        _release('v1.16.9'), // 无 APK
        _release('v1.16.5', assets: [
          {'name': 'radar-1.16.5-universal.apk'},
        ]),
        _release('v1.16.0', assets: [
          {'name': 'radar-1.16.0-universal.apk'},
        ]),
      ]);
      expect(picked.tagName, 'v1.16.5');
    });

    test('跳过 draft / prerelease，即使带 APK', () {
      final picked = pickLatestRelease([
        _release('v1.18.0', draft: true, assets: [
          {'name': 'radar-1.18.0-universal.apk'},
        ]),
        _release('v1.17.0', prerelease: true, assets: [
          {'name': 'radar-1.17.0-universal.apk'},
        ]),
        _release('v1.16.4', assets: [
          {'name': 'radar-1.16.4-universal.apk'},
        ]),
      ]);
      expect(picked.tagName, 'v1.16.4');
    });

    test('assets 为空列表、缺 assets 字段、只有非 .apk 附件都视为无 APK 跳过', () {
      final picked = pickLatestRelease([
        _release('v1.17.3', assets: []),
        _release('v1.17.2'),
        _release('v1.17.1', assets: [
          {'name': 'radar-1.17.1-universal.apk.sha256'},
          {'name': 'source.tar.gz'},
        ]),
        _release('v1.16.3', assets: [
          {'name': 'radar-1.16.3-universal.apk'},
        ]),
      ]);
      expect(picked.tagName, 'v1.16.3');
    });

    test('空数组或 20 条全是无 APK 的 Release 抛 FormatException', () {
      expect(
        () => pickLatestRelease([]),
        throwsA(isA<FormatException>()),
      );
      final noApk = List.generate(20, (i) => _release('v1.${30 - i}.0'));
      expect(
        () => pickLatestRelease(noApk),
        throwsA(isA<FormatException>()),
      );
    });

    test('回包不是 JSON 数组时抛 FormatException', () {
      expect(
        () => pickLatestRelease({'tag_name': 'v1.16.3'}),
        throwsA(isA<FormatException>()),
      );
    });
  });
}

Map<String, dynamic> _release(
  String tag, {
  List<dynamic>? assets,
  bool draft = false,
  bool prerelease = false,
}) =>
    {
      'tag_name': tag,
      'html_url': 'https://example.test/$tag',
      'body': '',
      'draft': draft,
      'prerelease': prerelease,
      'assets': ?assets,
    };
