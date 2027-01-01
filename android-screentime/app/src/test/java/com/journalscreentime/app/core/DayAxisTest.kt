package com.journalscreentime.app.core

import org.junit.Assert.*
import org.junit.Test

class DayAxisTest {
    private val day = DayTimeline("2026-12-29", 0, 86_400_000, emptyList())

    private fun axis(vararg slices: AppSlice): DayAxis {
        val session = ScreenSession(0, day.dayEndMs, slices.toList())
        return DayAxis(day, DetailFlowBuilder.build(listOf(session), setOf("home")))
    }

    @Test fun rowLockClampsEdgesAndSwitchesOnlyInsideOppositeTrack() {
        val chart = axis()
        assertEquals(0L, chart.resolve(-100f, 68f).timeMs)
        assertEquals(43_200_000L, chart.resolve(500f, 68f).timeMs)
        assertEquals(43_200_000L, chart.resolve(12f, 69f).timeMs)
        assertEquals(86_400_000L, chart.resolve(348f, 100f).timeMs)
        assertEquals(0, chart.resolve(100f, 89f, 0).row)
        assertEquals(1, chart.resolve(100f, 90f, 0).row)
        assertEquals(1, chart.resolve(100f, 49f, 1).row)
        assertEquals(0, chart.resolve(100f, 48f, 1).row)
    }

    @Test fun noonAndEndOfDayMatchTheVisibleRow() {
        val chart = axis(AppSlice("morning", 0, 43_200_000), AppSlice("afternoon", 43_200_000, 86_400_000))
        assertEquals("morning", chart.resolve(348f, 30f).slice?.packageName)
        assertEquals("afternoon", chart.resolve(12f, 100f).slice?.packageName)
        assertEquals("afternoon", chart.resolve(348f, 100f).slice?.packageName)
        assertEquals(180f, chart.x(1, 64_800_000), 0f)
        assertEquals(64_800_000L, chart.resolve(180f, 105f).timeMs)
    }

    @Test fun exactSwitchAndShortOverlappingSegmentWin() {
        val chart = axis(AppSlice("long", 0, 43_200_000), AppSlice("left", 20_000_000, 21_600_000),
            AppSlice("right", 21_600_000, 22_000_000))
        assertEquals("right", chart.resolve(180f, 22f).slice?.packageName)
        assertEquals("left", chart.resolve(179f, 22f).slice?.packageName)
        assertEquals("long", chart.resolve(190f, 22f).slice?.packageName)
    }

    @Test fun noiseAndScreenOnlySessionsFormRealGapsAcrossRows() {
        val chart = axis(AppSlice("a", 0, 10_000), AppSlice("home", 10_000, 40_000_000),
            AppSlice("com.android.systemui", 40_000_000, 44_000_000), AppSlice("b", 50_000_000, 60_000_000))
        val hit = chart.resolve(348f, 30f)
        assertNull(hit.slice)
        assertEquals(10_000L, hit.startMs)
        assertEquals(50_000_000L, hit.endMs)
        assertEquals(86_400_000L, axis().resolve(0f, 0f).endMs)
    }
}
