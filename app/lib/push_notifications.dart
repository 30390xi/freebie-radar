import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';



/// 一条系统通知的内容。点击它要打开 [itemId] 对应的条目详情。
class PushNotification {
  const PushNotification({required this.itemId, required this.title, this.body});

  final int itemId;
  final String title;
  final String? body;
}

/// 冷启动或后台动作留下的待处理通知快捷动作。
class PendingNotificationAction {
  const PendingNotificationAction({required this.itemId, required this.action});

  final int itemId;
  final String action;
}
/// Android 系统通知权限状态。
enum PushPermissionStatus { granted, denied, unknown }

/// 通知与前台服务的宿主。抽成接口是为了：
///   1. 单元测试注入假实现（不碰 Android 平台通道）；
///   2. 非 Android 平台直接 no-op（本项目只做 Android）。
abstract class PushNotificationHost {
  /// 起前台服务 + 申请通知权限；返回是否已启动。
  Future<bool> start();

  /// 停前台服务（退出登录 / 用户关开关）。
  Future<void> stop();

  /// 发一条「新条目」通知（通道「新条目提醒」，用户可单独关）。
  Future<void> notify(PushNotification notification);

  /// 条目已读后收掉它的通知。
  Future<void> cancel(int id);

  Future<bool> isRunning();

  /// 冷启动：上次点通知留下的 item id（取一次就清）。
  Future<int?> takePendingItemId();

  /// 用户在常驻通知上点了「关闭提醒」：取一次就清。
  Future<bool> takeDisabledByUser();

  /// App 存活期间点了通知。
  void setOnOpenItem(void Function(int itemId)? handler);

  /// 前台服务起停状态（用于 UI 显示）。
  void setOnServiceState(void Function(bool running)? handler);

  /// App 存活期间点了常驻通知的「关闭提醒」。
  void setOnDisabledByUser(void Function()? handler);

  /// 冷启动：通知快捷动作留下的 item id + action（取一次就清）。
  Future<PendingNotificationAction?> takePendingNotificationAction();

  /// 清空原生侧待处理的快捷动作队列（换接口地址时用：旧站点的动作不能在新站点执行）。
  Future<void> clearPendingNotificationActions();

  /// App 存活期间点了通知上的快捷动作（`star` / `hide`）。
  void setOnNotificationAction(void Function(int id, String action)? handler);

  /// 实时读取 Android 系统通知权限状态（不依赖本地开关布尔值）。
  Future<PushPermissionStatus> checkNotificationPermission();

  /// 打开系统「应用通知设置」页，便于用户手动授予通知权限。
  Future<bool> openNotificationSettings();
}

/// 平台通道：`top.zichuanlan.radar/push`（MainActivity.kt 与 PushService.kt 那一侧）。
class AndroidPushNotificationHost implements PushNotificationHost {
  AndroidPushNotificationHost({MethodChannel? channel, bool? supported})
      : _channel = channel ?? const MethodChannel(channelName),
        _supported = supported ?? (!kIsWeb && Platform.isAndroid) {
    if (_supported) {
      _channel.setMethodCallHandler(_handlePlatformCall);
    }
  }

  static const channelName = 'top.zichuanlan.radar/push';

  final MethodChannel _channel;
  final bool _supported;

  void Function(int itemId)? _onOpenItem;
  void Function(bool running)? _onServiceState;
  void Function()? _onDisabledByUser;
  void Function(int id, String action)? _onNotificationAction;
  final List<PendingNotificationAction> _bufferedActions = [];

  Future<Object?> _handlePlatformCall(MethodCall call) async {
    switch (call.method) {
      case 'openItem':
        final id = (call.arguments as num?)?.toInt();
        if (id != null && id > 0) _onOpenItem?.call(id);
      case 'serviceState':
        _onServiceState?.call(call.arguments == true);
      case 'disabledByUser':
        _onDisabledByUser?.call();
      case 'notificationAction':
        final args = call.arguments;
        if (args is Map) {
          final id = (args['id'] as num?)?.toInt();
          final action = args['action'] as String?;
          if (id != null && id > 0 && action != null && action.isNotEmpty) {
            _dispatchNotificationAction(id, action);
          }
        }
    }
    return null;
  }

