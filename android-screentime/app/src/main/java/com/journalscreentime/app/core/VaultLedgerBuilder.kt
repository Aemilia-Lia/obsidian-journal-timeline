package com.journalscreentime.app.core

import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter

object VaultLedgerBuilder {
    /** 无可用流水时返回 null，调用方不得创建或截断已有底账。 */
    fun build(
        day: DayTimeline,
        updatedAt: OffsetDateTime,
        homePackages: Set<String> = emptySet(),
        config: SharedVaultConfig = SharedVaultConfig(),
        nameOf: (String) -> String = { it }
    ): String? {
        val slices = mutableListOf<AppSlice>()
        for (session in day.sessions) for (slice in session.appSlices) {
            val pkg = slice.packageName
            if (pkg.isBlank() || UsageTimelineEngine.isSystemUi(pkg, homePackages)) continue
            val start = maxOf(day.dayStartMs, session.startMs, slice.startMs)
            val end = minOf(day.dayEndMs, session.endMs, slice.endMs)
            if (end - start < 3_000) continue
            // 归档按时间有序。先用毫秒判断，不能因取整吞掉不到一秒的息屏空档。
            val last = slices.lastOrNull()
            if (last != null && last.packageName == pkg && last.endMs == start) {
                slices[slices.lastIndex] = last.copy(endMs = end)
            } else {
                slices.add(AppSlice(pkg, start, end))
            }
        }
        if (slices.isEmpty()) return null

        fun second(at: Long) = if (at == day.dayEndMs) 86_400
            else ((at - day.dayStartMs) / 1000).coerceIn(0, 86_400).toInt()
        val totals = mutableMapOf<String, Int>()
        val labels = mutableMapOf<String, String>()
        val rows = buildList {
            for (slice in slices) {
                val id = slice.packageName
                val start = second(slice.startMs)
                val end = second(slice.endMs)
                if (start >= end) continue
                val duration = end - start
                totals[id] = (totals[id] ?: 0) + duration
                val label = labels.getOrPut(id) {
                    buildString {
                        append(""""id":${quote(id)},"name":${quote(nameOf(id).ifBlank { id })}""")
                        config.rules[id]?.takeIf { SharedVaultJson.isBindable(it.itemName) }?.let { rule ->
                            append(""","boundItem":${quote(rule.itemName)}""")
                            config.category(rule.itemName)?.let { append(""","category":${quote(it.name)}""") }
                        }
                    }
                }
                add("""{"start":"${clock(start)}","end":"${clock(end)}","startSecOfDay":$start,"endSecOfDay":$end,"durationSec":$duration,$label}""")
            }
        }
        if (rows.isEmpty()) return null
        val apps = totals.entries.sortedByDescending { it.value }.joinToString(",\n                ") { (id, duration) ->
            """{${labels.getValue(id)},"durationSec":$duration}"""
        }
        // 顶层沿用仪表盘的总亮屏时长与次数，包括仅看锁屏的时间。排行和流水仅含去噪后的应用。
        return """
            {
              "schemaVersion": 1,
              "device": "mobile",
              "date": ${quote(day.dateKey)},
              "updatedAt": "${updatedAt.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)}",
              "totalActiveSec": ${day.totalDurationMs / 1000},
              "sessionCount": ${day.sessions.size},
              "apps": [
                $apps
              ],
              "timeline": [
                ${rows.joinToString(",\n                ")}
              ]
            }
        """.trimIndent() + "\n"
    }

    private fun clock(sec: Int) = (sec / 3600).toString().padStart(2, '0') + ":" +
        (sec / 60 % 60).toString().padStart(2, '0')

    // 纯 JVM 与 Android 共用，包名、应用显示名可能包含引号、反斜线或控制字符。
    private fun quote(value: String) = buildString {
        append('"')
        for (c in value) when (c) {
            '"', '\\' -> append('\\').append(c)
            in '\u0000'..'\u001f' -> append("\\u").append(c.code.toString(16).padStart(4, '0'))
            else -> append(c)
        }
        append('"')
    }
}
