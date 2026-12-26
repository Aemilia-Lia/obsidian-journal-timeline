package com.journalchime.app.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AppSettings
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.BroadcastLog
import com.journalchime.app.model.BroadcastRule
import com.journalchime.app.model.ChimeStyle
import com.journalchime.app.model.JournalConfig
import com.journalchime.app.model.LogStatus
import com.journalchime.app.model.ReminderDeliveryMode
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

class RuleRepository(private val context: Context) {

    private val lock = Any()
    private val rulesFile = File(context.filesDir, "rules.json")
    private val settingsFile = File(context.filesDir, "settings.json")
    private val logsFile = File(context.filesDir, "logs.json")
    val audioDir: File = File(context.filesDir, "audio").apply { mkdirs() }

    private val _rules = MutableStateFlow<List<BroadcastRule>>(emptyList())
    val rules: StateFlow<List<BroadcastRule>> = _rules.asStateFlow()

    private val _settings = MutableStateFlow(AppSettings())
    val settings: StateFlow<AppSettings> = _settings.asStateFlow()

    private val _logs = MutableStateFlow<List<BroadcastLog>>(emptyList())
    val logs: StateFlow<List<BroadcastLog>> = _logs.asStateFlow()

    init {
        synchronized(lock) {
            _settings.value = loadSettingsLocked()
            _rules.value = loadRulesLocked().sortedByRuleTime()
            _logs.value = loadLogsLocked()
        }
    }

    fun getRule(id: String): BroadcastRule? = _rules.value.firstOrNull { it.id == id }

    fun getAudioFile(fileName: String?): File? {
        if (fileName.isNullOrBlank()) return null
        val file = File(audioDir, fileName)
        return if (file.exists()) file else null
    }

    fun upsertRule(rule: BroadcastRule): BroadcastRule {
        synchronized(lock) {
            val current = _rules.value.toMutableList()
            val idx = current.indexOfFirst { it.id == rule.id }
            val currentSettings = _settings.value
            val alarmCode = if (rule.alarmCode > 0) {
                rule.alarmCode
            } else {
                val allocated = currentSettings.nextAlarmCode
                saveSettingsLocked(currentSettings.copy(nextAlarmCode = allocated + 1))
                allocated
            }
            val nextTrigger = if (rule.enabled) {
                ScheduleCalculator.computeNextTriggerMillis(rule.hour, rule.minute, rule.daysOfWeek)
            } else {
                0L
            }
            val normalized = rule.copy(
                alarmCode = alarmCode,
                nextTriggerAt = nextTrigger
            )
            if (idx >= 0) {
                val previous = current[idx]
                if (previous.audioFileName != null && previous.audioFileName != normalized.audioFileName) {
                    deleteAudioFileIfUnusedLocked(previous.audioFileName, excludeRuleId = normalized.id)
                }
                current[idx] = normalized
            } else {
                current.add(normalized)
            }
            val sorted = current.sortedByRuleTime()
            saveRulesLocked(sorted)
            return normalized
        }
    }

    fun deleteRule(id: String): BroadcastRule? {
        synchronized(lock) {
            val current = _rules.value.toMutableList()
            val removed = current.firstOrNull { it.id == id } ?: return null
            current.removeAll { it.id == id }
            saveRulesLocked(current)
            removed.audioFileName?.let { fileName ->
                deleteAudioFileIfUnusedLocked(fileName, excludeRuleId = id)
            }
            return removed
        }
    }

    fun setRuleEnabled(id: String, enabled: Boolean): BroadcastRule? {
        val existing = getRule(id) ?: return null
        return upsertRule(existing.copy(enabled = enabled))
    }

    fun markRuleTriggered(id: String, triggerTimeMillis: Long): BroadcastRule? {
        synchronized(lock) {
            val current = _rules.value.toMutableList()
            val idx = current.indexOfFirst { it.id == id }
            if (idx < 0) return null
            val existing = current[idx]
            val updated = if (existing.daysOfWeek.isEmpty()) {
                existing.copy(
                    enabled = false,
                    lastTriggeredAt = triggerTimeMillis,
                    nextTriggerAt = 0L
                )
            } else {
                existing.copy(
                    lastTriggeredAt = triggerTimeMillis,
                    nextTriggerAt = ScheduleCalculator.computeNextTriggerMillis(
                        existing.hour,
                        existing.minute,
                        existing.daysOfWeek,
                        nowMillis = triggerTimeMillis + 1_000L
                    )
                )
            }
            current[idx] = updated
            saveRulesLocked(current.sortedByRuleTime())
            return updated
        }
    }

