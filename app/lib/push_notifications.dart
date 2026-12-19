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

  /// App 存活期间点了通知上的快捷动作（`star` / `hide`）。
  void setOnNotificationAction(void Function(int id, String action)? handler);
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
    try {
      final raw = await _channel.invokeMapMethod<String, dynamic>('takePendingNotificationAction');
      if (raw == null) return null;
      final id = (raw['id'] as num?)?.toInt();
      final action = raw['action'] as String?;
      if (id == null || id <= 0 || action == null || action.isEmpty) return null;
      return PendingNotificationAction(itemId: id, action: action);
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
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

  @override
  Future<void> cancel(int id) async => cancelledIds.add(id);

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

  @override
  Future<PendingNotificationAction?> takePendingNotificationAction() async {
    if (pendingActions.isNotEmpty) return pendingActions.removeAt(0);
    return null;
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
}
