package com.journalchime.app.journal

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.journalchime.app.JournalChimeApp

/**
 * 15-minute fallback sync worker (no foreground service, no accessibility).
 * Catches background edits synced via LiveSync while the screen is off.
 */
class JournalPeriodicWorker(
    appContext: Context,
    params: WorkerParameters
) : Worker(appContext, params) {

    override fun doWork(): Result {
        val app = applicationContext as? JournalChimeApp ?: return Result.success()
        runCatching {
            app.journalCoordinator.syncAndDispatch(
                triggerSource = "periodic-15m",
                allowTodoNotify = true,
                allowHourlyNotify = true
            )
        }
        return Result.success()
    }
}
