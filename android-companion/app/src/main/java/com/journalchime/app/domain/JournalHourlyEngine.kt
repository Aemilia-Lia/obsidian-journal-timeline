package com.journalchime.app.domain

import com.journalchime.app.model.JournalConfig
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.math.floor

/**
 * Pure Kotlin port of scripts/windows-reminder/journal-reminder.ps1 hourly diary-writing reminder.
 */
object JournalHourlyEngine {

    enum class Action {
        SKIP_DISABLED,
        SKIP_QUIET,
        SKIP_RECENT,
        SKIP_COOLDOWN,
        NOTIFY
    }

    data class HourlyState(
        val date: String = "",
        val firstWakeMillis: Long = 0L,
        val lastNotifiedAtMillis: Long = 0L,
        val lastNotifiedAnchor: String = ""
    )

    data class Decision(
        val action: Action,
        val nextTriggerAtMillis: Long?,
        val updatedState: HourlyState,
        val statusText: String,
        val notificationBody: String = "",
        val speechText: String = "",
        val elapsedMinutes: Int = 0
    )

    fun evaluate(
        config: JournalConfig,
        todayDate: LocalDate,
        todayDiaryModifiedAt: Long?,
        existingState: HourlyState,
        nowMillis: Long,
        allowNotify: Boolean = true,
        zoneId: ZoneId = ZoneId.systemDefault()
    ): Decision {
        val dateStr = todayDate.toString()
        val state = if (existingState.date == dateStr) {
            existingState
        } else {
            HourlyState(date = dateStr)
        }

        if (!config.hourlyEnabled) {
            return Decision(
                action = Action.SKIP_DISABLED,
                nextTriggerAtMillis = null,
                updatedState = state,
                statusText = "写日记超期提醒已关闭"
            )
        }

        if (ScheduleCalculator.isInQuietWindow(
                enabled = config.hourlyQuietEnabled,
                startHour = config.hourlyQuietStartHour,
                startMinute = config.hourlyQuietStartMinute,
                endHour = config.hourlyQuietEndHour,
                endMinute = config.hourlyQuietEndMinute,
                nowMillis = nowMillis,
                zoneId = zoneId
            )
        ) {
            val resumeAt = quietResumeMillis(config, nowMillis, zoneId)
            val resumeLabel = resumeAt?.let {
                val z = Instant.ofEpochMilli(it).atZone(zoneId)
                ScheduleCalculator.formatTime(z.hour, z.minute)
            } ?: ""
            return Decision(
                action = Action.SKIP_QUIET,
                nextTriggerAtMillis = resumeAt,
                updatedState = state,
                statusText = "夜间免打扰中，将于 $resumeLabel 恢复检查"
            )
        }

        val thresholdMin = config.hourlyThresholdMinutes.coerceIn(15, 240)
        val repeatMin = config.hourlyRepeatMinutes.coerceIn(5, 120)

        val isDiaryPresent = todayDiaryModifiedAt != null && todayDiaryModifiedAt > 0L
        val anchorMillis: Long
        val anchorKey: String
        var workingState = state

        if (isDiaryPresent) {
            anchorMillis = todayDiaryModifiedAt!!
            anchorKey = "diary:$anchorMillis"
        } else {
            val wake = if (state.firstWakeMillis > 0L) state.firstWakeMillis else nowMillis
            if (state.firstWakeMillis <= 0L) {
                workingState = state.copy(firstWakeMillis = wake)
            }
            anchorMillis = wake
            anchorKey = "wake:$wake"
        }

        val elapsedMinDouble = ((nowMillis - anchorMillis).coerceAtLeast(0L)) / 60_000.0
        val elapsedInt = floor(elapsedMinDouble).toInt().coerceAtLeast(0)

        if (elapsedMinDouble < thresholdMin) {
            val rawNext = nextDueTriggerAfterAnchor(anchorMillis, thresholdMin, zoneId)
            val nextAt = adjustForQuietWindow(rawNext, nowMillis, config, zoneId)
            val remain = (thresholdMin - elapsedInt).coerceAtLeast(1)
            val status = if (isDiaryPresent) {
                "距上次更新已过 ${formatElapsed(elapsedInt.coerceAtLeast(1))}，约 $remain 分钟后提醒"
            } else {
                "今天尚未创建日记，约 $remain 分钟后提醒"
            }
            return Decision(
                action = Action.SKIP_RECENT,
                nextTriggerAtMillis = nextAt,
                updatedState = workingState,
                statusText = status,
                elapsedMinutes = elapsedInt
            )
        }

        val inCooldown = workingState.lastNotifiedAnchor == anchorKey &&
            workingState.lastNotifiedAtMillis > 0L &&
            (nowMillis - workingState.lastNotifiedAtMillis) < repeatMin * 60_000L

        if (inCooldown) {
            val rawNext = workingState.lastNotifiedAtMillis + repeatMin * 60_000L
            val nextAt = adjustForQuietWindow(rawNext, nowMillis, config, zoneId)
            return Decision(
                action = Action.SKIP_COOLDOWN,
                nextTriggerAtMillis = nextAt,
                updatedState = workingState,
                statusText = "已提醒（已过 ${formatElapsed(elapsedInt)}），冷却期内",
                elapsedMinutes = elapsedInt
            )
        }

        val elapsedLabel = formatElapsed(elapsedInt.coerceAtLeast(1))
        val body = if (isDiaryPresent) {
            "距上次更新今日日记已过 $elapsedLabel，点击记一笔刚过去的时间。"
        } else {
            "今天尚未创建日记（已过 $elapsedLabel），点击打开今日日记。"
        }
        val template = config.hourlySpeechTemplate.ifBlank {
            "距离上次更新今日日记已过{elapsed}，记得记一笔哦。"
        }
        val speech = if (isDiaryPresent) {
            template.replace("{elapsed}", elapsedLabel)
        } else {
            "今天还没有创建日记，已经过去${elapsedLabel}了，记得打开记录一下。"
        }

        if (!allowNotify) {
            // Defer notification by 5 seconds when called from pure sync path
            val deferred = adjustForQuietWindow(nowMillis + 5_000L, nowMillis, config, zoneId)
            return Decision(
                action = Action.SKIP_RECENT,
                nextTriggerAtMillis = deferred,
                updatedState = workingState,
                statusText = "已超期 ${elapsedLabel}，即将提醒",
                elapsedMinutes = elapsedInt
            )
        }

        val nextAt = adjustForQuietWindow(nowMillis + repeatMin * 60_000L, nowMillis, config, zoneId)
        val notifiedState = workingState.copy(
            lastNotifiedAtMillis = nowMillis,
            lastNotifiedAnchor = anchorKey
        )
        return Decision(
            action = Action.NOTIFY,
            nextTriggerAtMillis = nextAt,
            updatedState = notifiedState,
            statusText = "已触发提醒（距上次更新 $elapsedLabel）",
            notificationBody = body,
            speechText = speech,
            elapsedMinutes = elapsedInt
        )
    }

