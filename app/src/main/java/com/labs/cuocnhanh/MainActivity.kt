package com.labs.cuocnhanh

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings as SysSettings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val Green = Color(0xFF0B6E4F)
private val Red = Color(0xFFB3261E)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Store.init(this)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Green)) { AppScreen() }
        }
    }
}

@Composable
private fun AppScreen() {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val tabs = listOf("Trang chủ", "Từ khóa", "Nhóm", "Lịch sử")
    Scaffold(
        bottomBar = {
            NavigationBar {
                tabs.forEachIndexed { i, name ->
                    NavigationBarItem(
                        selected = tab == i,
                        onClick = { tab = i },
                        icon = {},
                        label = { Text(name, fontWeight = if (tab == i) FontWeight.Bold else FontWeight.Normal) },
                    )
                }
            }
        }
    ) { pad ->
        when (tab) {
            0 -> HomeTab(pad)
            1 -> KeywordTab(pad)
            2 -> GroupTab(pad)
            else -> HistoryTab(pad)
        }
    }
}

private fun listenerGranted(ctx: Context) =
    NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)

private fun postGranted(ctx: Context) =
    Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

@Composable
private fun SwitchRow(title: String, sub: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            if (sub.isNotEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall)
        }
        Switch(checked, onChange)
    }
}

