package com.journalchime.app.domain

import com.journalchime.app.model.AppSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class ScheduleCalculatorTest {

    private val zone: ZoneId = ZoneId.of("Asia/Shanghai")

    private fun millisOf(year: Int, month: Int, day: Int, hour: Int, minute: Int): Long =
        ZonedDateTime.of(year, month, day, hour, minute, 0, 0, zone).toInstant().toEpochMilli()

    @Test
    fun oneShotSchedulesTodayWhenFuture() {
        // 2026-12-25 is Friday (ISO day 5)
        val now = millisOf(2026, 12, 25, 10, 0)
        val next = ScheduleCalculator.computeNextTriggerMillis(10, 30, emptySet(), now, zone)
        assertEquals(millisOf(2026, 12, 25, 10, 30), next)
    }

    @Test
    fun oneShotSchedulesTomorrowWhenPast() {
        val now = millisOf(2026, 12, 25, 10, 30)
        val next = ScheduleCalculator.computeNextTriggerMillis(10, 30, emptySet(), now, zone)
        assertEquals(millisOf(2026, 12, 26, 10, 30), next)
    }

    @Test
    fun weekdaysSkipWeekendFromFridayAfternoon() {
        val now = millisOf(2026, 12, 25, 18, 0) // Friday
        val next = ScheduleCalculator.computeNextTriggerMillis(9, 0, setOf(1, 2, 3, 4, 5), now, zone)
        // Next Monday is 2026-12-28
        assertEquals(millisOf(2026, 12, 28, 9, 0), next)
    }

    @Test
    fun repeatLabelsMatchPresets() {
        assertEquals("仅一次", ScheduleCalculator.formatRepeatLabel(emptySet()))
        assertEquals("每天", ScheduleCalculator.formatRepeatLabel(setOf(1, 2, 3, 4, 5, 6, 7)))
        assertEquals("工作日", ScheduleCalculator.formatRepeatLabel(setOf(1, 2, 3, 4, 5)))
        assertEquals("周末", ScheduleCalculator.formatRepeatLabel(setOf(6, 7)))
        assertEquals("周一三五", ScheduleCalculator.formatRepeatLabel(setOf(5, 1, 3)))
    }

    @Test
    fun quietHoursHandleMidnightSpan() {
        val settings = AppSettings(
            quietHoursEnabled = true,
            quietStartHour = 23,
            quietStartMinute = 0,
            quietEndHour = 7,
            quietEndMinute = 0
        )
        assertTrue(ScheduleCalculator.isInQuietHours(settings, millisOf(2026, 12, 25, 23, 30), zone))
        assertTrue(ScheduleCalculator.isInQuietHours(settings, millisOf(2026, 12, 26, 6, 59), zone))
        assertFalse(ScheduleCalculator.isInQuietHours(settings, millisOf(2026, 12, 26, 7, 0), zone))
        assertFalse(ScheduleCalculator.isInQuietHours(settings, millisOf(2026, 12, 26, 15, 0), zone))
    }

    @Test
    fun templateRendersAllVariables() {
        val now = millisOf(2026, 12, 25, 8, 5) // Friday
        val rendered = ScheduleCalculator.renderSpeechTemplate(
            template = "{date}{weekday}，现在是{time}（{time24}），提醒：{title}",
            ruleTitle = "晨会",
            nowMillis = now,
            zoneId = zone
        )
        assertEquals("12月25日星期五，现在是8点05分（08:05），提醒：晨会", rendered)
    }
}