    fun formatElapsed(minutes: Int): String {
        val total = minutes.coerceAtLeast(1)
        val h = total / 60
        val m = total % 60
        return when {
            h <= 0 -> "${m}分钟"
            m == 0 -> "${h}小时"
            else -> "${h}小时${m}分钟"
        }
    }

    private fun nextDueTriggerAfterAnchor(anchorMillis: Long, thresholdMin: Int, zoneId: ZoneId): Long {
        val anchorZdt = Instant.ofEpochMilli(anchorMillis).atZone(zoneId)
            .withSecond(0)
            .withNano(0)
        return anchorZdt.plusMinutes(thresholdMin.toLong() + 1L)
            .plusSeconds(5L)
            .toInstant()
            .toEpochMilli()
    }

    private fun quietResumeMillis(config: JournalConfig, fromMillis: Long, zoneId: ZoneId): Long? {
        if (!config.hourlyQuietEnabled) return null
        val zdt = Instant.ofEpochMilli(fromMillis).atZone(zoneId)
        var resume = zdt.toLocalDate()
            .atTime(config.hourlyQuietEndHour.coerceIn(0, 23), config.hourlyQuietEndMinute.coerceIn(0, 59), 5)
            .atZone(zoneId)
        if (resume.toInstant().toEpochMilli() <= fromMillis) {
            resume = resume.plusDays(1)
        }
        return resume.toInstant().toEpochMilli()
    }

    private fun adjustForQuietWindow(
        candidateMillis: Long,
        nowMillis: Long,
        config: JournalConfig,
        zoneId: ZoneId
    ): Long? {
        var target = candidateMillis
        if (ScheduleCalculator.isInQuietWindow(
                enabled = config.hourlyQuietEnabled,
                startHour = config.hourlyQuietStartHour,
                startMinute = config.hourlyQuietStartMinute,
                endHour = config.hourlyQuietEndHour,
                endMinute = config.hourlyQuietEndMinute,
                nowMillis = target,
                zoneId = zoneId
            )
        ) {
            target = quietResumeMillis(config, target, zoneId) ?: return null
        }
        return if (target > nowMillis) target else null
    }
}