    fun refreshAllNextTriggerTimes(): List<BroadcastRule> {
        synchronized(lock) {
            val now = System.currentTimeMillis()
            val updated = _rules.value.map { rule ->
                if (rule.enabled) {
                    rule.copy(
                        nextTriggerAt = ScheduleCalculator.computeNextTriggerMillis(
                            rule.hour,
                            rule.minute,
                            rule.daysOfWeek,
                            nowMillis = now
                        )
                    )
                } else {
                    rule.copy(nextTriggerAt = 0L)
                }
            }.sortedByRuleTime()
            saveRulesLocked(updated)
            return updated
        }
    }

    fun updateSettings(transform: (AppSettings) -> AppSettings): AppSettings {
        synchronized(lock) {
            val prev = _settings.value
            val updated = transform(prev)
            saveSettingsLocked(updated)
            // Clean up replaced journal imported audio files if no longer referenced
            listOf(prev.journal.todoAudioFileName, prev.journal.hourlyAudioFileName).forEach { oldName ->
                if (!oldName.isNullOrBlank() &&
                    oldName != updated.journal.todoAudioFileName &&
                    oldName != updated.journal.hourlyAudioFileName
                ) {
                    deleteAudioFileIfUnusedLocked(oldName, excludeRuleId = null)
                }
            }
            return updated
        }
    }

    fun addLog(
        ruleTitle: String,
        summary: String,
        status: LogStatus,
        detail: String = ""
    ) {
        synchronized(lock) {
            val entry = BroadcastLog(
                ruleTitle = ruleTitle.ifBlank { "定时播报" },
                summary = summary,
                status = status,
                detail = detail
            )
            val updated = (listOf(entry) + _logs.value).take(MAX_LOGS)
            saveLogsLocked(updated)
        }
    }

    fun clearLogs() {
        synchronized(lock) {
            saveLogsLocked(emptyList())
        }
    }

    /** Copies an external audio URI into app-private storage for reliable offline playback. */
    fun importAudioFromUri(uri: Uri): Result<Pair<String, String>> = runCatching {
        val displayName = resolveDisplayName(uri) ?: "导入音频"
        val extension = displayName.substringAfterLast('.', missingDelimiterValue = "m4a")
            .lowercase()
            .filter { it.isLetterOrDigit() }
            .ifBlank { "m4a" }
        val fileName = "audio_${UUID.randomUUID()}.$extension"
        val target = File(audioDir, fileName)
        context.contentResolver.openInputStream(uri)?.use { input ->
            FileOutputStream(target).use { output ->
                input.copyTo(output)
            }
        } ?: error("无法读取所选音频文件")
        if (target.length() <= 0L) {
            target.delete()
            error("所选音频文件为空")
        }
        fileName to displayName
    }

    fun deleteTempAudioFile(fileName: String?) {
        if (fileName.isNullOrBlank()) return
        synchronized(lock) {
            deleteAudioFileIfUnusedLocked(fileName, excludeRuleId = null)
        }
    }

    private fun deleteAudioFileIfUnusedLocked(fileName: String, excludeRuleId: String?) {
        val usedByRule = _rules.value.any { it.id != excludeRuleId && it.audioFileName == fileName }
        val j = _settings.value.journal
        val usedByJournal = j.todoAudioFileName == fileName || j.hourlyAudioFileName == fileName
        if (!usedByRule && !usedByJournal) {
            File(audioDir, fileName).takeIf { it.exists() }?.delete()
        }
    }

