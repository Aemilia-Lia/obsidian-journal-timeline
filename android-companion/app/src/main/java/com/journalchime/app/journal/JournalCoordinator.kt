package com.journalchime.app.journal

import android.content.Context
import android.media.AudioManager
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.journalchime.app.alarm.AlarmScheduler
import com.journalchime.app.data.RuleRepository
import com.journalchime.app.domain.JournalFileLocator
import com.journalchime.app.domain.JournalHourlyEngine
import com.journalchime.app.domain.JournalTodoEngine
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.JournalConfig
import com.journalchime.app.model.JournalDashboardState
import com.journalchime.app.model.LogStatus
import com.journalchime.app.model.ReminderDeliveryMode
import com.journalchime.app.model.TodoReminderItem
import com.journalchime.app.service.BroadcastPlaybackService
import com.journalchime.app.service.JournalWatcherService
import com.journalchime.app.util.PermissionHelper
import com.journalchime.app.util.ReminderNotifier
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.LocalDate
import java.util.concurrent.TimeUnit

class JournalCoordinator(
    private val context: Context,
    private val repo: RuleRepository
) {
    private val lock = Any()
    private val todoStateFile = File(context.filesDir, "journal_todo_state.json")
    private val hourlyStateFile = File(context.filesDir, "journal_hourly_state.json")

    @Volatile
    private var lastVaultStamp: String = ""

    private val _dashboard = MutableStateFlow(JournalDashboardState())
    val dashboard: StateFlow<JournalDashboardState> = _dashboard.asStateFlow()

    fun setWatcherRunning(running: Boolean) {
        _dashboard.value = _dashboard.value.copy(watcherRunning = running)
    }

    /** Called on settings change, app startup, or boot to reconcile alarms, WorkManager, and watcher. */
    fun applyRuntimePolicies(triggerSource: String = "policy") {
        val cfg = repo.settings.value.journal
        val active = cfg.vaultPath.isNotBlank() && (cfg.todoEnabled || cfg.hourlyEnabled)
        syncPeriodicWork(active)
        if (active && cfg.realtimeWatcherEnabled && PermissionHelper.hasStoragePermission(context)) {
            JournalWatcherService.startSafe(context)
        } else {
            JournalWatcherService.stop(context)
        }
        syncAndDispatch(
            triggerSource = triggerSource,
            allowTodoNotify = false,
            allowHourlyNotify = false
        )
    }

    /** Lightweight mtime+size check used by FileObserver and screen-off debounce. */
    fun checkDirtyAndSync(triggerSource: String): Boolean {
        val cfg = repo.settings.value.journal
        if (cfg.vaultPath.isBlank() || (!cfg.todoEnabled && !cfg.hourlyEnabled)) return false
        if (!PermissionHelper.hasStoragePermission(context)) return false
        val vaultRoot = File(cfg.vaultPath)
        if (!vaultRoot.isDirectory) return false

        val diaryFolder = JournalFileLocator.resolveDiaryFolder(vaultRoot, cfg.diaryFolderOverride)
        val newStamp = JournalFileLocator.computeVaultStamp(vaultRoot, diaryFolder, LocalDate.now())
        if (newStamp == lastVaultStamp) return false

        syncAndDispatch(
            triggerSource = triggerSource,
            allowTodoNotify = true,
            allowHourlyNotify = false
        )
        return true
    }

    fun syncAndDispatch(
        triggerSource: String,
        allowTodoNotify: Boolean = true,
        allowHourlyNotify: Boolean = true
    ) {
        synchronized(lock) {
            val nowMillis = System.currentTimeMillis()
            val today = LocalDate.now()
            val todayStr = today.toString()
            val settings = repo.settings.value
            val cfg = settings.journal
            val vaultPath = cfg.vaultPath.trim()

            if (vaultPath.isEmpty()) {
                AlarmScheduler.scheduleJournalTodoAlarm(context, null)
                AlarmScheduler.scheduleJournalHourlyAlarm(context, null)
                AlarmScheduler.scheduleMidnightAlarm(context, false)
                _dashboard.value = _dashboard.value.copy(
                    lastSyncAtMillis = nowMillis,
                    todayDate = todayStr,
                    todayDiaryPath = null,
                    todayDiaryModifiedAt = 0L,
                    pendingTodos = emptyList(),
                    sentTodoIds = emptySet(),
                    nextTodoTriggerAt = 0L,
                    nextHourlyTriggerAt = 0L,
                    hourlyStatusText = "请先在设置中选择 Obsidian 日记库目录",
                    lastSyncMessage = "未配置日记库目录"
                )
                return
            }

            if (!PermissionHelper.hasStoragePermission(context)) {
                _dashboard.value = _dashboard.value.copy(
                    lastSyncAtMillis = nowMillis,
                    todayDate = todayStr,
                    hourlyStatusText = "缺少「所有文件访问权限」，无法读取日记",
                    lastSyncMessage = "等待授予文件访问权限"
                )
                return
            }

            val vaultRoot = File(vaultPath)
            if (!vaultRoot.isDirectory) {
                AlarmScheduler.scheduleJournalTodoAlarm(context, null)
                AlarmScheduler.scheduleJournalHourlyAlarm(context, null)
                _dashboard.value = _dashboard.value.copy(
                    lastSyncAtMillis = nowMillis,
                    todayDate = todayStr,
                    todayDiaryPath = null,
                    pendingTodos = emptyList(),
                    nextTodoTriggerAt = 0L,
                    nextHourlyTriggerAt = 0L,
                    hourlyStatusText = "日记库目录不存在：$vaultPath",
                    lastSyncMessage = "目录不可访问"
                )
                return
            }

            val diaryFolder = JournalFileLocator.resolveDiaryFolder(vaultRoot, cfg.diaryFolderOverride)
            val todayFile = JournalFileLocator.findDiaryFile(vaultRoot, diaryFolder, today)
            val prevFile = JournalFileLocator.findDiaryFile(vaultRoot, diaryFolder, today.minusDays(1))
            lastVaultStamp = JournalFileLocator.computeVaultStamp(vaultRoot, diaryFolder, today)

            val activeJournal = cfg.todoEnabled || cfg.hourlyEnabled
            AlarmScheduler.scheduleMidnightAlarm(context, activeJournal)

            // 1. Todo reminder evaluation
            val sentIds = loadSentTodoIdsLocked(todayStr).toMutableSet()
            var allActiveTodos = emptyList<TodoReminderItem>()
            var nextTodoAt: Long? = null

            if (cfg.todoEnabled && todayFile != null && todayFile.canRead()) {
                val todayContent = runCatching { todayFile.readText(Charsets.UTF_8) }.getOrNull().orEmpty()
                val prevContent = prevFile?.takeIf { it.canRead() }
                    ?.let { runCatching { it.readText(Charsets.UTF_8) }.getOrNull() }

                val eval = JournalTodoEngine.evaluateNow(
                    todayContent = todayContent,
                    todayDate = today,
                    prevContent = prevContent,
                    sentIds = sentIds,
                    nowMillis = nowMillis,
                    catchupGraceMinutes = cfg.todoCatchupGraceMinutes,
                    privacyMode = cfg.todoPrivacyMode
                )
                allActiveTodos = eval.allActiveItems
                nextTodoAt = eval.nextTriggerAtMillis

                if (allowTodoNotify && eval.dueItems.isNotEmpty()) {
                    val skippedQuiet = !cfg.todoIgnoreQuietHours && ScheduleCalculator.isInQuietHours(settings, nowMillis)
                    if (skippedQuiet) {
                        eval.dueItems.forEach { sentIds.add(it.id) }
                        saveSentTodoIdsLocked(todayStr, sentIds)
                        repo.addLog(
                            ruleTitle = "日记待办",
                            summary = eval.notificationText,
                            status = LogStatus.SKIPPED_QUIET,
                            detail = "触发来源：${formatTriggerSourceLabel(triggerSource)}"
                        )
                    } else {
                        eval.dueItems.forEach { sentIds.add(it.id) }
                        saveSentTodoIdsLocked(todayStr, sentIds)
                        dispatchTodoReminder(cfg, eval.notificationText, eval.speechText, eval.dueItems.size, triggerSource)
                    }
                }
            }
            AlarmScheduler.scheduleJournalTodoAlarm(context, if (cfg.todoEnabled) nextTodoAt else null)

            // 2. Hourly diary-writing reminder evaluation
            val hourlyState = loadHourlyStateLocked(todayStr)
            val hourlyDecision = JournalHourlyEngine.evaluate(
                config = cfg,
                todayDate = today,
                todayDiaryModifiedAt = todayFile?.lastModified(),
                existingState = hourlyState,
                nowMillis = nowMillis,
                allowNotify = allowHourlyNotify
            )
            saveHourlyStateLocked(hourlyDecision.updatedState)
            AlarmScheduler.scheduleJournalHourlyAlarm(context, if (cfg.hourlyEnabled) hourlyDecision.nextTriggerAtMillis else null)

            if (hourlyDecision.action == JournalHourlyEngine.Action.NOTIFY) {
                dispatchHourlyReminder(cfg, hourlyDecision.notificationBody, hourlyDecision.speechText, triggerSource)
            }

            val syncMsg = when {
                todayFile == null -> "未找到今日日记（${todayStr}.md）"
                else -> "已同步 ${allActiveTodos.size} 条待办提醒"
            }

            _dashboard.value = _dashboard.value.copy(
                lastSyncAtMillis = nowMillis,
                todayDate = todayStr,
                diaryFolderResolved = diaryFolder,
                todayDiaryPath = todayFile?.absolutePath,
                todayDiaryModifiedAt = todayFile?.lastModified() ?: 0L,
                pendingTodos = allActiveTodos,
                sentTodoIds = sentIds.toSet(),
                nextTodoTriggerAt = nextTodoAt ?: 0L,
                nextHourlyTriggerAt = hourlyDecision.nextTriggerAtMillis ?: 0L,
                hourlyStatusText = hourlyDecision.statusText,
                lastSyncMessage = syncMsg
            )
        }
    }

    fun previewTodoItem(item: TodoReminderItem) {
        val cfg = repo.settings.value.journal
        val notif = JournalTodoEngine.formatNotificationText(listOf(item), item.triggerMin)
        val speech = JournalTodoEngine.formatSpeechText(
            dueItems = listOf(item),
            nowMin = item.triggerMin,
            privacyMode = cfg.todoPrivacyMode
        )
        val vaultName = resolveObsidianVaultName(cfg)
        ReminderNotifier.showTodoNotification(
            context = context,
            title = "待办提醒（试听）",
            body = notif,
            vaultName = vaultName,
            silent = cfg.todoDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY
        )
        if (cfg.todoDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY) {
            val s = repo.settings.value
            val mode = if (cfg.todoDeliveryMode == ReminderDeliveryMode.TTS_AND_NOTIFICATION) {
                AudioMode.TTS
            } else {
                AudioMode.AUDIO_FILE
            }
            val playbackTitle = if (cfg.todoPrivacyMode) "待办提醒" else "待办：${item.displayTitle}"
            val intent = BroadcastPlaybackService.createJournalPlaybackIntent(
                context = context,
                title = playbackTitle,
                audioMode = mode,
                speechText = speech,
                speechRate = s.defaultTtsRate,
                speechPitch = s.defaultTtsPitch,
                voiceName = s.defaultVoiceName,
                audioFileName = cfg.todoAudioFileName,
                audioUriString = cfg.todoAudioUriString,
                audioDisplayName = cfg.todoAudioDisplayName,
                repeatCount = cfg.todoRepeatCount,
                playChime = cfg.todoPlayChimeBefore && mode == AudioMode.TTS,
                volumePercent = cfg.todoVolumePercent,
                respectSilent = false,
                useAlarmStream = false,
                obsidianVault = vaultName,
                isPreview = true
            )
            BroadcastPlaybackService.startForegroundSafe(context, intent, "待办试听", notif, vaultName)
        }
    }

    fun previewHourlyReminder() {
        val cfg = repo.settings.value.journal
        val vaultName = resolveObsidianVaultName(cfg)
        val elapsedLabel = JournalHourlyEngine.formatElapsed(cfg.hourlyThresholdMinutes)
        val body = "距上次更新今日日记已过 $elapsedLabel，点击记一笔刚过去的时间。"
        val speech = cfg.hourlySpeechTemplate
            .ifBlank { "距离上次更新今日日记已过{elapsed}，记得记一笔哦。" }
            .replace("{elapsed}", elapsedLabel)

        ReminderNotifier.showHourlyNotification(
            context = context,
            title = "该写日记啦（测试）",
            body = body,
            vaultName = vaultName,
            silent = cfg.hourlyDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY
        )
        if (cfg.hourlyDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY) {
            val s = repo.settings.value
            val mode = if (cfg.hourlyDeliveryMode == ReminderDeliveryMode.TTS_AND_NOTIFICATION) {
                AudioMode.TTS
            } else {
                AudioMode.AUDIO_FILE
            }
            val intent = BroadcastPlaybackService.createJournalPlaybackIntent(
                context = context,
                title = "写日记提醒",
                audioMode = mode,
                speechText = speech,
                speechRate = s.defaultTtsRate,
                speechPitch = s.defaultTtsPitch,
                voiceName = s.defaultVoiceName,
                audioFileName = cfg.hourlyAudioFileName,
                audioUriString = cfg.hourlyAudioUriString,
                audioDisplayName = cfg.hourlyAudioDisplayName,
                repeatCount = cfg.hourlyRepeatCount,
                playChime = cfg.hourlyPlayChimeBefore && mode == AudioMode.TTS,
                volumePercent = cfg.hourlyVolumePercent,
                respectSilent = false,
                useAlarmStream = false,
                obsidianVault = vaultName,
                isPreview = true
            )
            BroadcastPlaybackService.startForegroundSafe(context, intent, "写日记提醒", body, vaultName)
        }
    }

    private fun dispatchTodoReminder(
        cfg: JournalConfig,
        notificationText: String,
        speechText: String,
        count: Int,
        triggerSource: String
    ) {
        val vaultName = resolveObsidianVaultName(cfg)
        val title = if (count > 1) "待办提醒（$count 项）" else "待办提醒"
        val isAudioOrTts = cfg.todoDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY
        val sourceLabel = formatTriggerSourceLabel(triggerSource)

        ReminderNotifier.showTodoNotification(
            context = context,
            title = title,
            body = notificationText,
            vaultName = vaultName,
            silent = isAudioOrTts
        )

        if (!isAudioOrTts) {
            repo.addLog(title, notificationText, LogStatus.SUCCESS, "仅系统通知（提示音） · $sourceLabel")
            return
        }

        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (cfg.todoRespectSilentMode && audioManager.ringerMode != AudioManager.RINGER_MODE_NORMAL) {
            repo.addLog(title, notificationText, LogStatus.SUCCESS, "静音模式已转仅通知 · $sourceLabel")
            return
        }

        val s = repo.settings.value
        val mode = if (cfg.todoDeliveryMode == ReminderDeliveryMode.TTS_AND_NOTIFICATION) {
            AudioMode.TTS
        } else {
            AudioMode.AUDIO_FILE
        }
        val intent = BroadcastPlaybackService.createJournalPlaybackIntent(
            context = context,
            title = title,
            audioMode = mode,
            speechText = speechText,
            speechRate = s.defaultTtsRate,
            speechPitch = s.defaultTtsPitch,
            voiceName = s.defaultVoiceName,
            audioFileName = cfg.todoAudioFileName,
            audioUriString = cfg.todoAudioUriString,
            audioDisplayName = cfg.todoAudioDisplayName,
            repeatCount = cfg.todoRepeatCount,
            playChime = cfg.todoPlayChimeBefore && mode == AudioMode.TTS,
            volumePercent = cfg.todoVolumePercent,
            respectSilent = cfg.todoRespectSilentMode,
            useAlarmStream = cfg.todoUseAlarmStream,
            obsidianVault = vaultName,
            isPreview = false
        )
        val started = BroadcastPlaybackService.startForegroundSafe(
            context = context,
            intent = intent,
            fallbackTitle = title,
            fallbackBody = notificationText,
            fallbackVault = vaultName
        )
        val modeDesc = if (mode == AudioMode.TTS) "通知 + 语音播报" else "通知 + 提示音/铃声"
        repo.addLog(
            ruleTitle = title,
            summary = notificationText,
            status = LogStatus.SUCCESS,
            detail = if (started) "$modeDesc · $sourceLabel" else "后台播报受限已降级通知 · $sourceLabel"
        )
    }

    private fun dispatchHourlyReminder(
        cfg: JournalConfig,
        notificationBody: String,
        speechText: String,
        triggerSource: String
    ) {
        val vaultName = resolveObsidianVaultName(cfg)
        val title = "该写日记啦"
        val isAudioOrTts = cfg.hourlyDeliveryMode != ReminderDeliveryMode.NOTIFICATION_ONLY
        val sourceLabel = formatTriggerSourceLabel(triggerSource)

        ReminderNotifier.showHourlyNotification(
            context = context,
            title = title,
            body = notificationBody,
            vaultName = vaultName,
            silent = isAudioOrTts
        )

        if (!isAudioOrTts) {
            repo.addLog(title, notificationBody, LogStatus.SUCCESS, "仅系统通知（提示音） · $sourceLabel")
            return
        }

        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        if (cfg.hourlyRespectSilentMode && audioManager.ringerMode != AudioManager.RINGER_MODE_NORMAL) {
            repo.addLog(title, notificationBody, LogStatus.SUCCESS, "静音模式已转仅通知 · $sourceLabel")
            return
        }

        val s = repo.settings.value
        val mode = if (cfg.hourlyDeliveryMode == ReminderDeliveryMode.TTS_AND_NOTIFICATION) {
            AudioMode.TTS
        } else {
            AudioMode.AUDIO_FILE
        }
        val intent = BroadcastPlaybackService.createJournalPlaybackIntent(
            context = context,
            title = title,
            audioMode = mode,
            speechText = speechText,
            speechRate = s.defaultTtsRate,
            speechPitch = s.defaultTtsPitch,
            voiceName = s.defaultVoiceName,
            audioFileName = cfg.hourlyAudioFileName,
            audioUriString = cfg.hourlyAudioUriString,
            audioDisplayName = cfg.hourlyAudioDisplayName,
            repeatCount = cfg.hourlyRepeatCount,
            playChime = cfg.hourlyPlayChimeBefore && mode == AudioMode.TTS,
            volumePercent = cfg.hourlyVolumePercent,
            respectSilent = cfg.hourlyRespectSilentMode,
            useAlarmStream = cfg.hourlyUseAlarmStream,
            obsidianVault = vaultName,
            isPreview = false
        )
        val started = BroadcastPlaybackService.startForegroundSafe(
            context = context,
            intent = intent,
            fallbackTitle = title,
            fallbackBody = notificationBody,
            fallbackVault = vaultName
        )
        val modeDesc = if (mode == AudioMode.TTS) "通知 + 语音播报" else "通知 + 提示音/铃声"
        repo.addLog(
            ruleTitle = title,
            summary = notificationBody,
            status = LogStatus.SUCCESS,
            detail = if (started) "$modeDesc · $sourceLabel" else "后台播报受限已降级通知 · $sourceLabel"
        )
    }

    fun resolveObsidianVaultName(cfg: JournalConfig): String {
        val explicit = cfg.obsidianVaultName.trim()
        if (explicit.isNotEmpty()) return explicit
        return File(cfg.vaultPath.trim()).name.takeIf { it.isNotBlank() }.orEmpty()
    }

    private fun syncPeriodicWork(enabled: Boolean) {
        val wm = WorkManager.getInstance(context)
        if (!enabled) {
            wm.cancelUniqueWork(PERIODIC_WORK_NAME)
            return
        }
        val request = PeriodicWorkRequestBuilder<JournalPeriodicWorker>(15, TimeUnit.MINUTES)
            .build()
        wm.enqueueUniquePeriodicWork(
            PERIODIC_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
    }

    private fun loadSentTodoIdsLocked(todayStr: String): Set<String> {
        if (!todoStateFile.exists()) return emptySet()
        return runCatching {
            val o = JSONObject(todoStateFile.readText(Charsets.UTF_8))
            if (o.optString("date") != todayStr) return emptySet()
            val arr = o.optJSONArray("sentIds") ?: return emptySet()
            buildSet {
                for (i in 0 until arr.length()) {
                    val v = arr.optString(i)
                    if (v.isNotBlank()) add(v)
                }
            }
        }.getOrDefault(emptySet())
    }

    private fun saveSentTodoIdsLocked(todayStr: String, ids: Set<String>) {
        val o = JSONObject().apply {
            put("date", todayStr)
            put("sentIds", JSONArray(ids.toList()))
        }
        atomicWrite(todoStateFile, o.toString())
    }

    private fun loadHourlyStateLocked(todayStr: String): JournalHourlyEngine.HourlyState {
        if (!hourlyStateFile.exists()) return JournalHourlyEngine.HourlyState(date = todayStr)
        return runCatching {
            val o = JSONObject(hourlyStateFile.readText(Charsets.UTF_8))
            if (o.optString("date") != todayStr) {
                JournalHourlyEngine.HourlyState(date = todayStr)
            } else {
                JournalHourlyEngine.HourlyState(
                    date = todayStr,
                    firstWakeMillis = o.optLong("firstWakeMillis", 0L),
                    lastNotifiedAtMillis = o.optLong("lastNotifiedAtMillis", 0L),
                    lastNotifiedAnchor = o.optString("lastNotifiedAnchor", "")
                )
            }
        }.getOrDefault(JournalHourlyEngine.HourlyState(date = todayStr))
    }

    private fun saveHourlyStateLocked(state: JournalHourlyEngine.HourlyState) {
        val o = JSONObject().apply {
            put("date", state.date)
            put("firstWakeMillis", state.firstWakeMillis)
            put("lastNotifiedAtMillis", state.lastNotifiedAtMillis)
            put("lastNotifiedAnchor", state.lastNotifiedAnchor)
        }
        atomicWrite(hourlyStateFile, o.toString())
    }

    private fun atomicWrite(target: File, content: String) {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(content, Charsets.UTF_8)
            tmp.delete()
        }
    }

    companion object {
        private const val PERIODIC_WORK_NAME = "journal_chime_periodic_sync"

        fun formatTriggerSourceLabel(source: String): String {
            val trimmed = source.trim()
            if (trimmed.isEmpty()) return "系统触发"
            return when (trimmed) {
                "todo-alarm" -> "待办闹钟"
                "hourly-alarm" -> "超期闹钟"
                "midnight-00:00" -> "零点换日"
                "file-observer" -> "文件实时监听"
                "screen-off" -> "息屏补检"
                "periodic-worker", "periodic-15m" -> "后台定期巡检"
                "manual-button", "manual" -> "手动同步"
                "settings-updated" -> "设置更新"
                "app-init" -> "启动同步"
                "resume" -> "切回刷新"
                "boot" -> "开机自启"
                "policy" -> "策略更新"
                else -> when {
                    trimmed.startsWith("system-") -> when {
                        trimmed.endsWith("BOOT_COMPLETED") -> "开机自启"
                        trimmed.endsWith("MY_PACKAGE_REPLACED") -> "应用更新后自启"
                        trimmed.endsWith("TIME_CHANGED") -> "系统时间变更"
                        trimmed.endsWith("TIMEZONE_CHANGED") -> "系统时区变更"
                        trimmed.endsWith("SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED") -> "闹钟权限变更"
                        else -> "系统触发"
                    }
                    trimmed.any { it.code > 127 } -> trimmed
                    else -> "系统触发"
                }
            }
        }
    }
}
