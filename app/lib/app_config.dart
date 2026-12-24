/// 运行时配置。
class AppConfig {
  /// 接口地址的编译期默认值。
  ///
  /// 默认指向线上站点；本地调试用 `--dart-define=RADAR_BASE_URL=http://10.0.2.2:8788`（模拟器）
  /// 或 http://<内网IP>:8788（真机）覆盖，也可在 App 内右上角改。
  static const String defaultBaseUrl = String.fromEnvironment(
    'RADAR_BASE_URL',
    defaultValue: 'https://radar.zichuanlan.top',
  );

  /// 去掉首尾空白与尾部斜杠，避免拼出 `http://host//api/items`。
  static String normalize(String raw) {
    var value = raw.trim();
    while (value.endsWith('/')) {
      value = value.substring(0, value.length - 1);
    }
    return value;
  }

  /// 判断地址是否为本机或 RFC1918 局域网 / `.local` / `.lan`（用于明文 HTTP 策略提醒）。
  static bool isLanOrLocalUrl(String raw) {
    final uri = Uri.tryParse(raw.trim());
    if (uri == null || uri.host.isEmpty) return false;
    final host = uri.host.toLowerCase();
    if (host == 'localhost' || host == '::1' || host.endsWith('.local') || host.endsWith('.lan')) {
      return true;
    }
    final parts = host.split('.');
    if (parts.length != 4) return false;
    final octets = parts.map(int.tryParse).toList(growable: false);
    if (octets.any((o) => o == null || o < 0 || o > 255)) return false;
    final a = octets[0]!;
    final b = octets[1]!;
    return a == 127 || a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168);
  }

  /// 是否为指向公网主机的明文 HTTP 地址。
  static bool isPublicCleartextUrl(String raw) {
    final uri = Uri.tryParse(raw.trim());
    if (uri == null || uri.scheme.toLowerCase() != 'http' || uri.host.isEmpty) return false;
    return !isLanOrLocalUrl(raw);
  }
}
