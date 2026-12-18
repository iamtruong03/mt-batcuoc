package com.labs.cuocnhanh

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import org.json.JSONArray
import org.json.JSONObject

data class Settings(
    val enabled: Boolean = false,
    val autoMode: Boolean = false,
    val replyText: String = "nhận",
    val scheduledReplyText: String = "nhận",
    val delayMs: Int = 0,
    val tts: Boolean = true,
    val accept: String = "",
    val scheduled: String = "",
    val exclude: String = "",
)

data class HistoryItem(
    val id: Long,
    val time: Long,
    val group: String,
    val sender: String,
    val text: String,
    val rule: String,
    val scheduled: Boolean,
    val status: String,
)

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Store.init(this)
    }
}

/** Lưu cài đặt, danh sách nhóm và lịch sử trên máy (SharedPreferences). */
object Store {
    private const val MAX_HISTORY = 200
    private lateinit var prefs: SharedPreferences

    val settings = MutableStateFlow(Settings())
    val groups = MutableStateFlow<Map<String, Boolean>>(emptyMap())
    val history = MutableStateFlow<List<HistoryItem>>(emptyList())

    @Synchronized
    fun init(ctx: Context) {
        if (::prefs.isInitialized) return
        prefs = ctx.applicationContext.getSharedPreferences("cuocnhanh", Context.MODE_PRIVATE)
        val d = Settings()
        settings.value = Settings(
            enabled = prefs.getBoolean("enabled", d.enabled),
            autoMode = prefs.getBoolean("autoMode", d.autoMode),
            replyText = prefs.getString("replyText", d.replyText)!!,
            scheduledReplyText = prefs.getString("scheduledReplyText", d.scheduledReplyText)!!,
            delayMs = prefs.getInt("delayMs", d.delayMs),
            tts = prefs.getBoolean("tts", d.tts),
            accept = prefs.getString("accept", d.accept)!!,
            scheduled = prefs.getString("scheduled", d.scheduled)!!,
            exclude = prefs.getString("exclude", d.exclude)!!,
        )
        groups.value = runCatching {
            val o = JSONObject(prefs.getString("groups", "{}")!!)
            o.keys().asSequence().associateWith { o.getBoolean(it) }
        }.getOrDefault(emptyMap())
        history.value = runCatching {
            val a = JSONArray(prefs.getString("history", "[]")!!)
            (0 until a.length()).map { i ->
                val o = a.getJSONObject(i)
                HistoryItem(
                    o.getLong("id"), o.getLong("time"), o.getString("group"), o.getString("sender"),
                    o.getString("text"), o.getString("rule"), o.getBoolean("scheduled"), o.getString("status"),
                )
            }
        }.getOrDefault(emptyList())
    }

    @Synchronized
    fun update(change: (Settings) -> Settings) {
        val s = change(settings.value)
        settings.value = s
        prefs.edit()
            .putBoolean("enabled", s.enabled)
            .putBoolean("autoMode", s.autoMode)
            .putString("replyText", s.replyText)
            .putString("scheduledReplyText", s.scheduledReplyText)
            .putInt("delayMs", s.delayMs)
            .putBoolean("tts", s.tts)
            .putString("accept", s.accept)
            .putString("scheduled", s.scheduled)
            .putString("exclude", s.exclude)
            .apply()
    }

    /** Ghi nhận nhóm mới (mặc định bật) và trả về nhóm có đang được bật không. */
    @Synchronized
    fun groupEnabled(name: String): Boolean {
        groups.value[name]?.let { return it }
        setGroup(name, true)
        return true
    }

    @Synchronized
    fun setGroup(name: String, enabled: Boolean) {
        groups.value = groups.value + (name to enabled)
        prefs.edit().putString("groups", JSONObject(groups.value).toString()).apply()
    }

    @Synchronized
    fun removeGroup(name: String) {
        groups.value = groups.value - name
        prefs.edit().putString("groups", JSONObject(groups.value).toString()).apply()
    }

    @Synchronized
    fun addHistory(item: HistoryItem) {
        history.value = (listOf(item) + history.value).take(MAX_HISTORY)
        saveHistory()
    }

    @Synchronized
    fun setStatus(id: Long, status: String) {
        history.value = history.value.map { if (it.id == id) it.copy(status = status) else it }
        saveHistory()
    }

    @Synchronized
    fun clearHistory() {
        history.value = emptyList()
        saveHistory()
    }

    private fun saveHistory() {
        val a = JSONArray()
        history.value.forEach {
            a.put(
                JSONObject()
                    .put("id", it.id).put("time", it.time).put("group", it.group).put("sender", it.sender)
                    .put("text", it.text).put("rule", it.rule).put("scheduled", it.scheduled).put("status", it.status)
            )
        }
        prefs.edit().putString("history", a.toString()).apply()
    }
}
