package com.journalchime.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.journalchime.app.JournalChimeApp
import com.journalchime.app.MainActivity
import com.journalchime.app.audio.ChimePlayer
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.BroadcastRule
import com.journalchime.app.model.ChimeStyle
import com.journalchime.app.model.LogStatus
import com.journalchime.app.util.ReminderNotifier
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.roundToInt

object PlaybackStateHolder {
    private val _activeTitle = MutableStateFlow<String?>(null)
    val activeTitle: StateFlow<String?> = _activeTitle.asStateFlow()

    fun setActive(title: String?) {
        _activeTitle.value = title
    }
}

class BroadcastPlaybackService : Service() {

    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    /** Monotonic token prevents race conditions when a new playback interrupts an existing one. */
    private val activeGeneration = AtomicLong(0L)
    private var wakeLock: PowerManager.WakeLock? = null
    @Volatile
    private var activeTts: TextToSpeech? = null
    @Volatile
    private var activeMediaPlayer: MediaPlayer? = null
    private var audioFocusRequest: AudioFocusRequest? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: return START_NOT_STICKY

        if (action == ACTION_STOP) {
            stopCurrentPlayback()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val title = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "定时播报" }
        val isPreview = intent.getBooleanExtra(EXTRA_IS_PREVIEW, false)
        val openObsidianVault = intent.getStringExtra(EXTRA_OBSIDIAN_VAULT)
        startAsForeground(title, isPreview, openObsidianVault)

        if (action == ACTION_PREVIEW_CHIME) {
            val styleName = intent.getStringExtra(EXTRA_CHIME_STYLE)
            val style = runCatching { ChimeStyle.valueOf(styleName.orEmpty()) }
                .getOrDefault(ChimeStyle.SOFT_BELL)
            val token = beginNewGeneration()
            PlaybackStateHolder.setActive("试听提示音 · ${style.label}")
            executor.execute {
                try {
                    acquireWakeLock()
                    ChimePlayer.playBlocking(
                        style = style,
                        useAlarmStream = false,
                        volumeGain = 1.0f
                    ) { isStale(token) }
                } finally {
                    finishGenerationIfCurrent(token, startId)
                }
            }
            return START_NOT_STICKY
        }

        val audioMode = runCatching {
            AudioMode.valueOf(intent.getStringExtra(EXTRA_AUDIO_MODE) ?: AudioMode.TTS.name)
        }.getOrDefault(AudioMode.TTS)
        val speechText = intent.getStringExtra(EXTRA_SPEECH_TEXT).orEmpty()
        val speechRate = intent.getFloatExtra(EXTRA_SPEECH_RATE, 1.0f).coerceIn(0.5f, 2.0f)
        val speechPitch = intent.getFloatExtra(EXTRA_SPEECH_PITCH, 1.0f).coerceIn(0.5f, 1.5f)
        val voiceName = intent.getStringExtra(EXTRA_VOICE_NAME)?.takeIf { it.isNotBlank() }
        val audioFileName = intent.getStringExtra(EXTRA_AUDIO_FILE_NAME)?.takeIf { it.isNotBlank() }
        val audioUriString = intent.getStringExtra(EXTRA_AUDIO_URI_STRING)?.takeIf { it.isNotBlank() }
        val audioDisplayName = intent.getStringExtra(EXTRA_AUDIO_DISPLAY_NAME)?.takeIf { it.isNotBlank() }
        val repeatCount = intent.getIntExtra(EXTRA_REPEAT_COUNT, 1).coerceIn(1, 3)
        val playChime = intent.getBooleanExtra(EXTRA_PLAY_CHIME, true)
        val volumePercent = intent.getIntExtra(EXTRA_VOLUME_PERCENT, 60).coerceIn(10, 100)
        val respectSilent = intent.getBooleanExtra(EXTRA_RESPECT_SILENT, false)
        val useAlarmStream = intent.getBooleanExtra(EXTRA_USE_ALARM_STREAM, true)
        val bypassGlobalQuiet = intent.getBooleanExtra(EXTRA_BYPASS_GLOBAL_QUIET, false)
        val renderTemplate = intent.getBooleanExtra(EXTRA_RENDER_TEMPLATE, true)
        val writeLog = intent.getBooleanExtra(EXTRA_WRITE_LOG, true)

