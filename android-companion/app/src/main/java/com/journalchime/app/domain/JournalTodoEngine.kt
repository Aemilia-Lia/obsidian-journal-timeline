package com.journalchime.app.domain

import com.journalchime.app.model.TodoReminderItem
import java.text.Normalizer
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

/**
 * Pure Kotlin port of obsidian-journal-timeline's exact todo reminder & timeline matching engine.
 * Keeps parity with src/core/parser.js, src/core/todo.js, and scripts/android-reminder/todo-reminder.sh.
 */
object JournalTodoEngine {

    private const val NONE = -999999
    private const val MAX_LEAD_MINUTES = 720

    private val SLEEP_TITLES = setOf("睡觉", "上床", "入睡", "就寝", "睡眠")
    private val RE_TIMELINE_HEADING = Regex("""^#{2,3}\s*(?:(?:[01]\d|2[0-3])[0-5]\d\s*)?(?:[ABab]\s*)?(?:时间轴|今日待办)\s*$""")
    private val RE_SECTION_END = Regex("""^(?:---+\s*|#{1,6}\s+.*|(?:```|~~~|今日状态\s*[:：]).*)$""")
    private val RE_BODY_STAMP = Regex("""^(?:[01]\d|2[0-3])[0-5]\d(?![\d\-/.:~%年])""")
    private val RE_TASK_LINE = Regex("""^([ \t]*)- \[([ xX-])\][ \t]+(.*)$""")
    private val RE_HOUR_LINE = Regex("""^[ \t]*([01]\d|2[0-3])(?:[:：\s]+)(.*)$""")
    private val RE_TRAILING_REMINDER = Regex("""([ \t]*)[(（][Tt](?:[=＝](\d+))?$""")
    private val RE_TRAILING_MARKER = Regex("""([1-9]\d?)([)）])$""")
    private val RE_TRAILING_VAR_MARKER = Regex("""([A-Z])([)）])$""")
    private val RE_VAR_REF_PREFIX = Regex("""^([A-Z])([)）])(?:([:：])(.+))?$""")
    private val RE_TRAILING_DIGIT_QUOTE = Regex("""\d'$""")
    private val RE_TAG = Regex("""^(?:\[([^\]]+)\]|【([^】]+)】)[ \t]*""")

    private const val CLOCK_PATTERN = """(?:[01]\d|2[0-3]):?[0-5]\d"""
    private val RE_RANGE_END = Regex("""($CLOCK_PATTERN)[ \t]*[-.][ \t]*($CLOCK_PATTERN)$""")
    private val RE_END_POINT = Regex("""\.($CLOCK_PATTERN)$""")
    private val RE_POINT = Regex("""($CLOCK_PATTERN)$""")
    private val RE_EXACT_RANGE = Regex("""^($CLOCK_PATTERN)[ \t]*[-.][ \t]*($CLOCK_PATTERN)$""")
    private val RE_EXACT_END = Regex("""^\.($CLOCK_PATTERN)$""")
    private val RE_EXACT_POINT = Regex("""^($CLOCK_PATTERN)$""")

    private val RE_BARE_RANGE = Regex("""^([0-5]\d)\.([0-5]\d)$""")
    private val RE_BARE_START = Regex("""^([0-5]\d)$""")
    private val RE_CLOSE_STD = Regex("""^\.([0-5]\d)$""")
    private val RE_CLOSE_LEGACY = Regex("""^([0-5]\d)\.$""")
    private val RE_COMPANION_CLOSE = Regex("""^(?:\.[0-5]\d\+|[0-5]\d\.\+)$""")
    private val RE_ACTUAL_RANGE = Regex("""^([0-5]\d)\.([0-5]\d)(.+)$""")
    private val RE_ACTUAL_END_STD = Regex("""^\.([0-5]\d)(.+)$""")
    private val RE_ACTUAL_END_LEGACY = Regex("""^([0-5]\d)\.([^\d.].*)$""")
    private val RE_ACTUAL_START = Regex("""^([0-5]\d)(.+)$""")
    private val RE_INT_EVENT = Regex("""^int(.+)$""")

    data class DueEvaluation(
        val allActiveItems: List<TodoReminderItem>,
        val dueItems: List<TodoReminderItem>,
        val nextTriggerAtMillis: Long?,
        val notificationText: String,
        val speechText: String
    )

    fun evaluateNow(
        todayContent: String,
        todayDate: LocalDate,
        prevContent: String?,
        sentIds: Set<String>,
        nowMillis: Long,
        catchupGraceMinutes: Int = 2,
        zoneId: ZoneId = ZoneId.systemDefault(),
        privacyMode: Boolean = false
    ): DueEvaluation {
        val items = collectTodayTodoReminders(
            todayContent = todayContent,
            todayDate = todayDate,
            prevContent = prevContent
        )
        val zdt = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        val nowMin = zdt.hour * 60 + zdt.minute
        val grace = catchupGraceMinutes.coerceIn(0, 30)

        val due = mutableListOf<TodoReminderItem>()
        var nextTriggerMin: Int? = null

        for (item in items) {
            if (item.id in sentIds) continue
            val latestCatchup = maxOf(item.triggerMin + grace, item.targetMin)
            if (item.triggerMin <= nowMin && nowMin <= latestCatchup) {
                due.add(item)
            } else if (item.triggerMin > nowMin) {
                if (nextTriggerMin == null || item.triggerMin < nextTriggerMin) {
                    nextTriggerMin = item.triggerMin
                }
            }
        }

        val nextTriggerMillis = nextTriggerMin?.let { m ->
            val candidate = todayDate
                .atTime(m / 60, m % 60, 0)
                .atZone(zoneId)
                .toInstant()
                .toEpochMilli()
            if (candidate > nowMillis) candidate else nowMillis + 1_000L
        }

        val notificationText = formatNotificationText(due, nowMin)
        val speechText = formatSpeechText(due, nowMin, privacyMode = privacyMode)

        return DueEvaluation(
            allActiveItems = items,
            dueItems = due,
            nextTriggerAtMillis = nextTriggerMillis,
            notificationText = notificationText,
            speechText = speechText
        )
    }

    fun formatNotificationText(dueItems: List<TodoReminderItem>, nowMin: Int): String {
        if (dueItems.isEmpty()) return ""
        return dueItems.joinToString("\n") { item ->
            val left = item.targetMin - nowMin
            val verb = if (item.mode == "end") "截止" else "开始"
            when {
                left > 0 -> "「${item.displayTitle}」将于 ${item.targetTime} $verb（还有 $left 分钟）"
                left == 0 -> "「${item.displayTitle}」已到 ${item.targetTime} $verb 时间"
                else -> "「${item.displayTitle}」${item.targetTime} $verb 时间已过 ${-left} 分钟"
            }
        }
    }

    fun formatSpeechText(
        dueItems: List<TodoReminderItem>,
        nowMin: Int,
        privacyMode: Boolean = false
    ): String {
        if (dueItems.isEmpty()) return ""
        if (privacyMode) {
            val lefts = dueItems.map { it.targetMin - nowMin }
            if (dueItems.size == 1) {
                val left = lefts[0]
                return when {
                    left > 0 -> "待办还有${left}分钟。"
                    left == 0 -> "待办时间到了。"
                    else -> "待办时间已过${-left}分钟。"
                }
            }
            if (lefts.distinct().size == 1) {
                val left = lefts[0]
                return when {
                    left > 0 -> "有${dueItems.size}条待办，还有${left}分钟。"
                    left == 0 -> "有${dueItems.size}条待办，时间到了。"
                    else -> "有${dueItems.size}条待办，已过${-left}分钟。"
                }
            }
            val anonymousParts = lefts.map { left ->
                when {
                    left > 0 -> "还有${left}分钟"
                    left == 0 -> "时间到了"
                    else -> "已过${-left}分钟"
                }
            }
            return "有${dueItems.size}条待办：" + anonymousParts.joinToString("；") + "。"
        }
        val parts = dueItems.map { item ->
            val left = item.targetMin - nowMin
            val verb = if (item.mode == "end") "截止" else "开始"
            val spokenTime = speakClock(item.targetMin)
            when {
                left > 0 -> "${item.displayTitle}，将在${spokenTime}${verb}，还有${left}分钟"
                left == 0 -> "${item.displayTitle}，现在已到${spokenTime}${verb}时间"
                else -> "${item.displayTitle}，${spokenTime}${verb}时间已过${-left}分钟"
            }
        }
        return if (parts.size == 1) {
            "待办提醒：${parts[0]}。"
        } else {
            "有${parts.size}条待办提醒：" + parts.joinToString("；") + "。"
        }
    }

    private fun speakClock(totalMin: Int): String {
        val norm = ((totalMin % 1440) + 1440) % 1440
        val h = norm / 60
        val m = norm % 60
        return if (m == 0) "${h}点整" else "${h}点${String.format(Locale.ROOT, "%02d", m)}分"
    }

    fun collectTodayTodoReminders(
        todayContent: String,
        todayDate: LocalDate,
        prevContent: String? = null
    ): List<TodoReminderItem> {
        val dateStr = todayDate.format(DateTimeFormatter.ISO_LOCAL_DATE)
        val todayParsed = extractSectionTasksAndRows(todayContent, todayDate)
        if (!todayParsed.found || todayParsed.candidates.none { it.leadMinutes != null }) return emptyList()

        val state = TimelineRunState()
        if (!prevContent.isNullOrBlank()) {
            val prevParsed = extractSectionTasksAndRows(prevContent, todayDate.minusDays(1))
            if (prevParsed.found && prevParsed.hourRows.isNotEmpty()) {
                val carry = runDayForCarryOver(prevParsed.hourRows, prevParsed.varMap)
                state.seedCarryOver(carry)
            }
        }

        state.runDayTimeline(todayParsed.hourRows, isToday = true, dayOffset = 0, initialVarMap = todayParsed.varMap)

        state.expandMinuteGroups()
        val unmatchedCounts = todayParsed.unplannedUnmarkedTitleCounts.toMutableMap()
        val checkedDone = BooleanArray(todayParsed.checkedSlots.size)
        val candDone = BooleanArray(todayParsed.candidates.size)

        // Pass 1: exact plan timestamp matches (checked [x] first, then open candidates)
        for (i in todayParsed.checkedSlots.indices) {
            val slot = todayParsed.checkedSlots[i]
            if (state.matchExact(slot.title, slot.marker, slot.mode, slot.targetMin, slot.startMin, slot.endMin)) {
                checkedDone[i] = true
            }
        }
        for (i in todayParsed.candidates.indices) {
            val c = todayParsed.candidates[i]
            if (state.matchExact(c.title, c.marker, c.mode, c.targetMin, c.startMin, c.endMin)) {
                candDone[i] = true
            }
        }

        // Exact claims win, then each unplanned check owns one closed event.
        for ((title, marker) in todayParsed.checkedUnplanned) {
            state.actuals.firstOrNull {
                it.closed && !it.voided && !it.isPrev && !it.used &&
                    it.title == title && it.marker == marker.orEmpty()
            }?.used = true
        }

        // Pass 2: Only unmatched plans add ambiguity, even when manually checked.
        for (i in todayParsed.checkedSlots.indices) {
            if (checkedDone[i]) continue
            val slot = todayParsed.checkedSlots[i]
            checkedDone[i] = state.matchFallback(slot.title, slot.marker, slot.mode, slot.targetMin, slot.startMin, slot.endMin, allowCrossHour = false)
            if (!checkedDone[i] && slot.marker == null) unmatchedCounts[slot.title] = (unmatchedCounts[slot.title] ?: 0) + 1
        }
        for (i in todayParsed.candidates.indices) {
            if (candDone[i]) continue
            val c = todayParsed.candidates[i]
            candDone[i] = state.matchFallback(c.title, c.marker, c.mode, c.targetMin, c.startMin, c.endMin, allowCrossHour = false)
            if (!candDone[i] && c.marker == null) unmatchedCounts[c.title] = (unmatchedCounts[c.title] ?: 0) + 1
        }

        // Pass 3: Cross hours only for the sole remaining unmarked task.
        for (i in todayParsed.candidates.indices) {
            val c = todayParsed.candidates[i]
            if (candDone[i] || c.marker != null || unmatchedCounts[c.title] != 1) continue
            candDone[i] = state.matchFallback(c.title, c.marker, c.mode, c.targetMin, c.startMin, c.endMin, allowCrossHour = true)
        }

        val active = mutableListOf<TodoReminderItem>()
        val dupCounts = mutableMapOf<String, Int>()
        for (i in todayParsed.candidates.indices) {
            if (candDone[i]) continue
            val c = todayParsed.candidates[i]
            val lead = c.leadMinutes ?: continue
            val triggerMin = (c.targetMin - lead).coerceAtLeast(0)
            val targetTime = ScheduleCalculator.formatMinutesOfDay(c.targetMin)
            val triggerTime = ScheduleCalculator.formatMinutesOfDay(triggerMin)
            val disp = if (c.marker != null) "${c.title}${c.marker}" else c.title
            val baseKey = "$dateStr|${c.mode}|$targetTime|$triggerTime|$disp"
            val seq = (dupCounts[baseKey] ?: 0) + 1
            dupCounts[baseKey] = seq
            val id = if (seq == 1) baseKey else "$baseKey#$seq"
            active.add(
                TodoReminderItem(
                    id = id,
                    date = dateStr,
                    title = c.title,
                    displayTitle = disp,
                    linkMarker = c.marker,
                    mode = c.mode,
                    targetMin = c.targetMin,
                    targetTime = targetTime,
                    leadMinutes = lead,
                    triggerMin = triggerMin,
                    triggerTime = triggerTime
                )
            )
        }

        return active.sortedWith(
            compareBy<TodoReminderItem> { it.triggerMin }
                .thenBy { it.targetMin }
                .thenBy { it.id }
        )
    }

