package com.journalchime.app.ui

import android.app.Application
import android.net.Uri
import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import androidx.lifecycle.AndroidViewModel
import com.journalchime.app.JournalChimeApp
import com.journalchime.app.alarm.AlarmScheduler
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AppSettings
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.BroadcastLog
import com.journalchime.app.model.BroadcastRule
import com.journalchime.app.model.ChimeStyle
import com.journalchime.app.model.JournalConfig
import com.journalchime.app.model.JournalDashboardState
import com.journalchime.app.model.TodoReminderItem
import com.journalchime.app.service.BroadcastPlaybackService
import com.journalchime.app.service.PlaybackStateHolder
import com.journalchime.app.util.ReminderNotifier
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

data class TtsVoiceOption(
    val name: String,
    val label: String,
    val isOffline: Boolean,
    val isChinese: Boolean
)

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val app = application as JournalChimeApp
    private val repo = app.repository
    private val coordinator = app.journalCoordinator
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val debounceExecutor: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private val debounceLock = Any()
    private var pendingReconcileTask: ScheduledFuture<*>? = null

    val rules: StateFlow<List<BroadcastRule>> = repo.rules
    val settings: StateFlow<AppSettings> = repo.settings
    val logs: StateFlow<List<BroadcastLog>> = repo.logs
    val journalDashboard: StateFlow<JournalDashboardState> = coordinator.dashboard
    val activePlaybackTitle: StateFlow<String?> = PlaybackStateHolder.activeTitle

    private val _ttsVoices = MutableStateFlow<List<TtsVoiceOption>>(emptyList())
    val ttsVoices: StateFlow<List<TtsVoiceOption>> = _ttsVoices.asStateFlow()

    private val _ttsStatusMessage = MutableStateFlow<String?>(null)
    val ttsStatusMessage: StateFlow<String?> = _ttsStatusMessage.asStateFlow()

    private var probeTts: TextToSpeech? = null

    init {
        loadAvailableVoices()
        syncJournalAsync("app-init", applyPolicy = true)
    }

    fun loadAvailableVoices() {
        probeTts?.shutdown()
        probeTts = TextToSpeech(app) { status ->
            if (status != TextToSpeech.SUCCESS) {
                _ttsStatusMessage.value = "未检测到可用的系统语音引擎，请前往设置检查"
                _ttsVoices.value = emptyList()
                return@TextToSpeech
            }
            val tts = probeTts ?: return@TextToSpeech
            val rawVoices = runCatching { tts.voices }.getOrNull().orEmpty()
            val mapped = rawVoices
                .filter { v ->
                    !v.isNetworkConnectionRequired &&
                        (v.locale.language.equals("zh", true) ||
                            v.locale.language.equals("en", true) ||
                            v.locale.language.equals("ja", true))
                }
                .map { v -> v.toOption() }
                .sortedWith(
                    compareByDescending<TtsVoiceOption> { it.isChinese }
                        .thenByDescending { it.isOffline }
                        .thenBy { it.label }
                        .thenBy { it.name }
                )
            val uniqueMapped = disambiguateVoiceOptions(mapped)
            _ttsVoices.value = uniqueMapped
            _ttsStatusMessage.value = if (uniqueMapped.none { it.isChinese }) {
                "系统当前未安装中文离线语音包，可前往 TTS 设置下载"
            } else null
        }
    }

    private fun Voice.toOption(): TtsVoiceOption {
        val langTag = when {
            locale.language.equals("zh", true) && locale.country.equals("CN", true) -> "中文(简体)"
            locale.language.equals("zh", true) && locale.country.equals("TW", true) -> "中文(繁体)"
            locale.language.equals("zh", true) && locale.country.equals("HK", true) -> "粤语(香港)"
            locale.language.equals("zh", true) -> "中文"
            locale.language.equals("en", true) -> "英语(${locale.country.ifBlank { "EN" }})"
            locale.language.equals("ja", true) -> "日语"
            else -> locale.getDisplayLanguage(Locale.SIMPLIFIED_CHINESE)
        }
        val code = extractVoiceCode(name)
        return TtsVoiceOption(
            name = name,
            label = "$langTag · $code (离线)",
            isOffline = true,
            isChinese = locale.language.equals("zh", true)
        )
    }

    fun saveRule(rule: BroadcastRule) {
        val saved = repo.upsertRule(rule)
        AlarmScheduler.scheduleRule(app, saved, settings.value.globalEnabled)
    }

    fun toggleRuleEnabled(ruleId: String, enabled: Boolean) {
        val updated = repo.setRuleEnabled(ruleId, enabled) ?: return
        AlarmScheduler.scheduleRule(app, updated, settings.value.globalEnabled)
    }

    fun deleteRule(ruleId: String) {
        val removed = repo.deleteRule(ruleId) ?: return
        AlarmScheduler.cancelRule(app, removed)
    }

    fun addQuickTemplate(
        title: String,
        hour: Int,
        minute: Int,
        days: Set<Int>,
        speechText: String
    ) {
        val s = settings.value
        val rule = BroadcastRule(
            title = title,
            hour = hour,
            minute = minute,
            daysOfWeek = days,
            enabled = true,
            audioMode = AudioMode.TTS,
            speechText = speechText,
            speechRate = s.defaultTtsRate,
            speechPitch = s.defaultTtsPitch,
            voiceName = s.defaultVoiceName
        )
        saveRule(rule)
    }

    fun setGlobalEnabled(enabled: Boolean) {
        val updated = repo.updateSettings { it.copy(globalEnabled = enabled) }
        val refreshed = repo.refreshAllNextTriggerTimes()
        AlarmScheduler.rescheduleAll(app, refreshed, updated.globalEnabled)
    }

    fun updateSettings(transform: (AppSettings) -> AppSettings) {
        updateSettings(immediate = false, transform = transform)
    }

    fun updateSettings(immediate: Boolean, transform: (AppSettings) -> AppSettings) {
        val updated = repo.updateSettings(transform)
        scheduleSettingsReconcile(updated.globalEnabled, immediate)
    }

    fun updateJournalConfig(transform: (JournalConfig) -> JournalConfig) {
        updateJournalConfig(immediate = false, transform = transform)
    }

    fun updateJournalConfig(immediate: Boolean, transform: (JournalConfig) -> JournalConfig) {
        updateSettings(immediate = immediate) { it.copy(journal = transform(it.journal)) }
    }

    private fun scheduleSettingsReconcile(globalEnabled: Boolean, immediate: Boolean) {
        synchronized(debounceLock) {
            pendingReconcileTask?.cancel(false)
            pendingReconcileTask = null
            if (immediate) {
                runCatching {
                    AlarmScheduler.rescheduleAll(app, repo.rules.value, globalEnabled)
                }
                syncJournalAsync("settings-updated", applyPolicy = true)
            } else {
                pendingReconcileTask = debounceExecutor.schedule({
                    val latestEnabled = repo.settings.value.globalEnabled
                    runCatching {
                        AlarmScheduler.rescheduleAll(app, repo.rules.value, latestEnabled)
                    }
                    syncJournalAsync("settings-updated", applyPolicy = true)
                }, SETTINGS_DEBOUNCE_MS, TimeUnit.MILLISECONDS)
            }
        }
    }

    fun syncJournalAsync(source: String = "manual", applyPolicy: Boolean = false) {
        ioExecutor.execute {
            runCatching {
                if (applyPolicy) {
                    coordinator.applyRuntimePolicies(source)
                } else {
                    coordinator.syncAndDispatch(
                        triggerSource = source,
                        allowTodoNotify = false,
                        allowHourlyNotify = false
                    )
                }
            }
        }
    }

    fun resolveObsidianVaultName(): String = coordinator.resolveObsidianVaultName(settings.value.journal)

    fun previewTodoItem(item: TodoReminderItem) {
        coordinator.previewTodoItem(item)
    }

    fun previewHourlyReminder() {
        coordinator.previewHourlyReminder()
    }

    fun previewRule(rule: BroadcastRule) {
        if (rule.audioMode == AudioMode.NOTIFICATION_ONLY) {
            val displayTitle = rule.title.ifBlank {
                "${ScheduleCalculator.formatTime(rule.hour, rule.minute)} 提醒"
            }
            val rendered = ScheduleCalculator.renderSpeechTemplate(rule.speechText, displayTitle)
            ReminderNotifier.showManualRuleNotification(
                context = app,
                title = "$displayTitle（试听）",
                body = rendered
            )
            return
        }
        BroadcastPlaybackService.startPreview(app, rule)
    }

    fun previewDefaultTts(
        voiceNameOverride: String? = null,
        rateOverride: Float? = null,
        pitchOverride: Float? = null
    ) {
        val s = settings.value
        BroadcastPlaybackService.previewTtsSample(
            context = app,
            text = DEFAULT_TTS_SAMPLE_TEXT,
            speechRate = rateOverride ?: s.defaultTtsRate,
            speechPitch = pitchOverride ?: s.defaultTtsPitch,
            voiceName = voiceNameOverride ?: s.defaultVoiceName,
            volumePercent = 60,
            useAlarmStream = false
        )
    }

    fun previewChime(style: ChimeStyle) {
        BroadcastPlaybackService.previewChime(app, style)
    }

    fun stopPlayback() {
        BroadcastPlaybackService.stopPlayback(app)
    }

    fun clearLogs() {
        repo.clearLogs()
    }

    fun importAudio(uri: Uri): Result<Pair<String, String>> = repo.importAudioFromUri(uri)

    fun cleanupUnusedAudio(fileName: String?) = repo.deleteTempAudioFile(fileName)

    fun refreshAlarms() {
        synchronized(debounceLock) {
            pendingReconcileTask?.cancel(false)
            pendingReconcileTask = null
        }
        val refreshed = repo.refreshAllNextTriggerTimes()
        AlarmScheduler.rescheduleAll(app, refreshed, settings.value.globalEnabled)
        syncJournalAsync("resume", applyPolicy = true)
    }

    override fun onCleared() {
        val hadPending = synchronized(debounceLock) {
            val pending = pendingReconcileTask
            pendingReconcileTask = null
            pending != null && !pending.isDone && pending.cancel(false)
        }
        debounceExecutor.shutdownNow()
        if (hadPending) {
            runCatching {
                AlarmScheduler.rescheduleAll(app, repo.rules.value, repo.settings.value.globalEnabled)
            }
            syncJournalAsync("settings-updated", applyPolicy = true)
        }
        probeTts?.shutdown()
        probeTts = null
        ioExecutor.shutdown()
        super.onCleared()
    }

    companion object {
        private const val SETTINGS_DEBOUNCE_MS = 500L
        private const val DEFAULT_TTS_SAMPLE_TEXT = "你好，这是离线语音播报的试听效果。"
        private val GENERIC_VOICE_SUFFIXES = listOf(
            "-local", "_local",
            "-network", "_network",
            "-language", "_language",
            "-offline", "_offline"
        )
        private val GENERIC_LOCALE_TOKENS = setOf(
            "zh", "cn", "tw", "hk", "sg", "mo", "cmn", "yue",
            "en", "us", "gb", "uk", "au", "ca", "in",
            "ja", "jp", "x", "local", "network", "language", "offline", "tts"
        )

        internal fun extractVoiceCode(rawName: String): String {
            var cleaned = rawName.trim().substringBefore('#').trim()
            if (cleaned.isEmpty()) return "默认"
            var changed = true
            while (changed) {
                changed = false
                for (suffix in GENERIC_VOICE_SUFFIXES) {
                    if (cleaned.endsWith(suffix, ignoreCase = true) && cleaned.length > suffix.length) {
                        cleaned = cleaned.dropLast(suffix.length)
                        changed = true
                    }
                }
            }
            val lower = cleaned.lowercase(Locale.ROOT)
            val xIdx = lower.indexOf("-x-")
            val candidate = if (xIdx >= 0 && xIdx + 3 < cleaned.length) {
                cleaned.substring(xIdx + 3)
            } else {
                val parts = cleaned.split('-', '_', '.').filter { it.isNotBlank() }
                val distinctive = parts.filterNot { it.lowercase(Locale.ROOT) in GENERIC_LOCALE_TOKENS }
                if (distinctive.isNotEmpty()) {
                    distinctive.joinToString("-")
                } else {
                    "标准"
                }
            }
            return candidate.trim('-', '_', '.').ifBlank { "标准" }.take(16)
        }

        internal fun disambiguateVoiceOptions(options: List<TtsVoiceOption>): List<TtsVoiceOption> {
            val counts = options.groupingBy { it.label }.eachCount()
            val seen = mutableMapOf<String, Int>()
            return options.map { opt ->
                if ((counts[opt.label] ?: 0) <= 1) {
                    opt
                } else {
                    val idx = (seen[opt.label] ?: 0) + 1
                    seen[opt.label] = idx
                    opt.copy(label = "${opt.label} #$idx")
                }
            }
        }
    }
}