    private fun resolveDisplayName(uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) cursor.getString(idx) else null
                } else null
            }
        }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/')
    }

    private fun saveRulesLocked(list: List<BroadcastRule>) {
        val arr = JSONArray()
        list.forEach { rule ->
            arr.put(
                JSONObject().apply {
                    put("id", rule.id)
                    put("alarmCode", rule.alarmCode)
                    put("title", rule.title)
                    put("hour", rule.hour)
                    put("minute", rule.minute)
                    put("daysOfWeek", JSONArray(rule.daysOfWeek.sorted()))
                    put("enabled", rule.enabled)
                    put("audioMode", rule.audioMode.name)
                    put("speechText", rule.speechText)
                    put("speechRate", rule.speechRate.toDouble())
                    put("speechPitch", rule.speechPitch.toDouble())
                    if (rule.voiceName != null) put("voiceName", rule.voiceName)
                    if (rule.audioFileName != null) put("audioFileName", rule.audioFileName)
                    if (rule.audioUriString != null) put("audioUriString", rule.audioUriString)
                    if (rule.audioDisplayName != null) put("audioDisplayName", rule.audioDisplayName)
                    put("repeatCount", rule.repeatCount)
                    put("playChimeBefore", rule.playChimeBefore)
                    put("volumePercent", rule.volumePercent)
                    put("respectSilentMode", rule.respectSilentMode)
                    put("useAlarmStream", rule.useAlarmStream)
                    put("nextTriggerAt", rule.nextTriggerAt)
                    put("lastTriggeredAt", rule.lastTriggeredAt)
                }
            )
        }
        atomicWrite(rulesFile, arr.toString())
        _rules.value = list
    }

    private fun loadRulesLocked(): List<BroadcastRule> {
        if (!rulesFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(rulesFile.readText(Charsets.UTF_8))
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    val daysArr = o.optJSONArray("daysOfWeek") ?: JSONArray()
                    val days = mutableSetOf<Int>()
                    for (j in 0 until daysArr.length()) {
                        val d = daysArr.optInt(j)
                        if (d in 1..7) days.add(d)
                    }
                    add(
                        BroadcastRule(
                            id = o.optString("id", UUID.randomUUID().toString()),
                            alarmCode = o.optInt("alarmCode", 0),
                            title = o.optString("title", ""),
                            hour = o.optInt("hour", 9).coerceIn(0, 23),
                            minute = o.optInt("minute", 0).coerceIn(0, 59),
                            daysOfWeek = days,
                            enabled = o.optBoolean("enabled", true),
                            audioMode = runCatching {
                                AudioMode.valueOf(o.optString("audioMode", AudioMode.TTS.name))
                            }.getOrDefault(AudioMode.TTS),
                            speechText = o.optString("speechText", "现在是{time}，请注意安排时间。"),
                            speechRate = o.optDouble("speechRate", 1.0).toFloat().coerceIn(0.5f, 2.0f),
                            speechPitch = o.optDouble("speechPitch", 1.0).toFloat().coerceIn(0.5f, 1.5f),
                            voiceName = o.optString("voiceName").takeIf { it.isNotBlank() },
                            audioFileName = o.optString("audioFileName").takeIf { it.isNotBlank() },
                            audioUriString = o.optString("audioUriString").takeIf { it.isNotBlank() },
                            audioDisplayName = o.optString("audioDisplayName").takeIf { it.isNotBlank() },
                            repeatCount = o.optInt("repeatCount", 1).coerceIn(1, 3),
                            playChimeBefore = o.optBoolean("playChimeBefore", true),
                            volumePercent = o.optInt("volumePercent", 60).coerceIn(10, 100),
                            respectSilentMode = o.optBoolean("respectSilentMode", false),
                            useAlarmStream = o.optBoolean("useAlarmStream", true),
                            nextTriggerAt = o.optLong("nextTriggerAt", 0L),
                            lastTriggeredAt = o.optLong("lastTriggeredAt", 0L)
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun saveSettingsLocked(s: AppSettings) {
        val j = s.journal
        val jo = JSONObject().apply {
            put("vaultPath", j.vaultPath)
            put("diaryFolderOverride", j.diaryFolderOverride)
            put("obsidianVaultName", j.obsidianVaultName)
            put("realtimeWatcherEnabled", j.realtimeWatcherEnabled)
            put("todoEnabled", j.todoEnabled)
            put("todoPrivacyMode", j.todoPrivacyMode)
            put("todoDeliveryMode", j.todoDeliveryMode.name)
            put("todoCatchupGraceMinutes", j.todoCatchupGraceMinutes)
            put("todoIgnoreQuietHours", j.todoIgnoreQuietHours)
            put("todoVolumePercent", j.todoVolumePercent)
            put("todoUseAlarmStream", j.todoUseAlarmStream)
            put("todoPlayChimeBefore", j.todoPlayChimeBefore)
            put("todoRepeatCount", j.todoRepeatCount)
            put("todoRespectSilentMode", j.todoRespectSilentMode)
            if (j.todoAudioFileName != null) put("todoAudioFileName", j.todoAudioFileName)
            if (j.todoAudioUriString != null) put("todoAudioUriString", j.todoAudioUriString)
            if (j.todoAudioDisplayName != null) put("todoAudioDisplayName", j.todoAudioDisplayName)
            put("hourlyEnabled", j.hourlyEnabled)
            put("hourlyThresholdMinutes", j.hourlyThresholdMinutes)
            put("hourlyRepeatMinutes", j.hourlyRepeatMinutes)
            put("hourlyQuietEnabled", j.hourlyQuietEnabled)
            put("hourlyQuietStartHour", j.hourlyQuietStartHour)
            put("hourlyQuietStartMinute", j.hourlyQuietStartMinute)
            put("hourlyQuietEndHour", j.hourlyQuietEndHour)
            put("hourlyQuietEndMinute", j.hourlyQuietEndMinute)
            put("hourlyDeliveryMode", j.hourlyDeliveryMode.name)
            put("hourlySpeechTemplate", j.hourlySpeechTemplate)
            put("hourlyVolumePercent", j.hourlyVolumePercent)
            put("hourlyUseAlarmStream", j.hourlyUseAlarmStream)
            put("hourlyPlayChimeBefore", j.hourlyPlayChimeBefore)
            put("hourlyRepeatCount", j.hourlyRepeatCount)
            put("hourlyRespectSilentMode", j.hourlyRespectSilentMode)
            if (j.hourlyAudioFileName != null) put("hourlyAudioFileName", j.hourlyAudioFileName)
            if (j.hourlyAudioUriString != null) put("hourlyAudioUriString", j.hourlyAudioUriString)
            if (j.hourlyAudioDisplayName != null) put("hourlyAudioDisplayName", j.hourlyAudioDisplayName)
        }
        val o = JSONObject().apply {
            put("globalEnabled", s.globalEnabled)
            put("quietHoursEnabled", s.quietHoursEnabled)
            put("quietStartHour", s.quietStartHour)
            put("quietStartMinute", s.quietStartMinute)
            put("quietEndHour", s.quietEndHour)
            put("quietEndMinute", s.quietEndMinute)
            put("defaultTtsRate", s.defaultTtsRate.toDouble())
            put("defaultTtsPitch", s.defaultTtsPitch.toDouble())
            if (s.defaultVoiceName != null) put("defaultVoiceName", s.defaultVoiceName)
            put("chimeStyle", s.chimeStyle.name)
            put("nextAlarmCode", s.nextAlarmCode)
            put("journal", jo)
        }
        atomicWrite(settingsFile, o.toString())
        _settings.value = s
    }

    private fun loadSettingsLocked(): AppSettings {
        if (!settingsFile.exists()) return AppSettings()
        return runCatching {
            val o = JSONObject(settingsFile.readText(Charsets.UTF_8))
            val jo = o.optJSONObject("journal")
            val journal = if (jo != null) {
                JournalConfig(
                    vaultPath = jo.optString("vaultPath", ""),
                    diaryFolderOverride = jo.optString("diaryFolderOverride", ""),
                    obsidianVaultName = jo.optString("obsidianVaultName", ""),
                    realtimeWatcherEnabled = jo.optBoolean("realtimeWatcherEnabled", true),
                    todoEnabled = jo.optBoolean("todoEnabled", true),
                    todoPrivacyMode = jo.optBoolean("todoPrivacyMode", false),
                    todoDeliveryMode = runCatching {
                        ReminderDeliveryMode.valueOf(jo.optString("todoDeliveryMode", ReminderDeliveryMode.TTS_AND_NOTIFICATION.name))
                    }.getOrDefault(ReminderDeliveryMode.TTS_AND_NOTIFICATION),
                    todoCatchupGraceMinutes = jo.optInt("todoCatchupGraceMinutes", 2).coerceIn(0, 30),
                    todoIgnoreQuietHours = jo.optBoolean("todoIgnoreQuietHours", true),
                    todoVolumePercent = jo.optInt("todoVolumePercent", 60).coerceIn(10, 100),
                    todoUseAlarmStream = jo.optBoolean("todoUseAlarmStream", true),
                    todoPlayChimeBefore = jo.optBoolean("todoPlayChimeBefore", true),
                    todoRepeatCount = jo.optInt("todoRepeatCount", 1).coerceIn(1, 3),
                    todoRespectSilentMode = jo.optBoolean("todoRespectSilentMode", false),
                    todoAudioFileName = jo.optString("todoAudioFileName").takeIf { it.isNotBlank() },
                    todoAudioUriString = jo.optString("todoAudioUriString").takeIf { it.isNotBlank() },
                    todoAudioDisplayName = jo.optString("todoAudioDisplayName").takeIf { it.isNotBlank() },
                    hourlyEnabled = jo.optBoolean("hourlyEnabled", true),
                    hourlyThresholdMinutes = jo.optInt("hourlyThresholdMinutes", 60).coerceIn(15, 240),
                    hourlyRepeatMinutes = jo.optInt("hourlyRepeatMinutes", 15).coerceIn(5, 120),
                    hourlyQuietEnabled = jo.optBoolean("hourlyQuietEnabled", true),
                    hourlyQuietStartHour = jo.optInt("hourlyQuietStartHour", 23).coerceIn(0, 23),
                    hourlyQuietStartMinute = jo.optInt("hourlyQuietStartMinute", 0).coerceIn(0, 59),
                    hourlyQuietEndHour = jo.optInt("hourlyQuietEndHour", 8).coerceIn(0, 23),
                    hourlyQuietEndMinute = jo.optInt("hourlyQuietEndMinute", 0).coerceIn(0, 59),
                    hourlyDeliveryMode = runCatching {
                        ReminderDeliveryMode.valueOf(jo.optString("hourlyDeliveryMode", ReminderDeliveryMode.NOTIFICATION_ONLY.name))
                    }.getOrDefault(ReminderDeliveryMode.NOTIFICATION_ONLY),
                    hourlySpeechTemplate = jo.optString(
                        "hourlySpeechTemplate",
                        "距离上次更新今日日记已过{elapsed}，记得记一笔哦。"
                    ),
                    hourlyVolumePercent = jo.optInt("hourlyVolumePercent", 60).coerceIn(10, 100),
                    hourlyUseAlarmStream = jo.optBoolean("hourlyUseAlarmStream", false),
                    hourlyPlayChimeBefore = jo.optBoolean("hourlyPlayChimeBefore", true),
                    hourlyRepeatCount = jo.optInt("hourlyRepeatCount", 1).coerceIn(1, 3),
                    hourlyRespectSilentMode = jo.optBoolean("hourlyRespectSilentMode", true),
                    hourlyAudioFileName = jo.optString("hourlyAudioFileName").takeIf { it.isNotBlank() },
                    hourlyAudioUriString = jo.optString("hourlyAudioUriString").takeIf { it.isNotBlank() },
                    hourlyAudioDisplayName = jo.optString("hourlyAudioDisplayName").takeIf { it.isNotBlank() }
                )
            } else {
                JournalConfig()
            }
            AppSettings(
                globalEnabled = o.optBoolean("globalEnabled", true),
                quietHoursEnabled = o.optBoolean("quietHoursEnabled", false),
                quietStartHour = o.optInt("quietStartHour", 23).coerceIn(0, 23),
                quietStartMinute = o.optInt("quietStartMinute", 0).coerceIn(0, 59),
                quietEndHour = o.optInt("quietEndHour", 7).coerceIn(0, 23),
                quietEndMinute = o.optInt("quietEndMinute", 0).coerceIn(0, 59),
                defaultTtsRate = o.optDouble("defaultTtsRate", 1.0).toFloat().coerceIn(0.5f, 2.0f),
                defaultTtsPitch = o.optDouble("defaultTtsPitch", 1.0).toFloat().coerceIn(0.5f, 1.5f),
                defaultVoiceName = o.optString("defaultVoiceName").takeIf { it.isNotBlank() },
                chimeStyle = runCatching {
                    ChimeStyle.valueOf(o.optString("chimeStyle", ChimeStyle.SOFT_BELL.name))
                }.getOrDefault(ChimeStyle.SOFT_BELL),
                nextAlarmCode = o.optInt("nextAlarmCode", 1001).coerceAtLeast(1001),
                journal = journal
            )
        }.getOrDefault(AppSettings())
    }

    private fun saveLogsLocked(list: List<BroadcastLog>) {
        val arr = JSONArray()
        list.forEach { log ->
            arr.put(
                JSONObject().apply {
                    put("id", log.id)
                    put("timestamp", log.timestamp)
                    put("ruleTitle", log.ruleTitle)
                    put("summary", log.summary)
                    put("status", log.status.name)
                    put("detail", log.detail)
                }
            )
        }
        atomicWrite(logsFile, arr.toString())
        _logs.value = list
    }

    private fun loadLogsLocked(): List<BroadcastLog> {
        if (!logsFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(logsFile.readText(Charsets.UTF_8))
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    add(
                        BroadcastLog(
                            id = o.optString("id", UUID.randomUUID().toString()),
                            timestamp = o.optLong("timestamp", System.currentTimeMillis()),
                            ruleTitle = o.optString("ruleTitle", "定时播报"),
                            summary = o.optString("summary", ""),
                            status = runCatching {
                                LogStatus.valueOf(o.optString("status", LogStatus.SUCCESS.name))
                            }.getOrDefault(LogStatus.SUCCESS),
                            detail = o.optString("detail", "")
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun atomicWrite(target: File, content: String) {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(content, Charsets.UTF_8)
            tmp.delete()
        }
    }

    private fun List<BroadcastRule>.sortedByRuleTime(): List<BroadcastRule> =
        sortedWith(compareBy<BroadcastRule> { it.hour * 60 + it.minute }.thenBy { it.alarmCode })

    companion object {
        private const val MAX_LOGS = 80
    }
}
