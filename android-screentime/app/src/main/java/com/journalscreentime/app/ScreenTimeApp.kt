package com.journalscreentime.app

import android.app.Application
import com.journalscreentime.app.data.DailyArchiveWorker
import com.journalscreentime.app.data.ScreenTimeRepository

class ScreenTimeApp : Application() {
    val repository by lazy { ScreenTimeRepository(this) }

    override fun onCreate() {
        super.onCreate()
        DailyArchiveWorker.schedule(this)
    }
}
