package top.zichuanlan.radar

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * 接收条目通知上的快捷动作（「收藏」 / 「关闭」）。
 *
 * 不拉起 MainActivity 详情页：App 活着时直接走 MethodChannel 交给 Dart 执行，
 * 没挂载时暂存进 [pendingActions]，等下次启动后由 Dart 取走。
 */
class PushActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val itemId = intent?.getIntExtra(PushService.EXTRA_ITEM_ID, 0) ?: 0
        val action = intent?.getStringExtra(PushService.EXTRA_ACTION) ?: return
        if (itemId <= 0 || (action != ACTION_STAR && action != ACTION_HIDE)) return
        val callback = onAction
        if (callback != null) {
            callback(itemId, action)
        } else {
            pendingActions.add(itemId, action)
        }
    }

    companion object {
        const val ACTION_STAR = "star"
        const val ACTION_HIDE = "hide"

        val pendingActions = PendingActionQueue()

        /** MainActivity 挂载 MethodChannel 后注册；销毁时置空。 */
        var onAction: ((Int, String) -> Unit)? = null
    }
}
