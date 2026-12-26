package com.journalchime.app.receiver

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.journalchime.app.JournalChimeApp
import com.journalchime.app.alarm.AlarmScheduler
import java.util.concurrent.Executors

class BootAndTimeReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        val relevant = action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == Intent.ACTION_TIME_CHANGED ||
            action == Intent.ACTION_TIMEZONE_CHANGED ||
            action == AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED
        if (!relevant) return

        val pending = goAsync()
        val app = context.applicationContext as JournalChimeApp
        ioExecutor.execute {
            try {
                val refreshed = app.repository.refreshAllNextTriggerTimes()
                val settings = app.repository.settings.value
                AlarmScheduler.rescheduleAll(context, refreshed, settings.globalEnabled)
                app.journalCoordinator.applyRuntimePolicies("system-$action")
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        private val ioExecutor = Executors.newSingleThreadExecutor()
    }
}
