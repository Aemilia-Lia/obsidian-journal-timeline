package com.journalscreentime.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class UsageAuditTest {
    private val zone = ZoneId.of("Asia/Shanghai")
    private val dec30 = LocalDate.of(2026, 12, 30)
    private val dec31 = LocalDate.of(2026, 12, 31)

    private fun dayOf(date: LocalDate, vararg slices: AppSlice): DayTimeline {
        val start = date.atStartOfDay(zone).toInstant().toEpochMilli()
        val end = date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val session = if (slices.isEmpty()) emptyList() else listOf(ScreenSession(start, end, slices.toList()))
        return DayTimeline(date.toString(), start, end, session)
    }

    private fun at(date: LocalDate, hour: Int, minute: Int = 0, second: Int = 0): Long =
        date.atTime(hour, minute, second).atZone(zone).toInstant().toEpochMilli()

    @Test fun matchedAndShortSlicesBelowThresholdDoNotWarn() {
        // 含大量 2 秒短切片（共 6 分钟）与 1 段 30 分钟切片；总计 36 分钟 vs 系统 40 分钟（差 4 分钟 < 5 分钟）
        val slices = buildList {
            add(AppSlice("tv.danmaku.bili", at(dec31, 9, 0), at(dec31, 9, 30)))
            var t = at(dec31, 9, 35)
            repeat(180) {
                add(AppSlice("tv.danmaku.bili", t, t + 2_000L))
                t += 5_000L
            }
        }
        val day = dayOf(dec31, *slices.toTypedArray())
        val bucket = SystemUsageBucket(day.dayStartMs, at(dec31, 10, 30), mapOf("tv.danmaku.bili" to 40 * 60_000L))
        val hits = UsageAudit.findDiscrepancies(
            day.dayStartMs, day.dayEndMs, listOf(bucket), mapOf(dec31 to day), zone
        )
        assertTrue(hits.isEmpty())
    }

    @Test fun significantMissingDurationIsDetectedAndSortedDescending() {
        val day = dayOf(
            dec30,
            AppSlice("tv.danmaku.bili", at(dec30, 23, 0), at(dec30, 23, 7)),
            AppSlice("com.tencent.mobileqq", at(dec30, 21, 0), at(dec30, 21, 10))
        )
        val bucket = SystemUsageBucket(
            day.dayStartMs, day.dayEndMs,
            mapOf(
                "tv.danmaku.bili" to 59 * 60_000L,
                "com.tencent.mobileqq" to 18 * 60_000L,
                "com.android.launcher" to 20 * 60_000L,
                "com.journalscreentime.app" to 15 * 60_000L
            )
        )
        val hits = UsageAudit.findDiscrepancies(
            day.dayStartMs, day.dayEndMs, listOf(bucket), mapOf(dec30 to day), zone,
            homePackages = setOf("com.custom.home"),
            selfPackage = "com.journalscreentime.app"
        )
        assertEquals(listOf("tv.danmaku.bili", "com.tencent.mobileqq"), hits.map { it.packageName })
        assertEquals(52 * 60_000L, hits[0].missingMs)
        assertEquals(8 * 60_000L, hits[1].missingMs)
    }

    @Test fun utcCrossMidnightBucketClipsBothDaysAccurately() {
        // 系统按 UTC 00:00（北京时间 08:00）切桶：12-30 08:00 ~ 12-31 08:00
        val d30 = dayOf(
            dec30,
            AppSlice("tv.danmaku.bili", at(dec30, 7, 0), at(dec30, 7, 30)), // 桶外，不应计入
            AppSlice("tv.danmaku.bili", at(dec30, 22, 0), at(dec30, 22, 40)) // 桶内 40m
        )
        val d31 = dayOf(
            dec31,
            AppSlice("tv.danmaku.bili", at(dec31, 0, 10), at(dec31, 0, 30)), // 桶内 20m
            AppSlice("tv.danmaku.bili", at(dec31, 9, 0), at(dec31, 9, 30)) // 桶外，不应计入
        )
        val utcBucket = SystemUsageBucket(
            at(dec30, 8, 0), at(dec31, 8, 0),
            mapOf("tv.danmaku.bili" to 60 * 60_000L) // 桶内恰好 40m + 20m = 60m
        )
        val noWarn = UsageAudit.findDiscrepancies(
            d31.dayStartMs, d31.dayEndMs, listOf(utcBucket), mapOf(dec30 to d30, dec31 to d31), zone
        )
        assertTrue(noWarn.isEmpty())

        // 若系统在该跨日桶里录了 70 分钟（少 10 分钟），应精准检出
        val missingBucket = utcBucket.copy(packageTotalsMs = mapOf("tv.danmaku.bili" to 70 * 60_000L))
        val hits = UsageAudit.findDiscrepancies(
            d31.dayStartMs, d31.dayEndMs, listOf(missingBucket), mapOf(dec30 to d30, dec31 to d31), zone
        )
        assertEquals(1, hits.size)
        assertEquals(10 * 60_000L, hits.single().missingMs)
    }

    @Test fun crossMidnightBucketSkippedWhenPreviousDayNotArchived() {
        val d31 = dayOf(dec31, AppSlice("tv.danmaku.bili", at(dec31, 0, 10), at(dec31, 0, 30)))
        val utcBucket = SystemUsageBucket(
            at(dec30, 8, 0), at(dec31, 8, 0),
            mapOf("tv.danmaku.bili" to 80 * 60_000L)
        )
        // 缺少 dec30 归档，禁止误报
        val hits = UsageAudit.findDiscrepancies(
            d31.dayStartMs, d31.dayEndMs, listOf(utcBucket), mapOf(dec31 to d31), zone
        )
        assertTrue(hits.isEmpty())
    }

    @Test fun oversizedBucketIgnoredAndDuplicatePackageKeepsLargestGap() {
        val d31 = dayOf(dec31)
        val hugeBucket = SystemUsageBucket(
            at(dec30, 0, 0), at(dec31, 23, 59) + 24 * 60 * 60_000L,
            mapOf("app.huge" to 90 * 60_000L)
        )
        val b1 = SystemUsageBucket(at(dec31, 0, 0), at(dec31, 8, 0), mapOf("app.dup" to 6 * 60_000L))
        val b2 = SystemUsageBucket(at(dec31, 8, 0), at(dec31, 12, 0), mapOf("app.dup" to 12 * 60_000L))
        val hits = UsageAudit.findDiscrepancies(
            d31.dayStartMs, d31.dayEndMs, listOf(hugeBucket, b1, b2), mapOf(dec31 to d31), zone
        )
        assertEquals(1, hits.size)
        assertEquals("app.dup", hits.single().packageName)
        assertEquals(12 * 60_000L, hits.single().missingMs)
    }
}