@Composable
private fun HomeTab(pad: PaddingValues) {
    val ctx = LocalContext.current
    val s by Store.settings.collectAsState()
    var listenerOk by remember { mutableStateOf(listenerGranted(ctx)) }
    var postOk by remember { mutableStateOf(postGranted(ctx)) }

    // Kiểm tra lại quyền mỗi khi quay về từ màn hình Cài đặt.
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e ->
            if (e == Lifecycle.Event.ON_RESUME) {
                listenerOk = listenerGranted(ctx)
                postOk = postGranted(ctx)
            }
        }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    val askPost = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { postOk = it }

    Column(
        Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Cuốc Nhanh", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)

        if (!listenerOk) PermissionCard(
            "Cần quyền đọc thông báo",
            "Ứng dụng đọc thông báo của Zalo để bắt cuốc. Hãy bật \"Cuốc Nhanh\" trong danh sách.",
            "Mở cài đặt",
        ) { ctx.startActivity(Intent(SysSettings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }

        if (!postOk) PermissionCard(
            "Cần quyền gửi thông báo",
            "Để hiện cuốc mới kèm nút NHẬN CUỐC.",
            "Cấp quyền",
        ) { if (Build.VERSION.SDK_INT >= 33) askPost.launch(Manifest.permission.POST_NOTIFICATIONS) }

        SwitchRow(
            "Bật bắt cuốc",
            if (s.enabled && listenerOk) "Đang quét thông báo Zalo" else "Đang tắt",
            s.enabled,
        ) { v -> Store.update { it.copy(enabled = v) } }
        HorizontalDivider()
        SwitchRow(
            "Tự động nhận",
            if (s.autoMode) "Tin khớp từ khóa sẽ được trả lời ngay, không cần bấm"
            else "Hiện thông báo, bấm NHẬN CUỐC để trả lời (1 chạm)",
            s.autoMode,
        ) { v -> Store.update { it.copy(autoMode = v) } }
        SwitchRow("Đọc cuốc bằng giọng nói", "", s.tts) { v -> Store.update { it.copy(tts = v) } }
        HorizontalDivider()

        OutlinedTextField(
            s.replyText, { v -> Store.update { it.copy(replyText = v) } },
            label = { Text("Nội dung trả lời khi nhận cuốc") },
            singleLine = true, modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            s.scheduledReplyText, { v -> Store.update { it.copy(scheduledReplyText = v) } },
            label = { Text("Nội dung trả lời cho kèo hẹn giờ") },
            singleLine = true, modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            if (s.delayMs == 0) "" else s.delayMs.toString(),
            { v -> Store.update { it.copy(delayMs = v.filter(Char::isDigit).take(5).toIntOrNull() ?: 0) } },
            label = { Text("Độ trễ khi tự động nhận (mili giây)") },
            placeholder = { Text("0") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true, modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun PermissionCard(title: String, body: String, button: String, onClick: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF4E5)), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(body, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(8.dp))
            Button(onClick) { Text(button) }
        }
    }
}

@Composable
private fun KeywordTab(pad: PaddingValues) {
    val s by Store.settings.collectAsState()
    var sample by rememberSaveable { mutableStateOf("") }

    Column(
        Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Từ khóa", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(
            "Mỗi dòng là một luật. Dùng dấu + để bắt buộc nhiều cụm cùng có mặt, ví dụ: san bay + 7 cho. " +
                "Gõ không dấu sẽ khớp cả tin có dấu.",
            style = MaterialTheme.typography.bodySmall,
        )
        OutlinedTextField(
            s.accept, { v -> Store.update { it.copy(accept = v) } },
            label = { Text("Từ khóa nhận") }, minLines = 3, modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            s.scheduled, { v -> Store.update { it.copy(scheduled = v) } },
            label = { Text("Từ khóa nhận (kèo hẹn giờ)") }, minLines = 2, modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            s.exclude, { v -> Store.update { it.copy(exclude = v) } },
            label = { Text("Loại trừ các từ khóa") }, minLines = 2, modifier = Modifier.fillMaxWidth(),
        )
        HorizontalDivider()
        Text("Kiểm thử từ khóa", style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(
            sample, { sample = it },
            label = { Text("Tin nhắn mẫu") }, minLines = 2, modifier = Modifier.fillMaxWidth(),
        )
        if (sample.isNotBlank()) {
            val r = KeywordEngine.evaluate(sample, s.accept, s.scheduled, s.exclude)
            val (label, color) = when (r.kind) {
                KeywordEngine.Kind.ACCEPT -> "NHẬN — khớp luật: ${r.rule}" to Green
                KeywordEngine.Kind.SCHEDULED -> "NHẬN (kèo hẹn giờ) — khớp luật: ${r.rule}" to Green
                KeywordEngine.Kind.EXCLUDED -> "BỎ QUA — dính từ loại trừ: ${r.rule}" to Red
                KeywordEngine.Kind.NONE -> "BỎ QUA — không khớp từ khóa nào" to Color.Gray
            }
            Text(label, color = color, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun GroupTab(pad: PaddingValues) {
    val groups by Store.groups.collectAsState()
    Column(Modifier.padding(pad).fillMaxSize().padding(16.dp)) {
        Text("Nhóm", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(
            "Nhóm/cuộc trò chuyện tự xuất hiện ở đây khi có thông báo Zalo đầu tiên. Tắt nhóm nào không muốn bắt cuốc.",
            style = MaterialTheme.typography.bodySmall,
        )
        Spacer(Modifier.height(8.dp))
        if (groups.isEmpty()) Text("Chưa có nhóm nào.", color = Color.Gray)
        LazyColumn {
            items(groups.keys.sorted(), key = { it }) { name ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(name, Modifier.weight(1f))
                    TextButton({ Store.removeGroup(name) }) { Text("Xóa") }
                    Switch(groups[name] == true, { Store.setGroup(name, it) })
                }
            }
        }
    }
}

@Composable
private fun HistoryTab(pad: PaddingValues) {
    val history by Store.history.collectAsState()
    val fmt = remember { SimpleDateFormat("HH:mm:ss dd/MM", Locale.getDefault()) }
    Column(Modifier.padding(pad).fillMaxSize().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Lịch sử", Modifier.weight(1f),
                style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold,
            )
            if (history.isNotEmpty()) TextButton({ Store.clearHistory() }) { Text("Xóa hết") }
        }
        if (history.isEmpty()) Text("Chưa bắt được cuốc nào.", color = Color.Gray)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(history, key = { it.id }) { h ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text(
                            "${fmt.format(Date(h.time))} • ${h.group}" + if (h.scheduled) " • hẹn giờ" else "",
                            style = MaterialTheme.typography.labelMedium,
                        )
                        Text(if (h.sender.isEmpty()) h.text else "${h.sender}: ${h.text}")
                        Text("Luật: ${h.rule}", style = MaterialTheme.typography.bodySmall, color = Color.Gray)
                        Text(h.status, style = MaterialTheme.typography.bodySmall, color = Green)
                    }
                }
            }
        }
    }
}
