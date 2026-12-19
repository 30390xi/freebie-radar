package top.zichuanlan.radar

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder

/**
 * 「新条目提醒」的前台服务。
 *
 * 它只做两件事：
 *   1. 一条常驻通知（「保持消息提醒」+「关闭提醒」），把进程留在前台优先级，降低后台被回收的概率；
 *   2. 替 Flutter 发「新条目提醒」通道里的通知（Dart 侧收到 WS 消息后通过 MethodChannel 调过来）。
 *
 * WebSocket 本身在 Dart 侧（lib/push_socket.dart）：进程真的被杀掉时这里也救不回来，
 * 只能靠用户把 App 加进电池白名单 —— 这部分在 App 的设置页写清楚了，不假装能做到。
 */
class PushService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
        startForegroundNotification()
        running = true
        onStateChanged?.invoke(true)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISABLE) {
            // 常驻通知上的「关闭提醒」：停服务 + 通知 Flutter 把开关关掉
            disabledByUser = true
            onDisabledByUser?.invoke()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }
        return START_NOT_STICKY
    }

    /**
     * 用户从最近任务里划掉 App：常驻通知必须一起消失。
     * 留着一条点不开的「保持消息提醒」比没有更糟，下次打开 App 会重新起服务。
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        onStateChanged?.invoke(false)
        stopForegroundCompat()
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    /**
     * Android 15 起 dataSync 前台服务有 6 小时/24 小时限额，到点系统会回调这里。
     * 处理方式与用户划掉 App 一致：收掉常驻通知、停服务；下次打开 App 重新起。
     */
    override fun onTimeout(startId: Int) {
        onStateChanged?.invoke(false)
        stopForegroundCompat()
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        onStateChanged?.invoke(false)
        super.onDestroy()
    }

    private fun startForegroundNotification() {
        val notification = serviceNotification(this)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            // Android 14 起前台服务必须声明类型；Manifest 里已声明 dataSync
            startForeground(SERVICE_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(SERVICE_NOTIFICATION_ID, notification)
        }
    }

    private fun stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }

    companion object {
        const val CHANNEL_SERVICE = "radar_push_service"
        const val CHANNEL_ITEMS = "radar_push_items"
        const val SERVICE_NOTIFICATION_ID = 4201
        const val GROUP_ITEMS = "radar_items"
        const val GROUP_SUMMARY_ID = 4202
        const val ACTION_DISABLE = "top.zichuanlan.radar.push.DISABLE"
        const val EXTRA_ITEM_ID = "radar_item_id"
        const val ACTION_ITEM_STAR = "top.zichuanlan.radar.push.ITEM_STAR"
        const val ACTION_ITEM_HIDE = "top.zichuanlan.radar.push.ITEM_HIDE"
        const val EXTRA_ACTION = "radar_item_action"

        /** 进程内状态：Flutter 侧 isRunning / UI 用得到，不落盘。 */
        @Volatile
        var running: Boolean = false

        /** 用户在常驻通知上点过「关闭提醒」；App 下次启动时读一次并清掉。 */
        @Volatile
        var disabledByUser: Boolean = false

        /** 服务起停时通知 Flutter（Activity 不在时为空）。 */
        var onStateChanged: ((Boolean) -> Unit)? = null

        /** 点「关闭提醒」时通知 Flutter（Activity 不在时靠 disabledByUser 兜底）。 */
        var onDisabledByUser: (() -> Unit)? = null

        fun start(context: Context) {
            val intent = Intent(context, PushService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, PushService::class.java))
        }

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            if (manager.getNotificationChannel(CHANNEL_SERVICE) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(CHANNEL_SERVICE, "后台提醒", NotificationManager.IMPORTANCE_LOW).apply {
                        description = "保持消息提醒的常驻通知"
                        setShowBadge(false)
                    },
                )
            }
            if (manager.getNotificationChannel(CHANNEL_ITEMS) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(CHANNEL_ITEMS, "新条目提醒", NotificationManager.IMPORTANCE_DEFAULT).apply {
                        description = "有新条目时发通知；点通知直接打开对应条目"
                    },
                )
            }
        }

        /** 发一条新条目通知；点它带 item id 回到 MainActivity。 */
        fun postItemNotification(context: Context, itemId: Int, title: String, body: String) {
            ensureChannels(context)
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_ITEM_ID, itemId)
            }
            val pending = PendingIntent.getActivity(
                context,
                itemId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = newBuilder(context, CHANNEL_ITEMS)
            builder
                .setSmallIcon(R.drawable.ic_stat_radar)
                .setContentTitle(title.ifBlank { "资源雷达" }.take(120))
                .setContentText(body.take(200))
                .setStyle(Notification.BigTextStyle().bigText(body.take(600)))
                .setAutoCancel(true)
                .setContentIntent(pending)
                .setGroup(GROUP_ITEMS)
                .addAction(
                    Notification.Action.Builder(
                        Icon.createWithResource(context, android.R.drawable.btn_star_big_off),
                        "收藏",
                        itemActionPendingIntent(context, itemId, ACTION_ITEM_STAR, PushActionReceiver.ACTION_STAR),
                    ).build(),
                )
                .addAction(
                    Notification.Action.Builder(
                        Icon.createWithResource(context, android.R.drawable.ic_menu_close_clear_cancel),
                        "关闭",
                        itemActionPendingIntent(context, itemId, ACTION_ITEM_HIDE, PushActionReceiver.ACTION_HIDE),
                    ).build(),
                )
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                builder.setPriority(Notification.PRIORITY_DEFAULT)
            }
            manager.notify(itemId, builder.build())
            postGroupSummary(context)
        }

        private fun itemActionPendingIntent(
            context: Context,
            itemId: Int,
            intentAction: String,
            actionName: String,
        ): PendingIntent {
            val intent = Intent(context, PushActionReceiver::class.java).apply {
                action = intentAction
                putExtra(EXTRA_ITEM_ID, itemId)
                putExtra(EXTRA_ACTION, actionName)
            }
            return PendingIntent.getBroadcast(
                context,
                itemId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        /** 汇总条：同组条目通知收在一起；每次发新条目都刷一次。 */
        fun postGroupSummary(context: Context) {
            ensureChannels(context)
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            val pending = PendingIntent.getActivity(
                context,
                GROUP_SUMMARY_ID,
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = newBuilder(context, CHANNEL_ITEMS)
            builder
                .setSmallIcon(R.drawable.ic_stat_radar)
                .setContentTitle("资源雷达")
                .setContentText("有新条目提醒")
                .setGroup(GROUP_ITEMS)
                .setGroupSummary(true)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pending)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                builder.setPriority(Notification.PRIORITY_DEFAULT)
            }
            manager.notify(GROUP_SUMMARY_ID, builder.build())
        }

        /** 条目已读后收掉它的通知。 */
        fun cancelItem(context: Context, id: Int) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            manager.cancel(id)
            // 组里没有其它条目了，汇总条也一起收掉，否则会留一条点开没有内容的空汇总。
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val hasOthers = manager.activeNotifications.any { active ->
                    active.id != GROUP_SUMMARY_ID &&
                        active.id != id &&
                        active.notification.group == GROUP_ITEMS
                }
                if (!hasOthers) manager.cancel(GROUP_SUMMARY_ID)
            }
        }

        private fun serviceNotification(context: Context): Notification {
            val open = PendingIntent.getActivity(
                context,
                0,
                Intent(context, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val disable = PendingIntent.getService(
                context,
                1,
                Intent(context, PushService::class.java).setAction(ACTION_DISABLE),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = newBuilder(context, CHANNEL_SERVICE)
            builder
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setContentTitle("资源雷达")
                .setContentText("保持消息提醒")
                .setContentIntent(open)
                .setOngoing(true)
                .addAction(
                    Notification.Action.Builder(
                        Icon.createWithResource(context, android.R.drawable.ic_menu_close_clear_cancel),
                        "关闭提醒",
                        disable,
                    ).build(),
                )
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                builder.setPriority(Notification.PRIORITY_LOW)
            }
            return builder.build()
        }

        private fun newBuilder(context: Context, channelId: String): Notification.Builder =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, channelId)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context)
            }
    }
}
