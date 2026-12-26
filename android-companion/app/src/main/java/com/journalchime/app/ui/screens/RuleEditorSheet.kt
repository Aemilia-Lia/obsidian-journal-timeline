package com.journalchime.app.ui.screens

import android.app.Activity
import android.content.Intent
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AudioFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Keyboard
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimeInput
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AppSettings
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.BroadcastRule
import com.journalchime.app.ui.TtsVoiceOption
import java.time.LocalTime
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RuleEditorSheet(
    initialRule: BroadcastRule?,
    settings: AppSettings,
    voices: List<TtsVoiceOption>,
    ttsStatusMessage: String?,
    onDismiss: () -> Unit,
    onSave: (BroadcastRule) -> Unit,
    onDelete: ((BroadcastRule) -> Unit)?,
    onPreview: (BroadcastRule) -> Unit,
    onImportAudio: (Uri) -> Result<Pair<String, String>>,
    onCleanupTempAudio: (String?) -> Unit,
    onPreviewTts: ((voiceName: String?, rate: Float?, pitch: Float?) -> Unit)? = null
) {
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    val isNew = initialRule == null
    var title by remember { mutableStateOf(initialRule?.title ?: "") }
    var useKeyboardTimeInput by remember { mutableStateOf(false) }
    var showDeleteConfirm by remember { mutableStateOf(false) }
    val timeState = rememberTimePickerState(
        initialHour = initialRule?.hour ?: LocalTime.now().hour,
        initialMinute = initialRule?.minute ?: ((LocalTime.now().minute + 5) % 60),
        is24Hour = true
    )
    var selectedDays by remember { mutableStateOf(initialRule?.daysOfWeek ?: setOf(1, 2, 3, 4, 5, 6, 7)) }
    var audioMode by remember { mutableStateOf(initialRule?.audioMode ?: AudioMode.TTS) }

    var speechText by remember { mutableStateOf(initialRule?.speechText ?: "现在是{time}，请注意安排时间。") }
    var speechRate by remember { mutableStateOf(initialRule?.speechRate ?: settings.defaultTtsRate) }
    var speechPitch by remember { mutableStateOf(initialRule?.speechPitch ?: settings.defaultTtsPitch) }
    var selectedVoiceName by remember { mutableStateOf(initialRule?.voiceName ?: settings.defaultVoiceName) }
    var voiceDropdownExpanded by remember { mutableStateOf(false) }

    var audioFileName by remember { mutableStateOf(initialRule?.audioFileName) }
    var audioUriString by remember { mutableStateOf(initialRule?.audioUriString) }
    var audioDisplayName by remember { mutableStateOf(initialRule?.audioDisplayName) }
    val newlyCreatedFiles = remember { mutableListOf<String>() }

    var repeatCount by remember { mutableIntStateOf(initialRule?.repeatCount ?: 1) }
    var playChimeBefore by remember { mutableStateOf(initialRule?.playChimeBefore ?: true) }
    var volumePercent by remember { mutableIntStateOf(initialRule?.volumePercent ?: 60) }
    var respectSilentMode by remember { mutableStateOf(initialRule?.respectSilentMode ?: false) }
    var useAlarmStream by remember { mutableStateOf(initialRule?.useAlarmStream ?: true) }
    var savedCommitted by remember { mutableStateOf(false) }

    DisposableEffect(Unit) {
        onDispose {
            if (!savedCommitted) {
                newlyCreatedFiles.forEach { fileName -> onCleanupTempAudio(fileName) }
            } else {
                newlyCreatedFiles.filter { it != audioFileName }.forEach { fileName ->
                    onCleanupTempAudio(fileName)
                }
            }
        }
    }

    val audioPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            val result = onImportAudio(uri)
            result.onSuccess { (fileName, displayName) ->
                newlyCreatedFiles.add(fileName)
                audioFileName = fileName
                audioUriString = null
                audioDisplayName = displayName
                audioMode = AudioMode.AUDIO_FILE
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
                val ringtoneTitle = runCatching {
                    RingtoneManager.getRingtone(context, pickedUri)?.getTitle(context)
                }.getOrNull().orEmpty().ifBlank { "系统铃声" }
                audioFileName = null
                audioUriString = pickedUri.toString()
                audioDisplayName = "铃声：$ringtoneTitle"
                audioMode = AudioMode.AUDIO_FILE
                Toast.makeText(context, "已选择：$ringtoneTitle", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun launchRingtonePicker() {
        val currentUri = audioUriString?.let { runCatching { Uri.parse(it) }.getOrNull() }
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

    fun buildDraft(): BroadcastRule {
        val base = initialRule ?: BroadcastRule()
        return base.copy(
            title = title.trim(),
            hour = timeState.hour,
            minute = timeState.minute,
            daysOfWeek = selectedDays,
            enabled = initialRule?.enabled ?: true,
            audioMode = audioMode,
            speechText = speechText.trim().ifBlank { "现在是{time}，请注意安排时间。" },
            speechRate = speechRate,
            speechPitch = speechPitch,
            voiceName = selectedVoiceName,
            audioFileName = audioFileName,
            audioUriString = audioUriString,
            audioDisplayName = audioDisplayName,
            repeatCount = repeatCount,
            playChimeBefore = if (audioMode == AudioMode.TTS) playChimeBefore else false,
            volumePercent = volumePercent,
            respectSilentMode = respectSilentMode,
            useAlarmStream = useAlarmStream
        )
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = MaterialTheme.colorScheme.surface
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = if (isNew) "新建定时播报" else "编辑定时播报",
                    style = MaterialTheme.typography.titleLarge
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (!isNew && onDelete != null) {
                        IconButton(onClick = { showDeleteConfirm = true }) {
                            Icon(
                                Icons.Outlined.DeleteOutline,
                                contentDescription = "删除",
                                tint = MaterialTheme.colorScheme.error
                            )
                        }
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Outlined.Close, contentDescription = "关闭")
                    }
                }
            }

            HorizontalDivider()

            Column(
                modifier = Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp)
            ) {
                // Time selector
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("播报时间", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        TextButton(onClick = { useKeyboardTimeInput = !useKeyboardTimeInput }) {
                            Icon(
                                if (useKeyboardTimeInput) Icons.Outlined.Schedule else Icons.Outlined.Keyboard,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(if (useKeyboardTimeInput) "切换表盘" else "切换数字输入")
                        }
                    }

                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = Alignment.Center
                    ) {
                        if (useKeyboardTimeInput) {
                            TimeInput(state = timeState)
                        } else {
                            TimePicker(state = timeState)
                        }
                    }
                }

                // Title
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("提醒名称") },
                    placeholder = { Text("例如：整点报时、服药提醒、拉伸休息") },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                )

                // Repeat days
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("重复周期", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        FilterChip(
                            selected = selectedDays.isEmpty(),
                            onClick = { selectedDays = emptySet() },
                            label = { Text("仅一次") }
                        )
                        FilterChip(
                            selected = selectedDays == setOf(1, 2, 3, 4, 5, 6, 7),
                            onClick = { selectedDays = setOf(1, 2, 3, 4, 5, 6, 7) },
                            label = { Text("每天") }
                        )
                        FilterChip(
                            selected = selectedDays == setOf(1, 2, 3, 4, 5),
                            onClick = { selectedDays = setOf(1, 2, 3, 4, 5) },
                            label = { Text("工作日") }
                        )
                        FilterChip(
                            selected = selectedDays == setOf(6, 7),
                            onClick = { selectedDays = setOf(6, 7) },
                            label = { Text("周末") }
                        )
                    }

                    val dayLabels = listOf(1 to "一", 2 to "二", 3 to "三", 4 to "四", 5 to "五", 6 to "六", 7 to "日")
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        dayLabels.forEach { (day, label) ->
                            val isSelected = day in selectedDays
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (isSelected) MaterialTheme.colorScheme.primary
                                        else MaterialTheme.colorScheme.surfaceContainer
                                    )
                                    .clickable {
                                        selectedDays = if (isSelected) selectedDays - day else selectedDays + day
                                    },
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = label,
                                    color = if (isSelected) MaterialTheme.colorScheme.onPrimary
                                    else MaterialTheme.colorScheme.onSurfaceVariant,
                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                                    style = MaterialTheme.typography.bodyMedium
                                )
                            }
                        }
                    }
                }

                // Voice source selector
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("提醒方式", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                        AudioMode.entries.forEachIndexed { index, mode ->
                            SegmentedButton(
                                selected = audioMode == mode,
                                onClick = { audioMode = mode },
                                shape = SegmentedButtonDefaults.itemShape(index, AudioMode.entries.size),
                                icon = {},
                                label = {
                                    Text(
                                        text = mode.label,
                                        maxLines = 1,
                                        softWrap = false,
                                        overflow = TextOverflow.Ellipsis,
                                        style = MaterialTheme.typography.labelMedium
                                    )
                                }
                            )
                        }
                    }
                }

                when (audioMode) {
                    AudioMode.TTS -> {
                        TtsEditorSection(
                            speechText = speechText,
                            onSpeechTextChange = { speechText = it },
                            ruleTitle = title,
                            speechRate = speechRate,
                            onRateChange = { speechRate = it },
                            speechPitch = speechPitch,
                            onPitchChange = { speechPitch = it },
                            voices = voices,
                            selectedVoiceName = selectedVoiceName,
                            onSelectVoice = { selectedVoiceName = it },
                            voiceDropdownExpanded = voiceDropdownExpanded,
                            onDropdownExpandedChange = { voiceDropdownExpanded = it },
                            ttsStatusMessage = ttsStatusMessage,
                            onPreviewTts = {
                                if (onPreviewTts != null) {
                                    onPreviewTts(selectedVoiceName, speechRate, speechPitch)
                                } else {
                                    onPreview(buildDraft())
                                }
                            }
                        )
                    }

                    AudioMode.AUDIO_FILE -> {
                        AudioFileOrRingtoneSection(
                            audioDisplayName = audioDisplayName,
                            onPickAudio = { audioPickerLauncher.launch(arrayOf("audio/*")) },
                            onPickRingtone = { launchRingtonePicker() },
                            onClearAudio = {
                                audioFileName = null
                                audioUriString = null
                                audioDisplayName = null
                            }
                        )
                    }

                    AudioMode.NOTIFICATION_ONLY -> {
                        NotificationOnlyEditorSection(
                            speechText = speechText,
                            onSpeechTextChange = { speechText = it },
                            ruleTitle = title
                        )
                    }
                }

                // Playback / notification options
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = if (audioMode == AudioMode.NOTIFICATION_ONLY) "提醒设置" else "播放设置",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold
                    )

                    if (audioMode != AudioMode.NOTIFICATION_ONLY) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("重复播报次数", style = MaterialTheme.typography.bodyMedium)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(1, 2, 3).forEach { count ->
                                    FilterChip(
                                        selected = repeatCount == count,
                                        onClick = { repeatCount = count },
                                        label = { Text("${count} 次") }
                                    )
                                }
                            }
                        }

                        Column {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text("播报音量", style = MaterialTheme.typography.bodyMedium)
                                Text("${volumePercent}%", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                            }
                            Slider(
                                value = volumePercent.toFloat(),
                                onValueChange = { volumePercent = it.toInt() },
                                valueRange = 10f..100f
                            )
                        }

                        if (audioMode == AudioMode.TTS) {
                            OptionSwitchRow(
                                title = "播报前播放提示音",
                                subtitle = "先响起内置提示音，再开始播报",
                                checked = playChimeBefore,
                                onCheckedChange = { playChimeBefore = it }
                            )
                        }

                        OptionSwitchRow(
                            title = "使用闹钟通道（推荐）",
                            subtitle = "即使媒体音量为 0 也能清晰播报",
                            checked = useAlarmStream,
                            onCheckedChange = { useAlarmStream = it }
                        )
                    }

                    OptionSwitchRow(
                        title = "静音/震动时跳过",
                        subtitle = if (audioMode == AudioMode.NOTIFICATION_ONLY) {
                            "开启后手机处于静音或震动模式将跳过本次通知提醒"
                        } else {
                            "开启后手机处于静音或震动模式将不会发声"
                        },
                        checked = respectSilentMode,
                        onCheckedChange = { respectSilentMode = it }
                    )
                }

                Spacer(Modifier.height(8.dp))
            }

            HorizontalDivider()

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedButton(
                    onClick = { onPreview(buildDraft()) },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Icon(
                        if (audioMode == AudioMode.NOTIFICATION_ONLY) Icons.Outlined.NotificationsActive else Icons.Outlined.PlayArrow,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(if (audioMode == AudioMode.NOTIFICATION_ONLY) "测试通知" else "试听")
                }

                Button(
                    onClick = {
                        savedCommitted = true
                        onSave(buildDraft())
                    },
                    modifier = Modifier.weight(1.4f),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Text("保存计划")
                }
            }
        }
    }

    if (showDeleteConfirm && initialRule != null && onDelete != null) {
        val displayTitle = initialRule.title.ifBlank { "定时播报" }
        AlertDialog(
            onDismissRequest = { showDeleteConfirm = false },
            title = { Text("删除定时计划") },
            text = { Text("确认删除「$displayTitle」吗？删除后将不再按时提醒。") },
            dismissButton = {
                TextButton(onClick = { showDeleteConfirm = false }) {
                    Text("取消")
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        showDeleteConfirm = false
                        onDelete(initialRule)
                    },
                    colors = ButtonDefaults.textButtonColors(
                        contentColor = MaterialTheme.colorScheme.error
                    )
                ) {
                    Text("确认删除")
                }
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TtsEditorSection(
    speechText: String,
    onSpeechTextChange: (String) -> Unit,
    ruleTitle: String,
    speechRate: Float,
    onRateChange: (Float) -> Unit,
    speechPitch: Float,
    onPitchChange: (Float) -> Unit,
    voices: List<TtsVoiceOption>,
    selectedVoiceName: String?,
    onSelectVoice: (String?) -> Unit,
    voiceDropdownExpanded: Boolean,
    onDropdownExpandedChange: (Boolean) -> Unit,
    ttsStatusMessage: String?,
    onPreviewTts: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(
            value = speechText,
            onValueChange = onSpeechTextChange,
            label = { Text("播报文字内容") },
            minLines = 2,
            maxLines = 4,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        )

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            listOf(
                "{time}" to "+ 当前时间",
                "{date}" to "+ 日期",
                "{weekday}" to "+ 星期",
                "{title}" to "+ 标题"
            ).forEach { (token, label) ->
                FilterChip(
                    selected = false,
                    onClick = { onSpeechTextChange(speechText + token) },
                    label = { Text(label, style = MaterialTheme.typography.labelMedium) }
                )
            }
        }

        Surface(
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = "预览：${ScheduleCalculator.renderSpeechTemplate(speechText, ruleTitle)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(12.dp)
            )
        }

        if (ttsStatusMessage != null) {
            Text(
                text = ttsStatusMessage,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.tertiary
            )
        }

        if (voices.isNotEmpty()) {
            val currentLabel = voices.firstOrNull { it.name == selectedVoiceName }?.label ?: "系统默认（优先中文离线）"
            ExposedDropdownMenuBox(
                expanded = voiceDropdownExpanded,
                onExpandedChange = onDropdownExpandedChange
            ) {
                OutlinedTextField(
                    value = currentLabel,
                    onValueChange = {},
                    readOnly = true,
                    label = { Text("语音音色") },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = voiceDropdownExpanded) },
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .menuAnchor(MenuAnchorType.PrimaryNotEditable)
                )
                ExposedDropdownMenu(
                    expanded = voiceDropdownExpanded,
                    onDismissRequest = { onDropdownExpandedChange(false) }
                ) {
                    DropdownMenuItem(
                        text = { Text("系统默认（优先中文离线）") },
                        onClick = {
                            onSelectVoice(null)
                            onDropdownExpandedChange(false)
                        }
                    )
                    voices.take(20).forEach { option ->
                        DropdownMenuItem(
                            text = { Text(option.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            onClick = {
                                onSelectVoice(option.name)
                                onDropdownExpandedChange(false)
                            }
                        )
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = if (voices.isNotEmpty()) "语速与音调" else "默认离线语音参数",
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            FilledTonalButton(
                onClick = onPreviewTts,
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
            ) {
                Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text("试听音色", style = MaterialTheme.typography.labelMedium)
            }
        }

        Column {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("语速", style = MaterialTheme.typography.bodyMedium)
                Text(String.format(Locale.ROOT, "%.2fx", speechRate), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
            }
            Slider(value = speechRate, onValueChange = onRateChange, valueRange = 0.6f..1.8f)
        }

        Column {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("音调", style = MaterialTheme.typography.bodyMedium)
                Text(String.format(Locale.ROOT, "%.2f", speechPitch), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
            }
            Slider(value = speechPitch, onValueChange = onPitchChange, valueRange = 0.7f..1.4f)
        }
    }
}

@Composable
private fun NotificationOnlyEditorSection(
    speechText: String,
    onSpeechTextChange: (String) -> Unit,
    ruleTitle: String
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.55f),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier.padding(12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    Icons.Outlined.NotificationsActive,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    text = "到点仅发送高优先级系统通知并响系统默认通知提示音，不开启语音播报",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSecondaryContainer
                )
            }
        }

        OutlinedTextField(
            value = speechText,
            onValueChange = onSpeechTextChange,
            label = { Text("通知内容") },
            placeholder = { Text("支持 {time}、{title} 等占位符") },
            minLines = 2,
            maxLines = 4,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
        )

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            listOf(
                "{time}" to "+ 当前时间",
                "{date}" to "+ 日期",
                "{weekday}" to "+ 星期",
                "{title}" to "+ 标题"
            ).forEach { (token, label) ->
                FilterChip(
                    selected = false,
                    onClick = { onSpeechTextChange(speechText + token) },
                    label = { Text(label, style = MaterialTheme.typography.labelMedium) }
                )
            }
        }

        Surface(
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = "通知预览：${ScheduleCalculator.renderSpeechTemplate(speechText, ruleTitle)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(12.dp)
            )
        }
    }
}

