package top.zichuanlan.radar

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.provider.Settings
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * 原生层只承担两件事：
 *
 * 1. 把 `radar://auth/callback?...` 这个 deep link 交给 Dart；
 * 2. 「新条目提醒」：起停前台服务（PushService.kt）、发通知、把通知点击带回 Dart。
 *
 * 为什么不引 app_links / flutter_local_notifications：只需要「取一次、取完清掉」这一个动作，
 * 本机的 Gradle/AGP 工具链又对插件升级很敏感（见 app/README.md「构建环境注意」）。
 * Dart 侧对应 lib/auth_links.dart 与 lib/push_notifications.dart。
 */
class MainActivity : FlutterActivity() {
    private var pendingLink: String? = null
    private val pendingItems = PendingItemQueue()
    private var pushChannel: MethodChannel? = null
    // 等 POST_NOTIFICATIONS 结果的那次 start 调用：结果回来之前不能提前回 true
    private var pendingStartResult: MethodChannel.Result? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        capture(intent)
        captureItem(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        capture(intent)
        captureItem(intent)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, AUTH_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "takePendingLink" -> {
                        val link = pendingLink
                        pendingLink = null
                        // 同时清掉 Activity 的 Intent data：Activity 被系统重建（旋转、进程回收后恢复）
                        // 会重新走 onCreate 再读一次同一个链接，那就成了一条回调用两次。
                        intent?.data = null
                        result.success(link)
                    }
                    else -> result.notImplemented()
                }
            }

        val push = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, PUSH_CHANNEL)
        pushChannel = push
        PushService.onStateChanged = { running -> push.invokeMethod("serviceState", running) }
        PushService.onDisabledByUser = { push.invokeMethod("disabledByUser", true) }
        PushActionReceiver.onAction = { id, action ->
            push.invokeMethod("notificationAction", mapOf("id" to id, "action" to action))
        }
        push.setMethodCallHandler { call, result ->
            when (call.method) {
                "start" -> {
                    // 通知权限没给就别假装起来了：Dart 侧拿 false 会把开关置回关闭。
                    if (notificationPermissionGranted()) {
                        result.success(startServiceSafely())
                    } else if (pendingStartResult != null) {
                        // 已经有一次「等权限结果」的 start 没回来：这条如实回 false，别把前一次晾着
                        result.success(false)
                    } else {
                        pendingStartResult = result
                        requestNotificationPermission()
                    }
                }
                "stop" -> {
                    PushService.stop(this)
                    result.success(null)
                }
                "isRunning" -> result.success(PushService.running)
                "notify" -> {
                    val id = call.argument<Int>("id") ?: 0
                    val title = call.argument<String>("title") ?: ""
                    val body = call.argument<String>("body") ?: ""
                    if (id > 0) PushService.postItemNotification(this, id, title, body)
                    result.success(null)
                }
                "cancelItem" -> {
                    val id = call.argument<Int>("id") ?: 0
                    if (id > 0) PushService.cancelItem(this, id)
                    result.success(null)
                }
                // 冷启动时通知点击发生在 Flutter 建好之前：按点击顺序排队，Dart 启动后循环取空
                "takePendingItemId" -> result.success(pendingItems.take())
                "takePendingNotificationAction" -> {
                    val pending = PushActionReceiver.pendingActions(this@MainActivity).take()
                    result.success(
                        pending?.let { mapOf("id" to it.itemId, "action" to it.action) },
                    )
                }
                "clearPendingNotificationActions" -> {
                    PushActionReceiver.pendingActions(this@MainActivity).clear()
                    result.success(null)
                }
                // 常驻通知上点过「关闭提醒」：App 不在前台时收不到回调，这里兜底
                "takeDisabledByUser" -> {
                    val disabled = PushService.disabledByUser
                    PushService.disabledByUser = false
                    result.success(disabled)
                }
                "checkNotificationPermission" -> {
                    result.success(if (notificationPermissionGranted()) "granted" else "denied")
                }
                "openNotificationSettings" -> {
                    result.success(openNotificationSettings())
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SHARE_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "share" -> {
                        val title = call.argument<String>("title")?.trim().orEmpty()
                        val url = call.argument<String>("url")?.trim().orEmpty()
                        val payload = sharePayload(title, url)
                        if (payload == null) {
                            result.success(false)
                        } else {
                            result.success(shareText(payload.text, payload.title))
                        }
                    }
                    else -> result.notImplemented()
                }
            }
    }

    override fun onDestroy() {
        // 权限对话框还没回就退出页面：把等在 start 上的 Dart future 收掉，别让它永远挂着
        pendingStartResult?.success(false)
        pendingStartResult = null
        pushChannel = null
        PushService.onStateChanged = null
        PushService.onDisabledByUser = null
        PushActionReceiver.onAction = null
        super.onDestroy()
    }

    private fun capture(intent: Intent?) {
        val data: Uri = intent?.data ?: return
        if (data.scheme == "radar" && data.host == "auth") pendingLink = data.toString()
    }

    /** 通知点击：App 还活着就直接交给 Dart；冷启动则留给 takePendingItemId。 */
    private fun captureItem(intent: Intent?) {
        val id = intent?.getIntExtra(PushService.EXTRA_ITEM_ID, 0) ?: 0
        if (id <= 0) return
        intent?.removeExtra(PushService.EXTRA_ITEM_ID)
        val channel = pushChannel
        if (channel != null) {
            channel.invokeMethod("openItem", id)
        } else {
            pendingItems.add(id)
        }
    }
    private fun notificationPermissionGranted(): Boolean {
        val manager = getSystemService(NotificationManager::class.java)
        val systemEnabled = manager?.areNotificationsEnabled() ?: true
        if (!systemEnabled) return false
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    private fun openNotificationSettings(): Boolean {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            }
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", packageName, null)
            }
        }
        return try {
            startActivity(intent)
            true
        } catch (_: Exception) {
            try {
                startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                    },
                )
                true
            } catch (_: Exception) {
                false
            }
        }
    }
    private fun requestNotificationPermission() {
        if (notificationPermissionGranted()) return
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
    }

    /** 起服务可能因为系统限制（后台启动前台服务、权限被撤）抛异常：如实回 false。 */
    private fun startServiceSafely(): Boolean =
        try {
            PushService.start(this)
            true
        } catch (_: Exception) {
            false
        }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_NOTIFICATIONS) return
        val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        val pending = pendingStartResult
        pendingStartResult = null
        pending?.success(if (granted) startServiceSafely() else false)
    }

    private fun shareText(text: String, title: String): Boolean {
        val send = shareIntent(text, title)
        return try {
            startActivity(Intent.createChooser(send, "分享"))
            true
        } catch (_: Exception) {
            false
        }
    }

    /** 分享用的 ACTION_SEND Intent（抽成独立函数便于单测断言）。 */
    internal fun shareIntent(text: String, title: String): Intent =
        Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
            if (title.isNotEmpty()) putExtra(Intent.EXTRA_SUBJECT, title)
        }

    companion object {
        private const val AUTH_CHANNEL = "top.zichuanlan.radar/auth_links"
        private const val PUSH_CHANNEL = "top.zichuanlan.radar/push"
        private const val SHARE_CHANNEL = "top.zichuanlan.radar/share"
        private const val REQUEST_NOTIFICATIONS = 4101

    }
}