  @override
  Future<bool> start() async {
    if (!_supported) return false;
    try {
      return await _channel.invokeMethod<bool>('start') ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<void> stop() async {
    if (!_supported) return;
    try {
      await _channel.invokeMethod<void>('stop');
    } on PlatformException {
      /* 服务已经停了：不需要让退出登录失败 */
    } on MissingPluginException {
      /* 测试 / 非 Android：no-op */
    }
  }

  @override
  Future<void> notify(PushNotification notification) async {
    if (!_supported) return;
    try {
      await _channel.invokeMethod<void>('notify', {
        'id': notification.itemId,
        'title': notification.title,
        'body': notification.body ?? '',
      });
    } on PlatformException {
      // 用户关了通知权限 / 通道被禁用：静默失败，不影响 App 其他功能
    } on MissingPluginException {
      /* 同上 */
    }
  }

  @override
  Future<void> cancel(int id) async {
    if (!_supported) return;
    try {
      await _channel.invokeMethod<void>('cancelItem', {'id': id});
    } on PlatformException {
      // 通知权限 / 通道被禁用：静默
    } on MissingPluginException {
      /* 测试 / 非 Android */
    }
  }

  @override
  Future<bool> isRunning() async {
    if (!_supported) return false;
    try {
      return await _channel.invokeMethod<bool>('isRunning') ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<int?> takePendingItemId() async {
    if (!_supported) return null;
    try {
      return await _channel.invokeMethod<int>('takePendingItemId');
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
    }
  }

  @override
  Future<bool> takeDisabledByUser() async {
    if (!_supported) return false;
    try {
      return await _channel.invokeMethod<bool>('takeDisabledByUser') ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<PendingNotificationAction?> takePendingNotificationAction() async {
    if (!_supported) return null;
    // 原生队列里若有非法项（id<=0 / 空 action），跳过并继续取：直接返回 null 会被
    // Dart 侧当成「队列取空」，把后面排队的合法动作永久留在队列里。
    for (var skipped = 0; skipped < 64; skipped += 1) {
      try {
        final raw = await _channel.invokeMapMethod<String, dynamic>('takePendingNotificationAction');
        if (raw == null) return null;
        final id = (raw['id'] as num?)?.toInt();
        final action = raw['action'] as String?;
        if (id == null || id <= 0 || action == null || action.isEmpty) continue;
        return PendingNotificationAction(itemId: id, action: action);
      } on PlatformException {
        return null;
      } on MissingPluginException {
        return null;
      }
    }
    return null;
  }

  @override
  Future<void> clearPendingNotificationActions() async {
    if (!_supported) return;
    try {
      await _channel.invokeMethod<void>('clearPendingNotificationActions');
    } on PlatformException {
      /* 清不掉不影响换站主流程 */
    } on MissingPluginException {
      /* 测试 / 非 Android */
    }
  }

  @override
  void setOnOpenItem(void Function(int itemId)? handler) => _onOpenItem = handler;

  @override
  void setOnServiceState(void Function(bool running)? handler) => _onServiceState = handler;

  @override
  void setOnDisabledByUser(void Function()? handler) => _onDisabledByUser = handler;

  void _dispatchNotificationAction(int id, String action) {
    final handler = _onNotificationAction;
    if (handler != null) {
      handler(id, action);
      return;
    }
    _bufferedActions.add(PendingNotificationAction(itemId: id, action: action));
  }

  @override
  void setOnNotificationAction(void Function(int id, String action)? handler) {
    _onNotificationAction = handler;
    if (handler == null || _bufferedActions.isEmpty) return;
    final pending = List<PendingNotificationAction>.from(_bufferedActions);
    _bufferedActions.clear();
    for (final item in pending) {
      handler(item.itemId, item.action);
    }
  }

  @override
  Future<PushPermissionStatus> checkNotificationPermission() async {
    if (!_supported) return PushPermissionStatus.unknown;
    try {
      final raw = await _channel.invokeMethod<String>('checkNotificationPermission');
      if (raw == 'granted') return PushPermissionStatus.granted;
      if (raw == 'denied') return PushPermissionStatus.denied;
      return PushPermissionStatus.unknown;
    } on PlatformException {
      return PushPermissionStatus.unknown;
    } on MissingPluginException {
      return PushPermissionStatus.unknown;
    }
  }

  @override
  Future<bool> openNotificationSettings() async {
    if (!_supported) return false;
    try {
      return await _channel.invokeMethod<bool>('openNotificationSettings') ?? false;
    } on PlatformException {
      return false;
    } on MissingPluginException {
      return false;
    }
  }
}

/// 非 Android / 测试默认实现。
class NoopPushNotificationHost implements PushNotificationHost {
  bool running = false;
  final List<PushNotification> notifications = [];
  /// 冷启动通知点击队列（按点击顺序）；测试用，`pendingItemId` 是旧的单值入口。
  final List<int> pendingItemIds = [];
  int? pendingItemId;
  bool disabledByUser = false;
  /// 模拟通知权限被拒 / 服务起不来。
  bool startResult = true;
  /// 被取消的通知 id（已读后应出现在这里）。
  final List<int> cancelledIds = [];
  /// 冷启动待处理的通知快捷动作队列（测试用）。
  final List<PendingNotificationAction> pendingActions = [];

  @override
  Future<bool> start() async {
    running = startResult;
    return startResult;
  }

  @override
  Future<void> stop() async => running = false;

  @override
  Future<void> notify(PushNotification notification) async => notifications.add(notification);

  /// 模拟取消通知失败（平台异常）；非 null 时 [cancel] 抛出它。
  Object? cancelError;

  /// 模拟取队列失败（平台异常）；非 null 时 [takePendingNotificationAction] 抛出它。
  Object? takePendingActionError;

  /// 记录每次 take 的调用时刻，用来断言 drain 串行而非并发。
  final List<int> takeCalls = [];

  @override
  Future<PendingNotificationAction?> takePendingNotificationAction() async {
    takeCalls.add(takeCalls.length);
    if (takePendingActionError != null) throw takePendingActionError!;
    if (pendingActions.isNotEmpty) return pendingActions.removeAt(0);
    return null;
  }

  @override
  Future<void> clearPendingNotificationActions() async {
    pendingActions.clear();
  }
  @override
  Future<void> cancel(int id) async {
    if (cancelError != null) throw cancelError!;
    cancelledIds.add(id);
  }

  @override
  Future<bool> isRunning() async => running;

  @override
  Future<int?> takePendingItemId() async {
    if (pendingItemIds.isNotEmpty) return pendingItemIds.removeAt(0);
    final id = pendingItemId;
    pendingItemId = null;
    return id;
  }

  @override
  Future<bool> takeDisabledByUser() async {
    final value = disabledByUser;
    disabledByUser = false;
    return value;
  }
  void Function(int itemId)? _onOpenItem;
  void Function(bool running)? _onServiceState;
  void Function()? _onDisabledByUser;
  void Function(int id, String action)? _onNotificationAction;

  /// 测试用：模拟用户点了通知。
  void openItem(int itemId) => _onOpenItem?.call(itemId);

  /// 测试用：模拟用户点了常驻通知上的「关闭提醒」。
  void disableByUser() => _onDisabledByUser?.call();

  /// 测试用：模拟前台服务起停。
  void emitServiceState(bool running) => _onServiceState?.call(running);

  /// 测试用：模拟用户点了通知快捷动作（`star` / `hide`）。
  void triggerNotificationAction(int id, String action) => _onNotificationAction?.call(id, action);

  @override
  void setOnOpenItem(void Function(int itemId)? handler) => _onOpenItem = handler;

  @override
  void setOnServiceState(void Function(bool running)? handler) => _onServiceState = handler;

  @override
  void setOnDisabledByUser(void Function()? handler) => _onDisabledByUser = handler;

  @override
  void setOnNotificationAction(void Function(int id, String action)? handler) => _onNotificationAction = handler;

  /// 测试用：模拟系统通知权限状态。
  PushPermissionStatus permissionStatus = PushPermissionStatus.granted;

  /// 测试用：是否调用过打开系统通知设置。
  int openSettingsCalls = 0;

  @override
  Future<PushPermissionStatus> checkNotificationPermission() async => permissionStatus;

  @override
  Future<bool> openNotificationSettings() async {
    openSettingsCalls += 1;
    return true;
  }
}
