package com.journalchime.app

import android.app.Application
import com.journalchime.app.data.RuleRepository
import com.journalchime.app.journal.JournalCoordinator

class JournalChimeApp : Application() {

    lateinit var repository: RuleRepository
        private set

    lateinit var journalCoordinator: JournalCoordinator
        private set

    override fun onCreate() {
        super.onCreate()
        repository = RuleRepository(this)
        journalCoordinator = JournalCoordinator(this, repository)
    }
}
