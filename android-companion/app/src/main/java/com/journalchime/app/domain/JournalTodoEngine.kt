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
        if (!todayParsed.found || todayParsed.candidates.isEmpty()) return emptyList()

        val state = TimelineRunState()
        if (!prevContent.isNullOrBlank()) {
            val prevParsed = extractSectionTasksAndRows(prevContent, todayDate.minusDays(1))
            if (prevParsed.found && prevParsed.hourRows.isNotEmpty()) {
                val carry = runDayForCarryOver(prevParsed.hourRows)
                state.seedCarryOver(carry)
            }
        }

        state.runDayTimeline(todayParsed.hourRows, isToday = true, dayOffset = 0)

        val openTitleCounts = todayParsed.openUnmarkedTitleCounts
        val checkedDone = BooleanArray(todayParsed.checkedSlots.size)
        val candDone = BooleanArray(todayParsed.candidates.size)

        // Pass 1: exact plan timestamp matches (checked [x] first, then open candidates)
        for (i in todayParsed.checkedSlots.indices) {
            val slot = todayParsed.checkedSlots[i]
            if (state.matchExact(slot.title, slot.marker, slot.mode, slot.targetMin)) {
                checkedDone[i] = true
            }
        }
        for (i in todayParsed.candidates.indices) {
            val c = todayParsed.candidates[i]
            if (state.matchExact(c.title, c.marker, c.mode, c.targetMin)) {
                candDone[i] = true
            }
        }

        // Pass 2: fallback reserve for checked [x] tasks
        for (i in todayParsed.checkedSlots.indices) {
            if (checkedDone[i]) continue
            val slot = todayParsed.checkedSlots[i]
            state.matchFallback(slot.title, slot.marker, slot.mode, slot.targetMin, allowCrossHour = false)
        }

        // Pass 3: fallback match remaining open reminder candidates
        for (i in todayParsed.candidates.indices) {
            if (candDone[i]) continue
            val c = todayParsed.candidates[i]
            val allowCross = c.marker == null && (openTitleCounts[c.title] ?: 0) == 1
            if (state.matchFallback(c.title, c.marker, c.mode, c.targetMin, allowCrossHour = allowCross)) {
                candDone[i] = true
            }
        }

        val active = mutableListOf<TodoReminderItem>()
        val dupCounts = mutableMapOf<String, Int>()
        for (i in todayParsed.candidates.indices) {
            if (candDone[i]) continue
            val c = todayParsed.candidates[i]
            val triggerMin = (c.targetMin - c.leadMinutes).coerceAtLeast(0)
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
                    leadMinutes = c.leadMinutes,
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
        val leadMinutes: Int
    )

    private data class CheckedSlot(
        val title: String,
        val marker: String?,
        val mode: String,
        val targetMin: Int
    )

    private data class SectionExtraction(
        val found: Boolean,
        val hourRows: List<HourRow>,
        val candidates: List<ReminderCandidate>,
        val checkedSlots: List<CheckedSlot>,
        val openUnmarkedTitleCounts: Map<String, Int>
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
        val openCounts = mutableMapOf<String, Int>()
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
                if (statusCh == "-") continue
                val isChecked = statusCh != " "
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
                if (inactive || skipDate) continue

                val afterTag = bodyRaw.substring(prefixLen).trimEnd()
                val (cleanBody, leadMinutes) = stripTrailingReminder(afterTag)
                val (title, segs) = splitTaskPlan(cleanBody)
                if (title.isBlank() || segs.isEmpty()) continue

                for (seg in segs) {
                    val hasStart = seg.start != null
                    val hasEnd = seg.end != null
                    if (!hasStart && !hasEnd) continue
                    val mode = if (hasStart) "start" else "end"
                    val targetMin = if (hasStart) seg.start!! else seg.end!!
                    if (isChecked) {
                        checkedSlots.add(CheckedSlot(title, seg.marker, mode, targetMin))
                    } else {
                        if (seg.marker == null) {
                            openCounts[title] = (openCounts[title] ?: 0) + 1
                        }
                        if (leadMinutes != null) {
                            candidates.add(ReminderCandidate(title, seg.marker, mode, targetMin, leadMinutes))
                        }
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

        return SectionExtraction(true, hourRows, candidates, checkedSlots, openCounts)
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

    private fun stripTrailingLinkMarker(text: String): Pair<String, String?> {
        val m = RE_TRAILING_MARKER.find(text) ?: return text to null
        val clean = text.substring(0, m.range.first)
        if (clean.isBlank() || clean.last().isDigit() || hasUnmatchedOpenParen(clean)) {
            return text to null
        }
        return clean to "${m.groupValues[1]})"
    }

    private fun splitTaskPlan(text: String): Pair<String, List<PlanSeg>> {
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
                        if (allValid) return baseTitle.trim() to segs
                    }
                }
                return baseTitle.trim() to emptyList()
            }
        }

        fun trySingle(regex: Regex, extract: (MatchResult) -> Pair<Int?, Int?>?): Pair<String, List<PlanSeg>>? {
            val match = regex.find(input) ?: return null
            val before = input.substring(0, match.range.first).trimEnd()
            if (before.isEmpty()) return null
            val (stripped, mk) = stripTrailingLinkMarker(before)
            val candidateTitle = if (mk != null) stripped.trimEnd() else before
            if (candidateTitle.isEmpty()) return null
            if (mk == null && Regex("""[\dVv.:：/\\-]$""").containsMatchIn(candidateTitle)) return null
            val times = extract(match) ?: return input to emptyList()
            return candidateTitle.trim() to listOf(PlanSeg(mk, times.first, times.second))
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

        return input.trim() to emptyList()
    }

    // ---------- Timeline Parsing & Pairing State Machine ----------

    private data class InlinePlan(
        val title: String = "",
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
        val p1: Int = -1,
        val p2: Int = -1,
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
        var p1: Int,
        var p2: Int,
        var mkIdx: Int = -1,
        var psMin: Int = NONE,
        var peMin: Int = NONE,
        var lPsAbs: Int = NONE,
        var lPeAbs: Int = NONE,
        var isPrev: Boolean = false,
        var isBare: Boolean = false,
        var used: Boolean = false,
        var voided: Boolean = false
    )

    private data class PendingInt(
        val hr: Int,
        val startMin: Int,
        val title: String,
        val marker: String,
        val psMin: Int,
        val peMin: Int,
        val lPsAbs: Int,
        val lPeAbs: Int,
        var p1: Int,
        var p2: Int,
        var mkIdx: Int
    )

    private data class CarryOver(
        val hasLastEnd: Boolean,
        val lastEndMin: Int,
        val pendingOpen: ActualEvent?,
        val pendingOpenMk: MarkedPlanSlot?,
        val unusedMarked: List<MarkedPlanSlot>
    )

    private fun floorDiv60(v: Int): Int = Math.floorDiv(v, 60)

    private fun isProtectedPrefix(prefix: String): Boolean {
        if (prefix.isEmpty()) return true
        val last = prefix.last()
        return last.isDigit() || last in ":：./-vV"
    }

    private fun parseInlinePlanSuffix(rawBody: String): InlinePlan {
        // Companion events (`main+comp1+comp2`) only keep the main segment for primary timeline matching.
        val primaryRaw = if (rawBody.contains('+')) rawBody.substringBefore('+') else rawBody
        if (primaryRaw.isEmpty()) return InlinePlan(invalid = true)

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

        val trimmed = text.trim()
        val arrows = primaryRaw.filter { it == '↑' || it == '↓' }
        if (arrows.isEmpty()) {
            return if (trimmed.isEmpty()) InlinePlan(invalid = true)
            else InlinePlan(title = trimmed, marker = marker, pStartMin = psMin, pEndMin = peMin)
        }
        if (arrows.length > 1) return InlinePlan(invalid = true)
        val arrow = arrows[0]
        if (marker.isNotEmpty() ||
            !trimmed.endsWith(arrow) ||
            trimmed.contains('#') ||
            Regex("""^[1-9]\d?[)）][↑↓]$""").matches(trimmed) ||
            stripTrailingLinkMarker(trimmed.dropLast(1)).second != null
        ) {
            return InlinePlan(invalid = true)
        }
        return InlinePlan(
            title = trimmed.dropLast(1),
            marker = "",
            pStartMin = psMin,
            pEndMin = peMin,
            isUp = arrow == '↑',
            isDown = arrow == '↓'
        )
    }

    private fun runDayForCarryOver(rows: List<HourRow>): CarryOver {
        val st = TimelineRunState()
        st.runDayTimeline(rows, isToday = false, dayOffset = -1440)
        val po = if (st.pendingOpenIdx >= 0 && !st.actuals[st.pendingOpenIdx].voided && !st.actuals[st.pendingOpenIdx].closed) {
            st.actuals[st.pendingOpenIdx]
        } else null
        val poMk = po?.takeIf { it.mkIdx >= 0 }?.let { st.markedPlans[it.mkIdx] }
        val unusedMk = st.markedPlans.filter { !it.used }.map { it.copy(fromPrev = true) }
        return CarryOver(
            hasLastEnd = st.hasLastEnd,
            lastEndMin = st.lastEndMin,
            pendingOpen = po,
            pendingOpenMk = poMk,
            unusedMarked = unusedMk
        )
    }

    private class TimelineRunState {
        val plans = mutableListOf<PlanSlot>()
        val markedPlans = mutableListOf<MarkedPlanSlot>()
        val actuals = mutableListOf<ActualEvent>()
        var hasLastEnd = false
        var lastEndMin = NONE
        var pendingOpenIdx = -1
        var pendingInt: PendingInt? = null

        fun seedCarryOver(carry: CarryOver) {
            hasLastEnd = carry.hasLastEnd
            lastEndMin = carry.lastEndMin
            val po = carry.pendingOpen
            if (po != null) {
                val copy = po.copy(
                    hr = -1,
                    endHr = -1,
                    endMin = NONE,
                    closed = false,
                    pEndAbs = NONE,
                    isCloseOnly = false,
                    p1 = -1,
                    p2 = -1,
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
            for (mk in carry.unusedMarked) {
                markedPlans.add(mk.copy(used = false, fromPrev = true))
            }
        }

        fun runDayTimeline(rows: List<HourRow>, isToday: Boolean, dayOffset: Int) {
            val curDayMkSlot = mutableMapOf<String, Int>()
            // Pass 1: collect plans
            rows.forEachIndexed { rowIdx, row ->
                val rowBase = dayOffset + row.hour * 60
                val toks = row.rest.trim().split(Regex("""[ \t]+""")).filter { it.isNotEmpty() }
                toks.forEachIndexed { tokIdx, tok ->
                    if (tok.startsWith("int") || tok[0].isDigit() || tok[0] == '.' ||
                        tok.contains('↑') || tok.contains('↓') || tok.contains('+')
                    ) return@forEachIndexed
                    val p = parseInlinePlanSuffix(tok)
                    if (!p.invalid && !p.isUp && !p.isDown && p.title.isNotEmpty() &&
                        (p.pStartMin != NONE || p.pEndMin != NONE)
                    ) {
                        if (p.marker.isEmpty()) {
                            plans.add(
                                PlanSlot(
                                    hr = row.hour,
                                    title = p.title,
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
            rows.forEachIndexed { rowIdx, row ->
                processRow(rows, rowIdx, isToday, dayOffset)
            }
            failPendingInt()
        }

        private fun releasePlanPair(p1: Int, p2: Int) {
            if (p1 in plans.indices) plans[p1].used = false
            if (p2 in plans.indices) plans[p2].used = false
        }

        private fun resolvePlanEndAbs(endAbs: Int, peMin: Int, lPeAbs: Int, sameHrBase: Int): Int {
            if (lPeAbs != NONE) return lPeAbs
            if (peMin == NONE) return NONE
            if (sameHrBase != NONE) return sameHrBase + peMin
            val endBase = floorDiv60(endAbs) * 60
            return endBase + peMin
        }

        private fun resolveDownRef(hr: Int, curRow: Int, curTok: Int, explicitTitle: String): PairOut {
            var hit = -1
            for (i in plans.indices) {
                val pl = plans[i]
                if (pl.used) continue
                if (explicitTitle.isNotEmpty() && pl.title != explicitTitle) continue
                val after = pl.hr > hr || (pl.hr == hr && (pl.row > curRow || (pl.row == curRow && pl.tok > curTok)))
                if (after) {
                    hit = i
                    break
                }
            }
            if (hit < 0) return PairOut()
            val primary = plans[hit]
            primary.used = true
            var laterIdx = -1
            if (primary.psAbs != NONE && primary.peAbs == NONE) {
                for (j in (hit + 1) until plans.size) {
                    val pl = plans[j]
                    if (!pl.used && pl.title == primary.title && pl.psAbs == NONE && pl.peAbs != NONE) {
                        pl.used = true
                        laterIdx = j
                        break
                    }
                }
            }
            return PairOut(
                hit = true,
                title = primary.title,
                p1 = hit,
                p2 = laterIdx,
                psMin = primary.psMin,
                peMin = if (laterIdx >= 0) plans[laterIdx].peMin else primary.peMin,
                psAbs = primary.psAbs,
                peAbs = if (laterIdx >= 0) plans[laterIdx].peAbs else primary.peAbs
            )
        }

        private fun resolveUpRef(hr: Int, explicitTitle: String): PairOut {
            var hit = -1
            for (i in plans.indices.reversed()) {
                val pl = plans[i]
                if (pl.used) continue
                if (explicitTitle.isNotEmpty() && pl.title != explicitTitle) continue
                if (pl.hr <= hr) {
                    hit = i
                    break
                }
            }
            if (hit < 0) return PairOut()
            val primary = plans[hit]
            primary.used = true
            var laterIdx = -1
            if (primary.psAbs != NONE && primary.peAbs == NONE) {
                for (j in (hit + 1) until plans.size) {
                    val pl = plans[j]
                    if (!pl.used && pl.title == primary.title && pl.psAbs == NONE && pl.peAbs != NONE) {
                        pl.used = true
                        laterIdx = j
                        break
                    }
                }
            }
            return PairOut(
                hit = true,
                title = primary.title,
                p1 = hit,
                p2 = laterIdx,
                psMin = primary.psMin,
                peMin = if (laterIdx >= 0) plans[laterIdx].peMin else primary.peMin,
                psAbs = primary.psAbs,
                peAbs = if (laterIdx >= 0) plans[laterIdx].peAbs else primary.peAbs
            )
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
                psMin = pi.psMin, peMin = pi.peMin, lPsAbs = pi.lPsAbs, lPeAbs = pi.lPeAbs
            )
            hasLastEnd = true
            lastEndMin = nextStartAbs
            pendingInt = null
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
            ev.p1 = -1
            ev.p2 = -1
            pendingOpenIdx = -1
        }

        private fun finalizePendingOpenBare(endAbs: Int, endHr: Int): Boolean {
            if (pendingOpenIdx < 0) return false
            val ev = actuals[pendingOpenIdx]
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
            hasLastEnd = true
            lastEndMin = endAbs
            pendingOpenIdx = -1
            return true
        }

        private fun closePendingOpenByNextStart(nextStartAbs: Int, nextHr: Int) {
            if (pendingOpenIdx < 0) return
            if (!finalizePendingOpenBare(nextStartAbs, nextHr)) voidPendingOpen()
        }

        private fun addActual(
            hr: Int, endHr: Int, startMin: Int, endMin: Int,
            title: String, marker: String, closed: Boolean,
            pStartAbs: Int, pEndAbs: Int, isCloseOnly: Boolean,
            p1: Int, p2: Int, forcePrev: Boolean,
            psMin: Int, peMin: Int, lPsAbs: Int, lPeAbs: Int,
            isBare: Boolean = false
        ): Int {
            if (!forcePrev && !isBare && (title.isEmpty() || title == "↑" || title == "↓")) return -1
            val prevFlag = forcePrev || (pStartAbs != NONE && pStartAbs < 0) || (pEndAbs != NONE && pEndAbs < 0)
            actuals.add(
                ActualEvent(
                    hr = hr, endHr = endHr, startMin = startMin, endMin = endMin,
                    title = title, marker = marker, closed = closed,
                    pStartAbs = pStartAbs, pEndAbs = pEndAbs, isCloseOnly = isCloseOnly,
                    p1 = p1, p2 = p2, psMin = psMin, peMin = peMin,
                    lPsAbs = lPsAbs, lPeAbs = lPeAbs, isPrev = prevFlag, isBare = isBare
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
                    if (!(tk[0].isDigit() || tk[0] == '.' || tk.startsWith("int") || tk.contains('↑') || tk.contains('↓'))) {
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
                        val tp = parseInlinePlanSuffix(match.groupValues[2])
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

        private fun processRow(rows: List<HourRow>, curRow: Int, isToday: Boolean, dayOffset: Int) {
            val row = rows[curRow]
            val hr = row.hour
            val lineBaseAbs = dayOffset + hr * 60
            val toks = row.rest.trim().split(Regex("""[ \t]+""")).filter { it.isNotEmpty() }

            for (tokIdx in toks.indices) {
                val tok = toks[tokIdx]
                if (tok == "int" || RE_COMPANION_CLOSE.matches(tok)) continue

                // Bare range `mm.mm`
                val bareRangeMatch = RE_BARE_RANGE.matchEntire(tok)
                if (bareRangeMatch != null) {
                    val sm = bareRangeMatch.groupValues[1].toInt()
                    val em = bareRangeMatch.groupValues[2].toInt()
                    val sAbs = lineBaseAbs + sm
                    val eAbs = lineBaseAbs + em
                    if (em < sm || (hasLastEnd && (eAbs < lastEndMin || sAbs < lastEndMin))) continue
                    if (pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    val pair = resolveDownRef(hr, curRow, tokIdx, "")
                    if (pair.hit) {
                        resolvePendingInt(sAbs, dayOffset)
                        closePendingOpenByNextStart(sAbs, hr)
                        addActual(
                            hr, hr, sAbs, eAbs, pair.title, "", true, pair.psAbs, pair.peAbs,
                            false, pair.p1, pair.p2, false, pair.psMin, pair.peMin, pair.psAbs, pair.peAbs
                        )
                        hasLastEnd = true
                        lastEndMin = eAbs
                    }
                    continue
                }

                // Bare start `mm` (direct immediate named `.mmTitle` first, else downward plan)
                val bareStartMatch = RE_BARE_START.matchEntire(tok)
                if (bareStartMatch != null) {
                    val sm = bareStartMatch.groupValues[1].toInt()
                    val sAbs = lineBaseAbs + sm
                    if (hasLastEnd && sAbs < lastEndMin) continue
                    if (pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    if (hasImmediateNamedClose(rows, curRow, tokIdx, dayOffset, sAbs)) {
                        resolvePendingInt(sAbs, dayOffset)
                        closePendingOpenByNextStart(sAbs, hr)
                        val idx = addActual(
                            hr, hr, sAbs, NONE, "", "", false, NONE, NONE,
                            false, -1, -1, false, NONE, NONE, NONE, NONE, isBare = true
                        )
                        if (idx >= 0) pendingOpenIdx = idx
                    } else {
                        val pair = resolveDownRef(hr, curRow, tokIdx, "")
                        if (pair.hit) {
                            resolvePendingInt(sAbs, dayOffset)
                            closePendingOpenByNextStart(sAbs, hr)
                            val idx = addActual(
                                hr, hr, sAbs, NONE, pair.title, "", false, pair.psAbs, NONE,
                                false, pair.p1, pair.p2, false, pair.psMin, pair.peMin, pair.psAbs, pair.peAbs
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
                        finalizePendingOpenBare(eAbs, hr)
                    } else if (!hasLastEnd || eAbs >= lastEndMin) {
                        val hadPint = pendingInt != null
                        pendingInt?.let { pi ->
                            releasePlanPair(pi.p1, pi.p2)
                            pi.p1 = -1; pi.p2 = -1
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
                    if (body.startsWith("+")) continue
                    val sAbs = lineBaseAbs + sm
                    val eAbs = lineBaseAbs + em
                    val p = parseInlinePlanSuffix(body)
                    if (p.invalid) continue
                    if (em < sm || (hasLastEnd && (eAbs < lastEndMin || sAbs < lastEndMin))) continue
                    if ((p.isUp || p.isDown) && pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    resolvePendingInt(sAbs, dayOffset)
                    closePendingOpenByNextStart(sAbs, hr)
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, sAbs, eAbs, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    val psAbs = if (p.pStartMin != NONE) lineBaseAbs + p.pStartMin else lPsAbs
                    val peAbs = resolvePlanEndAbs(eAbs, peMin, lPeAbs, if (p.pStartMin != NONE) lineBaseAbs else NONE)
                    addActual(
                        hr, hr, sAbs, eAbs, resolvedTitle, p.marker, true, psAbs, peAbs,
                        false, pair.p1, pair.p2, false, psMin, peMin, lPsAbs, lPeAbs
                    )
                    hasLastEnd = true
                    lastEndMin = eAbs
                    continue
                }

                // Named close `.mmBody` or `mm.Body`
                val namedClose = RE_ACTUAL_END_STD.matchEntire(tok) ?: RE_ACTUAL_END_LEGACY.matchEntire(tok)
                if (namedClose != null) {
                    val em = namedClose.groupValues[1].toInt()
                    val body = namedClose.groupValues[2]
                    if (body.startsWith("+")) continue
                    val eAbs = lineBaseAbs + em
                    val p = parseInlinePlanSuffix(body)
                    if (p.invalid) continue
                    if (hasLastEnd && eAbs < lastEndMin) continue
                    if (pendingOpenIdx >= 0 && eAbs < actuals[pendingOpenIdx].startMin) continue
                    var pair = when {
                        p.isUp -> resolveUpRef(hr, p.title)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (pendingInt != null && (p.isUp || p.isDown)) {
                        val pi = pendingInt!!
                        val sp1 = pi.p1; val sp2 = pi.p2
                        releasePlanPair(pair.p1, pair.p2)
                        releasePlanPair(sp1, sp2)
                        pair = if (p.isUp) resolveUpRef(hr, p.title) else resolveDownRef(hr, curRow, tokIdx, p.title)
                        if (p.title.isNotEmpty() || pair.hit) {
                            pi.p1 = -1; pi.p2 = -1
                        } else {
                            if (sp1 in plans.indices) plans[sp1].used = true
                            if (sp2 in plans.indices) plans[sp2].used = true
                        }
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val closesOpen = if (pendingOpenIdx >= 0) {
                        val openEv = actuals[pendingOpenIdx]
                        val mkCompat = openEv.marker.isEmpty() || p.marker.isEmpty() || openEv.marker == p.marker
                        openEv.isBare ||
                            (openEv.title in SLEEP_TITLES && resolvedTitle in SLEEP_TITLES) ||
                            (mkCompat && openEv.title == resolvedTitle)
                    } else false

                    if (closesOpen) {
                        finalizePendingOpenNamed(eAbs, hr, lineBaseAbs, p, pair)
                    } else {
                        val hadPint = pendingInt != null
                        failPendingInt()
                        emitSinglePointEnd(hr, eAbs, lineBaseAbs, dayOffset, p, pair, hadPint)
                    }
                    continue
                }

                // Open start `mmBody`
                val actualStartMatch = RE_ACTUAL_START.matchEntire(tok)
                if (actualStartMatch != null) {
                    val sm = actualStartMatch.groupValues[1].toInt()
                    val body = actualStartMatch.groupValues[2]
                    if (body.startsWith(".") || body.startsWith("+")) continue
                    val sAbs = lineBaseAbs + sm
                    val p = parseInlinePlanSuffix(body)
                    if (p.invalid) continue
                    if (hasLastEnd && sAbs < lastEndMin) continue
                    if ((p.isUp || p.isDown) && pendingOpenIdx >= 0 && sAbs < actuals[pendingOpenIdx].startMin) continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    resolvePendingInt(sAbs, dayOffset)
                    closePendingOpenByNextStart(sAbs, hr)
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, sAbs, NONE, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    val openPsAbs = when {
                        lPsAbs != NONE -> lPsAbs
                        psMin != NONE -> lineBaseAbs + psMin
                        else -> NONE
                    }
                    val idx = addActual(
                        hr, hr, sAbs, NONE, resolvedTitle, p.marker, false, openPsAbs, NONE,
                        false, pair.p1, pair.p2, false, psMin, peMin, lPsAbs, lPeAbs
                    )
                    if (idx >= 0) {
                        actuals[idx].mkIdx = mkIdx
                        pendingOpenIdx = idx
                    }
                    continue
                }

                // Interpolated `intBody`
                val intEventMatch = RE_INT_EVENT.matchEntire(tok)
                if (intEventMatch != null) {
                    val body = intEventMatch.groupValues[1]
                    if (body.startsWith("+")) continue
                    val p = parseInlinePlanSuffix(body)
                    if (p.invalid) continue
                    val pair = when {
                        p.isUp -> resolveUpRef(hr, p.title)
                        p.isDown -> resolveDownRef(hr, curRow, tokIdx, p.title)
                        else -> PairOut()
                    }
                    if (!pair.hit && p.title.isEmpty()) continue
                    if (pendingInt != null) {
                        releasePlanPair(pair.p1, pair.p2)
                        failPendingInt()
                        continue
                    }
                    val startAnchor = when {
                        pendingOpenIdx >= 0 -> {
                            val ev = actuals[pendingOpenIdx]
                            voidPendingOpen()
                            ev.startMin
                        }
                        hasLastEnd -> lastEndMin
                        else -> {
                            releasePlanPair(pair.p1, pair.p2)
                            continue
                        }
                    }
                    val resolvedTitle = if (pair.hit) pair.title else p.title
                    val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, startAnchor, NONE, false) else -1
                    val (psMin, peMin, lPsAbs, lPeAbs) = mergePlanSources(p, pair, mkIdx, lineBaseAbs)
                    pendingInt = PendingInt(
                        hr = hr,
                        startMin = startAnchor,
                        title = resolvedTitle,
                        marker = p.marker,
                        psMin = psMin,
                        peMin = peMin,
                        lPsAbs = lPsAbs,
                        lPeAbs = lPeAbs,
                        p1 = pair.p1,
                        p2 = pair.p2,
                        mkIdx = mkIdx
                    )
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
            val outPsAbs = if (p.pStartMin != NONE) lineBaseAbs + p.pStartMin else lPsAbs
            val outPeAbs = if (p.pEndMin != NONE) NONE else lPeAbs
            return MergedPlan(psMin, peMin, outPsAbs, outPeAbs)
        }

        private fun finalizePendingOpenNamed(endAbs: Int, endHr: Int, lineBaseAbs: Int, p: InlinePlan, pair: PairOut) {
            val ev = actuals[pendingOpenIdx]
            val dur = endAbs - ev.startMin
            if (dur < 0 || dur > 1440) {
                releasePlanPair(pair.p1, pair.p2)
                return
            }
            val resolvedTitle = if (pair.hit) pair.title else p.title
            val hasOpenPs = ev.psMin != NONE || ev.lPsAbs != NONE
            val mkIdx = if (!pair.hit) claimMarkedPlan(resolvedTitle, p.marker, ev.startMin, endAbs, hasOpenPs) else -1
            val cf = mergePlanSources(p, pair, mkIdx, lineBaseAbs)

            if (resolvedTitle.isNotEmpty()) ev.title = resolvedTitle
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
            hasLastEnd = true
            lastEndMin = endAbs
            pendingOpenIdx = -1
        }

        private fun emitSinglePointEnd(
            hr: Int,
            eAbs: Int,
            lineBaseAbs: Int,
            dayOffset: Int,
            p: InlinePlan,
            pair: PairOut,
            hadPint: Boolean
        ) {
            val blocked = hadPint || (pendingOpenIdx >= 0 && (!hasLastEnd || actuals[pendingOpenIdx].startMin >= lastEndMin))
            val hasReliable = hasLastEnd && !blocked
            val sAbs = if (hasReliable) lastEndMin else eAbs
            val dur = eAbs - sAbs
            if (dur < 0 || dur > 1440) {
                releasePlanPair(pair.p1, pair.p2)
                return
            }
            if (pendingOpenIdx >= 0) voidPendingOpen()

            val resolvedTitle = if (pair.hit) pair.title else p.title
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
                psMin = cf.psMin, peMin = cf.peMin, lPsAbs = cf.lPsAbs, lPeAbs = cf.lPeAbs
            )
            hasLastEnd = true
            lastEndMin = eAbs
        }

        // ---------- Three-Pass Todo Matching ----------

        fun matchExact(title: String, marker: String?, mode: String, targetMin: Int): Boolean {
            for (ev in actuals) {
                if (ev.voided || ev.used || ev.isPrev) continue
                if (ev.title != title) continue
                if (marker != null) {
                    if (ev.marker != marker) continue
                } else if (ev.marker.isNotEmpty()) continue

                if (ev.closed) {
                    val matched = if (mode == "start") ev.pStartAbs == targetMin else ev.pEndAbs == targetMin
                    if (matched) {
                        ev.used = true
                        return true
                    }
                } else if (mode == "start" && ev.pStartAbs == targetMin) {
                    ev.used = true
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
            allowCrossHour: Boolean
        ): Boolean {
            val targetHr = targetMin / 60
            fun pick(requireSameHr: Boolean): ActualEvent? {
                return actuals.firstOrNull { ev ->
                    if (ev.voided || ev.used || ev.isPrev) return@firstOrNull false
                    if (ev.title != title) return@firstOrNull false
                    if (mode == "start" && ev.pStartAbs != NONE && ev.pStartAbs != targetMin) return@firstOrNull false
                    if (mode == "end" && ev.pEndAbs != NONE && ev.pEndAbs != targetMin) return@firstOrNull false
                    if (ev.closed) {
                        if (ev.isCloseOnly && ev.pStartAbs == NONE && ev.pEndAbs == NONE) {
                            if (floorDiv60(ev.endMin) != targetHr) return@firstOrNull false
                        }
                        if (marker != null) return@firstOrNull ev.marker == marker
                        if (ev.marker.isNotEmpty()) return@firstOrNull false
                        if (!requireSameHr) return@firstOrNull true
                        return@firstOrNull if (mode == "start") {
                            floorDiv60(ev.startMin) == targetHr
                        } else {
                            floorDiv60(ev.endMin) == targetHr
                        }
                    } else {
                        if (mode != "start") return@firstOrNull false
                        if (marker != null) return@firstOrNull ev.marker == marker
                        if (ev.marker.isNotEmpty()) return@firstOrNull false
                        val openHr = floorDiv60(ev.startMin)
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
