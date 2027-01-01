package com.journalscreentime.app.data

import com.journalscreentime.app.core.AppSlice
import com.journalscreentime.app.core.DayTimeline
import com.journalscreentime.app.core.ScreenSession
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.CancellationException

class LedgerSyncTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    private val today = LocalDate.of(2027, 1, 2)
    private val yesterday = today.minusDays(1)
    private val oldest = today.minusDays(6)
    private val archive = mutableMapOf<String, ArchivedDay>()
    private var marks = emptySet<String>()
    private val files = mutableMapOf<LocalDate, String>()
    private val writes = mutableListOf<LocalDate>()
    private val reads = mutableListOf<String>()

    private fun add(date: LocalDate, pkg: String = "app") {
        val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
        val slices = listOf(AppSlice(pkg, start, start + 4000))
        val day = DayTimeline(date.toString(), start, start + 86400000,
            listOf(ScreenSession(start, start + 4000, slices)))
        archive[date.toString()] = ArchivedDay(day, start + 10000, date != today)
    }

    private fun sync(
        days: Int = 7, force: Boolean = false, badRead: LocalDate? = null,
        failure: Exception? = null, allowFinalize: Boolean = true
    ) = LedgerSync.guarded {
        LedgerSync.sync(today, days, zone, "日记库", marks, force,
            load = { key ->
                reads.add(key)
                if (key == badRead?.toString()) throw IllegalStateException()
                archive[key]
            },
            homePackages = emptySet(), nameOf = { "阅读" },
            write = { date, text ->
                if (failure != null) throw failure
                writes.add(date)
                files[date] = text
            }, markSynced = { marks = it },
            allowFinalize = allowFinalize
        )
    }

    @Test fun finalizedArchivesAreBackfilledWithoutCollectionAndCurrentDayIsAlwaysFresh() {
        add(today)
        add(yesterday)
        add(oldest)
        add(today.minusDays(7))
        assertFalse(sync().error)
        assertEquals(7, reads.size)
        assertEquals(listOf(today, yesterday, oldest), writes)
        assertTrue(files.getValue(today).contains("2027-01-02T00:00:10+08:00"))
        assertEquals(setOf(yesterday.toString(), oldest.toString()), marks)
        writes.clear()
        // 非强制刷新时，今天与昨天始终同步，前天及更早命中已封存集合则跳过
        sync()
        assertEquals(listOf(today, yesterday), writes)
        writes.clear()
        sync(force = true)
        assertEquals(listOf(today, yesterday, oldest), writes)
    }

    @Test fun todayAndYesterdayAlwaysSyncWhileDayBeforeYesterdaySkipsWhenFinalized() {
        val dayBeforeYesterday = today.minusDays(2)
        for (offset in 0L..6L) add(today.minusDays(offset))
        assertFalse(sync().error)
        assertEquals((0L..6L).map { today.minusDays(it) }, writes)
        assertEquals((1L..6L).map { today.minusDays(it).toString() }.toSet(), marks)

        writes.clear()
        reads.clear()
        assertFalse(sync().error)
        assertEquals(listOf(today, yesterday), writes)
        assertEquals(listOf(today.toString(), yesterday.toString()), reads)
        assertFalse(dayBeforeYesterday.toString() in reads)
        assertFalse(oldest.toString() in reads)
    }

    @Test fun workerChecksTwoDatesAndCannotConsumeUnwrittenOlderDays() {
        add(yesterday)
        add(oldest)
        sync(days = 2)
        assertEquals(listOf(today.toString(), yesterday.toString()), reads)
        assertEquals(listOf(yesterday), writes)
        writes.clear()
        sync()
        assertEquals(listOf(yesterday, oldest), writes)
    }

    @Test fun missingEmptyFilteredAndFailedReadsLeaveExistingFilesIntactAndContinue() {
        add(today)
        add(yesterday, "com.android.systemui")
        add(today.minusDays(2))
        val key = today.minusDays(2).toString()
        val snapshot = archive.getValue(key)
        archive[key] = snapshot.copy(day = snapshot.day.copy(sessions = emptyList()))
        add(oldest)
        for (i in 0L..3L) files[today.minusDays(i)] = "existing"
        assertTrue(sync(badRead = today).error)
        assertEquals(listOf(oldest), writes)
        for (i in 0L..3L) assertEquals("existing", files[today.minusDays(i)])
        assertEquals(setOf(oldest.toString()), marks)
    }

    @Test fun failedWritesNeverMarkFinalizedAndFailedForcedRewriteIsRetried() {
        add(yesterday)
        assertTrue(sync(failure = IOException()).error)
        assertTrue(marks.isEmpty())
        sync()
        assertEquals(setOf(yesterday.toString()), marks)
        assertTrue(sync(force = true, failure = IOException()).error)
        assertTrue(marks.isEmpty())
        sync()
        assertEquals(listOf(yesterday, yesterday), writes)
    }

    @Test fun safFailuresProduceOnlyLedgerStatusAndCoroutineCancellationStillPropagates() {
        add(yesterday)
        val status = sync(failure = SecurityException())
        assertTrue(status.error)
        assertFalse(status.bound)
        assertTrue(status.message.contains("日记库"))
        assertFalse(status.message.contains("使用情况"))
        assertTrue(marks.isEmpty())
        for (ex in listOf(IOException(), SecurityException(), IllegalArgumentException())) {
            val result = LedgerSync.guarded { throw ex }
            assertTrue(result.error)
            assertFalse(result.message.contains("使用情况"))
        }
        assertThrows(CancellationException::class.java) { sync(failure = CancellationException()) }
    }

    @Test fun allowFinalizeFalseDoesNotSealFinalizedDaysUntilSyncRecovers() {
        add(today)
        add(yesterday)
        add(oldest)
        assertFalse(sync(allowFinalize = false).error)
        assertTrue(marks.isEmpty())
        writes.clear()
        // 同步恢复后重新写入并打上已封存标记
        assertFalse(sync(allowFinalize = true).error)
        assertEquals(listOf(today, yesterday, oldest), writes)
        assertEquals(setOf(yesterday.toString(), oldest.toString()), marks)
    }
}
