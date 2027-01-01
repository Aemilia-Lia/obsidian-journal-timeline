package com.journalscreentime.app.data

import com.journalscreentime.app.core.AppSlice
import com.journalscreentime.app.core.DayTimeline
import com.journalscreentime.app.core.ScreenSession
import com.journalscreentime.app.core.RawUsageEvent
import com.journalscreentime.app.core.UsageEventType
import com.journalscreentime.app.core.UsageTimelineEngine
import com.journalscreentime.app.core.VaultLedgerBuilder
import com.google.gson.JsonParser
import java.time.OffsetDateTime
import org.junit.Assert.*
import org.junit.Test

class ArchiveSafeguardTest {
    private val dayStart = 1_700_000_000_000L
    private val dayEnd = dayStart + 86_400_000L

    private fun timeline(vararg ranges: Pair<Long, Long>): DayTimeline {
        val sessions = ranges.map { (s, e) ->
            ScreenSession(s, e, listOf(AppSlice("com.example.app", s, e)))
        }
        return DayTimeline("2026-12-29", dayStart, dayEnd, sessions)
    }

    @Test fun collectorQueryEndPadsByOneSecondAfterMidnightWithoutExceedingNow() {
        // 当天内直接返回 nowMs
        assertEquals(dayStart + 5_000L, SystemUsageCollector.queryEndMs(dayEnd, dayStart + 5_000L))
        assertEquals(dayEnd, SystemUsageCollector.queryEndMs(dayEnd, dayEnd))
        // 跨零点不足 1 秒时不超过 nowMs
        assertEquals(dayEnd + 400L, SystemUsageCollector.queryEndMs(dayEnd, dayEnd + 400L))
        // 跨零点超过 1 秒时最多延伸 1000ms，防右开区间漏掉 dayEnd 边界事件
        assertEquals(dayEnd + 1_000L, SystemUsageCollector.queryEndMs(dayEnd, dayEnd + 5_000L))
    }

    @Test fun finalizeRequiresThirtyMinuteGracePeriodAfterDayEnd() {
        assertFalse(ArchiveDatabase.shouldFinalize(dayEnd, dayEnd))
        assertFalse(ArchiveDatabase.shouldFinalize(dayEnd, dayEnd + 1_000L))
        assertFalse(ArchiveDatabase.shouldFinalize(dayEnd, dayEnd + 29 * 60_000L + 59_999L))
        assertTrue(ArchiveDatabase.shouldFinalize(dayEnd, dayEnd + 30 * 60_000L))
        assertTrue(ArchiveDatabase.shouldFinalize(dayEnd, dayEnd + 60 * 60_000L))
    }

    @Test fun yesterdayResampleAllowsGrowthAndGuardsAgainstRingBufferEarlyEviction() {
        val earlyStart = dayStart + 8 * 3_600_000L
        val lateStart = dayStart + 22 * 3_600_000L
        val previous = ArchiveDatabase.PreviousArchiveMeta(
            syncedMs = dayEnd + 60_000L,
            finalized = false,
            totalDurationMs = 20 * 60_000L,
            earliestSessionStartMs = earlyStart
        )

        // 1. 缓冲期内补齐尾段（最早起点不变、总时长增长）-> 正常覆写
        val grown = timeline(
            earlyStart to earlyStart + 10 * 60_000L,
            lateStart to lateStart + 12 * 60_000L
        )
        assertEquals(
            ArchiveDatabase.SaveDecision.WRITE,
            ArchiveDatabase.decideSave(grown, dayEnd + 10 * 60_000L, true, previous)
        )

        // 2. 缓冲期内早间会话被 ROM 环形缓冲淘汰（最早起点晚于旧归档且总时长明显缩水）-> 跳过保留旧归档
        val shrunk = timeline(lateStart to lateStart + 12 * 60_000L)
        assertEquals(
            ArchiveDatabase.SaveDecision.SKIP,
            ArchiveDatabase.decideSave(shrunk, dayEnd + 15 * 60_000L, true, previous)
        )

        // 3. 超过 30 分钟缓冲后仍触发缩水护栏 -> 保留旧归档内容与 syncedMs，仅标记封存
        assertEquals(
            ArchiveDatabase.SaveDecision.FINALIZE_EXISTING_ONLY,
            ArchiveDatabase.decideSave(shrunk, dayEnd + 35 * 60_000L, true, previous)
        )

        // 4. 若最早起点未晚于旧归档，不误触发环形缓冲护栏
        val sameEarly = timeline(
            earlyStart to earlyStart + 5 * 60_000L,
            lateStart to lateStart + 10 * 60_000L
        )
        assertEquals(
            ArchiveDatabase.SaveDecision.WRITE,
            ArchiveDatabase.decideSave(sameEarly, dayEnd + 15 * 60_000L, true, previous)
        )

        // 5. 已封存归档永不覆写
        assertEquals(
            ArchiveDatabase.SaveDecision.SKIP,
            ArchiveDatabase.decideSave(grown, dayEnd + 40 * 60_000L, true, previous.copy(finalized = true))
        )
    }

