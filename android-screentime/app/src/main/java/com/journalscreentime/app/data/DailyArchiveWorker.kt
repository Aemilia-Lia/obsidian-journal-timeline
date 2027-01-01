package com.journalscreentime.app.data

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.journalscreentime.app.ScreenTimeApp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

class DailyArchiveWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val repo = (applicationContext as ScreenTimeApp).repository
        try {
            if (UsagePermissionHelper.hasAccess(applicationContext)) {
                repo.syncRecent(days = 2)
            }
            repo.syncLedger(days = 2)
            Result.success()
        } catch (_: SecurityException) {
            Result.success() // 同步期间撤销权限，等下一个周期
        } catch (_: android.database.sqlite.SQLiteException) {
            if (runAttemptCount < 2) Result.retry() else Result.failure()
        }
    }

    companion object {
        fun schedule(context: Context) {
            val work = PeriodicWorkRequestBuilder<DailyArchiveWorker>(12, TimeUnit.HOURS)
                .setInitialDelay(12, TimeUnit.HOURS)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "screen-time-archive", ExistingPeriodicWorkPolicy.KEEP, work
            )
        }
    }
}
