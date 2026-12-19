package top.zichuanlan.radar

/**
 * 冷启动或 Activity 未挂载时收到的通知快捷动作（收藏 / 关闭）：按触发顺序排队。
 */
data class PendingNotificationAction(val itemId: Int, val action: String)

class PendingActionQueue {
    private val items = ArrayDeque<PendingNotificationAction>()

    /** 入队；非正数 id 或未知动作直接忽略。 */
    @Synchronized
    fun add(itemId: Int, action: String) {
        if (itemId <= 0) return
        if (action != PushActionReceiver.ACTION_STAR && action != PushActionReceiver.ACTION_HIDE) return
        items.addLast(PendingNotificationAction(itemId, action))
    }

    /** 取队首；队列空返回 null（Dart 侧以此为「取完」）。 */
    @Synchronized
    fun take(): PendingNotificationAction? = if (items.isEmpty()) null else items.removeFirst()

    /** 只读快照，测试与排障用。 */
    @Synchronized
    fun snapshot(): List<PendingNotificationAction> = items.toList()
}