    @Test fun todayTruncatedToEveningMinuteKeepsMorningAndDoesNotFinalize() {
        val morning = dayStart + 8 * 3_600_000L
        val evening = dayStart + 20 * 3_600_000L
        val late = evening to evening + 60_000L
        val old = timeline(morning to morning + 3_600_000L, late)
        val previous = ArchiveDatabase.PreviousArchiveMeta(late.second, false, old.totalDurationMs, morning)
        val now = evening + 120_000L
        assertEquals(ArchiveDatabase.SaveDecision.SKIP,
            ArchiveDatabase.decideSave(timeline(late), now, true, previous))
        assertFalse(ArchiveDatabase.shouldFinalize(dayEnd, now))
        assertEquals(ArchiveDatabase.SaveDecision.WRITE,
            ArchiveDatabase.decideSave(timeline(morning to morning + 3_600_000L, evening to now), now, true, previous))
        val json = VaultLedgerBuilder.build(old, OffsetDateTime.parse("2026-12-29T20:01:00+08:00"))!!
        val ledger = JsonParser.parseString(json).asJsonObject
        assertEquals(3660, ledger["totalActiveSec"].asInt)
        assertEquals(2, ledger.getAsJsonArray("timeline").size())
    }

    @Test fun midnightReplayExtendsSameForegroundFromOneToFifteenMinutesOnly() {
        val events = listOf(
            RawUsageEvent(dayStart - 60_000, UsageEventType.SCREEN_INTERACTIVE),
            RawUsageEvent(dayStart - 59_000, UsageEventType.ACTIVITY_RESUMED, "p")
        )
        val first = dayStart + 60_000
        val now = dayStart + 15 * 60_000
        fun replay(at: Long) = UsageTimelineEngine.buildDayTimeline("2026-12-29", dayStart, dayEnd, at, events)
        val old = replay(first)
        val grown = replay(now)
        assertFalse(events.any { it.timestampMs in dayStart..dayEnd })
        assertEquals(ArchiveDatabase.SaveDecision.WRITE, ArchiveDatabase.decideSave(old, first, false, null))
        val previous = ArchiveDatabase.PreviousArchiveMeta(first, false, old.totalDurationMs, dayStart)
        assertEquals(60_000L, old.totalDurationMs)
        assertEquals(900_000L, grown.sessions.single().appSlices.single().durationMs)
        assertEquals(ArchiveDatabase.SaveDecision.WRITE,
            ArchiveDatabase.decideSave(grown, now, false, previous, old))

        val other = timeline(dayStart to first)
        val noSlice = old.copy(sessions = listOf(ScreenSession(dayStart, first, emptyList())))
        for (base in listOf(other, noSlice, null)) {
            assertEquals(ArchiveDatabase.SaveDecision.SKIP,
                ArchiveDatabase.decideSave(grown, now, false, previous, base))
        }
        for (candidate in listOf(timeline(), old, replay(first - 1000))) {
            assertEquals(ArchiveDatabase.SaveDecision.SKIP,
                ArchiveDatabase.decideSave(candidate, now, false, previous, old))
        }
        assertEquals(ArchiveDatabase.SaveDecision.SKIP,
            ArchiveDatabase.decideSave(grown, now, false, previous.copy(finalized = true), old))
    }
}