    // ---------- Section & Task Parsing ----------

    private data class HourRow(val hour: Int, val rest: String)

    private data class PlanSeg(val marker: String?, val start: Int?, val end: Int?)

    private data class ReminderCandidate(
        val title: String,
        val marker: String?,
        val mode: String,
        val targetMin: Int,
        val startMin: Int?,
        val endMin: Int?,
        val leadMinutes: Int?
    )

    private data class CheckedSlot(
        val title: String,
        val marker: String?,
        val mode: String,
        val targetMin: Int,
        val startMin: Int?,
        val endMin: Int?
    )

    private data class SectionExtraction(
        val found: Boolean,
        val hourRows: List<HourRow>,
        val candidates: List<ReminderCandidate>,
        val checkedSlots: List<CheckedSlot>,
        val unplannedUnmarkedTitleCounts: Map<String, Int>,
        val checkedUnplanned: List<Pair<String, String?>> = emptyList(),
        val varMap: Map<String, String> = emptyMap()
    )

    private fun extractSectionTasksAndRows(content: String, diaryDate: LocalDate): SectionExtraction {
        val lines = content.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        var idx = 0
        if (lines.size >= 2 && lines[0].trim() == "---") {
            var endFm = -1
            for (i in 1 until lines.size) {
                val t = lines[i].trim()
                if (t == "---" || t == "...") {
                    endFm = i
                    break
                }
            }
            if (endFm == -1) {
                return SectionExtraction(false, emptyList(), emptyList(), emptyList(), emptyMap())
            }
            idx = endFm + 1
        }

        var headingLine = -1
        for (i in idx until lines.size) {
            val t = lines[i].trim()
            if (t.isEmpty()) continue
            if (RE_TIMELINE_HEADING.matches(t)) headingLine = i
            break
        }
        if (headingLine == -1) {
            return SectionExtraction(false, emptyList(), emptyList(), emptyList(), emptyMap())
        }

        val dateStr = diaryDate.format(DateTimeFormatter.ISO_LOCAL_DATE)
        val hourRows = mutableListOf<HourRow>()
        val candidates = mutableListOf<ReminderCandidate>()
        val checkedSlots = mutableListOf<CheckedSlot>()
        val unplannedCounts = mutableMapOf<String, Int>()
        val checkedUnplanned = mutableListOf<Pair<String, String?>>()
        val varMap = mutableMapOf<String, String>()
        var taskIndent: Int? = null

        for (i in (headingLine + 1) until lines.size) {
            val raw = lines[i]
            val trimmed = raw.trim()
            if (RE_SECTION_END.matches(trimmed)) break

            val taskMatch = RE_TASK_LINE.matchEntire(raw)
            if (taskMatch != null) {
                val indentLen = taskMatch.groupValues[1].length
                taskIndent = if (taskIndent == null) indentLen else minOf(taskIndent, indentLen)
                val statusCh = taskMatch.groupValues[2]
                val isChecked = statusCh != " " && statusCh != "-"
                val bodyRaw = taskMatch.groupValues[3]
                if (bodyRaw.trim().isEmpty()) continue

                val tagMatch = RE_TAG.find(bodyRaw)
                val tag = (tagMatch?.groupValues?.get(1)?.ifEmpty { null }
                    ?: tagMatch?.groupValues?.get(2)?.ifEmpty { null } ?: "").trim()
                var prefixLen = 0
                var inactive = false
                var skipDate = false

                if (tagMatch != null && tag.isNotEmpty()) {
                    when {
                        tag == "每日" || tag == "日" -> prefixLen = tagMatch.value.length
                        Regex("""^(\d+)\s*/\s*(\d+)$""").matches(tag) -> {
                            val parts = tag.split("/")
                            val rem = parts[0].trim().toIntOrNull() ?: 0
                            val per = parts[1].trim().toIntOrNull() ?: 0
                            if (per >= 2 && rem in 1..per) {
                                prefixLen = tagMatch.value.length
                                if (rem > 1) inactive = true
                            }
                        }
                        Regex("""^\d+$""").matches(tag) -> {
                            val cd = tag.toIntOrNull() ?: 0
                            if (cd >= 1) {
                                prefixLen = tagMatch.value.length
                                inactive = true
                            }
                        }
                        else -> {
                            val targetDate = lockTargetDate(tag, diaryDate)
                            if (targetDate != null) {
                                prefixLen = tagMatch.value.length
                                if (targetDate != dateStr) skipDate = true
                            }
                        }
                    }
                }

                val afterTag = bodyRaw.substring(prefixLen).trimEnd()
                val (cleanBody, leadMinutes) = stripTrailingReminder(afterTag)
                val planSplit = splitTaskPlan(cleanBody)
                val vq = stripTitleVarAndQuote(planSplit.title)
                if (vq.title.isEmpty()) continue
                val title = resolveAndDefineTitleVar(vq, varMap, allowDefine = true)
                if (title.isBlank()) continue

                if (statusCh == "-" || inactive || skipDate) continue

                val segs = planSplit.segs
                if (segs.isEmpty()) {
                    if (planSplit.bareMarker == null) unplannedCounts[title] = (unplannedCounts[title] ?: 0) + 1
                    if (isChecked) checkedUnplanned.add(title to planSplit.bareMarker)
                    continue
                }

                for (seg in segs) {
                    val hasStart = seg.start != null
                    val hasEnd = seg.end != null
                    if (!hasStart && !hasEnd) continue
                    val mode = if (hasStart) "start" else "end"
                    val targetMin = if (hasStart) seg.start!! else seg.end!!
                    if (isChecked) {
                        checkedSlots.add(CheckedSlot(title, seg.marker, mode, targetMin, seg.start, seg.end))
                    } else {
                        candidates.add(ReminderCandidate(title, seg.marker, mode, targetMin, seg.start, seg.end, leadMinutes))
                    }
                }
                continue
            }

            if (taskIndent != null && (trimmed.isEmpty() || leadingWsLen(raw) > taskIndent)) continue
            taskIndent = null

            if (RE_BODY_STAMP.containsMatchIn(trimmed)) break

            val hourMatch = RE_HOUR_LINE.matchEntire(raw)
            if (hourMatch != null) {
                val hr = hourMatch.groupValues[1].toInt()
                val rest = hourMatch.groupValues[2]
                hourRows.add(HourRow(hr, rest))
            }
        }

        return SectionExtraction(true, hourRows, candidates, checkedSlots, unplannedCounts, checkedUnplanned, varMap)
    }

    private fun leadingWsLen(s: String): Int {
        var i = 0
        while (i < s.length && (s[i] == ' ' || s[i] == '\t')) i++
        return i
    }

    private fun lockTargetDate(tag: String, diaryDate: LocalDate): String? {
        runCatching { LocalDate.parse(tag, DateTimeFormatter.ISO_LOCAL_DATE) }
            .getOrNull()?.let { return it.format(DateTimeFormatter.ISO_LOCAL_DATE) }
        if (!Regex("""^\d{2}-\d{2}$""").matches(tag)) return null
        val m = tag.substring(0, 2).toIntOrNull() ?: return null
        val d = tag.substring(3, 5).toIntOrNull() ?: return null
        val year = diaryDate.year
        val comp = runCatching { LocalDate.of(year, m, d) }.getOrNull()
            ?: if (m == 2 && d == 29) LocalDate.of(year, 2, 28) else return null
        val targetYear = if (diaryDate.toEpochDay() - comp.toEpochDay() > 180) year + 1 else year
        val target = runCatching { LocalDate.of(targetYear, m, d) }.getOrNull() ?: return null
        return target.format(DateTimeFormatter.ISO_LOCAL_DATE)
    }

    private fun stripTrailingReminder(text: String): Pair<String, Int?> {
        val input = text.trimEnd()
        val match = RE_TRAILING_REMINDER.find(input) ?: return input to null
        val clean = input.substring(0, match.range.first)
        if (clean.isBlank()) return input to null
        val leadStr = match.groupValues[2]
        val lead = if (leadStr.isEmpty()) 1 else (leadStr.toIntOrNull() ?: return input to null)
        if (lead !in 0..MAX_LEAD_MINUTES) return input to null
        return clean to lead
    }

    private fun parseClockMinutes(clock: String): Int? {
        val clean = clock.replace(":", "")
        if (clean.length != 4) return null
        val h = clean.substring(0, 2).toIntOrNull() ?: return null
        val m = clean.substring(2, 4).toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }

    private fun parseExactClockSpec(spec: String): Pair<Int?, Int?>? {
        val s = spec.trim()
        if (s.isEmpty()) return null
        RE_EXACT_RANGE.matchEntire(s)?.let { m ->
            val st = parseClockMinutes(m.groupValues[1]) ?: return null
            val en = parseClockMinutes(m.groupValues[2]) ?: return null
            return if (en > st) st to en else null
        }
        RE_EXACT_END.matchEntire(s)?.let { m ->
            val en = parseClockMinutes(m.groupValues[1]) ?: return null
            return null to en
        }
        RE_EXACT_POINT.matchEntire(s)?.let { m ->
            val st = parseClockMinutes(m.groupValues[1]) ?: return null
            return st to null
        }
        return null
    }

    private fun hasUnmatchedOpenParen(text: String): Boolean {
        var depth = 0
        for (ch in text) {
            if (ch == '(' || ch == '（') depth++
            else if ((ch == ')' || ch == '）') && depth > 0) depth--
        }
        return depth > 0
    }

    private data class TitleVarAndQuote(
        val title: String,
        val varDef: String? = null,
        val disambigQuoteRaw: String = "",
        val varRef: String? = null,
        val varRefSep: String = "",
        val varRefSub: String = ""
    )

    private data class TaskPlanSplit(
        val title: String,
        val segs: List<PlanSeg>,
        val bareMarker: String? = null
    )

    private fun stripTrailingLinkMarker(text: String): Pair<String, String?> {
        val m = RE_TRAILING_MARKER.find(text) ?: return text to null
        val clean = text.substring(0, m.range.first)
        if (clean.isBlank() || clean.last().isDigit() || hasUnmatchedOpenParen(clean)) {
            return text to null
        }
        return clean to "${m.groupValues[1]})"
    }

    private fun stripTrailingVarMarker(text: String): Pair<String, String?> {
        val m = RE_TRAILING_VAR_MARKER.find(text) ?: return text to null
        val clean = text.substring(0, m.range.first)
        if (clean.isBlank() || hasUnmatchedOpenParen(clean)) {
            return text to null
        }
        return clean to m.groupValues[1]
    }

    private fun stripTitleVarAndQuote(rawText: String): TitleVarAndQuote {
        var text = rawText.trim()
        var varDef: String? = null
        val (afterVar, vd) = stripTrailingVarMarker(text)
        if (vd != null) {
            text = afterVar.trimEnd()
            varDef = vd
        }
        var disambigQuoteRaw = ""
        if (RE_TRAILING_DIGIT_QUOTE.containsMatchIn(text)) {
            text = text.dropLast(1)
            disambigQuoteRaw = "'"
        }
        val refMatch = RE_VAR_REF_PREFIX.matchEntire(text)
        return TitleVarAndQuote(
            title = text,
            varDef = varDef,
            disambigQuoteRaw = disambigQuoteRaw,
            varRef = refMatch?.groupValues?.get(1),
            varRefSep = refMatch?.groupValues?.get(3) ?: "",
            varRefSub = refMatch?.groupValues?.get(4) ?: ""
        )
    }

