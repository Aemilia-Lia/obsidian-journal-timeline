package com.journalscreentime.app.core

import com.journalscreentime.app.core.UsageEventType.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

object UsageTimelineEngine {
    const val LOOKBACK_MS = 12 * 60 * 60 * 1000L
    internal const val PENDING_STOP_WINDOW_MS = 15_000L
    private val systemUi = setOf(
        "com.oppo.launcher", "com.oplus.launcher", "com.coloros.recents", "com.android.systemui"
    )

    private data class ActivityKey(val packageName: String, val className: String?)

    internal fun isSystemUi(pkg: String, homePackages: Set<String>) =
        pkg.startsWith("com.android.launcher") || pkg in systemUi || pkg in homePackages

    fun buildDayTimeline(
        dateKey: String, dayStartMs: Long, dayEndMs: Long, nowMs: Long,
        events: List<RawUsageEvent>
    ): DayTimeline {
        val limit = minOf(dayEndMs, nowMs)
        val sessions = mutableListOf<ScreenSession>()
        val day = DayTimeline(dateKey, dayStartMs, dayEndMs, sessions)
        if (limit <= dayStartMs) return day

        var screenStart: Long? = null
        var foregroundPkg: String? = null
        var foregroundStartMs = 0L
        val activeStack = mutableListOf<ActivityKey>()
        val pendingStops = mutableMapOf<ActivityKey, ArrayDeque<Long>>()
        val slices = mutableListOf<AppSlice>()

        fun syncForeground(at: Long) {
            val nextPkg = activeStack.lastOrNull()?.packageName
            if (foregroundPkg == nextPkg) return
            val prevPkg = foregroundPkg
            if (prevPkg != null) {
                val start = maxOf(foregroundStartMs, dayStartMs)
                if (at > start) {
                    val last = slices.lastOrNull()
                    if (last != null && last.packageName == prevPkg && start == last.endMs) {
                        slices[slices.lastIndex] = last.copy(endMs = at)
                    } else {
                        slices.add(AppSlice(prevPkg, start, at))
                    }
                }
            }
            foregroundPkg = nextPkg
            foregroundStartMs = at
        }

        fun removeActive(pkg: String, cls: String?): Boolean {
            for (i in activeStack.lastIndex downTo 0) {
                val entry = activeStack[i]
                if (entry.packageName == pkg &&
                    (cls == null || entry.className == null || entry.className == cls)
                ) {
                    activeStack.removeAt(i)
                    return true
                }
            }
            return false
        }

        fun consumePendingStop(pkg: String, cls: String?, at: Long): Boolean {
            fun pollFrom(key: ActivityKey): Boolean {
                val queue = pendingStops[key] ?: return false
                while (queue.isNotEmpty() && at - queue.first() > PENDING_STOP_WINDOW_MS) {
                    queue.removeFirst()
                }
                if (queue.isEmpty()) {
                    pendingStops.remove(key)
                    return false
                }
                queue.removeFirst()
                if (queue.isEmpty()) pendingStops.remove(key)
                return true
            }
            if (pollFrom(ActivityKey(pkg, cls))) return true
            if (cls == null) {
                val matchKey = pendingStops.keys.firstOrNull { it.packageName == pkg }
                if (matchKey != null && pollFrom(matchKey)) return true
            }
            return false
        }

        fun closeScreen(at: Long) {
            val start = screenStart ?: return
            activeStack.clear()
            pendingStops.clear()
            syncForeground(at)
            if (at > start) sessions.add(ScreenSession(start, at, slices.toList()))
            slices.clear()
            screenStart = null
        }

        // 回放前一天的事件，但只在当日窗口内生成区间。相同时间戳保持系统顺序。
        val window = events.filter { it.timestampMs in (dayStartMs - LOOKBACK_MS)..limit }
        for (event in window.sortedBy { it.timestampMs }) {
            val at = event.timestampMs
            when (event.type) {
                SCREEN_INTERACTIVE, KEYGUARD_HIDDEN -> {
                    if (screenStart == null) screenStart = maxOf(dayStartMs, at)
                }
                SCREEN_NON_INTERACTIVE, DEVICE_SHUTDOWN, DEVICE_STARTUP -> closeScreen(at)
                KEYGUARD_SHOWN -> {
                    // 锁屏仍可能亮着，清空前台活跃栈但保留亮屏会话。
                    activeStack.clear()
                    pendingStops.clear()
                    syncForeground(at)
                }
                ACTIVITY_RESUMED -> {
                    val pkg = event.packageName
                    if (screenStart == null || pkg.isNullOrBlank()) continue
                    val key = ActivityKey(pkg, event.className)
                    activeStack.remove(key)
                    activeStack.add(key)
                    syncForeground(at)
                }
                ACTIVITY_PAUSED -> {
                    val pkg = event.packageName ?: continue
                    val removed = removeActive(pkg, event.className)
                    val key = ActivityKey(pkg, event.className)
                    val queue = pendingStops.getOrPut(key) { ArrayDeque() }
                    while (queue.isNotEmpty() && at - queue.first() > PENDING_STOP_WINDOW_MS) {
                        queue.removeFirst()
                    }
                    queue.addLast(at)
                    if (removed) syncForeground(at)
                }
                ACTIVITY_STOPPED -> {
                    val pkg = event.packageName ?: continue
                    // 同包名同类名多实例连切（如视频详情页点推荐）时，旧实例先 PAUSED，新实例 RESUMED，
                    // 随后旧实例延迟到达的 STOPPED 必须优先抵消之前的 PAUSED，绝不能误关当前活跃新实例。
                    if (consumePendingStop(pkg, event.className, at)) continue
                    if (removeActive(pkg, event.className)) syncForeground(at)
                }
            }
        }
        closeScreen(limit)
        return day
    }

