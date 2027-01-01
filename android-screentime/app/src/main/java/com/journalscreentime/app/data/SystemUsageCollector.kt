package com.journalscreentime.app.data

import android.app.usage.UsageEvents.Event
import android.app.usage.UsageStatsManager
import android.content.Context
import com.journalscreentime.app.core.RawUsageEvent
import com.journalscreentime.app.core.SystemUsageBucket
import com.journalscreentime.app.core.UsageEventType
import com.journalscreentime.app.core.UsageTimelineEngine.LOOKBACK_MS

class SystemUsageCollector(context: Context) {
    private val manager = context.getSystemService(UsageStatsManager::class.java)

    fun collectSystemBuckets(dayStartMs: Long, dayEndMs: Long, nowMs: Long): List<SystemUsageBucket> {
        val end = minOf(dayEndMs, nowMs)
        if (dayStartMs >= end) return emptyList()
        val stats = runCatching {
            manager?.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, dayStartMs, end)
        }.getOrNull().orEmpty()
        if (stats.isEmpty()) return emptyList()
        val grouped = linkedMapOf<Pair<Long, Long>, MutableMap<String, Long>>()
        for (item in stats) {
            val total = item.totalTimeInForeground
            val pkg = item.packageName
            if (total <= 0L || pkg.isNullOrBlank()) continue
            val start = item.firstTimeStamp
            val stop = item.lastTimeStamp
            if (stop <= start) continue
            val map = grouped.getOrPut(start to stop) { mutableMapOf() }
            map[pkg] = (map[pkg] ?: 0L) + total
        }
        return grouped.entries.map { (bounds, totals) ->
            SystemUsageBucket(bounds.first, bounds.second, totals)
        }
    }

    // 仅比较编译期整型常量，旧系统的 MOVE_TO_FOREGROUND/BACKGROUND 同值。
    @android.annotation.SuppressLint("InlinedApi")
    fun collect(dayStartMs: Long, dayEndMs: Long, nowMs: Long): List<RawUsageEvent> {
        val end = queryEndMs(dayEndMs, nowMs)
        if (dayStartMs >= end) return emptyList()
        val stream = manager?.queryEvents(dayStartMs - LOOKBACK_MS, end) ?: return emptyList()
        val event = Event()
        return buildList {
            while (stream.getNextEvent(event)) {
                val type = when (event.eventType) {
                    Event.SCREEN_INTERACTIVE -> UsageEventType.SCREEN_INTERACTIVE
                    Event.SCREEN_NON_INTERACTIVE -> UsageEventType.SCREEN_NON_INTERACTIVE
                    Event.KEYGUARD_HIDDEN -> UsageEventType.KEYGUARD_HIDDEN
                    Event.KEYGUARD_SHOWN -> UsageEventType.KEYGUARD_SHOWN
                    Event.ACTIVITY_RESUMED -> UsageEventType.ACTIVITY_RESUMED
                    Event.ACTIVITY_PAUSED -> UsageEventType.ACTIVITY_PAUSED
                    Event.ACTIVITY_STOPPED -> UsageEventType.ACTIVITY_STOPPED
                    Event.DEVICE_SHUTDOWN -> UsageEventType.DEVICE_SHUTDOWN
                    Event.DEVICE_STARTUP -> UsageEventType.DEVICE_STARTUP
                    else -> continue
                }
                add(RawUsageEvent(event.timeStamp, type, event.packageName, event.className))
            }
        }
    }

    companion object {
        internal const val BOUNDARY_PAD_MS = 1_000L

        internal fun queryEndMs(dayEndMs: Long, nowMs: Long): Long =
            if (nowMs > dayEndMs) minOf(dayEndMs + BOUNDARY_PAD_MS, nowMs) else nowMs
    }
}