    private fun resolveAndDefineTitleVar(
        vq: TitleVarAndQuote,
        varMap: MutableMap<String, String>,
        allowDefine: Boolean = true
    ): String {
        var resolved = vq.title
        if (vq.varRef != null) {
            val target = varMap[vq.varRef]
            if (target != null) {
                resolved = target + if (vq.varRefSep.isNotEmpty()) "${vq.varRefSep}${vq.varRefSub}" else ""
            }
        }
        if (allowDefine && vq.varDef != null && resolved.isNotEmpty() && !varMap.containsKey(vq.varDef)) {
            varMap[vq.varDef] = resolved
        }
        return resolved
    }

    private fun splitTaskPlan(text: String): TaskPlanSplit {
        val input = text.trimEnd()
        // Multi-bound plan: Title1)2)=0800)1200-1300)
        val eqIdx = maxOf(input.lastIndexOf('='), input.lastIndexOf('＝'))
        if (eqIdx > 0) {
            val left = input.substring(0, eqIdx).trimEnd()
            var cur = left
            val markers = mutableListOf<String>()
            while (true) {
                val (next, mk) = stripTrailingLinkMarker(cur)
                if (mk == null) break
                markers.add(mk)
                cur = next
            }
            if (markers.isNotEmpty() && cur.isNotBlank()) {
                markers.reverse()
                val baseTitle = cur.trimEnd()
                val right = input.substring(eqIdx + 1).trim()
                if (markers.toSet().size == markers.size && (right.endsWith(")") || right.endsWith("）"))) {
                    val parts = right.dropLast(1).split(Regex("""[)）]"""))
                    if (parts.size == markers.size) {
                        val segs = mutableListOf<PlanSeg>()
                        var allValid = true
                        for (i in parts.indices) {
                            val parsed = parseExactClockSpec(parts[i])
                            if (parsed == null) {
                                allValid = false
                                break
                            }
                            segs.add(PlanSeg(markers[i], parsed.first, parsed.second))
                        }
                        if (allValid) return TaskPlanSplit(baseTitle.trim(), segs)
                    }
                }
                return TaskPlanSplit(baseTitle.trim(), emptyList())
            }
        }

        fun trySingle(regex: Regex, extract: (MatchResult) -> Pair<Int?, Int?>?): TaskPlanSplit? {
            val match = regex.find(input) ?: return null
            val before = input.substring(0, match.range.first).trimEnd()
            if (before.isEmpty()) return null
            val (stripped, mk) = stripTrailingLinkMarker(before)
            val candidateTitle = if (mk != null) stripped.trimEnd() else before
            if (candidateTitle.isEmpty()) return null
            if (mk == null && Regex("""[\dVv.:：/\\-]$""").containsMatchIn(candidateTitle)) return null
            val times = extract(match) ?: return TaskPlanSplit(input.trim(), emptyList())
            return TaskPlanSplit(candidateTitle.trim(), listOf(PlanSeg(mk, times.first, times.second)))
        }

        trySingle(RE_RANGE_END) { m ->
            val st = parseClockMinutes(m.groupValues[1]) ?: return@trySingle null
            val en = parseClockMinutes(m.groupValues[2]) ?: return@trySingle null
            if (en > st) st to en else null
        }?.let { return it }

        trySingle(RE_END_POINT) { m ->
            val en = parseClockMinutes(m.groupValues[1]) ?: return@trySingle null
            null to en
        }?.let { return it }

        trySingle(RE_POINT) { m ->
            val st = parseClockMinutes(m.groupValues[1]) ?: return@trySingle null
            st to null
        }?.let { return it }

        val (barePrefix, bareMk) = stripTrailingLinkMarker(input)
        if (bareMk != null && barePrefix.isNotBlank()) {
            return TaskPlanSplit(barePrefix.trim(), emptyList(), bareMk)
        }

        return TaskPlanSplit(input.trim(), emptyList())
    }

    // ---------- Timeline Parsing & Pairing State Machine ----------

    private data class MinutePart(
        val title: String,
        val minutes: Int,
        val vq: TitleVarAndQuote = TitleVarAndQuote(title)
    )

    private data class InlinePlan(
        val title: String = "",
        val vq: TitleVarAndQuote = TitleVarAndQuote(""),
        val minuteParts: List<MinutePart>? = null,
        val marker: String = "",
        val pStartMin: Int = NONE,
        val pEndMin: Int = NONE,
        val isUp: Boolean = false,
        val isDown: Boolean = false,
        val invalid: Boolean = false
    )

    private data class PlanSlot(
        val hr: Int,
        val title: String,
        val minuteParts: List<MinutePart>? = null,
        val psMin: Int,
        val peMin: Int,
        val psAbs: Int,
        val peAbs: Int,
        val row: Int,
        val tok: Int,
        var used: Boolean = false
    )

    private data class MarkedPlanSlot(
        val key: String,
        var psMin: Int = NONE,
        var peMin: Int = NONE,
        var psAbs: Int = NONE,
        var peAbs: Int = NONE,
        var used: Boolean = false,
        val fromPrev: Boolean = false
    )

    private data class PairOut(
        val hit: Boolean = false,
        val title: String = "",
        val minuteParts: List<MinutePart>? = null,
        val p1: PlanSlot? = null,
        val p2: PlanSlot? = null,
        val psMin: Int = NONE,
        val peMin: Int = NONE,
        val psAbs: Int = NONE,
        val peAbs: Int = NONE
    )

    private data class ActualEvent(
        var hr: Int,
        var endHr: Int,
        var startMin: Int,
        var endMin: Int,
        var title: String,
        var marker: String,
        var closed: Boolean,
        var pStartAbs: Int,
        var pEndAbs: Int,
        var isCloseOnly: Boolean,
        var p1: PlanSlot?,
        var p2: PlanSlot?,
        var mkIdx: Int = -1,
        var psMin: Int = NONE,
        var peMin: Int = NONE,
        var lPsAbs: Int = NONE,
        var lPeAbs: Int = NONE,
        var isPrev: Boolean = false,
        var isBare: Boolean = false,
        var isCompanion: Boolean = false,
        var isMinutePart: Boolean = false,
        var minuteParts: List<MinutePart>? = null,
        var used: Boolean = false,
        var voided: Boolean = false
    )

    private data class PendingInt(
        val hr: Int,
        val rowIdx: Int,
        val tokIdx: Int,
        val isToday: Boolean,
        val startMin: Int,
        val title: String,
        val minuteParts: List<MinutePart>? = null,
        val marker: String,
        val psMin: Int,
        val peMin: Int,
        val lPsAbs: Int,
        val lPeAbs: Int,
        var p1: PlanSlot?,
        var p2: PlanSlot?,
        var mkIdx: Int,
        val companions: List<InlinePlan>
    )

    private data class CarryOver(
        val hasLastEnd: Boolean,
        val lastEndMin: Int,
        val pendingOpen: ActualEvent?,
        val pendingOpenMk: MarkedPlanSlot?,
        val unusedMarked: List<MarkedPlanSlot>,
        val nightPlans: List<PlanSlot>,
        val mainEnd: Int,
        val companions: List<OpenCompanion>
    )

    private fun floorDiv60(v: Int): Int = Math.floorDiv(v, 60)

    private fun extractMainTitle(title: String): String {
        val text = title.trim()
        val idx = text.indexOfFirst { it == ':' || it == '：' }
        return if (idx > 0) text.substring(0, idx).trimEnd() else text
    }

    private fun isProtectedPrefix(prefix: String): Boolean {
        if (prefix.isEmpty()) return true
        val last = prefix.last()
        return last.isDigit() || last in ":：./-vV"
    }

    private val minuteTail = Regex("""(\d+)m$""")
    private val minuteStem = Regex("""^([^\s#+/{}]+)(?:#([^\s#+/{}]+))?$""")
    private val pureDigits = Regex("""^\d+$""")

    private fun minuteParts(title: String): List<MinutePart>? {
        if (!title.startsWith('{') || !title.endsWith('}')) return null
        return title.substring(1, title.lastIndex).split('/').map { raw ->
            val numMatch = minuteTail.find(raw) ?: return null
            if (numMatch.range.first <= 0) return null
            val stem = raw.substring(0, numMatch.range.first)
            if (stem.endsWith('-')) return null
            val labelMatch = minuteStem.matchEntire(stem) ?: return null
            val rawName = labelMatch.groupValues[1]
            val vq = stripTitleVarAndQuote(rawName)
            if (vq.title.isEmpty() || pureDigits.matches(vq.title)) return null
            val minutes = numMatch.groupValues[1].toLongOrNull() ?: return null
            if (minutes !in 1L..9007199254740991L) return null
            MinutePart(title = vq.title, minutes = minutes.coerceAtMost(1440).toInt(), vq = vq)
        }
    }

    private fun resolveMinutePartsVars(
        parts: List<MinutePart>,
        varMap: MutableMap<String, String>
    ): List<MinutePart> = parts.map { part ->
        val resolvedTitle = resolveAndDefineTitleVar(part.vq, varMap, allowDefine = true)
        part.copy(title = resolvedTitle)
    }

    private fun sameResolvedEventTitle(
        title1: String,
        parts1: List<MinutePart>?,
        title2: String,
        parts2: List<MinutePart>?
    ): Boolean {
        if (parts1 != null && parts2 != null) {
            return parts1.size == parts2.size &&
                parts1.indices.all { i -> parts1[i].title == parts2[i].title && parts1[i].minutes == parts2[i].minutes }
        }
        return title1 == title2
    }

    private data class OpenCompanion(
        val title: String,
        val minuteParts: List<MinutePart>? = null,
        val marker: String,
        val start: Int,
        val base: Int,
        val psMin: Int = NONE,
        val peMin: Int = NONE,
        val lPsAbs: Int = NONE,
        val lPeAbs: Int = NONE,
        val fromPrev: Boolean = false,
        val attachedOpenIdx: Int = -1
    )
    private data class Segments(val main: InlinePlan?, val companions: List<InlinePlan>)

    // Parse every part before mutating either timeline. One invalid suffix
    // invalidates the complete token, including its otherwise usable main.
    // Called only after actual events (including minute groups) have been ruled out.
    private fun validPlaceholder(body: String): Boolean {
        if (!body.startsWith('{') || !body.endsWith('}')) return false
        val zones = body.drop(1).dropLast(1).split(';', '；')
        if (zones.size > 2) return false
        for ((index, zone) in zones.withIndex()) {
            if (zone.isEmpty()) continue
            for (part in zone.split(',', '，')) {
                val sides = part.split('>', '→')
                if (sides.size == 2) {
                    if (!validHintOperand(sides[0]) || (sides[1] != "+" && !validHintOperand(sides[1]))) return false
                } else if (sides.size > 2) {
                    return false
                } else if (part.startsWith('-') || part.startsWith('=')) {
                    if (!validHintOperand(part.drop(1))) return false
                    if (part.startsWith('=') && ':' !in part && '：' !in part) return false
                } else if (index == 1 || !validHintOperand(part)) {
                    return false
                }
            }
        }
        return true
    }

    private val invalidHintOperand = Regex("""^[-=]|^\d+m$|(?:^|\D)0m$|-\d+m$|[\s#{}↑↓/+]""")

    private fun validHintOperand(text: String): Boolean =
        text.isNotEmpty() && !invalidHintOperand.containsMatchIn(text) && stripTrailingVarMarker(text).second == null

    private fun splitActual(body: String): Segments? {
        val parts = body.split('+')
        val main = parts.first().takeIf { it.isNotEmpty() }?.let { parseInlinePlanSuffix(it) }
        val companions = parts.drop(1).map { parseInlinePlanSuffix(it) }
        if (main?.invalid == true || companions.any { it.invalid }) return null
        return Segments(main, companions)
    }

