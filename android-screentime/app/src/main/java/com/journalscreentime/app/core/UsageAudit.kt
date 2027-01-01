package com.journalscreentime.app.core

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

data class SystemUsageBucket(
    val startMs: Long,
    val endMs: Long,
    val packageTotalsMs: Map<String, Long>
)

data class AuditDiscrepancy(
    val packageName: String,
    val systemMs: Long,
    val recordedMs: Long,
    val bucketStartMs: Long,
    val bucketEndMs: Long
) {
    val missingMs: Long get() = (systemMs - recordedMs).coerceAtLeast(0L)
}

object UsageAudit {
    const val DEFAULT_THRESHOLD_MS = 5 * 60 * 1000L
    const val MAX_BUCKET_SPAN_MS = 48 * 60 * 60 * 1000L

    fun coveredDates(startMs: Long, endMs: Long, zone: ZoneId): List<LocalDate> {
        if (endMs <= startMs) return emptyList()
        val first = Instant.ofEpochMilli(startMs).atZone(zone).toLocalDate()
        val last = Instant.ofEpochMilli(endMs - 1L).atZone(zone).toLocalDate()
        val dates = mutableListOf<LocalDate>()
        var cur = first
        while (!cur.isAfter(last)) {
            dates.add(cur)
            cur = cur.plusDays(1)
        }
        return dates
    }

    /**
     * 按系统每个 daily bucket 的真实时间范围 [startMs, endMs] 裁剪本机归档切片逐应用比对，
     * 避免系统按 UTC 偏移或跨午夜切桶造成的假警报。
     */
    fun findDiscrepancies(
        dayStartMs: Long,
        dayEndMs: Long,
        buckets: List<SystemUsageBucket>,
        daysByDate: Map<LocalDate, DayTimeline>,
        zone: ZoneId,
        homePackages: Set<String> = emptySet(),
        selfPackage: String? = null,
        thresholdMs: Long = DEFAULT_THRESHOLD_MS
    ): List<AuditDiscrepancy> {
        val threshold = thresholdMs.coerceAtLeast(1L)
        val worstByPkg = mutableMapOf<String, AuditDiscrepancy>()

        for (bucket in buckets) {
            val start = bucket.startMs
            val end = bucket.endMs
            if (end <= start || end - start > MAX_BUCKET_SPAN_MS) continue
            if (end <= dayStartMs || start >= dayEndMs) continue

            val dates = coveredDates(start, end, zone)
            if (dates.isEmpty() || dates.any { it !in daysByDate }) continue

            // 口径对齐：系统 totalTimeInForeground 不剔除 <3 秒短切片，本机侧同样累加全部原始切片。
            val recordedByPkg = mutableMapOf<String, Long>()
            for (d in dates) {
                val timeline = daysByDate.getValue(d)
                for (session in timeline.sessions) {
                    if (session.endMs <= start || session.startMs >= end) continue
                    for (slice in session.appSlices) {
                        val s = maxOf(slice.startMs, start)
                        val e = minOf(slice.endMs, end)
                        if (e > s) {
                            recordedByPkg[slice.packageName] = (recordedByPkg[slice.packageName] ?: 0L) + (e - s)
                        }
                    }
                }
            }

            for ((pkg, systemMs) in bucket.packageTotalsMs) {
                if (pkg.isBlank() || pkg == selfPackage) continue
                if (UsageTimelineEngine.isSystemUi(pkg, homePackages)) continue
                if (systemMs < threshold) continue
                val recordedMs = recordedByPkg[pkg] ?: 0L
                val missing = systemMs - recordedMs
                if (missing < threshold) continue
                val candidate = AuditDiscrepancy(pkg, systemMs, recordedMs, start, end)
                val existing = worstByPkg[pkg]
                if (existing == null || candidate.missingMs > existing.missingMs) {
                    worstByPkg[pkg] = candidate
                }
            }
        }

        return worstByPkg.values.sortedWith(
            compareByDescending<AuditDiscrepancy> { it.missingMs }.thenBy { it.packageName }
        )
    }
}
