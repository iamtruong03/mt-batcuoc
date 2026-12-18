package com.labs.cuocnhanh

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.speech.tts.TextToSpeech
import android.util.Log
import androidx.core.app.NotificationCompat
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

private const val TAG = "CuocNhanh"
private const val CHANNEL = "cuoc_moi"
const val EXTRA_ID = "id"

/** Cuốc đang chờ tài xế bấm "Nhận" (chế độ 1 chạm). */
class PendingRide(val action: Notification.Action, val replyText: String)

/**
 * Đọc thông báo của Zalo, lọc theo từ khóa và trả lời qua nút "Trả lời" có sẵn
 * trên chính thông báo đó (RemoteInput). Không dùng quyền Trợ năng.
 */
class ZaloListenerService : NotificationListenerService() {

    companion object {
        val TARGET_PACKAGES = setOf("com.zing.zalo")
        val pending = ConcurrentHashMap<Long, PendingRide>()

        fun sendReply(ctx: Context, action: Notification.Action, text: String): Boolean = try {
            val inputs = action.remoteInputs!!
            val results = Bundle()
            inputs.forEach { results.putCharSequence(it.resultKey, text) }
            val fill = Intent()
            RemoteInput.addResultsToIntent(inputs, fill, results)
            action.actionIntent.send(ctx, 0, fill)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Gửi trả lời thất bại", e)
            false
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private val seen = object : LinkedHashMap<String, Unit>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Unit>?) = size > 300
    }
    private var tts: TextToSpeech? = null
    private var ttsReady = false

    override fun onCreate() {
        super.onCreate()
        Store.init(this)
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Cuốc mới", NotificationManager.IMPORTANCE_HIGH)
        )
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                tts?.language = Locale("vi", "VN")
                ttsReady = true
            }
        }
    }

    override fun onDestroy() {
        tts?.shutdown()
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (sbn.packageName !in TARGET_PACKAGES) return
        val s = Store.settings.value
        if (!s.enabled) return
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return

        val msg = extract(n) ?: return
        val dedupeKey = "${sbn.key}|${msg.time}|${msg.text}"
        if (seen.put(dedupeKey, Unit) != null) return

        if (!Store.groupEnabled(msg.group)) return

        val result = KeywordEngine.evaluate(msg.text, s.accept, s.scheduled, s.exclude)
        if (result.kind != KeywordEngine.Kind.ACCEPT && result.kind != KeywordEngine.Kind.SCHEDULED) return

        val scheduled = result.kind == KeywordEngine.Kind.SCHEDULED
        val replyText = if (scheduled) s.scheduledReplyText else s.replyText
        val action = findReplyAction(n)
        val id = System.currentTimeMillis()

        val status = when {
            action == null -> "Không trả lời được (thông báo không có nút Trả lời)"
            s.autoMode -> {
                handler.postDelayed({
                    val ok = sendReply(this, action, replyText)
                    Store.setStatus(id, if (ok) "Đã tự động nhận: \"$replyText\"" else "Gửi thất bại")
                }, s.delayMs.toLong().coerceAtLeast(0))
                "Đang gửi…"
            }
            else -> {
                pending[id] = PendingRide(action, replyText)
                "Chờ bạn bấm Nhận"
            }
        }
        Store.addHistory(
            HistoryItem(id, id, msg.group, msg.sender, msg.text, result.rule, scheduled, status)
        )
        alert(id, msg, n.contentIntent, manual = action != null && !s.autoMode, autoSent = action != null && s.autoMode)
        if (s.tts && ttsReady) {
            tts?.speak("Cuốc mới, ${msg.group}. ${msg.text}", TextToSpeech.QUEUE_ADD, null, id.toString())
        }
    }

    private class Msg(val group: String, val sender: String, val text: String, val time: Long)

    private fun extract(n: Notification): Msg? {
        val extras = n.extras
        val title = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)
            ?: extras.getCharSequence(Notification.EXTRA_TITLE))?.toString()?.trim().orEmpty()
        val style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n)
        val last = style?.messages?.lastOrNull()
        if (last?.text != null) {
            return Msg(
                group = title.ifEmpty { "(không tên)" },
                sender = last.person?.name?.toString().orEmpty(),
                text = last.text.toString(),
                time = last.timestamp,
            )
        }
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: return null
        if (text.isBlank()) return null
        // Tin nhóm thường có dạng "Tên người gửi: nội dung".
        val split = text.indexOf(": ")
        val (sender, body) =
            if (split in 1..40) text.substring(0, split) to text.substring(split + 2) else "" to text
        return Msg(title.ifEmpty { "(không tên)" }, sender, body, n.`when`)
    }

    private fun findReplyAction(n: Notification): Notification.Action? {
        fun Notification.Action.isReply() = remoteInputs?.any { it.allowFreeFormInput } == true
        n.actions?.firstOrNull { it.isReply() }?.let { return it }
        return Notification.WearableExtender(n).actions.firstOrNull { it.isReply() }
    }

    private fun alert(id: Long, msg: Msg, open: PendingIntent?, manual: Boolean, autoSent: Boolean) {
        val b = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle((if (autoSent) "Đã nhận • " else "Cuốc mới • ") + msg.group)
            .setContentText(msg.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(msg.text))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
        if (open != null) b.setContentIntent(open)
        if (manual) {
            val pi = PendingIntent.getBroadcast(
                this, id.toInt(),
                Intent(this, ReplyReceiver::class.java).putExtra(EXTRA_ID, id),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            b.addAction(0, "NHẬN CUỐC", pi)
        }
        try {
            getSystemService(NotificationManager::class.java).notify(id.toInt(), b.build())
        } catch (e: SecurityException) {
            Log.w(TAG, "Chưa được cấp quyền gửi thông báo", e)
        }
    }
}

/** Xử lý khi tài xế bấm "NHẬN CUỐC" trên thông báo. */
class ReplyReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        Store.init(ctx)
        val id = intent.getLongExtra(EXTRA_ID, 0)
        ctx.getSystemService(NotificationManager::class.java).cancel(id.toInt())
        val ride = ZaloListenerService.pending.remove(id)
        if (ride == null) {
            Store.setStatus(id, "Hết hạn (ứng dụng đã khởi động lại)")
            return
        }
        val ok = ZaloListenerService.sendReply(ctx, ride.action, ride.replyText)
        Store.setStatus(id, if (ok) "Đã nhận: \"${ride.replyText}\"" else "Gửi thất bại")
    }
}