    fun aggregateRanking(
        sessions: List<ScreenSession>,
        filter: RankingFilter = RankingFilter(),
        systemPackages: Set<String> = emptySet()
    ): List<AppUsageStat> {
        val stats = mutableMapOf<String, AppUsageStat>()
        for (session in sessions) for (slice in session.appSlices) {
            val pkg = slice.packageName
            if (slice.durationMs <= 0) continue
            if (filter.hideSystemUi && isSystemUi(pkg, systemPackages)) continue
            val previous = stats[pkg] ?: AppUsageStat(pkg, 0, 0, 0)
            stats[pkg] = if (slice.durationMs < filter.minSliceDurationMs) {
                previous.copy(filteredShortCount = previous.filteredShortCount + 1)
            } else {
                previous.copy(
                    totalDurationMs = previous.totalDurationMs + slice.durationMs,
                    launchCount = previous.launchCount + 1
                )
            }
        }
        // 保留全被过滤的统计项，便于说明过滤数量。展示排行时仅列有效使用项。
        return stats.values.sortedWith(
            compareByDescending<AppUsageStat> { it.totalDurationMs }.thenBy { it.packageName }
        )
    }

    private val clock = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)
    private val clockWithSeconds = DateTimeFormatter.ofPattern("HH:mm:ss", Locale.ROOT)

    fun time(ms: Long, dayEndMs: Long): String = if (ms == dayEndMs) "24:00"
        else clock.format(Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()))

    fun timeWithSeconds(ms: Long, dayEndMs: Long): String = if (ms == dayEndMs) "24:00:00"
        else clockWithSeconds.format(Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()))

    fun duration(ms: Long): String {
        val seconds = ms / 1000
        val hours = seconds / 3600
        val minutes = seconds / 60 % 60
        return when {
            hours > 0 -> "${hours}小时${minutes}分"
            minutes > 0 -> "${minutes}分${seconds % 60}秒"
            ms in 1..999 -> "不足1秒"
            else -> "${seconds}秒"
        }
    }
}
