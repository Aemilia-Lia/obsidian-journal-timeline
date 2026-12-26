package com.journalchime.app

import android.Manifest
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.AutoStories
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.BroadcastRule
import com.journalchime.app.ui.MainViewModel
import com.journalchime.app.ui.screens.HomeScreen
import com.journalchime.app.ui.screens.JournalHomeScreen
import com.journalchime.app.ui.screens.LogsScreen
import com.journalchime.app.ui.screens.RuleEditorSheet
import com.journalchime.app.ui.screens.SettingsScreen
import com.journalchime.app.ui.theme.VoiceChimeTheme
import com.journalchime.app.util.PermissionHelper

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            VoiceChimeTheme {
                JournalChimeRoot()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun JournalChimeRoot(viewModel: MainViewModel = viewModel()) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    val rules by viewModel.rules.collectAsState()
    val settings by viewModel.settings.collectAsState()
    val logs by viewModel.logs.collectAsState()
    val journalDashboard by viewModel.journalDashboard.collectAsState()
    val activePlaybackTitle by viewModel.activePlaybackTitle.collectAsState()
    val voices by viewModel.ttsVoices.collectAsState()
    val ttsStatusMessage by viewModel.ttsStatusMessage.collectAsState()

    var currentTab by rememberSaveable { mutableIntStateOf(0) }
    var editorVisible by remember { mutableStateOf(false) }
    var editingRule by remember { mutableStateOf<BroadcastRule?>(null) }

    var hasNotifPerm by remember { mutableStateOf(PermissionHelper.hasNotificationPermission(context)) }
    var hasExactAlarmPerm by remember { mutableStateOf(PermissionHelper.hasExactAlarmPermission(context)) }
    var hasStoragePerm by remember { mutableStateOf(PermissionHelper.hasStoragePermission(context)) }
    var isIgnoringBattery by remember { mutableStateOf(PermissionHelper.isIgnoringBatteryOptimizations(context)) }

    fun refreshPermissionFlags() {
        hasNotifPerm = PermissionHelper.hasNotificationPermission(context)
        hasExactAlarmPerm = PermissionHelper.hasExactAlarmPermission(context)
        hasStoragePerm = PermissionHelper.hasStoragePermission(context)
        isIgnoringBattery = PermissionHelper.isIgnoringBatteryOptimizations(context)
    }

    val notifPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasNotifPerm = granted
        if (!granted) {
            Toast.makeText(context, "未授予通知权限，将无法展示提醒横幅和停止按钮", Toast.LENGTH_LONG).show()
        }
    }

    fun requestNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !PermissionHelper.hasNotificationPermission(context)) {
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                refreshPermissionFlags()
                viewModel.refreshAlarms()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = when (currentTab) {
                            0 -> "日记提醒"
                            1 -> "定时播报"
                            2 -> "执行记录"
                            else -> "设置"
                        },
                        fontWeight = FontWeight.SemiBold
                    )
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        },
        floatingActionButton = {
            if (currentTab == 1) {
                FloatingActionButton(
                    onClick = {
                        editingRule = null
                        editorVisible = true
                    },
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary
                ) {
                    Icon(Icons.Outlined.Add, contentDescription = "新增定时播报")
                }
            }
        },
        bottomBar = {
            NavigationBar(
                containerColor = MaterialTheme.colorScheme.surfaceContainerLowest
            ) {
                NavigationBarItem(
                    selected = currentTab == 0,
                    onClick = { currentTab = 0 },
                    icon = { Icon(Icons.Outlined.AutoStories, contentDescription = null) },
                    label = { Text("日记") }
                )
                NavigationBarItem(
                    selected = currentTab == 1,
                    onClick = { currentTab = 1 },
                    icon = { Icon(Icons.Outlined.Alarm, contentDescription = null) },
                    label = { Text("定时") }
                )
                NavigationBarItem(
                    selected = currentTab == 2,
                    onClick = { currentTab = 2 },
                    icon = { Icon(Icons.Outlined.History, contentDescription = null) },
                    label = { Text("记录") }
                )
                NavigationBarItem(
                    selected = currentTab == 3,
                    onClick = { currentTab = 3 },
                    icon = { Icon(Icons.Outlined.Settings, contentDescription = null) },
                    label = { Text("设置") }
                )
            }
        }
    ) { innerPadding ->
        val contentModifier = Modifier.padding(innerPadding)
        when (currentTab) {
            0 -> JournalHomeScreen(
                dashboard = journalDashboard,
                settings = settings,
                activePlaybackTitle = activePlaybackTitle,
                hasNotificationPerm = hasNotifPerm,
                hasExactAlarmPerm = hasExactAlarmPerm,
                hasStoragePerm = hasStoragePerm,
                isIgnoringBattery = isIgnoringBattery,
                onToggleTodoEnabled = { enabled ->
                    viewModel.updateJournalConfig { it.copy(todoEnabled = enabled) }
                    if (enabled) requestNotifPermissionIfNeeded()
                },
                onToggleHourlyEnabled = { enabled ->
                    viewModel.updateJournalConfig { it.copy(hourlyEnabled = enabled) }
                    if (enabled) requestNotifPermissionIfNeeded()
                },
                onSyncNow = {
                    viewModel.syncJournalAsync("manual-button", applyPolicy = true)
                    Toast.makeText(context, "正在重新扫描今日日记", Toast.LENGTH_SHORT).show()
                },
                onOpenObsidianToday = {
                    val ok = PermissionHelper.openObsidianToday(context, viewModel.resolveObsidianVaultName())
                    if (!ok) {
                        Toast.makeText(context, "未检测到已安装的 Obsidian 应用", Toast.LENGTH_SHORT).show()
                    }
                },
                onPreviewTodo = { item ->
                    requestNotifPermissionIfNeeded()
                    viewModel.previewTodoItem(item)
                },
                onPreviewHourly = {
                    requestNotifPermissionIfNeeded()
                    viewModel.previewHourlyReminder()
                },
                onStopPlayback = { viewModel.stopPlayback() },
                onGoSettings = { currentTab = 3 },
                modifier = contentModifier
            )

            1 -> HomeScreen(
                rules = rules,
                settings = settings,
                activePlaybackTitle = activePlaybackTitle,
                hasNotificationPerm = hasNotifPerm,
                hasExactAlarmPerm = hasExactAlarmPerm,
                isIgnoringBattery = isIgnoringBattery,
                onToggleGlobal = { viewModel.setGlobalEnabled(it) },
                onToggleRule = { rule, enabled ->
                    viewModel.toggleRuleEnabled(rule.id, enabled)
                    if (enabled) requestNotifPermissionIfNeeded()
                },
                onEditRule = { rule ->
                    editingRule = rule
                    editorVisible = true
                },
                onDeleteRule = { rule ->
                    viewModel.deleteRule(rule.id)
                    val fallback = if (rule.audioMode == AudioMode.NOTIFICATION_ONLY) "定时提醒" else "定时播报"
                    Toast.makeText(context, "已删除「${rule.title.ifBlank { fallback }}」", Toast.LENGTH_SHORT).show()
                },
                onPreviewRule = { viewModel.previewRule(it) },
                onStopPlayback = { viewModel.stopPlayback() },
                onAddTemplate = { title, hour, minute, days, text ->
                    viewModel.addQuickTemplate(title, hour, minute, days, text)
                    requestNotifPermissionIfNeeded()
                    Toast.makeText(context, "已添加「$title」", Toast.LENGTH_SHORT).show()
                },
                onFixPermissions = { currentTab = 3 },
                modifier = contentModifier
            )

            2 -> LogsScreen(
                logs = logs,
                onClearLogs = { viewModel.clearLogs() },
                modifier = contentModifier
            )

            else -> SettingsScreen(
                settings = settings,
                hasNotificationPerm = hasNotifPerm,
                hasExactAlarmPerm = hasExactAlarmPerm,
                hasStoragePerm = hasStoragePerm,
                isIgnoringBattery = isIgnoringBattery,
                onUpdateSettings = { viewModel.updateSettings(it) },
                onUpdateJournalConfig = { viewModel.updateJournalConfig(it) },
                onImportAudio = { uri -> viewModel.importAudio(uri) },
                onPreviewChime = { viewModel.previewChime(it) },
                onRequestNotificationPerm = { requestNotifPermissionIfNeeded() },
                onRefreshVoices = {
                    viewModel.loadAvailableVoices()
                    Toast.makeText(context, "正在重新扫描系统语音音色", Toast.LENGTH_SHORT).show()
                },
                voices = voices,
                ttsStatusMessage = ttsStatusMessage,
                activePlaybackTitle = activePlaybackTitle,
                onPreviewTts = { voiceName, rate, pitch -> viewModel.previewDefaultTts(voiceName, rate, pitch) },
                onStopPlayback = { viewModel.stopPlayback() },
                modifier = contentModifier
            )
        }
    }

    if (editorVisible) {
        RuleEditorSheet(
            initialRule = editingRule,
            settings = settings,
            voices = voices,
            ttsStatusMessage = ttsStatusMessage,
            onDismiss = { editorVisible = false },
            onSave = { rule ->
                viewModel.saveRule(rule)
                editorVisible = false
                requestNotifPermissionIfNeeded()
                val label = if (rule.audioMode == AudioMode.NOTIFICATION_ONLY) "定时提醒" else "播报计划"
                Toast.makeText(
                    context,
                    if (editingRule == null) "已创建$label" else "已更新$label",
                    Toast.LENGTH_SHORT
                ).show()
            },
            onDelete = if (editingRule != null) { rule ->
                viewModel.deleteRule(rule.id)
                editorVisible = false
                Toast.makeText(context, "已删除", Toast.LENGTH_SHORT).show()
            } else null,
            onPreview = { draft -> viewModel.previewRule(draft) },
            onImportAudio = { uri -> viewModel.importAudio(uri) },
            onCleanupTempAudio = { viewModel.cleanupUnusedAudio(it) },
            onPreviewTts = { voiceName, rate, pitch -> viewModel.previewDefaultTts(voiceName, rate, pitch) }
        )
    }
}