        val token = beginNewGeneration()
        PlaybackStateHolder.setActive(if (isPreview) "试听：$title" else title)

        executor.execute {
            runPlaybackTask(
                token = token,
                startId = startId,
                title = title,
                isPreview = isPreview,
                audioMode = audioMode,
                speechText = speechText,
                speechRate = speechRate,
                speechPitch = speechPitch,
                voiceName = voiceName,
                audioFileName = audioFileName,
                audioUriString = audioUriString,
                audioDisplayName = audioDisplayName,
                repeatCount = repeatCount,
                playChime = playChime,
                volumePercent = volumePercent,
                respectSilent = respectSilent,
                useAlarmStream = useAlarmStream,
                bypassGlobalQuiet = bypassGlobalQuiet,
                renderTemplate = renderTemplate,
                writeLog = writeLog
            )
        }

        return START_NOT_STICKY
    }

    private fun beginNewGeneration(): Long {
        val next = activeGeneration.incrementAndGet()
        cleanupPlayers()
        return next
    }

    private fun isStale(token: Long): Boolean = activeGeneration.get() != token

    private fun finishGenerationIfCurrent(token: Long, startId: Int) {
        if (!isStale(token)) {
            releaseWakeLock()
            PlaybackStateHolder.setActive(null)
            stopForeground(STOP_FOREGROUND_REMOVE)
        }
        stopSelf(startId)
    }

    private fun runPlaybackTask(
        token: Long,
        startId: Int,
        title: String,
        isPreview: Boolean,
        audioMode: AudioMode,
        speechText: String,
        speechRate: Float,
        speechPitch: Float,
        voiceName: String?,
        audioFileName: String?,
        audioUriString: String?,
        audioDisplayName: String?,
        repeatCount: Int,
        playChime: Boolean,
        volumePercent: Int,
        respectSilent: Boolean,
        useAlarmStream: Boolean,
        bypassGlobalQuiet: Boolean,
        renderTemplate: Boolean,
        writeLog: Boolean
    ) {
        val app = applicationContext as JournalChimeApp
        val repo = app.repository
        val settings = repo.settings.value
        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val effectiveUseAlarmStream = if (isPreview) false else useAlarmStream
        val streamType = if (effectiveUseAlarmStream) AudioManager.STREAM_ALARM else AudioManager.STREAM_MUSIC
        var originalVolume: Int? = null

        try {
            if (!isPreview) {
                if (!bypassGlobalQuiet && ScheduleCalculator.isInQuietHours(settings)) {
                    if (writeLog) {
                        repo.addLog(
                            ruleTitle = title,
                            summary = "处于免打扰时段，已自动跳过",
                            status = LogStatus.SKIPPED_QUIET
                        )
                    }
                    return
                }
                if (respectSilent && audioManager.ringerMode != AudioManager.RINGER_MODE_NORMAL) {
                    if (writeLog) {
                        repo.addLog(
                            ruleTitle = title,
                            summary = "设备处于静音/震动模式，已跳过",
                            status = LogStatus.SKIPPED_SILENT
                        )
                    }
                    return
                }
            }

            if (isStale(token)) return

            if (audioMode == AudioMode.NOTIFICATION_ONLY) {
                val rendered = if (renderTemplate) {
                    ScheduleCalculator.renderSpeechTemplate(speechText, title)
                } else {
                    speechText
                }
                ReminderNotifier.showManualRuleNotification(
                    context = applicationContext,
                    title = title,
                    body = rendered
                )
                if (!isPreview && writeLog) {
                    repo.addLog(title, rendered, LogStatus.SUCCESS, "仅系统通知（提示音）")
                }
                return
            }

            acquireWakeLock()
            requestAudioFocus(audioManager, effectiveUseAlarmStream)

            val softwareGain = if (isPreview) {
                // 试听一律走媒体声道并完全遵循当前机身媒体音量，严禁修改系统总音量
                1.0f
            } else {
                val maxVol = audioManager.getStreamMaxVolume(streamType).coerceAtLeast(1)
                val prevVol = audioManager.getStreamVolume(streamType)
                val desiredRatio = volumePercent.coerceIn(10, 100) / 100f
                val targetVol = (maxVol * desiredRatio).roundToInt().coerceIn(1, maxVol)
                if (prevVol != targetVol) {
                    runCatching { audioManager.setStreamVolume(streamType, targetVol, 0) }
                }
                val actualVol = audioManager.getStreamVolume(streamType)
                if (prevVol != targetVol && actualVol != prevVol) {
                    originalVolume = prevVol
                }
                val actualStreamRatio = actualVol.toFloat() / maxVol.toFloat()
                if (actualStreamRatio > desiredRatio && actualStreamRatio > 0f) {
                    (desiredRatio / actualStreamRatio).coerceIn(0.1f, 1.0f)
                } else {
                    1.0f
                }
            }

            if (playChime && audioMode == AudioMode.TTS && !isStale(token)) {
                ChimePlayer.playBlocking(
                    style = settings.chimeStyle,
                    useAlarmStream = effectiveUseAlarmStream,
                    volumeGain = softwareGain
                ) { isStale(token) }
                if (!isStale(token)) Thread.sleep(160L)
            }

            if (isStale(token)) return

            when (audioMode) {
                AudioMode.NOTIFICATION_ONLY -> Unit

                AudioMode.TTS -> {
                    val rendered = if (renderTemplate) {
                        ScheduleCalculator.renderSpeechTemplate(speechText, title)
                    } else {
                        speechText
                    }
                    val ok = speakWithTts(
                        token = token,
                        text = rendered,
                        rate = speechRate,
                        pitch = speechPitch,
                        preferredVoiceName = voiceName ?: settings.defaultVoiceName,
                        repeatCount = repeatCount,
                        useAlarmStream = effectiveUseAlarmStream,
                        volumeGain = softwareGain
                    )
                    if (!isPreview && writeLog) {
                        if (ok) {
                            repo.addLog(title, rendered, LogStatus.SUCCESS, "语音播报 × $repeatCount")
                        } else if (!isStale(token)) {
                            repo.addLog(title, rendered, LogStatus.FAILED, "系统 TTS 初始化或朗读失败")
                        }
                    }
                }

                AudioMode.AUDIO_FILE -> {
                    val file = repo.getAudioFile(audioFileName)
                    val uri = audioUriString?.let { runCatching { Uri.parse(it) }.getOrNull() }
                    val display = audioDisplayName ?: file?.name ?: uri?.lastPathSegment ?: "提示音"
                    val ok = when {
                        file != null -> playAudioFile(token, file, repeatCount, effectiveUseAlarmStream, softwareGain)
                        uri != null -> playAudioUri(token, uri, repeatCount, effectiveUseAlarmStream, softwareGain)
                        else -> {
                            // Fallback to built-in chime if no external file/ringtone selected
                            for (i in 1..repeatCount) {
                                if (isStale(token)) break
                                ChimePlayer.playBlocking(
                                    style = settings.chimeStyle,
                                    useAlarmStream = effectiveUseAlarmStream,
                                    volumeGain = softwareGain
                                ) { isStale(token) }
                                if (i < repeatCount && !isStale(token)) Thread.sleep(320L)
                            }
                            !isStale(token)
                        }
                    }
                    if (!isPreview && writeLog) {
                        if (ok) {
                            repo.addLog(title, display, LogStatus.SUCCESS, "音频/铃声 × $repeatCount")
                        } else if (!isStale(token)) {
                            repo.addLog(title, display, LogStatus.FAILED, "音频解码或铃声播放失败")
                        }
                    }
                }
            }
        } catch (t: Throwable) {
            if (!isPreview && writeLog && !isStale(token)) {
                repo.addLog(title, "播报异常", LogStatus.FAILED, t.message.orEmpty())
            }
        } finally {
            if (!isPreview) {
                originalVolume?.let { prev ->
                    runCatching { audioManager.setStreamVolume(streamType, prev, 0) }
                }
            }
            abandonAudioFocus(audioManager)
            cleanupPlayers()
            finishGenerationIfCurrent(token, startId)
        }
    }

    private fun speakWithTts(
        token: Long,
        text: String,
        rate: Float,
        pitch: Float,
        preferredVoiceName: String?,
        repeatCount: Int,
        useAlarmStream: Boolean,
        volumeGain: Float = 1.0f
    ): Boolean {
        val initLatch = CountDownLatch(1)
        var initStatus = TextToSpeech.ERROR

        val tts = TextToSpeech(applicationContext) { status ->
            initStatus = status
            initLatch.countDown()
        }
        activeTts = tts

        val initialized = initLatch.await(10, TimeUnit.SECONDS)
        if (!initialized || initStatus != TextToSpeech.SUCCESS || isStale(token)) {
            runCatching { tts.shutdown() }
            if (activeTts === tts) activeTts = null
            return false
        }

        return try {
            val attrs = AudioAttributes.Builder()
                .setUsage(if (useAlarmStream) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            tts.setAudioAttributes(attrs)
            tts.setSpeechRate(rate)
            tts.setPitch(pitch)

            val voices = runCatching { tts.voices }.getOrNull().orEmpty()
            val selectedVoice = preferredVoiceName?.let { name ->
                voices.firstOrNull { it.name == name && !it.isNetworkConnectionRequired }
            } ?: voices.firstOrNull {
                it.locale.language.equals("zh", true) &&
                    it.locale.country.equals("CN", true) &&
                    !it.isNetworkConnectionRequired
            } ?: voices.firstOrNull {
                it.locale.language.equals("zh", true) && !it.isNetworkConnectionRequired
            }

            if (selectedVoice != null) {
                runCatching { tts.voice = selectedVoice }
            } else {
                val res = tts.setLanguage(Locale.SIMPLIFIED_CHINESE)
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.setLanguage(Locale.getDefault())
                }
            }

            var allOk = true
            for (i in 1..repeatCount) {
                if (isStale(token)) break
                val utteranceId = "jc_${UUID.randomUUID()}"
                val doneLatch = CountDownLatch(1)
                var failed = false

                tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) {
                        if (id == utteranceId) doneLatch.countDown()
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String?) {
                        if (id == utteranceId) {
                            failed = true
                            doneLatch.countDown()
                        }
                    }

                    override fun onError(id: String?, errorCode: Int) {
                        if (id == utteranceId) {
                            failed = true
                            doneLatch.countDown()
                        }
                    }
                })

                val params = Bundle().apply {
                    putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volumeGain.coerceIn(0.05f, 1.0f))
                }
                val speakResult = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId)
                if (speakResult != TextToSpeech.SUCCESS) {
                    allOk = false
                    break
                }
                val finished = doneLatch.await(45, TimeUnit.SECONDS)
                if (!finished || failed) {
                    allOk = false
                    break
                }
                if (i < repeatCount && !isStale(token)) {
                    Thread.sleep(380L)
                }
            }
            allOk
        } finally {
            runCatching { tts.stop() }
            runCatching { tts.shutdown() }
            if (activeTts === tts) activeTts = null
        }
    }

    private fun playAudioFile(
        token: Long,
        file: File,
        repeatCount: Int,
        useAlarmStream: Boolean,
        volumeGain: Float = 1.0f
    ): Boolean =
        playMediaLoop(token, repeatCount, useAlarmStream, volumeGain) { mp -> mp.setDataSource(file.absolutePath) }

    private fun playAudioUri(
        token: Long,
        uri: Uri,
        repeatCount: Int,
        useAlarmStream: Boolean,
        volumeGain: Float = 1.0f
    ): Boolean =
        playMediaLoop(token, repeatCount, useAlarmStream, volumeGain) { mp -> mp.setDataSource(applicationContext, uri) }

    private fun playMediaLoop(
        token: Long,
        repeatCount: Int,
        useAlarmStream: Boolean,
        volumeGain: Float = 1.0f,
        configureSource: (MediaPlayer) -> Unit
    ): Boolean {
        val gain = volumeGain.coerceIn(0.05f, 1.0f)
        var allOk = true
        for (i in 1..repeatCount) {
            if (isStale(token)) break
            val doneLatch = CountDownLatch(1)
            var errored = false
            val mp = MediaPlayer()
            activeMediaPlayer = mp
            try {
                val attrs = AudioAttributes.Builder()
                    .setUsage(if (useAlarmStream) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
                mp.setAudioAttributes(attrs)
                configureSource(mp)
                mp.setOnCompletionListener { doneLatch.countDown() }
                mp.setOnErrorListener { _, _, _ ->
                    errored = true
                    doneLatch.countDown()
                    true
                }
                mp.prepare()
                mp.setVolume(gain, gain)
                mp.start()

                val finished = doneLatch.await(180, TimeUnit.SECONDS)
                if (!finished || errored) {
                    allOk = false
                    break
                }
            } catch (_: Throwable) {
                allOk = false
                break
            } finally {
                runCatching { mp.stop() }
                runCatching { mp.release() }
                if (activeMediaPlayer === mp) activeMediaPlayer = null
            }
            if (i < repeatCount && !isStale(token)) {
                Thread.sleep(380L)
            }
        }
        return allOk
    }

    private fun stopCurrentPlayback() {
        activeGeneration.incrementAndGet()
        cleanupPlayers()
        PlaybackStateHolder.setActive(null)
    }

    private fun cleanupPlayers() {
        activeTts?.let { tts ->
            runCatching { tts.stop() }
        }
        activeMediaPlayer?.let { mp ->
            runCatching {
                if (mp.isPlaying) mp.stop()
            }
            runCatching { mp.release() }
            if (activeMediaPlayer === mp) activeMediaPlayer = null
        }
    }

    private fun requestAudioFocus(audioManager: AudioManager, useAlarmStream: Boolean) {
        val attrs = AudioAttributes.Builder()
            .setUsage(if (useAlarmStream) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs)
            .setAcceptsDelayedFocusGain(false)
            .setOnAudioFocusChangeListener {}
            .build()
        audioFocusRequest = req
        runCatching { audioManager.requestAudioFocus(req) }
    }

    private fun abandonAudioFocus(audioManager: AudioManager) {
        audioFocusRequest?.let { req ->
            runCatching { audioManager.abandonAudioFocusRequest(req) }
            audioFocusRequest = null
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "JournalChime:Playback").apply {
            setReferenceCounted(false)
            acquire(120_000L)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let { wl ->
            if (wl.isHeld) runCatching { wl.release() }
        }
        wakeLock = null
    }

    private fun startAsForeground(title: String, isPreview: Boolean, obsidianVault: String?) {
        val notification = buildNotification(title, isPreview, obsidianVault)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(title: String, isPreview: Boolean, obsidianVault: String?): Notification {
        val openPending = if (obsidianVault != null) {
            ReminderNotifier.buildObsidianPendingIntent(this, obsidianVault, 2001)
        } else {
            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            PendingIntent.getActivity(
                this,
                2001,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        val stopIntent = Intent(this, BroadcastPlaybackService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            2002,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(if (isPreview) "正在试听" else "正在播报")
            .setContentText(title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_media_pause, "停止", stopPending)
            .build()
    }

    private fun ensureNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "语音播报状态",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "用于语音播报执行时展示前台状态并提供停止按钮"
            setSound(null, null)
            enableVibration(false)
        }
        nm.createNotificationChannel(channel)
    }

    override fun onDestroy() {
        stopCurrentPlayback()
        releaseWakeLock()
        executor.shutdownNow()
        super.onDestroy()
    }

    companion object {
        const val CHANNEL_ID = "journal_chime_playback"
        const val NOTIFICATION_ID = 4201

        const val ACTION_PLAY = "com.journalchime.app.ACTION_PLAY"
        const val ACTION_STOP = "com.journalchime.app.ACTION_STOP"
        const val ACTION_PREVIEW_CHIME = "com.journalchime.app.ACTION_PREVIEW_CHIME"

        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_IS_PREVIEW = "extra_is_preview"
        const val EXTRA_AUDIO_MODE = "extra_audio_mode"
        const val EXTRA_SPEECH_TEXT = "extra_speech_text"
        const val EXTRA_SPEECH_RATE = "extra_speech_rate"
        const val EXTRA_SPEECH_PITCH = "extra_speech_pitch"
        const val EXTRA_VOICE_NAME = "extra_voice_name"
        const val EXTRA_AUDIO_FILE_NAME = "extra_audio_file_name"
        const val EXTRA_AUDIO_URI_STRING = "extra_audio_uri_string"
        const val EXTRA_AUDIO_DISPLAY_NAME = "extra_audio_display_name"
        const val EXTRA_REPEAT_COUNT = "extra_repeat_count"
        const val EXTRA_PLAY_CHIME = "extra_play_chime"
        const val EXTRA_VOLUME_PERCENT = "extra_volume_percent"
        const val EXTRA_RESPECT_SILENT = "extra_respect_silent"
        const val EXTRA_USE_ALARM_STREAM = "extra_use_alarm_stream"
        const val EXTRA_CHIME_STYLE = "extra_chime_style"
        const val EXTRA_BYPASS_GLOBAL_QUIET = "extra_bypass_global_quiet"
        const val EXTRA_RENDER_TEMPLATE = "extra_render_template"
        const val EXTRA_WRITE_LOG = "extra_write_log"
        const val EXTRA_OBSIDIAN_VAULT = "extra_obsidian_vault"

        fun createRulePlaybackIntent(
            context: Context,
            rule: BroadcastRule,
            isPreview: Boolean
        ): Intent = Intent(context, BroadcastPlaybackService::class.java).apply {
            action = ACTION_PLAY
            putExtra(EXTRA_TITLE, rule.title.ifBlank { "${ScheduleCalculator.formatTime(rule.hour, rule.minute)} 播报" })
            putExtra(EXTRA_IS_PREVIEW, isPreview)
            putExtra(EXTRA_AUDIO_MODE, rule.audioMode.name)
            putExtra(EXTRA_SPEECH_TEXT, rule.speechText)
            putExtra(EXTRA_SPEECH_RATE, rule.speechRate)
            putExtra(EXTRA_SPEECH_PITCH, rule.speechPitch)
            putExtra(EXTRA_VOICE_NAME, rule.voiceName)
            putExtra(EXTRA_AUDIO_FILE_NAME, rule.audioFileName)
            putExtra(EXTRA_AUDIO_URI_STRING, rule.audioUriString)
            putExtra(EXTRA_AUDIO_DISPLAY_NAME, rule.audioDisplayName)
            putExtra(EXTRA_REPEAT_COUNT, rule.repeatCount)
            putExtra(EXTRA_PLAY_CHIME, rule.playChimeBefore)
            putExtra(EXTRA_VOLUME_PERCENT, rule.volumePercent)
            putExtra(EXTRA_RESPECT_SILENT, rule.respectSilentMode)
            putExtra(EXTRA_USE_ALARM_STREAM, if (isPreview) false else rule.useAlarmStream)
            putExtra(EXTRA_BYPASS_GLOBAL_QUIET, false)
            putExtra(EXTRA_RENDER_TEMPLATE, true)
            putExtra(EXTRA_WRITE_LOG, true)
        }

        fun createJournalPlaybackIntent(
            context: Context,
            title: String,
            audioMode: AudioMode,
            speechText: String,
            speechRate: Float,
            speechPitch: Float,
            voiceName: String?,
            audioFileName: String?,
            audioUriString: String?,
            audioDisplayName: String?,
            repeatCount: Int,
            playChime: Boolean,
            volumePercent: Int,
            respectSilent: Boolean,
            useAlarmStream: Boolean,
            obsidianVault: String,
            isPreview: Boolean = false
        ): Intent = Intent(context, BroadcastPlaybackService::class.java).apply {
            action = ACTION_PLAY
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_IS_PREVIEW, isPreview)
            putExtra(EXTRA_AUDIO_MODE, audioMode.name)
            putExtra(EXTRA_SPEECH_TEXT, speechText)
            putExtra(EXTRA_SPEECH_RATE, speechRate)
            putExtra(EXTRA_SPEECH_PITCH, speechPitch)
            putExtra(EXTRA_VOICE_NAME, voiceName)
            putExtra(EXTRA_AUDIO_FILE_NAME, audioFileName)
            putExtra(EXTRA_AUDIO_URI_STRING, audioUriString)
            putExtra(EXTRA_AUDIO_DISPLAY_NAME, audioDisplayName)
            putExtra(EXTRA_REPEAT_COUNT, repeatCount)
            putExtra(EXTRA_PLAY_CHIME, playChime)
            putExtra(EXTRA_VOLUME_PERCENT, volumePercent)
            putExtra(EXTRA_RESPECT_SILENT, respectSilent)
            putExtra(EXTRA_USE_ALARM_STREAM, useAlarmStream)
            putExtra(EXTRA_BYPASS_GLOBAL_QUIET, true)
            putExtra(EXTRA_RENDER_TEMPLATE, false)
            putExtra(EXTRA_WRITE_LOG, false)
            putExtra(EXTRA_OBSIDIAN_VAULT, obsidianVault)
        }

        fun startForegroundSafe(
            context: Context,
            intent: Intent,
            fallbackTitle: String,
            fallbackBody: String,
            fallbackVault: String? = null
        ): Boolean {
            return runCatching {
                ContextCompat.startForegroundService(context, intent)
                true
            }.getOrElse {
                ReminderNotifier.showFallbackBroadcastNotification(
                    context = context,
                    title = fallbackTitle,
                    body = fallbackBody,
                    vaultName = fallbackVault
                )
                false
            }
        }

        fun startPreview(context: Context, rule: BroadcastRule) {
            val intent = createRulePlaybackIntent(context, rule, isPreview = true)
            ContextCompat.startForegroundService(context, intent)
        }

        fun previewChime(context: Context, style: ChimeStyle) {
            val intent = Intent(context, BroadcastPlaybackService::class.java).apply {
                action = ACTION_PREVIEW_CHIME
                putExtra(EXTRA_TITLE, "试听提示音")
                putExtra(EXTRA_IS_PREVIEW, true)
                putExtra(EXTRA_CHIME_STYLE, style.name)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun previewTtsSample(
            context: Context,
            text: String,
            speechRate: Float,
            speechPitch: Float,
            voiceName: String?,
            volumePercent: Int = 60,
            useAlarmStream: Boolean = false
        ) {
            val intent = Intent(context, BroadcastPlaybackService::class.java).apply {
                action = ACTION_PLAY
                putExtra(EXTRA_TITLE, "语音试听")
                putExtra(EXTRA_IS_PREVIEW, true)
                putExtra(EXTRA_AUDIO_MODE, AudioMode.TTS.name)
                putExtra(EXTRA_SPEECH_TEXT, text)
                putExtra(EXTRA_SPEECH_RATE, speechRate.coerceIn(0.5f, 2.0f))
                putExtra(EXTRA_SPEECH_PITCH, speechPitch.coerceIn(0.5f, 1.5f))
                putExtra(EXTRA_VOICE_NAME, voiceName)
                putExtra(EXTRA_REPEAT_COUNT, 1)
                putExtra(EXTRA_PLAY_CHIME, false)
                putExtra(EXTRA_VOLUME_PERCENT, volumePercent.coerceIn(10, 100))
                putExtra(EXTRA_RESPECT_SILENT, false)
                putExtra(EXTRA_USE_ALARM_STREAM, useAlarmStream)
                putExtra(EXTRA_BYPASS_GLOBAL_QUIET, true)
                putExtra(EXTRA_RENDER_TEMPLATE, false)
                putExtra(EXTRA_WRITE_LOG, false)
            }
            startForegroundSafe(
                context = context,
                intent = intent,
                fallbackTitle = "语音试听",
                fallbackBody = text
            )
        }

        fun stopPlayback(context: Context) {
            val intent = Intent(context, BroadcastPlaybackService::class.java).apply {
                action = ACTION_STOP
            }
            runCatching { context.startService(intent) }
        }
    }
}
