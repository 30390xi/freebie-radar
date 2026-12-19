package top.zichuanlan.radar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * PushActionReceiver.onReceive 两条分支 + PushService 的纯逻辑（通知 id 偏移、
 * 快捷动作 requestCode/Intent、activeNotifications 判汇总条、sharePayload）。
 * 这些原实现散在 Android 类型里无法直接测，抽成纯函数后在这里锁住。
 */
class PushNotificationsLogicTest {
    private class MemoryActionStore(private var value: String? = null) : PendingActionStore {
        override fun read(): String? = value
        override fun write(value: String?) {
            this.value = value
        }
    }

    @Test
    fun `onReceive 有回调分支：直接交给回调，不入队`() {
        val queue = PendingActionQueue(MemoryActionStore())
        val received = mutableListOf<Pair<Int, String>>()
        PushActionReceiver.dispatch(42, PushActionReceiver.ACTION_STAR, { id, action ->
            received.add(id to action)
        }, queue)

        assertEquals(listOf(42 to "star"), received)
        assertTrue(queue.snapshot().isEmpty())
    }

    @Test
    fun `onReceive 无回调分支：入队落盘，等 Dart 取走`() {
        val store = MemoryActionStore()
        val queue = PendingActionQueue(store)
        PushActionReceiver.dispatch(43, PushActionReceiver.ACTION_HIDE, null, queue)

        assertEquals(listOf(PendingNotificationAction(43, PushActionReceiver.ACTION_HIDE)), queue.snapshot())
        val restarted = PendingActionQueue(store)
        assertEquals(listOf(PendingNotificationAction(43, PushActionReceiver.ACTION_HIDE)), restarted.snapshot())
    }

    @Test
    fun `onReceive 两条分支对非法 id 与未知动作都忽略`() {
        val queue = PendingActionQueue(MemoryActionStore())
        val received = mutableListOf<Pair<Int, String>>()
        val callback: (Int, String) -> Unit = { id, action -> received.add(id to action) }
        PushActionReceiver.dispatch(0, PushActionReceiver.ACTION_STAR, callback, queue)
        PushActionReceiver.dispatch(-1, PushActionReceiver.ACTION_HIDE, callback, queue)
        PushActionReceiver.dispatch(42, "unknown", callback, queue)
        PushActionReceiver.dispatch(42, null, callback, queue)

        assertTrue(received.isEmpty())
        assertTrue(queue.snapshot().isEmpty())
    }

    @Test
    fun `条目通知 id 加偏移，不与常驻通知和汇总条撞号`() {
        assertEquals(100_000 + 4201, PushService.itemNotificationId(4201))
        assertEquals(100_000 + 4202, PushService.itemNotificationId(4202))
        assertFalse(PushService.itemNotificationId(4201) == PushService.SERVICE_NOTIFICATION_ID)
        assertFalse(PushService.itemNotificationId(4202) == PushService.GROUP_SUMMARY_ID)
    }

    @Test
    fun `两个快捷动作的 requestCode 不同，互不覆盖`() {
        val star = PushService.itemActionRequestCode(7, PushActionReceiver.ACTION_STAR)
        val hide = PushService.itemActionRequestCode(7, PushActionReceiver.ACTION_HIDE)
        assertFalse(star == hide)
        assertEquals(PushService.itemNotificationId(7) * 2, star)
        assertEquals(PushService.itemNotificationId(7) * 2 + 1, hide)
    }

    @Test
    fun `activeNotifications 还有别的条目时保留汇总条，没有则收掉`() {
        val cancelled = PushService.itemNotificationId(1)
        val other = ActiveNotification(PushService.itemNotificationId(2), PushService.GROUP_ITEMS)
        val onlyService = ActiveNotification(PushService.SERVICE_NOTIFICATION_ID, null)
        val onlySummary = ActiveNotification(PushService.GROUP_SUMMARY_ID, PushService.GROUP_ITEMS)
        val cancelledItself = ActiveNotification(cancelled, PushService.GROUP_ITEMS)

        assertTrue(hasOtherItemNotifications(listOf(other, onlySummary), cancelled))
        assertFalse(hasOtherItemNotifications(listOf(onlyService, onlySummary, cancelledItself), cancelled))
        assertFalse(hasOtherItemNotifications(emptyList(), cancelled))
        // 其它组的通知不算「本组还有条目」
        val otherGroup = ActiveNotification(PushService.itemNotificationId(3), "other_group")
        assertFalse(hasOtherItemNotifications(listOf(otherGroup), cancelled))
    }

    @Test
    fun `sharePayload 去空白、url 为空返回 null、title 为空只发 url`() {
        val payload = sharePayload("  Epic 喜加一  ", " https://store.epicgames.com/p/x ")
        assertEquals("Epic 喜加一\nhttps://store.epicgames.com/p/x", payload?.text)
        assertEquals("Epic 喜加一", payload?.title)

        val onlyUrl = sharePayload("", "https://a.test")
        assertEquals("https://a.test", onlyUrl?.text)
        assertEquals("", onlyUrl?.title)

        assertNull(sharePayload("标题", "  "))
        assertNull(sharePayload("标题", ""))
    }
}
