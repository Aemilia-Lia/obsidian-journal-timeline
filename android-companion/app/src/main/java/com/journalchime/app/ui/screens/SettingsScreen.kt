package com.journalchime.app.ui.screens

import android.app.Activity
import android.content.Intent
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.RecordVoiceOver
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimeInput
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.journalchime.app.BuildConfig
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AppSettings
import com.journalchime.app.model.ChimeStyle
import com.journalchime.app.model.JournalConfig
import com.journalchime.app.model.ReminderDeliveryMode
import com.journalchime.app.ui.TtsVoiceOption
import com.journalchime.app.util.PermissionHelper
import kotlinx.coroutines.delay
import java.util.Locale
import kotlin.math.roundToInt

private const val TEXT_DRAFT_DEBOUNCE_MS = 450L

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen(
    settings: AppSettings,
    hasNotificationPerm: Boolean,
    hasExactAlarmPerm: Boolean,
    hasStoragePerm: Boolean,
    isIgnoringBattery: Boolean,
    onUpdateSettings: ((AppSettings) -> AppSettings) -> Unit,
    onUpdateJournalConfig: ((JournalConfig) -> JournalConfig) -> Unit,
    onImportAudio: (Uri) -> Result<Pair<String, String>>,
    onPreviewChime: (ChimeStyle) -> Unit,
    onRequestNotificationPerm: () -> Unit,
    onRefreshVoices: () -> Unit,
    voices: List<TtsVoiceOption> = emptyList(),
    ttsStatusMessage: String? = null,
    activePlaybackTitle: String? = null,
    onPreviewTts: (voiceName: String?, rate: Float?, pitch: Float?) -> Unit = { _, _, _ -> },
    onStopPlayback: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val journal = settings.journal

    val latestJournal by rememberUpdatedState(journal)
    val latestOnUpdateJournalConfig by rememberUpdatedState(onUpdateJournalConfig)

    var editingQuietKind by remember { mutableStateOf<String?>(null) }
    var audioTargetSlot by remember { mutableStateOf("todo") }
    var voiceDropdownExpanded by remember { mutableStateOf(false) }

    // Vault path (committed explicitly via folder picker or save button)
    var vaultPathInput by remember(journal.vaultPath) { mutableStateOf(journal.vaultPath) }

    // Debounced text drafts synced safely with external config updates
    var diaryFolderInput by remember { mutableStateOf(journal.diaryFolderOverride) }
    var lastCommittedDiaryFolder by remember { mutableStateOf(journal.diaryFolderOverride) }
    var diaryFolderWasFocused by remember { mutableStateOf(false) }

    var vaultNameInput by remember { mutableStateOf(journal.obsidianVaultName) }
    var lastCommittedVaultName by remember { mutableStateOf(journal.obsidianVaultName) }
    var vaultNameWasFocused by remember { mutableStateOf(false) }

    var hourlyTemplateInput by remember { mutableStateOf(journal.hourlySpeechTemplate) }
    var lastCommittedHourlyTemplate by remember { mutableStateOf(journal.hourlySpeechTemplate) }
    var hourlyTemplateWasFocused by remember { mutableStateOf(false) }

    val latestDiaryFolderInput by rememberUpdatedState(diaryFolderInput)
    val latestVaultNameInput by rememberUpdatedState(vaultNameInput)
    val latestHourlyTemplateInput by rememberUpdatedState(hourlyTemplateInput)

    fun commitDiaryFolder(raw: String) {
        val trimmed = raw.trim()
        if (trimmed != latestJournal.diaryFolderOverride) {
            lastCommittedDiaryFolder = trimmed
            latestOnUpdateJournalConfig { it.copy(diaryFolderOverride = trimmed) }
        }
    }

    fun commitVaultName(raw: String) {
        val trimmed = raw.trim()
        if (trimmed != latestJournal.obsidianVaultName) {
            lastCommittedVaultName = trimmed
            latestOnUpdateJournalConfig { it.copy(obsidianVaultName = trimmed) }
        }
    }

    fun commitHourlyTemplate(raw: String) {
        if (raw != latestJournal.hourlySpeechTemplate) {
            lastCommittedHourlyTemplate = raw
            latestOnUpdateJournalConfig { it.copy(hourlySpeechTemplate = raw) }
        }
    }

    LaunchedEffect(journal.diaryFolderOverride) {
        if (journal.diaryFolderOverride != lastCommittedDiaryFolder) {
            diaryFolderInput = journal.diaryFolderOverride
            lastCommittedDiaryFolder = journal.diaryFolderOverride
        }
    }

    LaunchedEffect(journal.obsidianVaultName) {
        if (journal.obsidianVaultName != lastCommittedVaultName) {
            vaultNameInput = journal.obsidianVaultName
            lastCommittedVaultName = journal.obsidianVaultName
        }
    }

    LaunchedEffect(journal.hourlySpeechTemplate) {
        if (journal.hourlySpeechTemplate != lastCommittedHourlyTemplate) {
            hourlyTemplateInput = journal.hourlySpeechTemplate
            lastCommittedHourlyTemplate = journal.hourlySpeechTemplate
        }
    }

    LaunchedEffect(diaryFolderInput) {
        delay(TEXT_DRAFT_DEBOUNCE_MS)
        commitDiaryFolder(diaryFolderInput)
    }

    LaunchedEffect(vaultNameInput) {
        delay(TEXT_DRAFT_DEBOUNCE_MS)
        commitVaultName(vaultNameInput)
    }

    LaunchedEffect(hourlyTemplateInput) {
        delay(TEXT_DRAFT_DEBOUNCE_MS)
        commitHourlyTemplate(hourlyTemplateInput)
    }

    DisposableEffect(Unit) {
        onDispose {
            commitDiaryFolder(latestDiaryFolderInput)
            commitVaultName(latestVaultNameInput)
            commitHourlyTemplate(latestHourlyTemplateInput)
        }
    }

    // Local slider draft states: update smoothly while dragging, commit on onValueChangeFinished
    var todoVolumeDraft by remember(journal.todoVolumePercent) {
        mutableFloatStateOf(journal.todoVolumePercent.toFloat())
    }
    var hourlyThresholdDraft by remember(journal.hourlyThresholdMinutes) {
        mutableFloatStateOf(journal.hourlyThresholdMinutes.toFloat())
    }
    var hourlyVolumeDraft by remember(journal.hourlyVolumePercent) {
        mutableFloatStateOf(journal.hourlyVolumePercent.toFloat())
    }
    var defaultTtsRateDraft by remember(settings.defaultTtsRate) {
        mutableFloatStateOf(settings.defaultTtsRate)
    }
    var defaultTtsPitchDraft by remember(settings.defaultTtsPitch) {
        mutableFloatStateOf(settings.defaultTtsPitch)
    }

    val folderPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        if (treeUri != null) {
            val resolved = PermissionHelper.resolveTreeUriToFilePath(treeUri)
            if (resolved != null) {
                vaultPathInput = resolved
                onUpdateJournalConfig { it.copy(vaultPath = resolved) }
                Toast.makeText(context, "已选择目录：$resolved", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(context, "未能解析该目录的本地路径，请手动输入", Toast.LENGTH_LONG).show()
            }
        }
    }

    val audioPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            onImportAudio(uri).onSuccess { (fileName, displayName) ->
                if (audioTargetSlot == "todo") {
                    onUpdateJournalConfig {
                        it.copy(
                            todoAudioFileName = fileName,
                            todoAudioUriString = null,
                            todoAudioDisplayName = displayName
                        )
                    }
                } else {
                    onUpdateJournalConfig {
                        it.copy(
                            hourlyAudioFileName = fileName,
                            hourlyAudioUriString = null,
                            hourlyAudioDisplayName = displayName
                        )
                    }
                }
                Toast.makeText(context, "已导入：$displayName", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                Toast.makeText(context, "导入失败：${err.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    val ringtonePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            @Suppress("DEPRECATION")
            val pickedUri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI, Uri::class.java)
            } else {
                data?.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI)
            }
            if (pickedUri != null) {
                val title = runCatching {
                    RingtoneManager.getRingtone(context, pickedUri)?.getTitle(context)
                }.getOrNull().orEmpty().ifBlank { "系统铃声" }
                if (audioTargetSlot == "todo") {
                    onUpdateJournalConfig {
                        it.copy(
                            todoAudioFileName = null,
                            todoAudioUriString = pickedUri.toString(),
                            todoAudioDisplayName = "铃声：$title"
                        )
                    }
                } else {
                    onUpdateJournalConfig {
                        it.copy(
                            hourlyAudioFileName = null,
                            hourlyAudioUriString = pickedUri.toString(),
                            hourlyAudioDisplayName = "铃声：$title"
                        )
                    }
                }
                Toast.makeText(context, "已选择铃声：$title", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun launchRingtonePicker(slot: String, existingUriStr: String?) {
        audioTargetSlot = slot
        val currentUri = existingUriStr?.let { runCatching { Uri.parse(it) }.getOrNull() }
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val intent = Intent(RingtoneManager.ACTION_RINGTONE_PICKER).apply {
            putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALL)
            putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "选择提示铃声")
            putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
            putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true)
            putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, currentUri)
        }
        ringtonePickerLauncher.launch(intent)
    }

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 40.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // 1. Permissions card
        item(key = "permissions") {
            SectionCard(title = "权限与后台准点自检") {
                PermissionRow(
                    title = "所有文件访问权限",
                    subtitle = "用于离线读取本地 Obsidian 日记与监听文件变动",
                    granted = hasStoragePerm,
                    onClick = { PermissionHelper.openStorageSettings(context) }
                )
                PermissionRow(
                    title = "通知权限",
                    subtitle = "用于发送待办/写日记提醒横幅和语音停止按钮",
                    granted = hasNotificationPerm,
                    onClick = {
                        if (!hasNotificationPerm) onRequestNotificationPerm()
                        else PermissionHelper.openNotificationSettings(context)
                    }
                )
                PermissionRow(
                    title = "精确闹钟权限",
                    subtitle = "确保锁屏和深度休眠模式下按分钟准点唤醒",
                    granted = hasExactAlarmPerm,
                    onClick = { PermissionHelper.openExactAlarmSettings(context) }
                )
                PermissionRow(
                    title = "忽略电池优化（后台省电白名单）",
                    subtitle = "降低系统杀后台或推迟提醒的概率",
                    granted = isIgnoringBattery,
                    onClick = { PermissionHelper.openBatteryOptimizationSettings(context) }
                )
                Text(
                    text = "无需任何无障碍权限。ColorOS / HyperOS / MIUI / HarmonyOS 建议同时在系统设置中开启“允许自启动”。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }
        }

        // 2. Obsidian vault & watcher card
        item(key = "vault") {
            SectionCard(title = "Obsidian 日记库与实时监听") {
                OutlinedTextField(
                    value = vaultPathInput,
                    onValueChange = { vaultPathInput = it },
                    label = { Text("日记库本地路径", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    placeholder = { Text("/storage/emulated/0/ObsidianVault") },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = { folderPickerLauncher.launch(null) },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Outlined.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("选择文件夹")
                    }
                    OutlinedButton(
                        onClick = {
                            val trimmed = vaultPathInput.trim()
                            onUpdateJournalConfig { it.copy(vaultPath = trimmed) }
                            Toast.makeText(context, "已保存日记库路径", Toast.LENGTH_SHORT).show()
                        },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("保存路径")
                    }
                }

                OutlinedTextField(
                    value = diaryFolderInput,
                    onValueChange = { diaryFolderInput = it },
                    label = { Text("日记子文件夹", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    placeholder = { Text("默认：日记") },
                    supportingText = { Text("留空自动读取 Obsidian 插件配置") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(
                        onDone = {
                            commitDiaryFolder(diaryFolderInput)
                            focusManager.clearFocus()
                        }
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { focusState ->
                            if (focusState.isFocused) {
                                diaryFolderWasFocused = true
                            } else if (diaryFolderWasFocused) {
                                diaryFolderWasFocused = false
                                commitDiaryFolder(diaryFolderInput)
                            }
                        }
                )

                OutlinedTextField(
                    value = vaultNameInput,
                    onValueChange = { vaultNameInput = it },
                    label = { Text("Obsidian 库名", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    placeholder = { Text("例如：Obsidian Journal") },
                    supportingText = { Text("点击通知跳转用，留空自动从路径推断") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(
                        onDone = {
                            commitVaultName(vaultNameInput)
                            focusManager.clearFocus()
                        }
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { focusState ->
                            if (focusState.isFocused) {
                                vaultNameWasFocused = true
                            } else if (vaultNameWasFocused) {
                                vaultNameWasFocused = false
                                commitVaultName(vaultNameInput)
                            }
                        }
                )

                SettingsSwitchRow(
                    title = "实时监听日记变动（推荐）",
                    subtitle = "监听文件写入与息屏瞬间（2 秒防抖自动重排闹钟，附静默可折叠通知）；关闭则仅靠精确闹钟与 15 分钟兜底",
                    checked = journal.realtimeWatcherEnabled,
                    onCheckedChange = { enabled ->
                        onUpdateJournalConfig { it.copy(realtimeWatcherEnabled = enabled) }
                    }
                )
            }
        }

        // 3. Todo reminder settings card
        item(key = "journal_todo") {
            SectionCard(title = "日记待办提醒设置（(T / (T=mm）") {
                SettingsSwitchRow(
                    title = "开启日记待办提醒",
                    subtitle = "自动解析今日/昨日日记中的带提醒待办并挂系统闹钟",
                    checked = journal.todoEnabled,
                    onCheckedChange = { enabled ->
                        onUpdateJournalConfig { it.copy(todoEnabled = enabled) }
                    }
                )

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("提醒方式", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        ReminderDeliveryMode.entries.forEach { mode ->
                            FilterChip(
                                selected = journal.todoDeliveryMode == mode,
                                onClick = { onUpdateJournalConfig { it.copy(todoDeliveryMode = mode) } },
                                label = { Text(mode.label) }
                            )
                        }
                    }
                    Text(
                        text = journal.todoDeliveryMode.desc,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                if (journal.todoDeliveryMode == ReminderDeliveryMode.TTS_AND_NOTIFICATION) {
                    SettingsSwitchRow(
                        title = "待办语音隐私模式",
                        subtitle = "开启后语音播报不读出待办名称，只播报“待办还有 t 分钟”或“待办时间到了”；手机通知横幅仍保留待办名称",
                        checked = journal.todoPrivacyMode,
                        onCheckedChange = { v -> onUpdateJournalConfig { it.copy(todoPrivacyMode = v) } }
                    )
                }

                if (journal.todoDeliveryMode == ReminderDeliveryMode.AUDIO_AND_NOTIFICATION) {
                    JournalAudioSelectorRow(
                        displayName = journal.todoAudioDisplayName,
                        onImportAudio = {
                            audioTargetSlot = "todo"
                            audioPickerLauncher.launch(arrayOf("audio/*"))
                        },
                        onPickRingtone = { launchRingtonePicker("todo", journal.todoAudioUriString) },
                        onClear = {
                            onUpdateJournalConfig {
                                it.copy(todoAudioFileName = null, todoAudioUriString = null, todoAudioDisplayName = null)
                            }
                        }
                    )
                }

                if (journal.todoDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY) {
                    SettingsSliderItem(
                        label = "播报/提示音量",
                        valueText = "${todoVolumeDraft.roundToInt().coerceIn(10, 100)}%",
                        value = todoVolumeDraft,
                        valueRange = 10f..100f,
                        onValueChange = { todoVolumeDraft = it },
                        onValueChangeFinished = {
                            val committed = todoVolumeDraft.roundToInt().coerceIn(10, 100)
                            if (committed != journal.todoVolumePercent) {
                                onUpdateJournalConfig { it.copy(todoVolumePercent = committed) }
                            }
                        }
                    )
                    SettingsSwitchRow(
                        title = "使用闹钟声道（穿透媒体静音）",
                        subtitle = "媒体静音时仍可清晰播报待办",
                        checked = journal.todoUseAlarmStream,
                        onCheckedChange = { v -> onUpdateJournalConfig { it.copy(todoUseAlarmStream = v) } }
                    )
                    SettingsSwitchRow(
                        title = "静音/震动时转为仅通知",
                        subtitle = "开启后手机静音或震动时不发声，仅弹横幅通知",
                        checked = journal.todoRespectSilentMode,
                        onCheckedChange = { v -> onUpdateJournalConfig { it.copy(todoRespectSilentMode = v) } }
                    )
                }

                SettingsSwitchRow(
                    title = "穿透全局免打扰时段（推荐）",
                    subtitle = "带 (T 标记的待办在夜间免打扰时段内仍照常提醒",
                    checked = journal.todoIgnoreQuietHours,
                    onCheckedChange = { v -> onUpdateJournalConfig { it.copy(todoIgnoreQuietHours = v) } }
                )

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("迟到补发宽限", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "${journal.todoCatchupGraceMinutes} 分钟",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        listOf(2, 5, 10).forEach { mins ->
                            FilterChip(
                                selected = journal.todoCatchupGraceMinutes == mins,
                                onClick = { onUpdateJournalConfig { it.copy(todoCatchupGraceMinutes = mins) } },
                                label = { Text("${mins}分") }
                            )
                        }
                    }
                }
            }
        }

        // 4. Hourly diary-writing reminder settings card
        item(key = "journal_hourly") {
            SectionCard(title = "写日记超期提醒设置") {
                SettingsSwitchRow(
                    title = "开启写日记超期提醒",
                    subtitle = "超过设定时长未更新今日日记时提醒记录时间轴",
                    checked = journal.hourlyEnabled,
                    onCheckedChange = { enabled ->
                        onUpdateJournalConfig { it.copy(hourlyEnabled = enabled) }
                    }
                )

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val snappedThreshold = ((hourlyThresholdDraft / 5f).roundToInt() * 5).coerceIn(15, 180)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("超期提醒阈值", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "$snappedThreshold 分钟",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        listOf(30, 45, 60, 90, 120).forEach { mins ->
                            FilterChip(
                                selected = journal.hourlyThresholdMinutes == mins,
                                onClick = {
                                    hourlyThresholdDraft = mins.toFloat()
                                    onUpdateJournalConfig { it.copy(hourlyThresholdMinutes = mins) }
                                },
                                label = { Text("${mins}分") }
                            )
                        }
                    }
                    Slider(
                        value = hourlyThresholdDraft,
                        onValueChange = { hourlyThresholdDraft = it },
                        onValueChangeFinished = {
                            val committed = ((hourlyThresholdDraft / 5f).roundToInt() * 5).coerceIn(15, 180)
                            hourlyThresholdDraft = committed.toFloat()
                            if (committed != journal.hourlyThresholdMinutes) {
                                onUpdateJournalConfig { it.copy(hourlyThresholdMinutes = committed) }
                            }
                        },
                        valueRange = 15f..180f,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 4.dp, vertical = 2.dp)
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("未更新重复提醒间隔", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "${journal.hourlyRepeatMinutes} 分钟",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        listOf(10, 15, 30, 60).forEach { mins ->
                            FilterChip(
                                selected = journal.hourlyRepeatMinutes == mins,
                                onClick = { onUpdateJournalConfig { it.copy(hourlyRepeatMinutes = mins) } },
                                label = { Text("${mins}分") }
                            )
                        }
                    }
                }

                SettingsSwitchRow(
                    title = "写日记夜间免打扰",
                    subtitle = "夜间时段暂停写日记提醒，结束时自动恢复检查",
                    checked = journal.hourlyQuietEnabled,
                    onCheckedChange = { v -> onUpdateJournalConfig { it.copy(hourlyQuietEnabled = v) } }
                )

                if (journal.hourlyQuietEnabled) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        OutlinedButton(
                            onClick = { editingQuietKind = "hourly_start" },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("开始 ${ScheduleCalculator.formatTime(journal.hourlyQuietStartHour, journal.hourlyQuietStartMinute)}")
                        }
                        OutlinedButton(
                            onClick = { editingQuietKind = "hourly_end" },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("结束 ${ScheduleCalculator.formatTime(journal.hourlyQuietEndHour, journal.hourlyQuietEndMinute)}")
                        }
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("提醒方式", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        ReminderDeliveryMode.entries.forEach { mode ->
                            FilterChip(
                                selected = journal.hourlyDeliveryMode == mode,
                                onClick = { onUpdateJournalConfig { it.copy(hourlyDeliveryMode = mode) } },
                                label = { Text(mode.label) }
                            )
                        }
                    }
                    Text(
                        text = journal.hourlyDeliveryMode.desc,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                if (journal.hourlyDeliveryMode == ReminderDeliveryMode.TTS_AND_NOTIFICATION) {
                    OutlinedTextField(
                        value = hourlyTemplateInput,
                        onValueChange = { hourlyTemplateInput = it },
                        label = { Text("语音播报文案", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        supportingText = { Text("可用 {elapsed} 表示距离上次更新的已过时长") },
                        minLines = 2,
                        maxLines = 3,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .onFocusChanged { focusState ->
                                if (focusState.isFocused) {
                                    hourlyTemplateWasFocused = true
                                } else if (hourlyTemplateWasFocused) {
                                    hourlyTemplateWasFocused = false
                                    commitHourlyTemplate(hourlyTemplateInput)
                                }
                            }
                    )
                }

                if (journal.hourlyDeliveryMode == ReminderDeliveryMode.AUDIO_AND_NOTIFICATION) {
                    JournalAudioSelectorRow(
                        displayName = journal.hourlyAudioDisplayName,
                        onImportAudio = {
                            audioTargetSlot = "hourly"
                            audioPickerLauncher.launch(arrayOf("audio/*"))
                        },
                        onPickRingtone = { launchRingtonePicker("hourly", journal.hourlyAudioUriString) },
                        onClear = {
                            onUpdateJournalConfig {
                                it.copy(hourlyAudioFileName = null, hourlyAudioUriString = null, hourlyAudioDisplayName = null)
                            }
                        }
                    )
                }

                if (journal.hourlyDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY) {
                    SettingsSliderItem(
                        label = "播报/提示音量",
                        valueText = "${hourlyVolumeDraft.roundToInt().coerceIn(10, 100)}%",
                        value = hourlyVolumeDraft,
                        valueRange = 10f..100f,
                        onValueChange = { hourlyVolumeDraft = it },
                        onValueChangeFinished = {
                            val committed = hourlyVolumeDraft.roundToInt().coerceIn(10, 100)
                            if (committed != journal.hourlyVolumePercent) {
                                onUpdateJournalConfig { it.copy(hourlyVolumePercent = committed) }
                            }
                        }
                    )
                    SettingsSwitchRow(
                        title = "使用闹钟声道（穿透媒体静音）",
                        subtitle = "媒体静音时仍可清晰播放提醒",
                        checked = journal.hourlyUseAlarmStream,
                        onCheckedChange = { v -> onUpdateJournalConfig { it.copy(hourlyUseAlarmStream = v) } }
                    )
                    SettingsSwitchRow(
                        title = "静音/震动时转为仅通知",
                        subtitle = "手机静音或震动时不出声",
                        checked = journal.hourlyRespectSilentMode,
                        onCheckedChange = { v -> onUpdateJournalConfig { it.copy(hourlyRespectSilentMode = v) } }
                    )
                }
            }
        }

        // 5. Global manual rule quiet hours
        item(key = "quiet_hours") {
            SectionCard(title = "手动定时规则免打扰时段") {
                SettingsSwitchRow(
                    title = "开启全局免打扰",
                    subtitle = "此时段内手动定时播报自动跳过并写入记录",
                    checked = settings.quietHoursEnabled,
                    onCheckedChange = { enabled ->
                        onUpdateSettings { it.copy(quietHoursEnabled = enabled) }
                    }
                )
                if (settings.quietHoursEnabled) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        OutlinedButton(
                            onClick = { editingQuietKind = "global_start" },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("开始 ${ScheduleCalculator.formatTime(settings.quietStartHour, settings.quietStartMinute)}")
                        }
                        OutlinedButton(
                            onClick = { editingQuietKind = "global_end" },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("结束 ${ScheduleCalculator.formatTime(settings.quietEndHour, settings.quietEndMinute)}")
                        }
                    }
                }
            }
        }

        // 6. Chime style & TTS defaults
        item(key = "chime_and_tts") {
            SectionCard(title = "提示音风格与默认离线语音") {
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    ChimeStyle.entries.forEach { style ->
                        FilterChip(
                            selected = settings.chimeStyle == style,
                            onClick = {
                                onUpdateSettings { it.copy(chimeStyle = style) }
                                onPreviewChime(style)
                            },
                            label = { Text(style.label) }
                        )
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        settings.chimeStyle.desc,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    TextButton(onClick = { onPreviewChime(settings.chimeStyle) }) {
                        Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("试听提示音")
                    }
                }

                // Default offline TTS voice selector
                val selectedVoiceLabel = when {
                    settings.defaultVoiceName.isNullOrBlank() -> "系统默认中文离线语音"
                    else -> voices.firstOrNull { it.name == settings.defaultVoiceName }?.label
                        ?: "已选音色（${settings.defaultVoiceName}）"
                }

                ExposedDropdownMenuBox(
                    expanded = voiceDropdownExpanded,
                    onExpandedChange = { voiceDropdownExpanded = it }
                ) {
                    OutlinedTextField(
                        value = selectedVoiceLabel,
                        onValueChange = {},
                        readOnly = true,
                        singleLine = true,
                        label = { Text("默认离线语音音色", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = voiceDropdownExpanded) },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .menuAnchor(MenuAnchorType.PrimaryNotEditable)
                    )
                    ExposedDropdownMenu(
                        expanded = voiceDropdownExpanded,
                        onDismissRequest = { voiceDropdownExpanded = false },
                        modifier = Modifier.heightIn(max = 280.dp)
                    ) {
                        DropdownMenuItem(
                            text = { Text("系统默认中文离线语音") },
                            onClick = {
                                onUpdateSettings { it.copy(defaultVoiceName = null) }
                                voiceDropdownExpanded = false
                            }
                        )
                        voices.forEach { option ->
                            DropdownMenuItem(
                                text = { Text(option.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                onClick = {
                                    onUpdateSettings { it.copy(defaultVoiceName = option.name) }
                                    voiceDropdownExpanded = false
                                }
                            )
                        }
                    }
                }

                if (ttsStatusMessage != null) {
                    Text(
                        text = ttsStatusMessage,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.tertiary
                    )
                } else if (voices.isEmpty()) {
                    Text(
                        text = "未检测到额外离线音色，将使用系统默认语音（可点下方刷新重试）",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }

                SettingsSliderItem(
                    label = "默认语速",
                    valueText = String.format(Locale.ROOT, "%.2fx", defaultTtsRateDraft),
                    value = defaultTtsRateDraft,
                    valueRange = 0.6f..1.8f,
                    onValueChange = { defaultTtsRateDraft = it },
                    onValueChangeFinished = {
                        val committed = ((defaultTtsRateDraft * 100f).roundToInt() / 100f).coerceIn(0.6f, 1.8f)
                        defaultTtsRateDraft = committed
                        if (committed != settings.defaultTtsRate) {
                            onUpdateSettings { it.copy(defaultTtsRate = committed) }
                        }
                    }
                )

                SettingsSliderItem(
                    label = "默认音调",
                    valueText = String.format(Locale.ROOT, "%.2f", defaultTtsPitchDraft),
                    value = defaultTtsPitchDraft,
                    valueRange = 0.7f..1.4f,
                    onValueChange = { defaultTtsPitchDraft = it },
                    onValueChangeFinished = {
                        val committed = ((defaultTtsPitchDraft * 100f).roundToInt() / 100f).coerceIn(0.7f, 1.4f)
                        defaultTtsPitchDraft = committed
                        if (committed != settings.defaultTtsPitch) {
                            onUpdateSettings { it.copy(defaultTtsPitch = committed) }
                        }
                    }
                )

                val isPlaying = activePlaybackTitle != null
                FilledTonalButton(
                    onClick = {
                        if (isPlaying) {
                            onStopPlayback()
                        } else {
                            val liveRate = ((defaultTtsRateDraft * 100f).roundToInt() / 100f).coerceIn(0.6f, 1.8f)
                            val livePitch = ((defaultTtsPitchDraft * 100f).roundToInt() / 100f).coerceIn(0.7f, 1.4f)
                            onPreviewTts(settings.defaultVoiceName, liveRate, livePitch)
                        }
                    },
                    colors = if (isPlaying) {
                        ButtonDefaults.filledTonalButtonColors(
                            containerColor = MaterialTheme.colorScheme.errorContainer,
                            contentColor = MaterialTheme.colorScheme.onErrorContainer
                        )
                    } else {
                        ButtonDefaults.filledTonalButtonColors()
                    },
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(
                        imageVector = if (isPlaying) Icons.Outlined.Stop else Icons.Outlined.RecordVoiceOver,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(if (isPlaying) "停止试听" else "试听默认语音")
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = { PermissionHelper.openTtsSettings(context) },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("系统 TTS 设置")
                    }
                    IconButton(onClick = onRefreshVoices) {
                        Icon(Icons.Outlined.Refresh, contentDescription = "刷新音色列表")
                    }
                }
            }
        }

        // About footer
        item(key = "about") {
            Text(
                text = "日记播报 (JournalChime) v${BuildConfig.VERSION_NAME} · 纯离线零联网 · 零无障碍权限",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp)
            )
        }
    }

    when (editingQuietKind) {
        "global_start" -> QuietTimeDialog(
            title = "设置全局免打扰开始时间",
            initialHour = settings.quietStartHour,
            initialMinute = settings.quietStartMinute,
            onDismiss = { editingQuietKind = null },
            onConfirm = { h, m ->
                onUpdateSettings { it.copy(quietStartHour = h, quietStartMinute = m) }
                editingQuietKind = null
            }
        )
        "global_end" -> QuietTimeDialog(
            title = "设置全局免打扰结束时间",
            initialHour = settings.quietEndHour,
            initialMinute = settings.quietEndMinute,
            onDismiss = { editingQuietKind = null },
            onConfirm = { h, m ->
                onUpdateSettings { it.copy(quietEndHour = h, quietEndMinute = m) }
                editingQuietKind = null
            }
        )
        "hourly_start" -> QuietTimeDialog(
            title = "设置写日记免打扰开始时间",
            initialHour = journal.hourlyQuietStartHour,
            initialMinute = journal.hourlyQuietStartMinute,
            onDismiss = { editingQuietKind = null },
            onConfirm = { h, m ->
                onUpdateJournalConfig { it.copy(hourlyQuietStartHour = h, hourlyQuietStartMinute = m) }
                editingQuietKind = null
            }
        )
        "hourly_end" -> QuietTimeDialog(
            title = "设置写日记免打扰结束时间",
            initialHour = journal.hourlyQuietEndHour,
            initialMinute = journal.hourlyQuietEndMinute,
            onDismiss = { editingQuietKind = null },
            onConfirm = { h, m ->
                onUpdateJournalConfig { it.copy(hourlyQuietEndHour = h, hourlyQuietEndMinute = m) }
                editingQuietKind = null
            }
        )
    }
}

@Composable
private fun SettingsSliderItem(
    label: String,
    valueText: String,
    value: Float,
    valueRange: ClosedFloatingPointRange<Float>,
    onValueChange: (Float) -> Unit,
    onValueChangeFinished: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(label, style = MaterialTheme.typography.bodyMedium)
            Text(
                valueText,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.primary
            )
        }
        Slider(
            value = value,
            onValueChange = onValueChange,
            onValueChangeFinished = onValueChangeFinished,
            valueRange = valueRange,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp)
        )
    }
}

@Composable
private fun JournalAudioSelectorRow(
    displayName: String?,
    onImportAudio: () -> Unit,
    onPickRingtone: () -> Unit,
    onClear: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(
                onClick = onImportAudio,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f)
            ) {
                Icon(Icons.Outlined.AudioFile, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text("导入音频")
            }
            OutlinedButton(
                onClick = onPickRingtone,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f)
            ) {
                Icon(Icons.Outlined.MusicNote, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text("选择铃声")
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "当前音频：${displayName ?: "内置提示音"}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (displayName != null) {
                IconButton(onClick = onClear, modifier = Modifier.size(28.dp)) {
                    Icon(Icons.Outlined.Close, contentDescription = "清除", modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

@Composable
private fun SettingsSwitchRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onCheckedChange(!checked) }
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Text(
                subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Spacer(Modifier.width(10.dp))
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

@Composable
private fun SectionCard(
    title: String,
    content: @Composable () -> Unit
) {
    Card(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLowest),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.primary
            )
            content()
        }
    }
}

@Composable
private fun PermissionRow(
    title: String,
    subtitle: String,
    granted: Boolean,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = if (granted) Icons.Outlined.CheckCircle else Icons.Outlined.ErrorOutline,
            contentDescription = null,
            tint = if (granted) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.tertiary,
            modifier = Modifier.size(22.dp)
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.width(8.dp))
        Text(
            text = if (granted) "已开启" else "去设置",
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = if (granted) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.primary
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QuietTimeDialog(
    title: String,
    initialHour: Int,
    initialMinute: Int,
    onDismiss: () -> Unit,
    onConfirm: (Int, Int) -> Unit
) {
    val state = rememberTimePickerState(
        initialHour = initialHour,
        initialMinute = initialMinute,
        is24Hour = true
    )
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Box(
                modifier = Modifier.fillMaxWidth(),
                contentAlignment = Alignment.Center
            ) {
                TimeInput(state = state)
            }
        },
        confirmButton = {
            TextButton(onClick = { onConfirm(state.hour, state.minute) }) {
                Text("确定")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("取消")
            }
        }
    )
}