@Composable
private fun AudioFileOrRingtoneSection(
    audioDisplayName: String?,
    onPickAudio: () -> Unit,
    onPickRingtone: () -> Unit,
    onClearAudio: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            OutlinedButton(
                onClick = onPickAudio,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.weight(1f)
            ) {
                Icon(Icons.Outlined.AudioFile, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("导入音频")
            }

            Button(
                onClick = onPickRingtone,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.weight(1f)
            ) {
                Icon(Icons.Outlined.MusicNote, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("选择铃声")
            }
        }

        Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            modifier = Modifier
                .fillMaxWidth()
                .border(
                    width = 1.dp,
                    color = if (audioDisplayName != null) MaterialTheme.colorScheme.secondary.copy(alpha = 0.5f)
                    else MaterialTheme.colorScheme.outlineVariant,
                    shape = RoundedCornerShape(14.dp)
                )
        ) {
            Row(
                modifier = Modifier.padding(14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    Icons.Outlined.MusicNote,
                    contentDescription = null,
                    tint = if (audioDisplayName != null) MaterialTheme.colorScheme.secondary
                    else MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = audioDisplayName ?: "默认使用内置提示音",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (audioDisplayName != null) FontWeight.Medium else FontWeight.Normal,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = if (audioDisplayName != null) "离线可用，点击右侧可清除并恢复内置提示音"
                        else "可导入本地 MP3/M4A/WAV，或直接选用系统提示铃声",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
                if (audioDisplayName != null) {
                    IconButton(onClick = onClearAudio) {
                        Icon(
                            Icons.Outlined.Close,
                            contentDescription = "清除",
                            modifier = Modifier.size(18.dp),
                            tint = Color.Gray
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun OptionSwitchRow(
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
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