    private fun parseInlinePlanSuffix(primaryRaw: String): InlinePlan {
        if (primaryRaw.isEmpty()) return InlinePlan(invalid = true)

        if (primaryRaw.startsWith('{')) {
            val end = primaryRaw.indexOf('}')
            if (end < 0) return InlinePlan(invalid = true)
            val group = primaryRaw.take(end + 1)
            val parts = minuteParts(group) ?: return InlinePlan(invalid = true)
            val outer = parseInlinePlanSuffix("}" + primaryRaw.drop(end + 1))
            if (outer.invalid || outer.title != "}" ||
                outer.vq.varDef != null || outer.vq.varRef != null || outer.vq.disambigQuoteRaw.isNotEmpty()
            ) {
                return InlinePlan(invalid = true)
            }
            return outer.copy(title = group, vq = TitleVarAndQuote(group), minuteParts = parts)
        }
        var text = primaryRaw
        val tagMatch = Regex("""^(.+?)(#[^\s#]+)$""").matchEntire(text)
        if (tagMatch != null) {
            text = tagMatch.groupValues[1]
        }

        var marker = ""
        var psMin = NONE
        var peMin = NONE
        var planMatched = false

        Regex("""^(.*?)([0-5]\d)\.([0-5]\d)$""").matchEntire(text)?.let { m ->
            val (clean, mk) = stripTrailingLinkMarker(m.groupValues[1])
            if (clean.isNotEmpty() && (mk != null || !isProtectedPrefix(clean))) {
                text = clean
                psMin = m.groupValues[2].toInt()
                peMin = m.groupValues[3].toInt()
                if (mk != null) marker = mk
                planMatched = true
            }
        }
        if (!planMatched) {
            Regex("""^(.*?)\.([0-5]\d)$""").matchEntire(text)?.let { m ->
                val (clean, mk) = stripTrailingLinkMarker(m.groupValues[1])
                if (clean.isNotEmpty() && (mk != null || !isProtectedPrefix(clean))) {
                    text = clean
                    peMin = m.groupValues[2].toInt()
                    if (mk != null) marker = mk
                    planMatched = true
                }
            }
        }
        if (!planMatched) {
            Regex("""^(.*?)([0-5]\d)$""").matchEntire(text)?.let { m ->
                val (clean, mk) = stripTrailingLinkMarker(m.groupValues[1])
                if (clean.isNotEmpty() && (mk != null || !isProtectedPrefix(clean))) {
                    text = clean
                    psMin = m.groupValues[2].toInt()
                    if (mk != null) marker = mk
                    planMatched = true
                }
            }
        }
        if (!planMatched) {
            val (clean, mk) = stripTrailingLinkMarker(text)
            if (mk != null) {
                text = clean
                marker = mk
            }
        }

        val vq = stripTitleVarAndQuote(text)
        val arrows = primaryRaw.filter { it == '↑' || it == '↓' }
        if (arrows.isEmpty()) {
            return if (vq.title.isEmpty()) InlinePlan(invalid = true)
            else InlinePlan(title = vq.title, vq = vq, marker = marker, pStartMin = psMin, pEndMin = peMin)
        }
        if (arrows.length > 1) return InlinePlan(invalid = true)
        val arrow = arrows[0]
        if (marker.isNotEmpty() ||
            !vq.title.endsWith(arrow) ||
            vq.title.contains('#') ||
            vq.varDef != null ||
            vq.disambigQuoteRaw.isNotEmpty() ||
            Regex("""^[1-9]\d?[)）][↑↓]$""").matches(vq.title) ||
            stripTrailingLinkMarker(vq.title.dropLast(1)).second != null
        ) {
            return InlinePlan(invalid = true)
        }
        val beforeArrowVq = stripTitleVarAndQuote(vq.title.dropLast(1))
        return InlinePlan(
            title = beforeArrowVq.title,
            vq = beforeArrowVq,
            marker = "",
            pStartMin = psMin,
            pEndMin = peMin,
            isUp = arrow == '↑',
            isDown = arrow == '↓'
        )
    }

    private fun runDayForCarryOver(rows: List<HourRow>, initialVarMap: Map<String, String> = emptyMap()): CarryOver {
        val st = TimelineRunState()
        st.runDayTimeline(rows, isToday = false, dayOffset = -1440, initialVarMap = initialVarMap)
        val poIdx = if (st.pendingOpenIdx >= 0 && !st.actuals[st.pendingOpenIdx].voided && !st.actuals[st.pendingOpenIdx].closed) {
            st.pendingOpenIdx
        } else -1
        val po = if (poIdx >= 0) st.actuals[poIdx] else null
        val poMk = po?.takeIf { it.mkIdx >= 0 }?.let { st.markedPlans[it.mkIdx] }
        val unusedMk = st.markedPlans.filter { !it.used }.map { it.copy(fromPrev = true) }
        val nightPlans = st.plans
            .filter { !it.used && it.hr >= 18 }
            .sortedWith(compareByDescending<PlanSlot> { it.hr }.thenBy { it.row }.thenBy { it.tok })
            .map { it.copy(used = false) }
        return CarryOver(
            hasLastEnd = st.hasLastEnd,
            lastEndMin = st.lastEndMin,
            pendingOpen = po,
            pendingOpenMk = poMk,
            unusedMarked = unusedMk,
            nightPlans = nightPlans,
            mainEnd = st.mainEnd,
            companions = st.openCompanions.map { comp ->
                comp.copy(
                    fromPrev = true,
                    attachedOpenIdx = if (poIdx >= 0 && comp.attachedOpenIdx == poIdx) -2 else -1
                )
            }
        )
    }

    private class TimelineRunState {
        val plans = mutableListOf<PlanSlot>()
        val nightPlans = mutableListOf<PlanSlot>()
        val markedPlans = mutableListOf<MarkedPlanSlot>()
        val actuals = mutableListOf<ActualEvent>()
        var hasLastEnd = false
        var lastEndMin = NONE
        var pendingOpenIdx = -1
        private var pendingPlaceholderStart = NONE
        private var pendingPlaceholderOpen = false
        var pendingInt: PendingInt? = null
        var mainEnd = NONE
        val openCompanions = mutableListOf<OpenCompanion>()
        private val resolvedMain = mutableMapOf<Pair<Int, Int>, InlinePlan>()
        private val resolvedComp = mutableMapOf<Triple<Int, Int, Int>, InlinePlan>()

        private data class ResolvedCompanion(
            val title: String,
            val minuteParts: List<MinutePart>? = null,
            val marker: String,
            val psMin: Int,
            val peMin: Int,
            val lPsAbs: Int,
            val lPeAbs: Int,
            val psAbs: Int
        )

        // Companions never advance main-axis anchors; only main events advance mainEnd / lastEndMin.
        private fun advanceMain(end: Int) {
            pendingPlaceholderStart = NONE
            pendingPlaceholderOpen = false
            mainEnd = end
            lastEndMin = maxOf(lastEndMin, end)
            hasLastEnd = true
        }

        private fun resolveCompanionRefs(
            p: InlinePlan,
            hr: Int,
            curRow: Int,
            curTok: Int,
            isToday: Boolean,
            refStartAbs: Int,
            refEndAbs: Int,
            closingOnly: Boolean,
            lineBaseAbs: Int
        ): ResolvedCompanion? {
            val pair = when {
                p.isUp -> resolveUpRef(hr, p.title, isToday)
                p.isDown -> resolveDownRef(hr, curRow, curTok, p.title)
                else -> PairOut()
            }
            val resolvedTitle = if (pair.hit) pair.title else p.title
            val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
            if (resolvedTitle.isEmpty()) return null
            val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, refStartAbs, refEndAbs, closingOnly) else -1
            val cf = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
            val psAbs = if (p.pStartMin != NONE) lineBaseAbs + p.pStartMin else cf.lPsAbs
            return ResolvedCompanion(
                title = resolvedTitle,
                minuteParts = resolvedParts,
                marker = p.marker,
                psMin = cf.psMin,
                peMin = cf.peMin,
                lPsAbs = cf.lPsAbs,
                lPeAbs = cf.lPeAbs,
                psAbs = psAbs
            )
        }

        private fun emitCompanion(
            title: String,
            minuteParts: List<MinutePart>?,
            marker: String,
            start: Int,
            end: Int,
            psAbs: Int,
            peAbs: Int,
            isCloseOnly: Boolean = false,
            forcePrev: Boolean = false
        ) {
            if (end - start !in 0..1440 || title.isEmpty()) return
            addActual(
                hr = maxOf(0, start) / 60,
                endHr = maxOf(0, end) / 60,
                startMin = start,
                endMin = end,
                title = title,
                marker = marker,
                closed = true,
                pStartAbs = psAbs,
                pEndAbs = peAbs,
                isCloseOnly = isCloseOnly,
                p1 = null,
                p2 = null,
                forcePrev = forcePrev,
                psMin = NONE,
                peMin = NONE,
                lPsAbs = NONE,
                lPeAbs = NONE,
                isCompanion = true,
                minuteParts = minuteParts
            )
        }

        private fun closeCompanion(
            index: Int,
            end: Int,
            hr: Int,
            curRow: Int,
            curTok: Int,
            isToday: Boolean,
            lineBaseAbs: Int,
            closing: InlinePlan? = null
        ) {
            val open = openCompanions.getOrNull(index) ?: return
            if (end - open.start !in 0..1440) return
            openCompanions.removeAt(index)
            val openBase = floorDiv60(open.start) * 60
            var title = open.title
            var parts = open.minuteParts
            var marker = open.marker
            val finalPsAbs: Int
            val finalPeAbs: Int
            if (closing != null) {
                val hasOpenPs = open.psMin != NONE || open.lPsAbs != NONE
                val cr = resolveCompanionRefs(closing, hr, curRow, curTok, isToday, open.start, end, hasOpenPs, lineBaseAbs)
                if (cr != null && cr.title.isNotEmpty()) title = cr.title
                if (cr?.minuteParts != null) parts = cr.minuteParts
                if (closing.marker.isNotEmpty()) marker = closing.marker
                finalPsAbs = when {
                    cr != null && cr.lPsAbs != NONE -> cr.lPsAbs
                    closing.pStartMin != NONE -> openBase + closing.pStartMin
                    open.lPsAbs != NONE -> open.lPsAbs
                    open.psMin != NONE -> openBase + open.psMin
                    else -> NONE
                }
                val mergedPeMin = cr?.peMin?.takeUnless { it == NONE } ?: open.peMin
                val finalLPeAbs = when {
                    cr != null && cr.lPeAbs != NONE -> cr.lPeAbs
                    closing.pEndMin != NONE -> NONE
                    else -> open.lPeAbs
                }
                val sameHr = closing.pEndMin == NONE && open.psMin != NONE && open.peMin != NONE && open.lPeAbs == NONE
                finalPeAbs = resolvePlanEndAbs(end, mergedPeMin, finalLPeAbs, if (sameHr) openBase else NONE)
            } else {
                finalPsAbs = when {
                    open.lPsAbs != NONE -> open.lPsAbs
                    open.psMin != NONE -> openBase + open.psMin
                    else -> NONE
                }
                val sameHr = open.psMin != NONE && open.peMin != NONE && open.lPeAbs == NONE
                finalPeAbs = resolvePlanEndAbs(end, open.peMin, open.lPeAbs, if (sameHr) openBase else NONE)
            }
            emitCompanion(title, parts, marker, open.start, end, finalPsAbs, finalPeAbs, isCloseOnly = false, forcePrev = open.fromPrev)
        }

        private fun closeAttachedCompanions(
            openIdx: Int,
            end: Int,
            hr: Int,
            curRow: Int,
            curTok: Int,
            isToday: Boolean,
            lineBaseAbs: Int
        ) {
            if (openIdx < 0) return
            var i = 0
            while (i < openCompanions.size) {
                if (openCompanions[i].attachedOpenIdx == openIdx) {
                    val beforeSize = openCompanions.size
                    closeCompanion(i, end, hr, curRow, curTok, isToday, lineBaseAbs)
                    if (openCompanions.size == beforeSize) i++
                } else {
                    i++
                }
            }
        }

        private fun processCompanions(
            parts: List<InlinePlan>,
            start: Int,
            end: Int,
            base: Int,
            hr: Int,
            curRow: Int,
            curTok: Int,
            isToday: Boolean,
            namedClose: Boolean = false,
            reliableStart: Boolean = true,
            attachedOpenIdx: Int = -1
        ) {
            for (p in parts) {
                if (end == NONE) {
                    val cr = resolveCompanionRefs(p, hr, curRow, curTok, isToday, start, NONE, false, base) ?: continue
                    openCompanions.add(
                        OpenCompanion(
                            title = cr.title,
                            minuteParts = cr.minuteParts,
                            marker = cr.marker,
                            start = start,
                            base = base,
                            psMin = cr.psMin,
                            peMin = cr.peMin,
                            lPsAbs = cr.lPsAbs,
                            lPeAbs = cr.lPeAbs,
                            fromPrev = false,
                            attachedOpenIdx = attachedOpenIdx
                        )
                    )
                    continue
                }
                if (namedClose) {
                    fun compatible(q: OpenCompanion) = p.marker.isEmpty() || q.marker.isEmpty() || p.marker == q.marker
                    var index = openCompanions.indexOfLast {
                        compatible(it) && sameResolvedEventTitle(it.title, it.minuteParts, p.title, p.minuteParts)
                    }
                    if (index < 0 && p.minuteParts == null && ':' !in p.title && '：' !in p.title) {
                        index = openCompanions.indexOfLast { compatible(it) && extractMainTitle(it.title) == p.title }
                    }
                    if (index >= 0) {
                        closeCompanion(index, end, hr, curRow, curTok, isToday, base, p)
                        continue
                    }
                }
                if (start == NONE) {
                    // Standalone `.mm+title` never inherits main-axis `lastEndMin` when unmatched.
                    continue
                }
                val cr = resolveCompanionRefs(p, hr, curRow, curTok, isToday, start, end, false, base) ?: continue
                val peAbs = resolvePlanEndAbs(end, cr.peMin, cr.lPeAbs, if (p.pStartMin != NONE) base else NONE)
                emitCompanion(cr.title, cr.minuteParts, cr.marker, start, end, cr.psAbs, peAbs, isCloseOnly = !reliableStart, forcePrev = false)
            }
        }

