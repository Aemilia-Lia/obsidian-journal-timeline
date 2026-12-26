package com.journalchime.app.receiver

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.PowerManager
import com.journalchime.app.JournalChimeApp
import com.journalchime.app.alarm.AlarmScheduler
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.AudioMode
import com.journalchime.app.model.LogStatus
import com.journalchime.app.service.BroadcastPlaybackService
import com.journalchime.app.util.ReminderNotifier
import java.util.concurrent.Executors

class AlarmReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val app = context.applicationContext as JournalChimeApp

        when (action) {
            AlarmScheduler.ACTION_TRIGGER_BROADCAST -> handleManualRule(context, app, intent)
            AlarmScheduler.ACTION_TRIGGER_JOURNAL_TODO -> handleJournalTrigger(context, app, "todo-alarm", allowTodo = true, allowHourly = false)
            AlarmScheduler.ACTION_TRIGGER_JOURNAL_HOURLY -> handleJournalTrigger(context, app, "hourly-alarm", allowTodo = false, allowHourly = true)
            AlarmScheduler.ACTION_TRIGGER_MIDNIGHT_ROLLOVER -> handleJournalTrigger(context, app, "midnight-00:00", allowTodo = true, allowHourly = true)
        }
    }

    private fun handleManualRule(context: Context, app: JournalChimeApp, intent: Intent) {
        val ruleId = intent.getStringExtra(AlarmScheduler.EXTRA_RULE_ID) ?: return
        val settings = app.repository.settings.value
        val rule = app.repository.getRule(ruleId) ?: return
        if (!settings.globalEnabled || !rule.enabled) return

        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "JournalChime:AlarmHandoff")
        runCatching { wakeLock.acquire(8_000L) }

        try {
            val now = System.currentTimeMillis()
            val updatedRule = app.repository.markRuleTriggered(rule.id, now)
            if (updatedRule != null) {
                if (updatedRule.enabled && settings.globalEnabled) {
                    AlarmScheduler.scheduleRule(context, updatedRule, true)
                } else {
                    AlarmScheduler.cancelRule(context, updatedRule)
                }
            }

            if (rule.audioMode == AudioMode.NOTIFICATION_ONLY) {
                val displayTitle = rule.title.ifBlank {
                    "${ScheduleCalculator.formatTime(rule.hour, rule.minute)} 提醒"
                }
                if (ScheduleCalculator.isInQuietHours(settings, now)) {
                    app.repository.addLog(
                        ruleTitle = displayTitle,
                        summary = "处于免打扰时段，已自动跳过",
                        status = LogStatus.SKIPPED_QUIET,
                        detail = "仅系统通知（提示音）"
                    )
                    return
                }
                val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
                if (rule.respectSilentMode && audioManager.ringerMode != AudioManager.RINGER_MODE_NORMAL) {
                    app.repository.addLog(
                        ruleTitle = displayTitle,
                        summary = "设备处于静音/震动模式，已跳过",
                        status = LogStatus.SKIPPED_SILENT,
                        detail = "仅系统通知（提示音）"
                    )
                    return
                }
                val rendered = ScheduleCalculator.renderSpeechTemplate(rule.speechText, displayTitle, now)
                ReminderNotifier.showManualRuleNotification(
                    context = context,
                    title = displayTitle,
                    body = rendered
                )
                app.repository.addLog(
                    ruleTitle = displayTitle,
                    summary = rendered,
                    status = LogStatus.SUCCESS,
                    detail = "仅系统通知（提示音）"
                )
                return
            }

            val serviceIntent = BroadcastPlaybackService.createRulePlaybackIntent(
                context = context,
                rule = rule,
                isPreview = false
            )
            BroadcastPlaybackService.startForegroundSafe(
                context = context,
                intent = serviceIntent,
                fallbackTitle = rule.title.ifBlank { "定时播报" },
                fallbackBody = rule.speechText
            )
        } finally {
            if (wakeLock.isHeld) runCatching { wakeLock.release() }
        }
    }

    private fun handleJournalTrigger(
        context: Context,
        app: JournalChimeApp,
        source: String,
        allowTodo: Boolean,
        allowHourly: Boolean
    ) {
        val pending = goAsync()
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "JournalChime:JournalAlarm")
        runCatching { wakeLock.acquire(15_000L) }

        ioExecutor.execute {
            try {
                app.journalCoordinator.syncAndDispatch(
                    triggerSource = source,
                    allowTodoNotify = allowTodo,
                    allowHourlyNotify = allowHourly
                )
            } finally {
                if (wakeLock.isHeld) runCatching { wakeLock.release() }
                pending.finish()
            }
        }
    }

    companion object {
        private val ioExecutor = Executors.newSingleThreadExecutor()
    }
}
