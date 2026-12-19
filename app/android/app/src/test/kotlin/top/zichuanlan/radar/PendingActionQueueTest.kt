package top.zichuanlan.radar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 队列落盘与跨实例回读：进程回收后动作不能丢。 */
class PendingActionQueueTest {
    private class MemoryActionStore(private var value: String? = null) : PendingActionStore {
        override fun read(): String? = value
        override fun write(value: String?) {
            this.value = value
        }
    }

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

    @Test
    fun `入队落盘，新实例跨进程重启后能回读`() {
        val store = MemoryActionStore()
        val first = PendingActionQueue(store)
        first.add(101, PushActionReceiver.ACTION_STAR)
        first.add(202, PushActionReceiver.ACTION_HIDE)

        val restarted = PendingActionQueue(store)
        assertEquals(
            listOf(
                PendingNotificationAction(101, PushActionReceiver.ACTION_STAR),
                PendingNotificationAction(202, PushActionReceiver.ACTION_HIDE),
            ),
            restarted.snapshot(),
        )
    }

    @Test
    fun `take 后同步从落盘里移除，取空后存储清空`() {
        val store = MemoryActionStore()
        val queue = PendingActionQueue(store)
        queue.add(101, PushActionReceiver.ACTION_STAR)
        queue.add(202, PushActionReceiver.ACTION_HIDE)

        assertEquals(PendingNotificationAction(101, PushActionReceiver.ACTION_STAR), queue.take())
        val afterOne = PendingActionQueue(store)
        assertEquals(listOf(PendingNotificationAction(202, PushActionReceiver.ACTION_HIDE)), afterOne.snapshot())

        assertNotNull(afterOne.take())
        assertNull(store.read())
        assertNull(PendingActionQueue(store).take())
    }

    @Test
    fun `损坏的落盘数据被忽略，不影响后续动作`() {
        val store = MemoryActionStore("garbage\n0|star\n-1|hide\n7|unknown\n8|hide")
        val queue = PendingActionQueue(store)
        assertEquals(listOf(PendingNotificationAction(8, PushActionReceiver.ACTION_HIDE)), queue.snapshot())
    }

    @Test
    fun `clear 清空内存与落盘`() {
        val store = MemoryActionStore()
        val queue = PendingActionQueue(store)
        queue.add(101, PushActionReceiver.ACTION_STAR)
        queue.clear()
        assertTrue(queue.snapshot().isEmpty())
        assertNull(store.read())
        assertFalse(PendingActionQueue(store).snapshot().isNotEmpty())
    }
}
