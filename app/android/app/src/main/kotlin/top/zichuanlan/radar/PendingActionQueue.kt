package top.zichuanlan.radar

import android.content.Context
import android.content.SharedPreferences

/**
 * 冷启动或 Activity 未挂载时收到的通知快捷动作（收藏 / 关闭）：按触发顺序排队。
 */
data class PendingNotificationAction(val itemId: Int, val action: String)

/** 队列落盘的最小接口：测试用内存实现，正式用 SharedPreferences。 */
interface PendingActionStore {
    fun read(): String?
    fun write(value: String?)
}

class PrefsActionStore(
    private val prefs: SharedPreferences,
    private val key: String = KEY,
) : PendingActionStore {
    override fun read(): String? = prefs.getString(key, null)
    override fun write(value: String?) {
        prefs.edit().apply {
            if (value == null) remove(key) else putString(key, value)
        }.apply()
    }

    companion object {
        const val KEY = "pending_notification_actions"
        const val PREFS_NAME = "radar_push"

        fun forContext(context: Context): PrefsActionStore =
            PrefsActionStore(context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE))
    }
}

/**
 * 通知快捷动作队列。
 *
 * 进程被回收后（用户划掉 App、点通知快捷动作拉起 BroadcastReceiver 再被系统杀）
 * 内存队列会连同动作一起消失、通知清不掉；所以入队/出队都同步落盘，
 * 新实例启动时从 [store] 回读，跨进程重启不丢动作。
 */
class PendingActionQueue(private val store: PendingActionStore? = null) {
    private val items = ArrayDeque<PendingNotificationAction>()

    init {
        store?.read()?.let { raw ->
            for (line in raw.split('\n')) {
                val parsed = parse(line) ?: continue
                items.addLast(parsed)
            }
        }
    }

    /** 入队；非正数 id 或未知动作直接忽略。 */
    @Synchronized
    fun add(itemId: Int, action: String) {
        if (itemId <= 0) return
        if (action != PushActionReceiver.ACTION_STAR && action != PushActionReceiver.ACTION_HIDE) return
        items.addLast(PendingNotificationAction(itemId, action))
        persist()
    }

    /** 取队首；队列空返回 null（Dart 侧以此为「取完」）。 */
    @Synchronized
    fun take(): PendingNotificationAction? {
        if (items.isEmpty()) return null
        val next = items.removeFirst()
        persist()
        return next
    }

    /** 清空队列（换接口地址时旧站点的动作不能再执行）。 */
    @Synchronized
    fun clear() {
        if (items.isEmpty()) return
        items.clear()
        persist()
    }

    /** 只读快照，测试与排障用。 */
    @Synchronized
    fun snapshot(): List<PendingNotificationAction> = items.toList()

    private fun persist() {
        val store = store ?: return
        if (items.isEmpty()) {
            store.write(null)
        } else {
            store.write(items.joinToString("\n") { "${it.itemId}|${it.action}" })
        }
    }

    private fun parse(line: String): PendingNotificationAction? {
        val parts = line.trim().split('|')
        if (parts.size != 2) return null
        val itemId = parts[0].toIntOrNull() ?: return null
        val action = parts[1]
        if (itemId <= 0) return null
        if (action != PushActionReceiver.ACTION_STAR && action != PushActionReceiver.ACTION_HIDE) return null
        return PendingNotificationAction(itemId, action)
    }
}
