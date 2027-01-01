package com.journalscreentime.app.core

import kotlin.math.roundToLong

/** 与日记 DAY_TIMELINE_LAYOUT 共用 360 × 144 坐标。绘制和命中都用同一批过滤后的应用片段。 */
internal class DayAxis(val day: DayTimeline, groups: List<DetailFlowGroup>) {
    companion object {
        const val WIDTH = 360f
        const val HEIGHT = 144f
        const val LEFT = 12f
        const val TRACK = 336f
        const val BAR = 26f
        const val MID = 69f
        const val HALF_MS = 43_200_000L
        fun top(row: Int) = 20f + row * 72f
    }

    val slices = groups.flatMap { it.slices }.sortedByDescending { it.durationMs }

    data class Pointer(
        val row: Int, val x: Float, val timeMs: Long, val slice: AppSlice?,
        val startMs: Long, val endMs: Long
    )

    fun from(row: Int) = day.dayStartMs + HALF_MS * row
    fun x(row: Int, at: Long) = LEFT + TRACK * (at - from(row)).coerceIn(0, HALF_MS) / HALF_MS

    fun resolve(rawX: Float, y: Float, lockedRow: Int? = null): Pointer {
        val row = if (lockedRow == null) {
            if (y < MID) 0 else 1
        } else {
            val otherTop = top(1 - lockedRow)
            if (y in otherTop - 2..otherTop + BAR + 2) 1 - lockedRow else lockedRow
        }
        val x = rawX.coerceIn(LEFT, LEFT + TRACK)
        val from = from(row)
        val to = from + HALF_MS
        val at = from + ((x - LEFT).toDouble() * HALF_MS / TRACK).roundToLong()
        var selected: AppSlice? = null
        var gapStart = day.dayStartMs
        var gapEnd = day.dayEndMs
        for (slice in slices) {
            if (slice.endMs <= at) gapStart = maxOf(gapStart, slice.endMs)
            if (slice.startMs >= at) gapEnd = minOf(gapEnd, slice.startMs)
            val left = maxOf(slice.startMs, from)
            val right = minOf(slice.endMs, to)
            if (left >= right || at !in left..right) continue
            // 相接处优先新片段，重叠时后绘制的短片段优先。
            if (at < right || selected == null || selected.endMs <= at || at == to) selected = slice
        }
        return Pointer(row, x, at, selected, selected?.startMs ?: gapStart, selected?.endMs ?: gapEnd)
    }
}
