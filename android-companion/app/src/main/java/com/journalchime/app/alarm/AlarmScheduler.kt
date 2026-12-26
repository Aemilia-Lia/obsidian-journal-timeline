package com.journalchime.app.alarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.journalchime.app.MainActivity
import com.journalchime.app.domain.ScheduleCalculator
import com.journalchime.app.model.BroadcastRule
import com.journalchime.app.receiver.AlarmReceiver

object AlarmScheduler {

    const val ACTION_TRIGGER_BROADCAST = "com.journalchime.app.ACTION_TRIGGER_BROADCAST"
    const val ACTION_TRIGGER_JOURNAL_TODO = "com.journalchime.app.ACTION_TRIGGER_JOURNAL_TODO"
    const val ACTION_TRIGGER_JOURNAL_HOURLY = "com.journalchime.app.ACTION_TRIGGER_JOURNAL_HOURLY"
    const val ACTION_TRIGGER_MIDNIGHT_ROLLOVER = "com.journalchime.app.ACTION_TRIGGER_MIDNIGHT_ROLLOVER"
    const val EXTRA_RULE_ID = "extra_rule_id"

    private const val CODE_JOURNAL_TODO = 9001
    private const val CODE_JOURNAL_HOURLY = 9002
    private const val CODE_MIDNIGHT = 9003

    fun canScheduleExactAlarms(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return am.canScheduleExactAlarms()
    }

    fun scheduleRule(context: Context, rule: BroadcastRule, globalEnabled: Boolean) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pendingIntent = buildTriggerPendingIntent(context, rule)

        if (!globalEnabled || !rule.enabled) {
            am.cancel(pendingIntent)
            return
        }

        val triggerAt = if (rule.nextTriggerAt > System.currentTimeMillis()) {
            rule.nextTriggerAt
        } else {
            ScheduleCalculator.computeNextTriggerMillis(rule.hour, rule.minute, rule.daysOfWeek)
        }
        val code = if (rule.alarmCode > 0) rule.alarmCode else rule.id.hashCode()
        scheduleExactOrFallback(context, am, triggerAt, code, pendingIntent)
    }

    fun cancelRule(context: Context, rule: BroadcastRule) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(buildTriggerPendingIntent(context, rule))
    }

    fun rescheduleAll(context: Context, rules: List<BroadcastRule>, globalEnabled: Boolean) {
        rules.forEach { rule ->
            if (globalEnabled && rule.enabled) {
                scheduleRule(context, rule, true)
            } else {
                cancelRule(context, rule)
            }
        }
    }

    fun scheduleJournalTodoAlarm(context: Context, triggerAtMillis: Long?) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = buildJournalPendingIntent(context, ACTION_TRIGGER_JOURNAL_TODO, CODE_JOURNAL_TODO)
        if (triggerAtMillis == null || triggerAtMillis <= System.currentTimeMillis()) {
            am.cancel(pi)
            return
        }
        scheduleExactOrFallback(context, am, triggerAtMillis, CODE_JOURNAL_TODO, pi)
    }

    fun scheduleJournalHourlyAlarm(context: Context, triggerAtMillis: Long?) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = buildJournalPendingIntent(context, ACTION_TRIGGER_JOURNAL_HOURLY, CODE_JOURNAL_HOURLY)
        if (triggerAtMillis == null || triggerAtMillis <= System.currentTimeMillis()) {
            am.cancel(pi)
            return
        }
        scheduleExactOrFallback(context, am, triggerAtMillis, CODE_JOURNAL_HOURLY, pi)
    }

    fun scheduleMidnightAlarm(context: Context, enabled: Boolean) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = buildJournalPendingIntent(context, ACTION_TRIGGER_MIDNIGHT_ROLLOVER, CODE_MIDNIGHT)
        if (!enabled) {
            am.cancel(pi)
            return
        }
        val midnight = ScheduleCalculator.computeNextMidnightMillis()
        scheduleExactOrFallback(context, am, midnight, CODE_MIDNIGHT, pi)
    }

    private fun scheduleExactOrFallback(
        context: Context,
        am: AlarmManager,
        triggerAt: Long,
        showCode: Int,
        pendingIntent: PendingIntent
    ) {
        val showIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val showPendingIntent = PendingIntent.getActivity(
            context,
            showCode,
            showIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        try {
            if (canScheduleExactAlarms(context)) {
                val clockInfo = AlarmManager.AlarmClockInfo(triggerAt, showPendingIntent)
                am.setAlarmClock(clockInfo, pendingIntent)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent)
        }
    }

    private fun buildTriggerPendingIntent(context: Context, rule: BroadcastRule): PendingIntent {
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = ACTION_TRIGGER_BROADCAST
            putExtra(EXTRA_RULE_ID, rule.id)
        }
        val code = if (rule.alarmCode > 0) rule.alarmCode else rule.id.hashCode()
        return PendingIntent.getBroadcast(
            context,
            code,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildJournalPendingIntent(context: Context, action: String, code: Int): PendingIntent {
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            this.action = action
        }
        return PendingIntent.getBroadcast(
            context,
            code,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
