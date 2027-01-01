package com.journalscreentime.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.journalscreentime.app.core.DayTimeline
import com.journalscreentime.app.core.UsageTimelineEngine.duration
import com.journalscreentime.app.core.WeekSummary
import java.time.LocalDate
import com.journalscreentime.app.core.DayAxis
import com.journalscreentime.app.core.DetailFlowGroup
import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.UsageTimelineEngine.time
import com.journalscreentime.app.core.UsageTimelineEngine.timeWithSeconds
import kotlin.math.abs

@Composable
private fun SummaryCard(totalMs: Long, subtitle: String, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(24.dp),
        color = MaterialTheme.colorScheme.surface
    ) {
        Column(Modifier.padding(20.dp)) {
            Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(duration(totalMs), style = MaterialTheme.typography.headlineLarge,
                fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
            Spacer(Modifier.height(18.dp))
            content()
        }
    }
}

@Composable
internal fun DayChart(
    day: DayTimeline, now: Long, groups: List<DetailFlowGroup>,
    config: SharedVaultConfig, names: Map<String, String>
) {
    val colors = MaterialTheme.colorScheme
    val axis = remember(day, groups) { DayAxis(day, groups) }
    val paint = remember { Paint(Paint.ANTI_ALIAS_FLAG).apply { typeface = Typeface.MONOSPACE } }
    var pointer by remember(axis) { mutableStateOf<DayAxis.Pointer?>(null) }
    val fallback = if (config.categories.isEmpty()) colors.primary else Color(0xFF94A3B8)
    val fills = remember(config, fallback) {
        config.rules.mapValues { config.category(it.value.itemName)?.tint() ?: fallback }
    }

    SummaryCard(day.totalDurationMs, "亮屏 ${day.sessions.size} 次   ·   最长 ${duration(day.longestMs)}") {
        Box(Modifier.fillMaxWidth().aspectRatio(DayAxis.WIDTH / DayAxis.HEIGHT)) {
            Canvas(Modifier.matchParentSize().semantics { contentDescription = "24 小时时间轴，按住左右拖动查看详情" }
                .pointerInput(axis) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        if (size.width <= 0 || size.height <= 0) return@awaitEachGesture
                        fun locate(position: Offset): DayAxis.Pointer? {
                            if (size.width <= 0 || size.height <= 0) return null
                            return axis.resolve(
                                position.x * DayAxis.WIDTH / size.width,
                                position.y * DayAxis.HEIGHT / size.height,
                                pointer?.row
                            )
                        }
                        pointer = locate(down.position) ?: return@awaitEachGesture
                        var dragging = false
                        try {
                            while (true) {
                                val move = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                                if (!move.pressed || move.isConsumed) break
                                val delta = move.position - down.position
                                if (!dragging && delta.getDistance() > viewConfiguration.touchSlop) {
                                    if (abs(delta.y) >= abs(delta.x)) break
                                    dragging = true
                                }
                                if (dragging) move.consume()
                                pointer = locate(move.position) ?: break
                            }
                        } finally {
                            pointer = null
                        }
                    }
                }) {
                if (size.width <= 0f || size.height <= 0f) return@Canvas
                val scale = size.width / DayAxis.WIDTH
                val hint = colors.onSurface
                paint.color = hint.copy(alpha = 0.62f).toArgb()
                paint.textSize = 10.5f * scale
                for (row in 0..1) {
                    val top = DayAxis.top(row) * scale
                    val height = DayAxis.BAR * scale
                    drawRect(hint.copy(alpha = 0.06f), Offset(DayAxis.LEFT * scale, top),
                        Size(DayAxis.TRACK * scale, height))
                    for (tick in 0..6) {
                        val x = (DayAxis.LEFT + DayAxis.TRACK * tick / 6) * scale
                        drawLine(hint.copy(alpha = 0.14f), Offset(x, top - 3 * scale),
                            Offset(x, top + height + 3 * scale), scale)
                        paint.textAlign = when (tick) {
                            0 -> Paint.Align.LEFT
                            6 -> Paint.Align.RIGHT
                            else -> Paint.Align.CENTER
                        }
                        drawContext.canvas.nativeCanvas.drawText(
                            (row * 12 + tick * 2).toString().padStart(2, '0'), x, top + height + 16 * scale, paint
                        )
                    }
                    for (slice in axis.slices) {
                        val left = axis.x(row, slice.startMs) * scale
                        val right = axis.x(row, slice.endMs) * scale
                        if (right > left) drawRect((fills[slice.packageName] ?: fallback).copy(alpha = 0.96f),
                            Offset(left, top), Size(right - left, height))
                    }
                    if (pointer == null && now in axis.from(row) until axis.from(row + 1)) {
                        val x = axis.x(row, now) * scale
                        drawLine(colors.tertiary, Offset(x, top), Offset(x, top + height), 1.5f * scale)
                    }
                }
                pointer?.let {
                    val center = Offset(it.x * scale, DayAxis.MID * scale)
                    val end = Offset(center.x, if (it.row == 0) 0f else size.height)
                    drawLine(colors.surface, center, end, 3f * scale)
                    drawLine(hint, center, end, 1.2f * scale)
                    drawCircle(hint, 2.6f * scale, center)
                }
            }
            pointer?.let { hit ->
                val pkg = hit.slice?.packageName
                val app = names[pkg] ?: pkg
                val item = config.rules[pkg]?.itemName
                val category = item?.let(config::category)
                val title = if (item != null) "$item · $app" else app ?: "未记录"
                val range = "${timeWithSeconds(hit.startMs, day.dayEndMs)} – ${timeWithSeconds(hit.endMs, day.dayEndMs)}"
                val length = duration(hit.endMs - hit.startMs)
                Popup(popupPositionProvider = remember(hit.row) { CardPosition(hit.row) }) {
                    Surface(shape = RoundedCornerShape(14.dp), tonalElevation = 5.dp, shadowElevation = 4.dp,
                        modifier = Modifier.widthIn(max = 330.dp)) {
                        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(time(hit.timeMs, day.dayEndMs), fontWeight = FontWeight.Bold)
                                Box(Modifier.padding(horizontal = 8.dp).size(9.dp)
                                    .background(if (pkg == null) colors.outline else fills[pkg] ?: fallback,
                                        RoundedCornerShape(50)))
                                Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Text("$range · $length · ${category?.name ?: "未分类"}",
                                color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

private class CardPosition(private val row: Int) : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize
    ): IntOffset {
        val above = anchorBounds.top - popupContentSize.height
        val below = anchorBounds.bottom
        val fitsBelow = below + popupContentSize.height <= windowSize.height
        val y = if ((row == 0 && above >= 0) || !fitsBelow) above else below
        return IntOffset((anchorBounds.left + anchorBounds.right - popupContentSize.width) / 2, y.coerceAtLeast(0))
    }
}

@Composable
fun WeekChart(week: WeekSummary, today: LocalDate, archived: Set<LocalDate>, onDay: (LocalDate) -> Unit) {
    val colors = MaterialTheme.colorScheme
    // 纵轴保底 1 小时基线，防止低数据周（如仅 13 秒）被拉成 100% 满格柱造成比例误导。
    val max = week.days.maxOf { it.totalDurationMs }.coerceAtLeast(60 * 60 * 1000L)
    SummaryCard(week.totalDurationMs, "一周累计亮屏 · 点击柱形查看当日") {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            week.days.forEachIndexed { index, day ->
                val date = week.monday.plusDays(index.toLong())
                val enabled = date <= today
                val value = day.totalDurationMs
                val minutes = value / 60_000
                val amount = when {
                    date !in archived || !enabled -> "—"
                    value in 1..59_999 -> "<1分"
                    minutes < 60 -> "${minutes}分"
                    else -> "${minutes / 60}:${(minutes % 60).toString().padStart(2, '0')}"
                }
                Column(
                    Modifier.weight(1f).clickable(enabled) { onDay(date) }
                        .semantics { contentDescription = "$date 亮屏${duration(value)}" },
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(amount, fontSize = 10.sp, maxLines = 1, color = colors.onSurfaceVariant)
                    Box(Modifier.padding(vertical = 6.dp).height(100.dp).width(20.dp)
                        .background(colors.surfaceVariant, RoundedCornerShape(7.dp)), contentAlignment = Alignment.BottomCenter) {
                        if (value > 0) {
                            Box(Modifier.fillMaxWidth().fillMaxHeight((value.toFloat() / max).coerceAtLeast(0.03f))
                                .background(if (date == today) colors.tertiary else colors.primary, RoundedCornerShape(7.dp)))
                        }
                    }
                    Text("周${"一二三四五六日"[index]}", style = MaterialTheme.typography.labelMedium,
                        color = if (enabled) colors.onSurface else colors.onSurface.copy(alpha = 0.38f))
                }
            }
        }
    }
}