        fun seedCarryOver(carry: CarryOver) {
            hasLastEnd = carry.hasLastEnd
            lastEndMin = carry.lastEndMin
            mainEnd = if (carry.mainEnd == NONE) carry.lastEndMin else carry.mainEnd
            nightPlans.addAll(carry.nightPlans.map { it.copy(used = false) })
            val po = carry.pendingOpen
            if (po != null) {
                val copy = po.copy(
                    hr = -1,
                    endHr = -1,
                    endMin = NONE,
                    closed = false,
                    pEndAbs = NONE,
                    isCloseOnly = false,
                    p1 = null,
                    p2 = null,
                    mkIdx = -1,
                    isPrev = true,
                    used = false,
                    voided = false
                )
                actuals.add(copy)
                pendingOpenIdx = actuals.lastIndex
                carry.pendingOpenMk?.let { mk ->
                    markedPlans.add(mk.copy(used = true, fromPrev = true))
                    copy.mkIdx = markedPlans.lastIndex
                }
            }
            for (comp in carry.companions) {
                openCompanions.add(
                    comp.copy(
                        attachedOpenIdx = if (comp.attachedOpenIdx == -2 && pendingOpenIdx >= 0) pendingOpenIdx else -1
                    )
                )
            }
            for (mk in carry.unusedMarked) {
                markedPlans.add(mk.copy(used = false, fromPrev = true))
            }
        }

        fun runDayTimeline(
            rows: List<HourRow>,
            isToday: Boolean,
            dayOffset: Int,
            initialVarMap: Map<String, String> = emptyMap()
        ) {
            resolvedMain.clear()
            resolvedComp.clear()
            val varMap = initialVarMap.toMutableMap()

            fun resolveInlinePlanVars(p: InlinePlan): InlinePlan {
                if (p.minuteParts != null) {
                    return p.copy(minuteParts = resolveMinutePartsVars(p.minuteParts, varMap))
                }
                if (p.title.isEmpty()) return p
                val resolvedTitle = resolveAndDefineTitleVar(p.vq, varMap, allowDefine = true)
                return p.copy(title = resolvedTitle)
            }

            // Pass 0: resolve day-scoped variables top-to-bottom, left-to-right (main -> brace parts -> companions)
            rows.forEachIndexed { rowIdx, row ->
                val toks = row.rest.trim().split(Regex("""[ \t]+""")).filter { it.isNotEmpty() }
                toks.forEachIndexed { tokIdx, tok ->
                    if (tok == "int" || RE_COMPANION_CLOSE.matches(tok) ||
                        RE_BARE_RANGE.matches(tok) || RE_BARE_START.matches(tok) ||
                        RE_CLOSE_STD.matches(tok) || RE_CLOSE_LEGACY.matches(tok)
                    ) return@forEachIndexed

                    if (!tok.startsWith("int") && !tok[0].isDigit() && tok[0] != '.' &&
                        !tok.contains('↑') && !tok.contains('↓') && !tok.contains('+')
                    ) {
                        val p = parseInlinePlanSuffix(tok)
                        if (!p.invalid && !p.isUp && !p.isDown && p.title.isNotEmpty() &&
                            (p.pStartMin != NONE || p.pEndMin != NONE)
                        ) {
                            resolvedMain[rowIdx to tokIdx] = resolveInlinePlanVars(p)
                            return@forEachIndexed
                        }
                        if (!tok.startsWith("{")) return@forEachIndexed
                    }

                    val body = when {
                        RE_ACTUAL_RANGE.matches(tok) -> tok.substring(5)
                        RE_ACTUAL_END_STD.matches(tok) || RE_ACTUAL_END_LEGACY.matches(tok) -> tok.substring(3)
                        RE_ACTUAL_START.matches(tok) -> tok.substring(2).takeUnless { it.startsWith(".") }
                        RE_INT_EVENT.matches(tok) -> tok.substring(3)
                        tok.startsWith("{") -> tok
                        else -> null
                    } ?: return@forEachIndexed

                    val segs = splitActual(body) ?: return@forEachIndexed
                    if (segs.main != null) {
                        resolvedMain[rowIdx to tokIdx] = resolveInlinePlanVars(segs.main)
                    }
                    segs.companions.forEachIndexed { compIdx, comp ->
                        resolvedComp[Triple(rowIdx, tokIdx, compIdx)] = resolveInlinePlanVars(comp)
                    }
                }
            }

            val curDayMkSlot = mutableMapOf<String, Int>()
            // Pass 1: collect plans (using variable-resolved titles & minute parts)
            rows.forEachIndexed { rowIdx, row ->
                val rowBase = dayOffset + row.hour * 60
                val toks = row.rest.trim().split(Regex("""[ \t]+""")).filter { it.isNotEmpty() }
                toks.forEachIndexed { tokIdx, tok ->
                    if (tok.startsWith("int") || tok[0].isDigit() || tok[0] == '.' ||
                        tok.contains('↑') || tok.contains('↓') || tok.contains('+')
                    ) return@forEachIndexed
                    val p = resolvedMain[rowIdx to tokIdx] ?: parseInlinePlanSuffix(tok)
                    if (!p.invalid && !p.isUp && !p.isDown && p.title.isNotEmpty() &&
                        (p.pStartMin != NONE || p.pEndMin != NONE)
                    ) {
                        if (p.marker.isEmpty()) {
                            plans.add(
                                PlanSlot(
                                    hr = row.hour,
                                    title = p.title,
                                    minuteParts = p.minuteParts,
                                    psMin = p.pStartMin,
                                    peMin = p.pEndMin,
                                    psAbs = if (p.pStartMin != NONE) rowBase + p.pStartMin else NONE,
                                    peAbs = if (p.pEndMin != NONE) rowBase + p.pEndMin else NONE,
                                    row = rowIdx,
                                    tok = tokIdx
                                )
                            )
                        } else {
                            val key = "${p.title}\u001C${p.marker}"
                            val slotIdx = curDayMkSlot.getOrPut(key) {
                                markedPlans.add(MarkedPlanSlot(key = key, fromPrev = false))
                                markedPlans.lastIndex
                            }
                            val slot = markedPlans[slotIdx]
                            if (p.pStartMin != NONE && slot.psAbs == NONE) {
                                slot.psMin = p.pStartMin
                                slot.psAbs = rowBase + p.pStartMin
                            }
                            if (p.pEndMin != NONE && slot.peAbs == NONE) {
                                slot.peMin = p.pEndMin
                                slot.peAbs = rowBase + p.pEndMin
                            }
                        }
                    }
                }
            }
            plans.sortWith(compareBy<PlanSlot> { it.hr }.thenBy { it.row }.thenBy { it.tok })

            // Pass 2: process events
            rows.forEachIndexed { rowIdx, _ ->
                processRow(rows, rowIdx, isToday, dayOffset)
            }
            failPendingInt()
        }

        private fun releasePlanPair(p1: PlanSlot?, p2: PlanSlot?) {
            p1?.used = false
            p2?.used = false
        }

        private fun comparePlanSlot(a: PlanSlot, b: PlanSlot): Int =
            when {
                a.hr != b.hr -> a.hr.compareTo(b.hr)
                a.row != b.row -> a.row.compareTo(b.row)
                else -> a.tok.compareTo(b.tok)
            }

        private fun resolvePlanEndAbs(endAbs: Int, peMin: Int, lPeAbs: Int, sameHrBase: Int): Int {
            if (lPeAbs != NONE) return lPeAbs
            if (peMin == NONE) return NONE
            if (sameHrBase != NONE) return sameHrBase + peMin
            var delta = Math.floorMod(endAbs, 60) - peMin
            if (delta < -30) delta += 60
            else if (delta > 30) delta -= 60
            return endAbs - delta
        }

        private fun resolveDownRef(hr: Int, curRow: Int, curTok: Int, explicitTitle: String): PairOut {
            val available = plans.filter { pl ->
                !pl.used && (pl.hr > hr || (pl.hr == hr && (pl.row > curRow || (pl.row == curRow && pl.tok > curTok))))
            }
            var primary = if (explicitTitle.isNotEmpty()) {
                available.firstOrNull { it.title == explicitTitle }
            } else {
                available.firstOrNull()
            }
            if (primary == null && explicitTitle.isNotEmpty() && ':' !in explicitTitle && '：' !in explicitTitle) {
                primary = available.firstOrNull { extractMainTitle(it.title) == explicitTitle }
            }
            if (primary == null) return PairOut()
            primary.used = true
            var later: PlanSlot? = null
            if (primary.psAbs != NONE && primary.peAbs == NONE) {
                val nextSame = available.firstOrNull { comparePlanSlot(it, primary) > 0 && it.title == primary.title }
                if (nextSame != null && nextSame.psAbs == NONE && nextSame.peAbs != NONE) {
                    nextSame.used = true
                    later = nextSame
                }
            }
            return PairOut(
                hit = true,
                title = primary.title,
                minuteParts = primary.minuteParts ?: later?.minuteParts,
                p1 = primary,
                p2 = later,
                psMin = primary.psMin,
                peMin = later?.peMin ?: primary.peMin,
                psAbs = primary.psAbs,
                peAbs = later?.peAbs ?: primary.peAbs
            )
        }

        private fun resolveUpRef(hr: Int, explicitTitle: String, isToday: Boolean): PairOut {
            val todayDesc = plans.sortedWith(compareByDescending<PlanSlot> { it.hr }.thenBy { it.row }.thenBy { it.tok })
            fun matchPool(pool: List<PlanSlot>, isTodayPool: Boolean): PairOut? {
                val available = pool.filter { !it.used && (!isTodayPool || it.hr < hr) }
                var hit = if (explicitTitle.isNotEmpty()) {
                    available.firstOrNull { it.title == explicitTitle }
                } else {
                    available.firstOrNull()
                }
                if (hit == null && explicitTitle.isNotEmpty() && ':' !in explicitTitle && '：' !in explicitTitle) {
                    hit = available.firstOrNull { extractMainTitle(it.title) == explicitTitle }
                }
                if (hit == null) return null
                var start = hit
                var end = hit
                if (hit.psAbs == NONE && hit.peAbs != NONE) {
                    var earlier = available.filter { it.title == hit.title && comparePlanSlot(it, hit) < 0 }
                    if (earlier.isEmpty() && isTodayPool && isToday && hr < 6) {
                        earlier = nightPlans.filter { !it.used && it.title == hit.title }
                    }
                    if (earlier.isNotEmpty()) {
                        val sameHour = earlier.filter { it.hr == earlier[0].hr }
                        val nearest = sameHour.last()
                        if (nearest.psAbs != NONE && nearest.peAbs == NONE) {
                            start = sameHour.first()
                            if (start !== nearest) end = start
                        }
                    }
                }
                start.used = true
                if (end !== start) end.used = true
                return PairOut(
                    hit = true,
                    title = end.title,
                    minuteParts = end.minuteParts ?: start.minuteParts,
                    p1 = start,
                    p2 = if (end !== start) end else null,
                    psMin = start.psMin,
                    peMin = end.peMin,
                    psAbs = start.psAbs,
                    peAbs = end.peAbs
                )
            }
            return matchPool(todayDesc, isTodayPool = true)
                ?: (if (isToday && hr < 6) matchPool(nightPlans, isTodayPool = false) else null)
                ?: PairOut()
        }

