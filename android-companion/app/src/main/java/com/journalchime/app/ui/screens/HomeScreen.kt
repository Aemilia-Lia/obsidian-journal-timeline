package com.journalchime.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.GraphicEq
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.RecordVoiceOver
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AppSettings
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.BroadcastRule
import java.util.Locale
import kotlinx.coroutines.delay

@Composable
fun HomeScreen(
    rules: List<BroadcastRule>,
    settings: AppSettings,
    activePlaybackTitle: String?,
    hasNotificationPerm: Boolean,
    hasExactAlarmPerm: Boolean,
    isIgnoringBattery: Boolean,
    onToggleGlobal: (Boolean) -> Unit,
    onToggleRule: (BroadcastRule, Boolean) -> Unit,
    onEditRule: (BroadcastRule) -> Unit,
    onDeleteRule: (BroadcastRule) -> Unit,
    onPreviewRule: (BroadcastRule) -> Unit,
    onStopPlayback: () -> Unit,
    onAddTemplate: (title: String, hour: Int, minute: Int, days: Set<Int>, speechText: String) -> Unit,
    onFixPermissions: () -> Unit,
    modifier: Modifier = Modifier
) {
    var nowMillis by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var pendingDeleteRule by remember { mutableStateOf<BroadcastRule?>(null) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000L)
            nowMillis = System.currentTimeMillis()
        }
    }

    val nextInfo = remember(rules, settings.globalEnabled, nowMillis) {
        if (!settings.globalEnabled) null else ScheduleCalculator.nextEnabledRule(rules, nowMillis)
    }
    val hasPermIssue = !hasNotificationPerm || !hasExactAlarmPerm || !isIgnoringBattery

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 112.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item(key = "hero") {
            HeroStatusCard(
                settings = settings,
                nextInfo = nextInfo,
                nowMillis = nowMillis,
                enabledCount = rules.count { it.enabled },
                onToggleGlobal = onToggleGlobal
            )
        }

        if (activePlaybackTitle != null) {
            item(key = "playing_banner") {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.secondaryContainer,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            Icons.Outlined.GraphicEq,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSecondaryContainer
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = activePlaybackTitle,
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        FilledTonalButton(
                            onClick = onStopPlayback,
                            colors = ButtonDefaults.filledTonalButtonColors(
                                containerColor = MaterialTheme.colorScheme.errorContainer,
                                contentColor = MaterialTheme.colorScheme.onErrorContainer
                            ),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) {
                            Icon(Icons.Outlined.Stop, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("停止")
                        }
                    }
                }
            }
        }

        if (hasPermIssue) {
            item(key = "perm_banner") {
                val missing = buildList {
                    if (!hasNotificationPerm) add("通知")
                    if (!hasExactAlarmPerm) add("精确闹钟")
                    if (!isIgnoringBattery) add("忽略电池优化")
                }.joinToString("、")
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.tertiaryContainer,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onFixPermissions() }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            Icons.Outlined.WarningAmber,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onTertiaryContainer,
                            modifier = Modifier.size(20.dp)
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            text = "为确保锁屏准点播报，建议开启：$missing",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onTertiaryContainer,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = onFixPermissions) {
                            Text("去设置", fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        if (rules.isEmpty()) {
            item(key = "empty") {
                EmptyStateTemplates(onAddTemplate = onAddTemplate)
            }
        } else {
            item(key = "list_header") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 4.dp, start = 4.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "播报计划 (${rules.size})",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    if (settings.quietHoursEnabled) {
                        Text(
                            text = "免打扰 ${ScheduleCalculator.formatTime(settings.quietStartHour, settings.quietStartMinute)}–${ScheduleCalculator.formatTime(settings.quietEndHour, settings.quietEndMinute)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.secondary
                        )
                    }
                }
            }
            items(rules, key = { it.id }) { rule ->
                RuleCard(
                    rule = rule,
                    globalEnabled = settings.globalEnabled,
                    onToggle = { enabled -> onToggleRule(rule, enabled) },
                    onEdit = { onEditRule(rule) },
                    onDelete = { pendingDeleteRule = rule },
                    onPreview = { onPreviewRule(rule) }
                )
            }
        }
    }

    pendingDeleteRule?.let { targetRule ->
        val displayTitle = targetRule.title.ifBlank { "定时播报" }
        AlertDialog(
            onDismissRequest = { pendingDeleteRule = null },
            title = { Text("删除定时计划") },
            text = { Text("确认删除「$displayTitle」吗？删除后将不再按时提醒。") },
            dismissButton = {
                TextButton(onClick = { pendingDeleteRule = null }) {
                    Text("取消")
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingDeleteRule = null
                        onDeleteRule(targetRule)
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

@Composable
private fun HeroStatusCard(
    settings: AppSettings,
    nextInfo: Pair<BroadcastRule, Long>?,
    nowMillis: Long,
    enabledCount: Int,
    onToggleGlobal: (Boolean) -> Unit
) {
    val gradient = if (settings.globalEnabled) {
        Brush.linearGradient(
            listOf(Color(0xFF1D4D6F), Color(0xFF0F766E))
        )
    } else {
        Brush.linearGradient(
            listOf(Color(0xFF475569), Color(0xFF334155))
        )
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(24.dp))
            .background(gradient)
            .padding(20.dp)
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        if (settings.globalEnabled) Icons.Outlined.Alarm else Icons.Outlined.NotificationsOff,
                        contentDescription = null,
                        tint = Color.White.copy(alpha = 0.9f),
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = if (settings.globalEnabled) "定时播报已开启" else "定时播报已暂停",
                        style = MaterialTheme.typography.titleMedium,
                        color = Color.White.copy(alpha = 0.92f)
                    )
                }
                Switch(
                    checked = settings.globalEnabled,
                    onCheckedChange = onToggleGlobal
                )
            }

            if (settings.globalEnabled && nextInfo != null) {
                val (nextRule, triggerAt) = nextInfo
                Text(
                    text = ScheduleCalculator.formatCountdown(triggerAt, nowMillis),
                    style = MaterialTheme.typography.displaySmall.copy(fontSize = 28.sp),
                    color = Color.White
                )
                Text(
                    text = "下一条：${ScheduleCalculator.formatTime(nextRule.hour, nextRule.minute)} · ${nextRule.title.ifBlank { "定时播报" }}（${ScheduleCalculator.formatRepeatLabel(nextRule.daysOfWeek)}）",
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color.White.copy(alpha = 0.85f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            } else {
                Text(
                    text = if (!settings.globalEnabled) "全部计划已暂停" else "暂无启用的播报",
                    style = MaterialTheme.typography.headlineSmall,
                    color = Color.White
                )
                Text(
                    text = if (!settings.globalEnabled) {
                        "重新打开右上角开关即可恢复所有计划"
                    } else {
                        "点击右下角 + 添加第一条自定义语音播报"
                    },
                    style = MaterialTheme.typography.bodyMedium,
                    color = Color.White.copy(alpha = 0.8f)
                )
            }

            Text(
                text = "当前已启用 $enabledCount 条计划",
                style = MaterialTheme.typography.bodySmall,
                color = Color.White.copy(alpha = 0.7f)
            )
        }
    }
}

@Composable
private fun RuleCard(
    rule: BroadcastRule,
    globalEnabled: Boolean,
    onToggle: (Boolean) -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onPreview: () -> Unit
) {
    val active = rule.enabled && globalEnabled
    Card(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surfaceContainerLowest
        ),
        elevation = CardDefaults.cardElevation(defaultElevation = if (active) 1.dp else 0.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onEdit() }
    ) {
        Column(
            modifier = Modifier
                .padding(horizontal = 16.dp, vertical = 14.dp)
                .alpha(if (active) 1f else 0.58f),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = ScheduleCalculator.formatTime(rule.hour, rule.minute),
                    style = MaterialTheme.typography.displaySmall,
                    color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = rule.title.ifBlank { "定时播报" },
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Spacer(Modifier.height(2.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        TagChip(
                            text = ScheduleCalculator.formatRepeatLabel(rule.daysOfWeek),
                            containerColor = MaterialTheme.colorScheme.primaryContainer,
                            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
                        )
                        val (modeLabel, modeBg, modeFg) = when (rule.audioMode) {
                            AudioMode.TTS -> Triple(
                                "TTS",
                                MaterialTheme.colorScheme.secondaryContainer,
                                MaterialTheme.colorScheme.onSecondaryContainer
                            )
                            AudioMode.AUDIO_FILE -> Triple(
                                "音频",
                                MaterialTheme.colorScheme.tertiaryContainer,
                                MaterialTheme.colorScheme.onTertiaryContainer
                            )
                            AudioMode.NOTIFICATION_ONLY -> Triple(
                                "通知",
                                MaterialTheme.colorScheme.surfaceContainerHigh,
                                MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        TagChip(
                            text = modeLabel,
                            containerColor = modeBg,
                            contentColor = modeFg
                        )
                        if (rule.audioMode != AudioMode.NOTIFICATION_ONLY && rule.repeatCount > 1) {
                            TagChip(
                                text = "×${rule.repeatCount}",
                                containerColor = MaterialTheme.colorScheme.surfaceVariant,
                                contentColor = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
                Switch(
                    checked = rule.enabled,
                    onCheckedChange = onToggle
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically
            ) {
                val summaryIcon = when (rule.audioMode) {
                    AudioMode.TTS -> Icons.Outlined.RecordVoiceOver
                    AudioMode.AUDIO_FILE -> Icons.Outlined.GraphicEq
                    AudioMode.NOTIFICATION_ONLY -> Icons.Outlined.NotificationsActive
                }
                val summaryText = when (rule.audioMode) {
                    AudioMode.TTS -> rule.speechText.ifBlank { "未设置播报文字" }
                    AudioMode.AUDIO_FILE -> rule.audioDisplayName ?: "未选择音频文件"
                    AudioMode.NOTIFICATION_ONLY -> {
                        val safeTitle = rule.title.ifBlank { "定时播报" }
                        val safeHour = rule.hour.coerceIn(0, 23)
                        val safeMinute = rule.minute.coerceIn(0, 59)
                        val spokenTime = if (safeMinute == 0) {
                            "${safeHour}点整"
                        } else {
                            "${safeHour}点${String.format(Locale.ROOT, "%02d", safeMinute)}分"
                        }
                        val prepared = rule.speechText
                            .ifBlank { "现在是{time}，请注意安排时间。" }
                            .replace("{time}", spokenTime)
                            .replace("{time24}", ScheduleCalculator.formatTime(safeHour, safeMinute))
                            .replace("{title}", safeTitle)
                        val rendered = ScheduleCalculator.renderSpeechTemplate(prepared, safeTitle)
                        "仅系统通知提示音 · $rendered"
                    }
                }
                Icon(
                    summaryIcon,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    text = summaryText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Spacer(Modifier.width(4.dp))
                FilledTonalIconButton(
                    onClick = onPreview,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        Icons.Outlined.PlayArrow,
                        contentDescription = if (rule.audioMode == AudioMode.NOTIFICATION_ONLY) "测试通知" else "试听",
                        modifier = Modifier.size(20.dp)
                    )
                }
                IconButton(
                    onClick = onDelete,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        Icons.Outlined.DeleteOutline,
                        contentDescription = "删除",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(19.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun TagChip(
    text: String,
    containerColor: Color,
    contentColor: Color
) {
    Surface(
        color = containerColor,
        shape = RoundedCornerShape(8.dp)
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelMedium,
            color = contentColor,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
        )
    }
}

@Composable
private fun EmptyStateTemplates(
    onAddTemplate: (title: String, hour: Int, minute: Int, days: Set<Int>, speechText: String) -> Unit
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    Icons.Outlined.RecordVoiceOver,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onPrimaryContainer,
                    modifier = Modifier.size(20.dp)
                )
            }
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "还没有定时播报计划",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "可一键添加下方模板，或点击右下角自定义",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        val presets = listOf(
            PresetTemplate("晨间问候", 8, 30, setOf(1, 2, 3, 4, 5), "早上好，现在是{time}，今天是{date}{weekday}，祝你工作顺利。"),
            PresetTemplate("喝水与休息", 14, 30, setOf(1, 2, 3, 4, 5, 6, 7), "现在是{time}，起来活动一下，喝口水吧。"),
            PresetTemplate("准备休息", 22, 30, setOf(1, 2, 3, 4, 5, 6, 7), "现在是{time}，该放下手机准备休息了，晚安。")
        )

        presets.forEach { p ->
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surfaceContainerLowest,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onAddTemplate(p.title, p.hour, p.minute, p.days, p.speechText) }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = ScheduleCalculator.formatTime(p.hour, p.minute),
                        style = MaterialTheme.typography.titleLarge.copy(fontFeatureSettings = "tnum"),
                        color = MaterialTheme.colorScheme.primary
                    )
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(p.title, style = MaterialTheme.typography.titleMedium)
                        Text(
                            ScheduleCalculator.formatRepeatLabel(p.days),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = MaterialTheme.colorScheme.secondaryContainer.copy(alpha = 0.7f)
                    ) {
                        Text(
                            text = "+ 添加",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                        )
                    }
                }
            }
        }
    }
}

private data class PresetTemplate(
    val title: String,
    val hour: Int,
    val minute: Int,
    val days: Set<Int>,
    val speechText: String
)
