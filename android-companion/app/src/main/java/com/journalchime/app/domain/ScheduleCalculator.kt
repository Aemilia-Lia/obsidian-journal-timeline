package com.journalchime.app.domain

import com.journalchime.app.model.AppSettings
import com.journalchime.app.model.BroadcastRule
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

object ScheduleCalculator {

    private val WEEKDAY_NAMES = mapOf(
        1 to "一",
        2 to "二",
        3 to "三",
        4 to "四",
        5 to "五",
        6 to "六",
        7 to "日"
    )

    private val FULL_WEEKDAY_NAMES = mapOf(
        1 to "星期一",
        2 to "星期二",
        3 to "星期三",
        4 to "星期四",
        5 to "星期五",
        6 to "星期六",
        7 to "星期日"
    )

    fun computeNextTriggerMillis(
        hour: Int,
        minute: Int,
        daysOfWeek: Set<Int>,
        nowMillis: Long = System.currentTimeMillis(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Long {
        val now = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        val validDays = daysOfWeek.filter { it in 1..7 }.toSet()

        if (validDays.isEmpty()) {
            var candidate = now.toLocalDate()
                .atTime(hour.coerceIn(0, 23), minute.coerceIn(0, 59))
                .atZone(zoneId)
            if (candidate.toInstant().toEpochMilli() <= nowMillis) {
                candidate = candidate.plusDays(1)
            }
            return candidate.toInstant().toEpochMilli()
        }

        for (offset in 0..7) {
            val candidateDate = now.toLocalDate().plusDays(offset.toLong())
            val isoDay = candidateDate.dayOfWeek.value
            if (isoDay in validDays) {
                val candidate = candidateDate
                    .atTime(hour.coerceIn(0, 23), minute.coerceIn(0, 59))
                    .atZone(zoneId)
                if (candidate.toInstant().toEpochMilli() > nowMillis) {
                    return candidate.toInstant().toEpochMilli()
                }
            }
        }

        return now.plusDays(1)
            .withHour(hour.coerceIn(0, 23))
            .withMinute(minute.coerceIn(0, 59))
            .withSecond(0)
            .withNano(0)
            .toInstant()
            .toEpochMilli()
    }

    fun computeNextMidnightMillis(
        nowMillis: Long = System.currentTimeMillis(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Long {
        val now = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        return now.toLocalDate()
            .plusDays(1)
            .atTime(0, 0, 2)
            .atZone(zoneId)
            .toInstant()
            .toEpochMilli()
    }

    fun formatTime(hour: Int, minute: Int): String =
        String.format(Locale.ROOT, "%02d:%02d", hour.coerceIn(0, 23), minute.coerceIn(0, 59))

    fun formatMinutesOfDay(totalMinutes: Int): String {
        val norm = ((totalMinutes % 1440) + 1440) % 1440
        return formatTime(norm / 60, norm % 60)
    }

    fun formatRepeatLabel(daysOfWeek: Set<Int>): String {
        val valid = daysOfWeek.filter { it in 1..7 }.sorted()
        return when {
            valid.isEmpty() -> "仅一次"
            valid == listOf(1, 2, 3, 4, 5, 6, 7) -> "每天"
            valid == listOf(1, 2, 3, 4, 5) -> "工作日"
            valid == listOf(6, 7) -> "周末"
            else -> "周" + valid.joinToString("") { WEEKDAY_NAMES[it].orEmpty() }
        }
    }

    fun formatCountdown(targetMillis: Long, nowMillis: Long = System.currentTimeMillis()): String {
        val diffMillis = targetMillis - nowMillis
        if (diffMillis <= 0L) return "即将触发"
        val totalMinutes = ((diffMillis + 59_999L) / 60_000L).coerceAtLeast(1L)
        val days = totalMinutes / (24 * 60)
        val hours = (totalMinutes % (24 * 60)) / 60
        val minutes = totalMinutes % 60
        return when {
            days > 0 && hours > 0 -> "${days} 天 ${hours} 小时后"
            days > 0 -> "${days} 天后"
            hours > 0 && minutes > 0 -> "${hours} 小时 ${minutes} 分钟后"
            hours > 0 -> "${hours} 小时后"
            else -> "${minutes} 分钟后"
        }
    }

    fun isInQuietWindow(
        enabled: Boolean,
        startHour: Int,
        startMinute: Int,
        endHour: Int,
        endMinute: Int,
        nowMillis: Long = System.currentTimeMillis(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Boolean {
        if (!enabled) return false
        val now = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        val current = now.hour * 60 + now.minute
        val start = startHour.coerceIn(0, 23) * 60 + startMinute.coerceIn(0, 59)
        val end = endHour.coerceIn(0, 23) * 60 + endMinute.coerceIn(0, 59)
        if (start == end) return false
        return if (start < end) {
            current in start until end
        } else {
            current >= start || current < end
        }
    }

    fun isInQuietHours(
        settings: AppSettings,
        nowMillis: Long = System.currentTimeMillis(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Boolean = isInQuietWindow(
        enabled = settings.quietHoursEnabled,
        startHour = settings.quietStartHour,
        startMinute = settings.quietStartMinute,
        endHour = settings.quietEndHour,
        endMinute = settings.quietEndMinute,
        nowMillis = nowMillis,
        zoneId = zoneId
    )

    fun renderSpeechTemplate(
        template: String,
        ruleTitle: String,
        nowMillis: Long = System.currentTimeMillis(),
        zoneId: ZoneId = ZoneId.systemDefault()
    ): String {
        val zdt: ZonedDateTime = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        val timeSpoken = if (zdt.minute == 0) {
            "${zdt.hour}点整"
        } else {
            "${zdt.hour}点${String.format(Locale.ROOT, "%02d", zdt.minute)}分"
        }
        val time24 = formatTime(zdt.hour, zdt.minute)
        val dateSpoken = "${zdt.monthValue}月${zdt.dayOfMonth}日"
        val weekdaySpoken = FULL_WEEKDAY_NAMES[zdt.dayOfWeek.value].orEmpty()
        val safeTitle = ruleTitle.ifBlank { "定时提醒" }

        val raw = template.ifBlank { "现在是{time}，请注意安排时间。" }
        return raw
            .replace("{time}", timeSpoken)
            .replace("{time24}", time24)
            .replace("{date}", dateSpoken)
            .replace("{weekday}", weekdaySpoken)
            .replace("{title}", safeTitle)
    }

    fun nextEnabledRule(
        rules: List<BroadcastRule>,
        nowMillis: Long = System.currentTimeMillis()
    ): Pair<BroadcastRule, Long>? {
        return rules
            .filter { it.enabled }
            .map { rule ->
                val next = if (rule.nextTriggerAt > nowMillis) {
                    rule.nextTriggerAt
                } else {
                    computeNextTriggerMillis(rule.hour, rule.minute, rule.daysOfWeek, nowMillis)
                }
                rule to next
            }
            .minByOrNull { it.second }
    }
}