        private fun claimMarkedPlan(
            title: String,
            marker: String,
            refStartAbs: Int,
            refEndAbs: Int,
            closingOnly: Boolean
        ): Int {
            if (marker.isEmpty() || title.isEmpty()) return -1
            val key = "$title\u001C$marker"
            var bestIdx = -1
            var bestDist = Int.MAX_VALUE
            var bestPrev = false
            for (i in markedPlans.indices) {
                val mk = markedPlans[i]
                if (mk.used || mk.key != key) continue
                if (closingOnly && mk.peAbs == NONE) continue
                val d = when {
                    closingOnly -> if (refEndAbs != NONE && mk.peAbs != NONE) abs(mk.peAbs - refEndAbs) else 0
                    mk.psAbs != NONE && refStartAbs != NONE -> abs(mk.psAbs - refStartAbs)
                    else -> {
                        val anchor = if (mk.peAbs != NONE) mk.peAbs else mk.psAbs
                        val refPt = if (refEndAbs != NONE) refEndAbs else refStartAbs
                        if (anchor != NONE && refPt != NONE) abs(anchor - refPt) else 0
                    }
                }
                if (bestIdx < 0 || d < bestDist || (d == bestDist && mk.fromPrev && !bestPrev)) {
                    bestIdx = i
                    bestDist = d
                    bestPrev = mk.fromPrev
                }
            }
            if (bestIdx >= 0) markedPlans[bestIdx].used = true
            return bestIdx
        }

        private fun failPendingInt() {
            val pi = pendingInt ?: return
            releasePlanPair(pi.p1, pi.p2)
            if (pi.mkIdx in markedPlans.indices) markedPlans[pi.mkIdx].used = false
            pendingInt = null
        }

        private fun resolvePendingInt(nextStartAbs: Int, dayOffset: Int) {
            val pi = pendingInt ?: return
            val dur = nextStartAbs - pi.startMin
            if (dur < 0 || dur > 1440) {
                failPendingInt()
                return
            }
            val intLineBase = dayOffset + pi.hr * 60
            val psAbs = when {
                pi.lPsAbs != NONE -> pi.lPsAbs
                pi.psMin != NONE -> intLineBase + pi.psMin
                else -> NONE
            }
            val peAbs = resolvePlanEndAbs(nextStartAbs, pi.peMin, pi.lPeAbs, if (pi.psMin != NONE) intLineBase else NONE)
            val crossDay = pi.startMin < dayOffset
            val startHr = if (pi.startMin < 0) 0 else pi.startMin / 60
            val endHr = floorDiv60(nextStartAbs)
            val isPrev = dayOffset == 0 && crossDay && pi.marker.isNotEmpty()
            addActual(
                hr = startHr, endHr = endHr, startMin = pi.startMin, endMin = nextStartAbs,
                title = pi.title, marker = pi.marker, closed = true, pStartAbs = psAbs, pEndAbs = peAbs,
                isCloseOnly = false, p1 = pi.p1, p2 = pi.p2, forcePrev = isPrev,
                psMin = pi.psMin, peMin = pi.peMin, lPsAbs = pi.lPsAbs, lPeAbs = pi.lPeAbs,
                minuteParts = pi.minuteParts
            )
            advanceMain(nextStartAbs)
            pendingInt = null
            processCompanions(pi.companions, pi.startMin, nextStartAbs, intLineBase, pi.hr, pi.rowIdx, pi.tokIdx, pi.isToday)
        }

        private fun voidPendingOpen() {
            if (pendingOpenIdx < 0) return
            val ev = actuals[pendingOpenIdx]
            ev.voided = true
            releasePlanPair(ev.p1, ev.p2)
            if (ev.mkIdx in markedPlans.indices) {
                markedPlans[ev.mkIdx].used = false
                ev.mkIdx = -1
            }
            ev.p1 = null
            ev.p2 = null
            pendingOpenIdx = -1
        }

        private fun finalizePendingOpenBare(
            endAbs: Int,
            endHr: Int,
            curRow: Int,
            curTok: Int,
            isToday: Boolean,
            lineBaseAbs: Int
        ): Boolean {
            if (pendingOpenIdx < 0) return false
            val closedIdx = pendingOpenIdx
            val ev = actuals[closedIdx]
            val dur = endAbs - ev.startMin
            if (dur < 0 || dur > 1440) return false
            val openBase = floorDiv60(ev.startMin) * 60
            val sameHr = ev.psMin != NONE && ev.peMin != NONE && ev.lPeAbs == NONE
            val peAbs = resolvePlanEndAbs(endAbs, ev.peMin, ev.lPeAbs, if (sameHr) openBase else NONE)
            ev.closed = true
            ev.endMin = endAbs
            ev.endHr = endHr
            ev.pEndAbs = peAbs
            if (peAbs != NONE && peAbs < 0) ev.isPrev = true
            advanceMain(endAbs)
            pendingOpenIdx = -1
            closeAttachedCompanions(closedIdx, endAbs, endHr, curRow, curTok, isToday, lineBaseAbs)
            return true
        }

        private fun hintStart(dayOffset: Int, hr: Int, lineBaseAbs: Int) =
            if (mainEnd >= dayOffset || (hr == 0 && mainEnd != NONE)) mainEnd else lineBaseAbs

        private fun canStartMain(start: Int) = start >= mainEnd && start >= pendingPlaceholderStart

        private fun closePendingOpenByNextStart(
            nextStartAbs: Int,
            nextHr: Int,
            curRow: Int,
            curTok: Int,
            isToday: Boolean,
            lineBaseAbs: Int
        ) {
            // Only accepted main starts reach here, after resolving any required plan.
            pendingPlaceholderStart = NONE
            pendingPlaceholderOpen = false
            if (pendingOpenIdx < 0) return
            if (!finalizePendingOpenBare(nextStartAbs, nextHr, curRow, curTok, isToday, lineBaseAbs)) voidPendingOpen()
        }

        private fun addActual(
            hr: Int, endHr: Int, startMin: Int, endMin: Int,
            title: String, marker: String, closed: Boolean,
            pStartAbs: Int, pEndAbs: Int, isCloseOnly: Boolean,
            p1: PlanSlot?, p2: PlanSlot?, forcePrev: Boolean,
            psMin: Int, peMin: Int, lPsAbs: Int, lPeAbs: Int,
            isBare: Boolean = false,
            isCompanion: Boolean = false,
            minuteParts: List<MinutePart>? = null
        ): Int {
            if (!forcePrev && !isBare && (title.isEmpty() || title == "↑" || title == "↓")) return -1
            val prevFlag = forcePrev || (pStartAbs != NONE && pStartAbs < 0) || (pEndAbs != NONE && pEndAbs < 0)
            actuals.add(
                ActualEvent(
                    hr = hr, endHr = endHr, startMin = startMin, endMin = endMin,
                    title = title, marker = marker, closed = closed,
                    pStartAbs = pStartAbs, pEndAbs = pEndAbs, isCloseOnly = isCloseOnly,
                    p1 = p1, p2 = p2, psMin = psMin, peMin = peMin,
                    lPsAbs = lPsAbs, lPeAbs = lPeAbs, isPrev = prevFlag, isBare = isBare,
                    isCompanion = isCompanion,
                    minuteParts = minuteParts
                )
            )
            return actuals.lastIndex
        }

        private fun hasImmediateNamedClose(rows: List<HourRow>, curRow: Int, curTok: Int, dayOffset: Int, sAbs: Int): Boolean {
            for (r in curRow until rows.size) {
                val toks = rows[r].rest.trim().split(Regex("""[ \t]+""")).filter { it.isNotEmpty() }
                val st = if (r == curRow) curTok + 1 else 0
                for (t in st until toks.size) {
                    val tk = toks[t]
                    if (!(tk[0].isDigit() || tk[0] == '.' || tk.startsWith("int") ||
                            tk.contains('↑') || tk.contains('↓') || tk.contains('+'))
                    ) {
                        val tp = parseInlinePlanSuffix(tk)
                        if (!tp.invalid && !tp.isUp && !tp.isDown && tp.title.isNotEmpty() &&
                            (tp.pStartMin != NONE || tp.pEndMin != NONE)
                        ) continue
                    }
                    val mStd = RE_ACTUAL_END_STD.matchEntire(tk)
                    val mLeg = if (mStd == null) RE_ACTUAL_END_LEGACY.matchEntire(tk) else null
                    val match = mStd ?: mLeg
                    if (match != null) {
                        val em = match.groupValues[1].toInt()
                        val tp = splitActual(match.groupValues[2])?.main ?: return false
                        if (!tp.invalid && tp.title.isNotEmpty()) {
                            val eAbs = dayOffset + rows[r].hour * 60 + em
                            if (eAbs >= sAbs && eAbs - sAbs <= 1440) return true
                        }
                    }
                    return false
                }
            }
            return false
        }

        private fun resolveTokenSegments(body: String, curRow: Int, tokIdx: Int): Segments? {
            val raw = splitActual(body) ?: return null
            val main = raw.main?.let { resolvedMain[curRow to tokIdx] ?: it }
            val comps = raw.companions.mapIndexed { compIdx, comp ->
                resolvedComp[Triple(curRow, tokIdx, compIdx)] ?: comp
            }
            return Segments(main, comps)
        }

