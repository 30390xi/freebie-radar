package top.zichuanlan.radar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 通知快捷动作队列：顺序、校验、取空返回 null。 */
class PendingActionQueueTest {
    @Test
    fun `按触发顺序取出动作，取空后返回 null`() {
        val queue = PendingActionQueue()
        queue.add(101, PushActionReceiver.ACTION_STAR)
        queue.add(202, PushActionReceiver.ACTION_HIDE)

        assertEquals(
            listOf(
                PendingNotificationAction(101, PushActionReceiver.ACTION_STAR),
                PendingNotificationAction(202, PushActionReceiver.ACTION_HIDE),
            ),
            queue.snapshot(),
        )
        assertEquals(PendingNotificationAction(101, PushActionReceiver.ACTION_STAR), queue.take())
        assertEquals(PendingNotificationAction(202, PushActionReceiver.ACTION_HIDE), queue.take())
        assertNull(queue.take())
    }

    @Test
    fun `非法 id 或未知动作不入队`() {
        val queue = PendingActionQueue()
        queue.add(0, PushActionReceiver.ACTION_STAR)
        queue.add(-5, PushActionReceiver.ACTION_HIDE)
        queue.add(42, "unknown")

        assertNull(queue.take())
    }
}
