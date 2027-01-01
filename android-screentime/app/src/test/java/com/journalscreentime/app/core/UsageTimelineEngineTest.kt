package com.journalscreentime.app.core

import com.journalscreentime.app.core.UsageEventType.*
import com.journalscreentime.app.core.UsageTimelineEngine.aggregateRanking
import com.journalscreentime.app.core.UsageTimelineEngine.buildDayTimeline
import org.junit.Assert.*
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class UsageTimelineEngineTest {
    private val date = LocalDate.of(2026, 12, 26)
    private val start = date.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
    private val end = start + 86_400_000
    private fun event(offset: Long, type: UsageEventType, pkg: String? = null, activity: String? = null) =
        RawUsageEvent(start + offset, type, pkg, activity)

    private fun day(vararg events: RawUsageEvent, now: Long = end) =
        buildDayTimeline(date.toString(), start, end, now, events.toList())

    private fun slice(pkg: String, from: Long, to: Long) = AppSlice(pkg, start + from, start + to)

    @Test fun multipleSessionsSortedAndDelayedPauseIgnored() {
        val result = day(
            event(100, ACTIVITY_RESUMED, "a"), event(0, SCREEN_INTERACTIVE),
            event(200, KEYGUARD_HIDDEN), event(500, ACTIVITY_RESUMED, "b"),
            event(600, ACTIVITY_PAUSED, "a"), event(900, ACTIVITY_STOPPED, "b"),
            event(1000, SCREEN_NON_INTERACTIVE), event(1100, SCREEN_INTERACTIVE),
            event(1500, SCREEN_NON_INTERACTIVE)
        )
        assertEquals(listOf(
            ScreenSession(start, start + 1000, listOf(slice("a", 100, 500), slice("b", 500, 900))),
            ScreenSession(start + 1100, start + 1500, emptyList())
        ), result.sessions)
        assertEquals(1400L, result.totalDurationMs)
        assertEquals(1000L, result.longestMs)
    }

    @Test fun midnightCarriesScreenAndForegroundAndClipsBothEnds() {
        val result = day(
            event(-9000, SCREEN_INTERACTIVE), event(-5000, ACTIVITY_RESUMED, "a"),
            event(86_400_001, SCREEN_NON_INTERACTIVE)
        )
        assertEquals(ScreenSession(start, end, listOf(AppSlice("a", start, end))), result.sessions.single())
    }

    @Test fun lookbackExpiresAndPreviousClosedSessionsAreDiscarded() {
        val lookback = UsageTimelineEngine.LOOKBACK_MS
        assertTrue(day(event(-lookback - 1, SCREEN_INTERACTIVE)).sessions.isEmpty())
        assertEquals(start, day(event(-lookback, SCREEN_INTERACTIVE)).sessions.single().startMs)
        assertTrue(day(event(-2000, SCREEN_INTERACTIVE), event(-1, SCREEN_NON_INTERACTIVE)).sessions.isEmpty())
    }

    @Test fun ongoingSessionStopsAtNowAndFutureIsEmpty() {
        val events = arrayOf(event(10, SCREEN_INTERACTIVE), event(20, ACTIVITY_RESUMED, "a"),
            event(999, ACTIVITY_PAUSED, "a"))
        val session = day(*events, now = start + 100).sessions.single()
        assertEquals(start + 100, session.endMs)
        assertEquals(listOf(slice("a", 20, 100)), session.appSlices)
        assertTrue(day(*events, now = start - 1).sessions.isEmpty())
    }

    @Test fun shutdownAndStartupCloseActiveState() {
        for (type in listOf(DEVICE_SHUTDOWN, DEVICE_STARTUP)) {
            val result = day(event(0, SCREEN_INTERACTIVE), event(10, ACTIVITY_RESUMED, "a"),
                event(2000, type), event(2100, ACTIVITY_RESUMED, "bad"))
            assertEquals(ScreenSession(start, start + 2000, listOf(slice("a", 10, 2000))), result.sessions.single())
        }
    }

    @Test fun unlockFallbackAndLockScreenTime() {
        val result = day(event(0, KEYGUARD_HIDDEN), event(10, ACTIVITY_RESUMED, "a"),
            event(50, KEYGUARD_SHOWN), event(500, SCREEN_NON_INTERACTIVE))
        assertEquals(ScreenSession(start, start + 500, listOf(slice("a", 10, 50))), result.sessions.single())
    }

    @Test fun offScreenNoiseAndZeroLengthAreIgnored() {
        val result = day(event(-20, ACTIVITY_RESUMED, "ghost"), event(1, SCREEN_INTERACTIVE),
            event(1, SCREEN_NON_INTERACTIVE), event(2, ACTIVITY_RESUMED, "ghost"),
            event(3, SCREEN_INTERACTIVE), event(3, ACTIVITY_RESUMED, "a"),
            event(3, ACTIVITY_PAUSED, "a"), event(5, SCREEN_NON_INTERACTIVE))
        assertEquals(ScreenSession(start + 3, start + 5, emptyList()), result.sessions.single())
    }

    @Test fun preservePausesEvenWithinASession() {
        val result = day(
            event(0, SCREEN_INTERACTIVE), event(1, ACTIVITY_RESUMED, "a"), event(100, ACTIVITY_PAUSED, "a"),
            event(1600, ACTIVITY_RESUMED, "a"), event(2000, ACTIVITY_PAUSED, "a"),
            event(3501, ACTIVITY_RESUMED, "a"), event(4000, SCREEN_NON_INTERACTIVE),
            event(4001, SCREEN_INTERACTIVE), event(4002, ACTIVITY_RESUMED, "a"), event(5000, SCREEN_NON_INTERACTIVE)
        )
        assertEquals(listOf(slice("a", 1, 100), slice("a", 1600, 2000), slice("a", 3501, 4000)), result.sessions.first().appSlices)
        assertEquals(listOf(slice("a", 4002, 5000)), result.sessions.last().appSlices)
    }

    @Test fun lateStopFromOldActivityDoesNotCloseNewActivity() {
        val session = day(event(0, SCREEN_INTERACTIVE), event(1, ACTIVITY_RESUMED, "a", "First"),
            event(10, ACTIVITY_RESUMED, "a", "Second"), event(20, ACTIVITY_STOPPED, "a", "First"),
            event(100, SCREEN_NON_INTERACTIVE)).sessions.single()
        assertEquals(listOf(slice("a", 1, 100)), session.appSlices)
    }

    @Test fun sameClassDelayedStopDoesNotCloseNewInstance() {
        // 复现 B 站视频详情页连点推荐视频：旧实例 PAUSED -> 新实例 RESUMED -> 旧实例延迟 STOPPED（同包名同类名）
        val session = day(
            event(0, SCREEN_INTERACTIVE),
            event(1_000, ACTIVITY_RESUMED, "tv.danmaku.bili", "UnitedBizDetailsActivity"),
            event(10_000, ACTIVITY_PAUSED, "tv.danmaku.bili", "UnitedBizDetailsActivity"),
            event(10_100, ACTIVITY_RESUMED, "tv.danmaku.bili", "UnitedBizDetailsActivity"),
            event(11_000, ACTIVITY_STOPPED, "tv.danmaku.bili", "UnitedBizDetailsActivity"),
            event(1_200_000, ACTIVITY_PAUSED, "tv.danmaku.bili", "UnitedBizDetailsActivity"),
            event(1_200_500, ACTIVITY_STOPPED, "tv.danmaku.bili", "UnitedBizDetailsActivity"),
            event(1_201_000, SCREEN_NON_INTERACTIVE)
        ).sessions.single()
        assertEquals(
            listOf(
                slice("tv.danmaku.bili", 1_000, 10_000),
                slice("tv.danmaku.bili", 10_100, 1_200_000)
            ),
            session.appSlices
        )
    }

    @Test fun multipleConsecutiveSameClassPausesPairWithMultipleLateStops() {
        val session = day(
            event(0, SCREEN_INTERACTIVE),
            event(1_000, ACTIVITY_RESUMED, "bili", "Detail"),
            event(2_000, ACTIVITY_PAUSED, "bili", "Detail"),
            event(2_100, ACTIVITY_RESUMED, "bili", "Detail"),
            event(2_200, ACTIVITY_PAUSED, "bili", "Detail"),
            event(2_300, ACTIVITY_RESUMED, "bili", "Detail"),
            event(3_000, ACTIVITY_STOPPED, "bili", "Detail"),
            event(3_100, ACTIVITY_STOPPED, "bili", "Detail"),
            event(60_000, SCREEN_NON_INTERACTIVE)
        ).sessions.single()
        assertEquals(
            listOf(
                slice("bili", 1_000, 2_000),
                slice("bili", 2_100, 2_200),
                slice("bili", 2_300, 60_000)
            ),
            session.appSlices
        )
    }

    @Test fun cancelledLauncherPeekRestoresUnderlyingForegroundApp() {
        // 复现全面屏手势上滑取消：桌面临时 RESUMED -> PAUSED -> STOPPED，底层视频页全程未 PAUSED
        val session = day(
            event(0, SCREEN_INTERACTIVE),
            event(1_000, ACTIVITY_RESUMED, "tv.danmaku.bili", "Detail"),
            event(20_000, ACTIVITY_RESUMED, "com.android.launcher", "Launcher"),
            event(23_000, ACTIVITY_PAUSED, "com.android.launcher", "Launcher"),
            event(23_200, ACTIVITY_STOPPED, "com.android.launcher", "Launcher"),
            event(55_000, ACTIVITY_PAUSED, "tv.danmaku.bili", "Detail"),
            event(55_500, ACTIVITY_STOPPED, "tv.danmaku.bili", "Detail"),
            event(56_000, SCREEN_NON_INTERACTIVE)
        ).sessions.single()
        assertEquals(
            listOf(
                slice("tv.danmaku.bili", 1_000, 20_000),
                slice("com.android.launcher", 20_000, 23_000),
                slice("tv.danmaku.bili", 23_000, 55_000)
            ),
            session.appSlices
        )
    }

    @Test fun expiredPendingStopStillAllowsPauselessStopFallback() {
        val window = UsageTimelineEngine.PENDING_STOP_WINDOW_MS
        val session = day(
            event(0, SCREEN_INTERACTIVE),
            event(1_000, ACTIVITY_RESUMED, "app", "Main"),
            event(2_000, ACTIVITY_PAUSED, "app", "Main"),
            event(2_100, ACTIVITY_RESUMED, "app", "Main"),
            // 超过待停止配对窗口后仍未见旧 STOP，后续无 PAUSE 直接 STOP 可作为兜底关闭当前活跃实例
            event(2_000 + window + 1_000, ACTIVITY_STOPPED, "app", "Main"),
            event(2_000 + window + 10_000, SCREEN_NON_INTERACTIVE)
        ).sessions.single()
        assertEquals(
            listOf(
                slice("app", 1_000, 2_000),
                slice("app", 2_100, 2_000 + window + 1_000)
            ),
            session.appSlices
        )
    }

    @Test fun shortThresholdIsStrictAndCountsExcludedSlices() {
        val durations = listOf(1L, 2999, 3000, 5000, 10000, 30000)
        val sessions = durations.map { ScreenSession(start, start + it, listOf(slice("a", 0, it))) }
        for (threshold in listOf(0L, 3000, 5000, 10000, 30000, 30001)) {
            val valid = durations.filter { it >= threshold }
            assertEquals(AppUsageStat("a", valid.sum(), valid.size, durations.size - valid.size),
                aggregateRanking(sessions, RankingFilter(threshold)).single())
        }
    }

    @Test fun systemFiltersCoverVendorsAndResolvedHome() {
        val packages = listOf("com.android.launcher3", "com.android.launcher", "com.oppo.launcher",
            "com.oplus.launcher", "com.coloros.recents", "com.android.systemui", "custom.home", "reader")
        val sessions = packages.map { ScreenSession(start, start + 5000, listOf(slice(it, 0, 5000))) }
        assertEquals("reader", aggregateRanking(sessions, RankingFilter(), setOf("custom.home")).single().packageName)
        assertEquals(packages.size, aggregateRanking(sessions, RankingFilter(hideSystemUi = false)).size)
    }

    @Test fun weekCountsSlicesFromDifferentDaysAndRanksByDuration() {
        val monday = date.minusDays(5)
        val days = (0L..6L).map { index ->
            val at = start + (index - 5) * 86_400_000
            val pkg = if (index == 6L) "b" else "a"
            DayTimeline(monday.plusDays(index).toString(), at, at + 86_400_000,
                listOf(ScreenSession(at, at + 5000, listOf(AppSlice(pkg, at, at + 5000)))))
        }
        val week = WeekSummary(monday, days)
        assertEquals(35000L, week.totalDurationMs)
        assertEquals(listOf(AppUsageStat("a", 30000, 6, 0), AppUsageStat("b", 5000, 1, 0)),
            aggregateRanking(week.sessions))
    }

    @Test fun timeLabelsAtMidnightAndWithinDay() {
        assertEquals("24:00", UsageTimelineEngine.time(end, end))
        assertEquals("00:00:05", UsageTimelineEngine.timeWithSeconds(start + 5_000, end))
        assertEquals("24:00:00", UsageTimelineEngine.timeWithSeconds(end, end))
    }
}