        private fun processRow(rows: List<HourRow>, curRow: Int, isToday: Boolean, dayOffset: Int) {
            val row = rows[curRow]
            val hr = row.hour
            val lineBaseAbs = dayOffset + hr * 60
            val toks = row.rest.trim().split(Regex("""[ \t]+""")).filter { it.isNotEmpty() }

            for (tokIdx in toks.indices) {
                val tok = toks[tokIdx]
                if (RE_COMPANION_CLOSE.matches(tok)) {
                    closeCompanion(openCompanions.lastIndex, lineBaseAbs + tok.trim('.', '+').toInt(), hr, curRow, tokIdx, isToday, lineBaseAbs)
                    continue
                }

                // Bare range `mm.mm`
                val bareRangeMatch = RE_BARE_RANGE.matchEntire(tok)
                if (bareRangeMatch != null) {
                    val sm = bareRangeMatch.groupValues[1].toInt()
                    val em = bareRangeMatch.groupValues[2].toInt()
                    val sAbs = lineBaseAbs + sm
                    val eAbs = lineBaseAbs + em
                    if (em < sm || !canStartMain(sAbs)) continue
                    if (pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    val pair = resolveDownRef(hr, curRow, tokIdx, "")
                    if (pair.hit) {
                        resolvePendingInt(sAbs, dayOffset)
                        closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                        addActual(
                            hr, hr, sAbs, eAbs, pair.title, "", true, pair.psAbs, pair.peAbs,
                            false, pair.p1, pair.p2, false, pair.psMin, pair.peMin, pair.psAbs, pair.peAbs,
                            minuteParts = pair.minuteParts
                        )
                        advanceMain(eAbs)
                    }
                    continue
                }

                // Bare start `mm` (direct immediate named `.mmTitle` first, else downward plan)
                val bareStartMatch = RE_BARE_START.matchEntire(tok)
                if (bareStartMatch != null) {
                    val sm = bareStartMatch.groupValues[1].toInt()
                    val sAbs = lineBaseAbs + sm
                    if (!canStartMain(sAbs)) continue
                    if (pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    if (hasImmediateNamedClose(rows, curRow, tokIdx, dayOffset, sAbs)) {
                        resolvePendingInt(sAbs, dayOffset)
                        closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                        val idx = addActual(
                            hr, hr, sAbs, NONE, "", "", false, NONE, NONE,
                            false, null, null, false, NONE, NONE, NONE, NONE, isBare = true
                        )
                        if (idx >= 0) pendingOpenIdx = idx
                    } else {
                        val pair = resolveDownRef(hr, curRow, tokIdx, "")
                        if (pair.hit) {
                            resolvePendingInt(sAbs, dayOffset)
                            closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                            val idx = addActual(
                                hr, hr, sAbs, NONE, pair.title, "", false, pair.psAbs, pair.peAbs,
                                false, pair.p1, pair.p2, false, pair.psMin, pair.peMin, pair.psAbs, pair.peAbs,
                                minuteParts = pair.minuteParts
                            )
                            if (idx >= 0) pendingOpenIdx = idx
                        }
                    }
                    continue
                }

                // Standalone close `.mm` / `mm.`
                val closeMatch = RE_CLOSE_STD.matchEntire(tok) ?: RE_CLOSE_LEGACY.matchEntire(tok)
                if (closeMatch != null) {
                    val em = closeMatch.groupValues[1].toInt()
                    val eAbs = lineBaseAbs + em
                    if (pendingOpenIdx >= 0) {
                        failPendingInt()
                        finalizePendingOpenBare(eAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                        continue
                    }
                    if (pendingPlaceholderStart != NONE) {
                        if (eAbs < pendingPlaceholderStart) continue
                        if (pendingPlaceholderOpen) {
                            advanceMain(eAbs)
                            continue
                        }
                        // A bare int releases the close for downward plan matching.
                        pendingPlaceholderStart = NONE
                    }
                    if (!hasLastEnd || eAbs >= lastEndMin) {
                        val hadPint = pendingInt != null
                        pendingInt?.let { pi ->
                            releasePlanPair(pi.p1, pi.p2)
                            pi.p1 = null; pi.p2 = null
                        }
                        val pair = resolveDownRef(hr, curRow, tokIdx, "")
                        failPendingInt()
                        if (pair.hit) {
                            emitSinglePointEnd(hr, eAbs, lineBaseAbs, dayOffset, InlinePlan(), pair, hadPint)
                        }
                    }
                    continue
                }

                // Explicit range `mm.mmBody`
                val actualRangeMatch = RE_ACTUAL_RANGE.matchEntire(tok)
                if (actualRangeMatch != null) {
                    val sm = actualRangeMatch.groupValues[1].toInt()
                    val em = actualRangeMatch.groupValues[2].toInt()
                    val body = actualRangeMatch.groupValues[3]
                    val sAbs = lineBaseAbs + sm
                    val eAbs = lineBaseAbs + em
                    val parts = resolveTokenSegments(body, curRow, tokIdx)
                    if (parts == null) {
                        if (
                            validPlaceholder(body) && em > sm && canStartMain(sAbs) &&
                            (pendingOpenIdx < 0 || sAbs >= actuals[pendingOpenIdx].startMin)
                        ) {
                            resolvePendingInt(sAbs, dayOffset)
                            closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                            advanceMain(eAbs)
                        }
                        continue
                    }
                    if (em < sm) continue
                    val p = parts.main
                    if (p == null) {
                        processCompanions(parts.companions, sAbs, eAbs, lineBaseAbs, hr, curRow, tokIdx, isToday)
                        continue
                    }
                    if (!canStartMain(sAbs)) continue
                    if ((p.isUp || p.isDown) && pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title, isToday)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    resolvePendingInt(sAbs, dayOffset)
                    closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, sAbs, eAbs, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    val psAbs = if (p.pStartMin != NONE) lineBaseAbs + p.pStartMin else lPsAbs
                    val peAbs = resolvePlanEndAbs(eAbs, peMin, lPeAbs, if (p.pStartMin != NONE) lineBaseAbs else NONE)
                    addActual(
                        hr, hr, sAbs, eAbs, resolvedTitle, p.marker, true, psAbs, peAbs,
                        false, pair.p1, pair.p2, false, psMin, peMin, lPsAbs, lPeAbs,
                        minuteParts = resolvedParts
                    )
                    advanceMain(eAbs)
                    processCompanions(parts.companions, sAbs, eAbs, lineBaseAbs, hr, curRow, tokIdx, isToday)
                    continue
                }

                // Named close `.mmBody` or `mm.Body`
                val namedClose = RE_ACTUAL_END_STD.matchEntire(tok) ?: RE_ACTUAL_END_LEGACY.matchEntire(tok)
                if (namedClose != null) {
                    val em = namedClose.groupValues[1].toInt()
                    val body = namedClose.groupValues[2]
                    val eAbs = lineBaseAbs + em
                    val parts = resolveTokenSegments(body, curRow, tokIdx)
                    if (parts == null) {
                        if (
                            tok.startsWith(".") && validPlaceholder(body) &&
                            pendingOpenIdx < 0 && pendingInt == null && pendingPlaceholderStart == NONE &&
                            eAbs > hintStart(dayOffset, hr, lineBaseAbs)
                        ) {
                            advanceMain(eAbs)
                        }
                        continue
                    }
                    val p = parts.main
                    if (p == null) {
                        processCompanions(parts.companions, NONE, eAbs, lineBaseAbs, hr, curRow, tokIdx, isToday, namedClose = true)
                        continue
                    }
                    // An implicit start cannot borrow the anchor preceding an open placeholder.
                    if (pendingPlaceholderStart != NONE) continue
                    if (eAbs < (if (pendingOpenIdx >= 0) mainEnd else lastEndMin)) continue
                    if (pendingOpenIdx >= 0 && eAbs < actuals[pendingOpenIdx].startMin) continue
                    var pair = when {
                        p.isUp -> resolveUpRef(hr, p.title, isToday)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (pendingInt != null && (p.isUp || p.isDown)) {
                        val pi = pendingInt!!
                        val sp1 = pi.p1; val sp2 = pi.p2
                        releasePlanPair(pair.p1, pair.p2)
                        releasePlanPair(sp1, sp2)
                        pair = if (p.isUp) resolveUpRef(hr, p.title, isToday) else resolveDownRef(hr, curRow, tokIdx, p.title)
                        if (p.title.isNotEmpty() || pair.hit) {
                            pi.p1 = null; pi.p2 = null
                        } else {
                            sp1?.used = true
                            sp2?.used = true
                        }
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
                    val closesOpen = if (pendingOpenIdx >= 0) {
                        val openEv = actuals[pendingOpenIdx]
                        val mkCompat = openEv.marker.isEmpty() || p.marker.isEmpty() || openEv.marker == p.marker
                        openEv.isBare ||
                            (openEv.title in SLEEP_TITLES && resolvedTitle in SLEEP_TITLES) ||
                            (mkCompat && sameResolvedEventTitle(openEv.title, openEv.minuteParts, resolvedTitle, resolvedParts))
                    } else false

                    val mainIndex = if (closesOpen) pendingOpenIdx else actuals.size
                    val closedOk = if (closesOpen) {
                        finalizePendingOpenNamed(eAbs, hr, lineBaseAbs, p, pair)
                    } else {
                        val hadPint = pendingInt != null
                        failPendingInt()
                        emitSinglePointEnd(hr, eAbs, lineBaseAbs, dayOffset, p, pair, hadPint)
                    }
                    if (closedOk) {
                        val main = actuals.getOrNull(mainIndex)
                        if (main?.closed == true) {
                            processCompanions(
                                parts.companions, main.startMin, eAbs, lineBaseAbs, hr, curRow, tokIdx, isToday,
                                namedClose = true, reliableStart = !main.isCloseOnly
                            )
                        }
                        if (closesOpen) {
                            closeAttachedCompanions(mainIndex, eAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                        }
                    }
                    continue
                }

                // Open start `mmBody`
                val actualStartMatch = RE_ACTUAL_START.matchEntire(tok)
                if (actualStartMatch != null) {
                    val sm = actualStartMatch.groupValues[1].toInt()
                    val body = actualStartMatch.groupValues[2]
                    if (body.startsWith(".")) continue
                    val sAbs = lineBaseAbs + sm
                    val parts = resolveTokenSegments(body, curRow, tokIdx)
                    if (parts == null) {
                        if (
                            body.startsWith("{") && body.endsWith("}") &&
                            body.indexOf('{', 1) < 0 && body.indexOf('}') == body.length - 1 &&
                            canStartMain(sAbs) &&
                            (pendingOpenIdx < 0 || sAbs >= actuals[pendingOpenIdx].startMin)
                        ) {
                            resolvePendingInt(sAbs, dayOffset)
                            closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                            pendingPlaceholderStart = sAbs
                            pendingPlaceholderOpen = true
                        }
                        continue
                    }
                    val p = parts.main
                    if (p == null) {
                        processCompanions(parts.companions, sAbs, NONE, lineBaseAbs, hr, curRow, tokIdx, isToday)
                        continue
                    }
                    if (!canStartMain(sAbs)) continue
                    if ((p.isUp || p.isDown) && pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title, isToday)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    resolvePendingInt(sAbs, dayOffset)
                    closePendingOpenByNextStart(sAbs, hr, curRow, tokIdx, isToday, lineBaseAbs)
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, sAbs, NONE, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    val openPsAbs = when {
                        lPsAbs != NONE -> lPsAbs
                        psMin != NONE -> lineBaseAbs + psMin
                        else -> NONE
                    }
                    val openPeAbs = when {
                        lPeAbs != NONE -> lPeAbs
                        psMin != NONE && peMin != NONE -> lineBaseAbs + peMin
                        else -> NONE
                    }
                    val idx = addActual(
                        hr, hr, sAbs, NONE, resolvedTitle, p.marker, false, openPsAbs, openPeAbs,
                        false, pair.p1, pair.p2, false, psMin, peMin, lPsAbs, lPeAbs,
                        minuteParts = resolvedParts
                    )
                    if (idx >= 0) {
                        actuals[idx].mkIdx = mkIdx
                        pendingOpenIdx = idx
                        processCompanions(parts.companions, sAbs, NONE, lineBaseAbs, hr, curRow, tokIdx, isToday, attachedOpenIdx = idx)
                    }
                    continue
                }

                // Try real interpolated events before treating int or int{...} as a placeholder.
                if (tok.startsWith("int")) {
                    if (pendingPlaceholderStart != NONE) continue
                    val body = tok.substring(3)
                    val parts = if (body.isEmpty()) null else resolveTokenSegments(body, curRow, tokIdx)
                    if (parts == null) {
                        if (pendingOpenIdx < 0 && pendingInt == null && (body.isEmpty() || validPlaceholder(body))) {
                            pendingPlaceholderStart = hintStart(dayOffset, hr, lineBaseAbs)
                            pendingPlaceholderOpen = false
                        }
                        continue
                    }
                    val p = parts.main ?: continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title, isToday)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    if (pendingInt != null) {
                        releasePlanPair(pair.p1, pair.p2)
                        failPendingInt()
                        continue
                    }
                    if (pendingOpenIdx >= 0 || !hasLastEnd) {
                        releasePlanPair(pair.p1, pair.p2)
                        if (pendingOpenIdx >= 0 && !p.isUp && !p.isDown) voidPendingOpen()
                        continue
                    }
                    val startAnchor = lastEndMin
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, startAnchor, NONE, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    pendingInt = PendingInt(
                        hr = hr,
                        rowIdx = curRow,
                        tokIdx = tokIdx,
                        isToday = isToday,
                        startMin = startAnchor,
                        title = resolvedTitle,
                        minuteParts = resolvedParts,
                        marker = p.marker,
                        psMin = psMin,
                        peMin = peMin,
                        lPsAbs = lPsAbs,
                        lPeAbs = lPeAbs,
                        p1 = pair.p1,
                        p2 = pair.p2,
                        mkIdx = mkIdx,
                        companions = parts.companions
                    )
                    continue
                }

                // Omitted-start minute group `{A10m/B5m}` (inherits previous closed end time; opens pendingOpen)
                if (tok.startsWith("{")) {
                    if (pendingPlaceholderStart != NONE) continue
                    val parts = resolveTokenSegments(tok, curRow, tokIdx) ?: continue
                    val p = parts.main ?: continue
                    if (p.minuteParts == null) continue
                    if (!tok.contains('+') && !tok.contains('↑') && !tok.contains('↓') &&
                        (p.pStartMin != NONE || p.pEndMin != NONE)
                    ) continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title, isToday)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    if (pendingInt != null) {
                        releasePlanPair(pair.p1, pair.p2)
                        failPendingInt()
                        continue
                    }
                    if (pendingOpenIdx >= 0 || !hasLastEnd) {
                        releasePlanPair(pair.p1, pair.p2)
                        if (pendingOpenIdx >= 0 && !p.isUp && !p.isDown) voidPendingOpen()
                        continue
                    }
                    val sAbs = lastEndMin
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, sAbs, NONE, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    val openPsAbs = when {
                        lPsAbs != NONE -> lPsAbs
                        psMin != NONE -> lineBaseAbs + psMin
                        else -> NONE
                    }
                    val openPeAbs = when {
                        lPeAbs != NONE -> lPeAbs
                        psMin != NONE && peMin != NONE -> lineBaseAbs + peMin
                        else -> NONE
                    }
                    val crossDay = sAbs < dayOffset
                    val isPrev = dayOffset == 0 && crossDay && p.marker.isNotEmpty()
                    val idx = addActual(
                        hr, hr, sAbs, NONE, resolvedTitle, p.marker, false, openPsAbs, openPeAbs,
                        false, pair.p1, pair.p2, isPrev, psMin, peMin, lPsAbs, lPeAbs,
                        minuteParts = resolvedParts
                    )
                    if (idx >= 0) {
                        actuals[idx].mkIdx = mkIdx
                        pendingOpenIdx = idx
                        processCompanions(parts.companions, sAbs, NONE, lineBaseAbs, hr, curRow, tokIdx, isToday, attachedOpenIdx = idx)
                    }
                    continue
                }
            }
        }

        private data class MergedPlan(val psMin: Int, val peMin: Int, val lPsAbs: Int, val lPeAbs: Int)

        private fun mergePlanSources(p: InlinePlan, pair: PairOut, mkIdx: Int, lineBaseAbs: Int): MergedPlan {
            val lPsMin: Int
            val lPeMin: Int
            val lPsAbs: Int
            val lPeAbs: Int
            if (pair.hit) {
                lPsMin = pair.psMin; lPeMin = pair.peMin; lPsAbs = pair.psAbs; lPeAbs = pair.peAbs
            } else if (mkIdx in markedPlans.indices) {
                val mk = markedPlans[mkIdx]
                lPsMin = mk.psMin; lPeMin = mk.peMin; lPsAbs = mk.psAbs; lPeAbs = mk.peAbs
            } else {
                lPsMin = NONE; lPeMin = NONE; lPsAbs = NONE; lPeAbs = NONE
            }
            val psMin = if (p.pStartMin != NONE) p.pStartMin else lPsMin
            val peMin = if (p.pEndMin != NONE) p.pEndMin else lPeMin
            val outPsAbs = if (p.pStartMin != NONE) (if (p.isUp || p.isDown) lineBaseAbs + p.pStartMin else NONE) else lPsAbs
            val outPeAbs = if (p.pEndMin != NONE) (if (p.isUp || p.isDown) lineBaseAbs + p.pEndMin else NONE) else lPeAbs
            return MergedPlan(psMin, peMin, outPsAbs, outPeAbs)
        }

        private fun finalizePendingOpenNamed(endAbs: Int, endHr: Int, lineBaseAbs: Int, p: InlinePlan, pair: PairOut): Boolean {
            val ev = actuals[pendingOpenIdx]
            val dur = endAbs - ev.startMin
            if (dur < 0 || dur > 1440) {
                releasePlanPair(pair.p1, pair.p2)
                return false
            }
            val resolvedTitle = if (pair.hit) pair.title else p.title
            val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
            val hasOpenPs = ev.psMin != NONE || ev.lPsAbs != NONE
            val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, ev.startMin, endAbs, hasOpenPs) else -1
            val cf = mergePlanSources(p, pair, mkIdx, lineBaseAbs)

            if (resolvedTitle.isNotEmpty()) ev.title = resolvedTitle
            if (resolvedParts != null) ev.minuteParts = resolvedParts
            if (p.marker.isNotEmpty()) ev.marker = p.marker

            val openBase = floorDiv60(ev.startMin) * 60
            val finalPsAbs = when {
                cf.lPsAbs != NONE -> cf.lPsAbs
                p.pStartMin != NONE -> (if (ev.isBare) lineBaseAbs else openBase) + p.pStartMin
                ev.lPsAbs != NONE -> ev.lPsAbs
                ev.psMin != NONE -> openBase + ev.psMin
                else -> NONE
            }
            val mergedPeMin = if (cf.peMin != NONE) cf.peMin else ev.peMin
            val finalLPeAbs = when {
                cf.lPeAbs != NONE -> cf.lPeAbs
                ev.isBare && p.pStartMin != NONE && p.pEndMin != NONE -> lineBaseAbs + p.pEndMin
                p.pEndMin != NONE -> NONE
                else -> ev.lPeAbs
            }
            val sameHr = p.pEndMin == NONE && ev.psMin != NONE && ev.peMin != NONE && ev.lPeAbs == NONE
            val finalPeAbs = resolvePlanEndAbs(endAbs, mergedPeMin, finalLPeAbs, if (sameHr) openBase else NONE)

            ev.pStartAbs = finalPsAbs
            ev.pEndAbs = finalPeAbs
            ev.closed = true
            ev.endMin = endAbs
            ev.endHr = endHr
            if ((finalPsAbs != NONE && finalPsAbs < 0) || (finalPeAbs != NONE && finalPeAbs < 0)) {
                ev.isPrev = true
            }
            advanceMain(endAbs)
            pendingOpenIdx = -1
            return true
        }

        private fun emitSinglePointEnd(
            hr: Int,
            eAbs: Int,
            lineBaseAbs: Int,
            dayOffset: Int,
            p: InlinePlan,
            pair: PairOut,
            hadPint: Boolean
        ): Boolean {
            val blocked = hadPint || (pendingOpenIdx >= 0 && (!hasLastEnd || actuals[pendingOpenIdx].startMin >= lastEndMin))
            val hasReliable = hasLastEnd && !blocked
            val sAbs = if (hasReliable) lastEndMin else eAbs
            val dur = eAbs - sAbs
            if (dur < 0 || dur > 1440) {
                releasePlanPair(pair.p1, pair.p2)
                return false
            }
            if (pendingOpenIdx >= 0) voidPendingOpen()

            val resolvedTitle = if (pair.hit) pair.title else p.title
            val resolvedParts = if (pair.hit) pair.minuteParts else p.minuteParts
            val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, sAbs, eAbs, false) else -1
            val cf = mergePlanSources(p, pair, mkIdx, lineBaseAbs)

            val rawPsAbs = if (p.pStartMin != NONE) lineBaseAbs + p.pStartMin else cf.lPsAbs
            val crossDay = sAbs < dayOffset
            val canCalcPs = hasReliable && rawPsAbs != NONE && (!crossDay || cf.lPsAbs != NONE)
            val canClaimPs = pair.hit || p.pStartMin != NONE || canCalcPs
            val finalPsAbs = if (canClaimPs) rawPsAbs else NONE
            val finalPeAbs = resolvePlanEndAbs(eAbs, cf.peMin, cf.lPeAbs, if (p.pStartMin != NONE) lineBaseAbs else NONE)

            val startHr = if (sAbs < 0) 0 else sAbs / 60
            val isPrev = dayOffset == 0 && crossDay && p.marker.isNotEmpty()
            addActual(
                hr = startHr, endHr = hr, startMin = sAbs, endMin = eAbs,
                title = resolvedTitle, marker = p.marker, closed = true,
                pStartAbs = finalPsAbs, pEndAbs = finalPeAbs, isCloseOnly = !hasReliable,
                p1 = pair.p1, p2 = pair.p2, forcePrev = isPrev,
                psMin = cf.psMin, peMin = cf.peMin, lPsAbs = cf.lPsAbs, lPeAbs = cf.lPeAbs,
                minuteParts = resolvedParts
            )
            advanceMain(eAbs)
            return true
        }

        // ---------- Three-Pass Todo Matching ----------

        // Expand only after closure so a clipped-away tail cannot silence a reminder.
        fun expandMinuteGroups() {
            val expanded = mutableListOf<ActualEvent>()
            for (ev in actuals) {
                val parts = ev.minuteParts ?: minuteParts(ev.title)
                if (parts == null) {
                    expanded.add(ev)
                    continue
                }
                if (!ev.closed || ev.voided) continue
                var start = ev.startMin
                for ((index, part) in parts.withIndex()) {
                    if (start >= ev.endMin) break
                    val end = minOf(ev.endMin, start + part.minutes)
                    expanded.add(ev.copy(
                        title = part.title, minuteParts = null, startMin = start, endMin = end,
                        hr = maxOf(0, start) / 60, endHr = maxOf(0, end) / 60,
                        pStartAbs = if (index == 0) ev.pStartAbs else NONE,
                        pEndAbs = if (index == parts.lastIndex || end == ev.endMin) ev.pEndAbs else NONE,
                        isMinutePart = true
                    ))
                    start = end
                }
            }
            actuals.clear()
            // Minute items and regular occurrences compete in start-time clock order.
            actuals.addAll(
                expanded.sortedWith(
                    compareBy<ActualEvent> { if (it.closed) it.startMin else Int.MAX_VALUE }
                        .thenBy { if (it.isCompanion) 1 else 0 }
                        .thenBy { if (it.closed) it.endMin else Int.MAX_VALUE }
                )
            )
        }

        fun matchExact(
            title: String,
            marker: String?,
            mode: String,
            targetMin: Int,
            startMin: Int?,
            endMin: Int?
        ): Boolean {
            fun matchClosed(requireBoth: Boolean): ActualEvent? {
                return actuals.firstOrNull { ev ->
                    if (!ev.closed || ev.voided || ev.used || ev.isPrev) return@firstOrNull false
                    if (ev.title != title) return@firstOrNull false
                    if (marker != null) {
                        if (ev.marker != marker) return@firstOrNull false
                    } else if (ev.marker.isNotEmpty()) return@firstOrNull false

                    if (startMin != null && endMin != null) {
                        if (requireBoth) {
                            ev.pStartAbs == startMin && ev.pEndAbs == endMin
                        } else {
                            val startHit = ev.pStartAbs == startMin && (ev.pEndAbs == NONE || ev.pEndAbs == endMin)
                            val endHit = ev.pEndAbs == endMin && (ev.pStartAbs == NONE || ev.pStartAbs == startMin)
                            startHit || endHit
                        }
                    } else if (startMin != null) {
                        ev.pStartAbs == startMin
                    } else if (endMin != null) {
                        ev.pEndAbs == endMin
                    } else {
                        false
                    }
                }
            }

            val closedHit = (if (startMin != null && endMin != null) matchClosed(requireBoth = true) else null)
                ?: matchClosed(requireBoth = false)
            if (closedHit != null) {
                closedHit.used = true
                return true
            }

            if (mode == "start") {
                val openHit = actuals.firstOrNull { ev ->
                    if (ev.closed || ev.voided || ev.used || ev.isPrev) return@firstOrNull false
                    if (ev.title != title) return@firstOrNull false
                    if (marker != null) {
                        if (ev.marker != marker) return@firstOrNull false
                    } else if (ev.marker.isNotEmpty()) return@firstOrNull false
                    ev.pStartAbs == targetMin &&
                        (endMin == null || ev.pEndAbs == NONE || ev.pEndAbs == endMin)
                }
                if (openHit != null) {
                    openHit.used = true
                    return true
                }
            }
            return false
        }

        fun matchFallback(
            title: String,
            marker: String?,
            mode: String,
            targetMin: Int,
            startMin: Int?,
            endMin: Int?,
            allowCrossHour: Boolean
        ): Boolean {
            val targetHr = targetMin / 60
            val startHr = startMin?.let { it / 60 }
            val endHr = endMin?.let { it / 60 }
            fun hasConflictingExplicitPlan(ev: ActualEvent): Boolean {
                if (startMin != null && ev.pStartAbs != NONE && ev.pStartAbs != startMin) return true
                if (endMin != null && ev.pEndAbs != NONE && ev.pEndAbs != endMin) return true
                if (ev.isMinutePart) return false
                if (startMin == null && ev.pStartAbs != NONE && ev.pEndAbs == NONE) return true
                if (endMin == null && ev.pEndAbs != NONE && ev.pStartAbs == NONE) return true
                return false
            }
            fun matchesSameHour(ev: ActualEvent): Boolean {
                val startOk = startHr != null && (
                    if (ev.isCloseOnly && ev.pStartAbs == NONE) maxOf(0, ev.endMin) / 60 == startHr
                    else maxOf(0, ev.startMin) / 60 == startHr
                )
                val endOk = endHr != null && maxOf(0, ev.endMin) / 60 == endHr
                return startOk || endOk
            }
            fun pick(requireSameHr: Boolean): ActualEvent? {
                return actuals.firstOrNull { ev ->
                    if (ev.voided || ev.used || ev.isPrev) return@firstOrNull false
                    if (ev.title != title) return@firstOrNull false
                    if (hasConflictingExplicitPlan(ev)) return@firstOrNull false
                    if (ev.closed) {
                        if (ev.isCloseOnly && ev.pStartAbs == NONE && ev.pEndAbs == NONE) {
                            if (!matchesSameHour(ev)) return@firstOrNull false
                        }
                        if (marker != null) return@firstOrNull ev.marker == marker
                        if (ev.marker.isNotEmpty()) return@firstOrNull false
                        if (!requireSameHr) return@firstOrNull true
                        return@firstOrNull matchesSameHour(ev)
                    } else {
                        if (mode != "start") return@firstOrNull false
                        if (marker != null) return@firstOrNull ev.marker == marker
                        if (ev.marker.isNotEmpty()) return@firstOrNull false
                        val openHr = maxOf(0, ev.startMin) / 60
                        !requireSameHr || openHr == targetHr
                    }
                }
            }

            val hit = if (marker != null) {
                pick(requireSameHr = false)
            } else {
                pick(requireSameHr = true) ?: if (allowCrossHour) pick(requireSameHr = false) else null
            }
            if (hit != null) {
                hit.used = true
                return true
            }
            return false
        }
    }

    @Suppress("unused")
    fun normalizeTitle(title: String): String =
        Normalizer.normalize(title, Normalizer.Form.NFKC)
            .replace(Regex("""\s+"""), " ")
            .trim()
            .lowercase(Locale.ROOT)
}
