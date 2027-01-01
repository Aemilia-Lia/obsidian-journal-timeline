package com.journalscreentime.app.core

import java.time.LocalDate

enum class UsageEventType {
    SCREEN_INTERACTIVE, SCREEN_NON_INTERACTIVE, KEYGUARD_HIDDEN, KEYGUARD_SHOWN,
    ACTIVITY_RESUMED, ACTIVITY_PAUSED, ACTIVITY_STOPPED, DEVICE_SHUTDOWN, DEVICE_STARTUP
}

data class RawUsageEvent(
    val timestampMs: Long,
    val type: UsageEventType,
    val packageName: String? = null,
    val className: String? = null
)

data class AppSlice(val packageName: String, val startMs: Long, val endMs: Long) {
    val durationMs get() = endMs - startMs
}

data class ScreenSession(val startMs: Long, val endMs: Long, val appSlices: List<AppSlice>) {
    val durationMs get() = endMs - startMs
}

data class DayTimeline(
    val dateKey: String,
    val dayStartMs: Long,
    val dayEndMs: Long,
    val sessions: List<ScreenSession>
) {
    val totalDurationMs get() = sessions.sumOf { it.durationMs }
    val longestMs get() = sessions.maxOfOrNull { it.durationMs } ?: 0L
}

data class AppUsageStat(
    val packageName: String,
    val totalDurationMs: Long,
    val launchCount: Int,
    val filteredShortCount: Int
)

data class RankingFilter(val minSliceDurationMs: Long = 3_000, val hideSystemUi: Boolean = true)

data class WeekSummary(val monday: LocalDate, val days: List<DayTimeline>) {
    val sessions = days.flatMap { it.sessions }
    val totalDurationMs = days.sumOf { it.totalDurationMs }
}
