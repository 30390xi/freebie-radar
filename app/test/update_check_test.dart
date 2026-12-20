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
}
