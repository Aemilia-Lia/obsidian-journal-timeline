package com.journalchime.app.model

import java.util.UUID

enum class AudioMode(val label: String) {
    TTS("文字转语音"),
    AUDIO_FILE("音频 / 铃声"),
    NOTIFICATION_ONLY("系统通知")
}

enum class ChimeStyle(val label: String, val desc: String) {
    SOFT_BELL("柔铃", "温暖双音钟声"),
    CRISP("清脆", "明亮上扬三音"),
    MINIMAL("简短", "轻柔单音提示")
}

enum class ReminderDeliveryMode(val label: String, val desc: String) {
    NOTIFICATION_ONLY("仅系统通知（提示音）", "发送高优先级通知并响系统默认通知提示音，不开启语音播报"),
    TTS_AND_NOTIFICATION("通知 + 语音播报", "同时发送通知并离线朗读提醒内容"),
    AUDIO_AND_NOTIFICATION("通知 + 提示音/铃声", "发送通知并播放内置提示音或已选音频/铃声")
}

enum class LogStatus(val label: String) {
    SUCCESS("已触发"),
    SKIPPED_QUIET("免打扰跳过"),
    SKIPPED_SILENT("静音跳过"),
    FAILED("执行失败")
}

data class BroadcastRule(
    val id: String = UUID.randomUUID().toString(),
    val alarmCode: Int = 0,
    val title: String = "",
    val hour: Int = 9,
    val minute: Int = 0,
    /** ISO weekday values: 1 = Monday ... 7 = Sunday. Empty = one-shot. */
    val daysOfWeek: Set<Int> = setOf(1, 2, 3, 4, 5, 6, 7),
    val enabled: Boolean = true,
    val audioMode: AudioMode = AudioMode.TTS,
    val speechText: String = "现在是{time}，请注意安排时间。",
    val speechRate: Float = 1.0f,
    val speechPitch: Float = 1.0f,
    val voiceName: String? = null,
    val audioFileName: String? = null,
    val audioUriString: String? = null,
    val audioDisplayName: String? = null,
    val repeatCount: Int = 1,
    val playChimeBefore: Boolean = true,
    val volumePercent: Int = 60,
    val respectSilentMode: Boolean = false,
    val useAlarmStream: Boolean = true,
    val nextTriggerAt: Long = 0L,
    val lastTriggeredAt: Long = 0L
)

data class JournalConfig(
    val vaultPath: String = "",
    val diaryFolderOverride: String = "",
    val obsidianVaultName: String = "",
    val realtimeWatcherEnabled: Boolean = true,
    // Todo reminder settings
    val todoEnabled: Boolean = true,
    val todoPrivacyMode: Boolean = false,
    val todoDeliveryMode: ReminderDeliveryMode = ReminderDeliveryMode.TTS_AND_NOTIFICATION,
    val todoCatchupGraceMinutes: Int = 2,
    val todoIgnoreQuietHours: Boolean = true,
    val todoVolumePercent: Int = 60,
    val todoUseAlarmStream: Boolean = true,
    val todoPlayChimeBefore: Boolean = true,
    val todoRepeatCount: Int = 1,
    val todoRespectSilentMode: Boolean = false,
    val todoAudioFileName: String? = null,
    val todoAudioUriString: String? = null,
    val todoAudioDisplayName: String? = null,
    // Hourly diary-writing reminder settings
    val hourlyEnabled: Boolean = true,
    val hourlyThresholdMinutes: Int = 60,
    val hourlyRepeatMinutes: Int = 15,
    val hourlyQuietEnabled: Boolean = true,
    val hourlyQuietStartHour: Int = 23,
    val hourlyQuietStartMinute: Int = 0,
    val hourlyQuietEndHour: Int = 8,
    val hourlyQuietEndMinute: Int = 0,
    val hourlyDeliveryMode: ReminderDeliveryMode = ReminderDeliveryMode.NOTIFICATION_ONLY,
    val hourlySpeechTemplate: String = "距离上次更新今日日记已过{elapsed}，记得记一笔哦。",
    val hourlyVolumePercent: Int = 60,
    val hourlyUseAlarmStream: Boolean = false,
    val hourlyPlayChimeBefore: Boolean = true,
    val hourlyRepeatCount: Int = 1,
    val hourlyRespectSilentMode: Boolean = true,
    val hourlyAudioFileName: String? = null,
    val hourlyAudioUriString: String? = null,
    val hourlyAudioDisplayName: String? = null
)

data class AppSettings(
    val globalEnabled: Boolean = true,
    val quietHoursEnabled: Boolean = false,
    val quietStartHour: Int = 23,
    val quietStartMinute: Int = 0,
    val quietEndHour: Int = 7,
    val quietEndMinute: Int = 0,
    val defaultTtsRate: Float = 1.0f,
    val defaultTtsPitch: Float = 1.0f,
    val defaultVoiceName: String? = null,
    val chimeStyle: ChimeStyle = ChimeStyle.SOFT_BELL,
    val nextAlarmCode: Int = 1001,
    val journal: JournalConfig = JournalConfig()
)

data class BroadcastLog(
    val id: String = UUID.randomUUID().toString(),
    val timestamp: Long = System.currentTimeMillis(),
    val ruleTitle: String,
    val summary: String,
    val status: LogStatus,
    val detail: String = ""
)

data class TodoReminderItem(
    val id: String,
    val date: String,
    val title: String,
    val displayTitle: String,
    val linkMarker: String?,
    val mode: String, // "start" or "end"
    val targetMin: Int,
    val targetTime: String,
    val leadMinutes: Int,
    val triggerMin: Int,
    val triggerTime: String
)

data class JournalDashboardState(
    val lastSyncAtMillis: Long = 0L,
    val todayDate: String = "",
    val diaryFolderResolved: String = "日记",
    val todayDiaryPath: String? = null,
    val todayDiaryModifiedAt: Long = 0L,
    val pendingTodos: List<TodoReminderItem> = emptyList(),
    val sentTodoIds: Set<String> = emptySet(),
    val nextTodoTriggerAt: Long = 0L,
    val nextHourlyTriggerAt: Long = 0L,
    val hourlyStatusText: String = "未配置日记库目录",
    val watcherRunning: Boolean = false,
    val lastSyncMessage: String = "尚未同步"
)
