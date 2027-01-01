package com.journalscreentime.app.core

import org.junit.Assert.*
import org.junit.Test
import java.time.OffsetDateTime

class VaultLedgerBuilderTest {
    private val at = OffsetDateTime.parse("2026-12-29T15:12:00+08:00")
    private val start = OffsetDateTime.parse("2026-12-29T00:00:00+08:00").toInstant().toEpochMilli()
    private fun slice(id: String, from: Long, to: Long) = AppSlice(id, start + from, start + to)
    private fun session(vararg slices: AppSlice) =
        ScreenSession(slices.first().startMs, slices.last().endMs, slices.toList())
    private fun day(vararg sessions: ScreenSession) =
        DayTimeline("2026-12-29", start, start + 86_400_000, sessions.toList())

    @Test fun exactContractUsesScreenSessionsAndRankedApplicationTotals() {
        val input = day(
            session(slice("a", 0, 3000), slice("b", 3000, 12000), slice("a", 12000, 16000)),
            ScreenSession(start + 30000, start + 35000, emptyList())
        )
        val json = VaultLedgerBuilder.build(input, at) { if (it == "a") "阅读" else "音乐" }
        assertEquals("""
            {
              "schemaVersion": 1,
              "device": "mobile",
              "date": "2026-12-29",
              "updatedAt": "2026-12-29T15:12:00+08:00",
              "totalActiveSec": 21,
              "sessionCount": 2,
              "apps": [
                {"id":"b","name":"音乐","durationSec":9},
                {"id":"a","name":"阅读","durationSec":7}
              ],
              "timeline": [
                {"start":"00:00","end":"00:00","startSecOfDay":0,"endSecOfDay":3,"durationSec":3,"id":"a","name":"阅读"},
                {"start":"00:00","end":"00:00","startSecOfDay":3,"endSecOfDay":12,"durationSec":9,"id":"b","name":"音乐"},
                {"start":"00:00","end":"00:00","startSecOfDay":12,"endSecOfDay":16,"durationSec":4,"id":"a","name":"阅读"}
              ]
            }
        """.trimIndent() + "\n", json)
    }

    @Test fun mergeOnlyExactMillisecondNeighborsAndKeepActualScreenOffGaps() {
        val json = VaultLedgerBuilder.build(day(
            session(slice("a", 0, 5000), slice("a", 5000, 10000)),
            session(slice("a", 10001, 20000)),
            session(slice("a", 600000, 605000))
        ), at)!!
        assertEquals(3, json.split("startSecOfDay").size - 1)
        assertTrue(json.contains(""""startSecOfDay":0,"endSecOfDay":10"""))
        assertTrue(json.contains(""""startSecOfDay":10,"endSecOfDay":20"""))
        assertTrue(json.contains(""""startSecOfDay":600,"endSecOfDay":605"""))
        assertTrue(json.contains(""""durationSec":25"""))
    }

    @Test fun desktopAndSubThreeSecondSlicesLeaveGaps() {
        val json = VaultLedgerBuilder.build(day(session(
            slice("reader", 0, 3000), slice("flash", 3000, 5999),
            slice("reader", 5999, 9000), slice("com.android.systemui", 9000, 14000),
            slice("com.oplus.launcher", 14000, 19000), slice("custom.home", 19000, 24000)
        )), at, setOf("custom.home"))!!
        assertEquals(2, json.split("startSecOfDay").size - 1)
        for (id in listOf("flash", "systemui", "launcher", "custom.home")) assertFalse(json.contains(id))
    }

    @Test fun dayBoundsAndMidnightAreClippedAndNeverWrap() {
        val json = VaultLedgerBuilder.build(day(
            session(slice("a", -4000, 5000)), session(slice("b", 86_399_000 - 4000, 86_405_000))
        ), at)!!
        assertTrue(json.contains(""""startSecOfDay":0,"endSecOfDay":5"""))
        assertTrue(json.contains(""""start":"23:59","end":"24:00","startSecOfDay":86395,"endSecOfDay":86400,"durationSec":5"""))
    }

    @Test fun namesAreEscapedWithoutBomOrCarriageReturns() {
        val json = VaultLedgerBuilder.build(day(session(slice("pkg", 0, 5000))), at) { "A\"\\\r\n\t读" }!!
        assertTrue(json.contains("""A\"\\\u000d\u000a\u0009读"""))
        assertTrue(json.toByteArray(Charsets.UTF_8).first() == '{'.code.toByte())
        assertFalse('\r' in json)
        assertTrue(json.endsWith("}\n"))
    }

    @Test fun emptyOrEntirelyFilteredDaysHaveNoPayload() {
        assertNull(VaultLedgerBuilder.build(day(), at))
        assertNull(VaultLedgerBuilder.build(day(session(slice("a", 0, 2999))), at))
        assertNull(VaultLedgerBuilder.build(day(session(slice("com.android.launcher3", 0, 5000))), at))
    }
}
