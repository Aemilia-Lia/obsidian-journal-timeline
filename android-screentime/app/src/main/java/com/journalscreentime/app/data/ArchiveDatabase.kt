package com.journalscreentime.app.data

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import androidx.core.database.sqlite.transaction
import com.journalscreentime.app.core.AppSlice
import com.journalscreentime.app.core.DayTimeline
import com.journalscreentime.app.core.ScreenSession

class ArchiveDatabase(context: Context) : SQLiteOpenHelper(context, "screen_time.db", null, 1) {
    internal data class PreviousArchiveMeta(
        val syncedMs: Long,
        val finalized: Boolean,
        val totalDurationMs: Long,
        val earliestSessionStartMs: Long?
    )

    internal enum class SaveDecision { WRITE, SKIP, FINALIZE_EXISTING_ONLY }

    companion object {
        internal const val FINALIZE_GRACE_MS = 30 * 60_000L
        internal const val SHRINK_TOLERANCE_MS = 5_000L

        internal fun shouldFinalize(dayEndMs: Long, syncedMs: Long): Boolean =
            syncedMs >= dayEndMs + FINALIZE_GRACE_MS

        internal fun decideSave(
            day: DayTimeline,
            syncedMs: Long,
            hasDayEvents: Boolean,
            previous: PreviousArchiveMeta?,
            replayBase: DayTimeline? = null
        ): SaveDecision {
            // 系统可能只剩回看窗口的事件，甚至完全没有事件。禁止用空结果替换归档。
            if (day.sessions.isEmpty() && !hasDayEvents) return SaveDecision.SKIP
            if (previous == null) return SaveDecision.WRITE
            if (day.sessions.isEmpty() || previous.syncedMs > syncedMs || previous.finalized) {
                return SaveDecision.SKIP
            }
            if (!hasDayEvents) {
                return if (replayBase != null && extendsReplay(replayBase, day, previous.syncedMs, syncedMs)) {
                    SaveDecision.WRITE
                } else SaveDecision.SKIP
            }
            // 当日也可能被环形缓冲淘汰早间事件。宽限期只影响是否封存，不影响缩水保护。
            if (previous.earliestSessionStartMs != null) {
                val newEarliestStart = day.sessions.minOfOrNull { it.startMs }
                val lostEarlyData = newEarliestStart != null && newEarliestStart > previous.earliestSessionStartMs
                val shrunkSignificantly = day.totalDurationMs + SHRINK_TOLERANCE_MS < previous.totalDurationMs
                if (lostEarlyData && shrunkSignificantly) {
                    return if (shouldFinalize(day.dayEndMs, syncedMs)) {
                        SaveDecision.FINALIZE_EXISTING_ONLY
                    } else {
                        SaveDecision.SKIP
                    }
                }
            }
            return SaveDecision.WRITE
        }

        // 无当日事件时，回放只能生成一段从零点持续至采集时刻的会话。
        // 将新会话和应用切片截回旧终点后必须与原归档完全一致。
        private fun extendsReplay(old: DayTimeline, day: DayTimeline, oldEnd: Long, now: Long): Boolean {
            val session = day.sessions.singleOrNull() ?: return false
            val slice = session.appSlices.singleOrNull() ?: return false
            if (session.startMs != day.dayStartMs || slice.startMs != session.startMs ||
                session.endMs != minOf(now, day.dayEndMs) || slice.endMs != session.endMs ||
                session.endMs <= oldEnd) return false
            val prefix = session.copy(endMs = oldEnd, appSlices = listOf(slice.copy(endMs = oldEnd)))
            return old == day.copy(sessions = listOf(prefix))
        }
    }

    override fun onConfigure(db: SQLiteDatabase) {
        db.setForeignKeyConstraintsEnabled(true)
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE days (
                day TEXT PRIMARY KEY, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
                synced_ms INTEGER NOT NULL, is_finalized INTEGER NOT NULL
            )
        """)
        db.execSQL("""
            CREATE TABLE sessions (
                day TEXT REFERENCES days(day) ON DELETE CASCADE,
                start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, PRIMARY KEY(day, start_ms)
            )
        """)
        db.execSQL("""
            CREATE TABLE slices (
                day TEXT NOT NULL, session_ms INTEGER NOT NULL, package TEXT NOT NULL,
                start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
                PRIMARY KEY(day, session_ms, start_ms),
                FOREIGN KEY(day, session_ms) REFERENCES sessions(day, start_ms) ON DELETE CASCADE
            )
        """)
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        error("缺少归档升级步骤 $oldVersion → $newVersion")
    }

    fun archivedDates(): List<String> = readableDatabase.rawQuery(
        "SELECT day FROM days ORDER BY day DESC", null
    ).use { cursor -> buildList { while (cursor.moveToNext()) add(cursor.getString(0)) } }

    fun archivedDurations(): Map<String, Long> = readableDatabase.rawQuery(
        """
            SELECT d.day, COALESCE(SUM(s.end_ms - s.start_ms), 0)
            FROM days d
            LEFT JOIN sessions s ON d.day = s.day
            GROUP BY d.day
            ORDER BY d.day DESC
        """.trimIndent(),
        null
    ).use { cursor ->
        linkedMapOf<String, Long>().apply {
            while (cursor.moveToNext()) put(cursor.getString(0), cursor.getLong(1))
        }
    }

    fun finalized(key: String): Boolean = readableDatabase.rawQuery(
        "SELECT is_finalized FROM days WHERE day=?", arrayOf(key)
    ).use { it.moveToFirst() && it.getInt(0) == 1 }

    fun save(day: DayTimeline, syncedMs: Long, hasDayEvents: Boolean) {
        // 系统可能只剩回看窗口的事件，甚至完全没有事件。禁止用空结果替换归档。
        if (day.sessions.isEmpty() && !hasDayEvents) return
        val key = day.dateKey
        writableDatabase.transaction {
            val previous = rawQuery(
                """
                    SELECT d.synced_ms, d.is_finalized,
                           COALESCE(SUM(s.end_ms - s.start_ms), 0),
                           MIN(s.start_ms)
                    FROM days d
                    LEFT JOIN sessions s ON d.day = s.day
                    WHERE d.day=?
                    GROUP BY d.day
                """.trimIndent(),
                arrayOf(key)
            ).use { cursor ->
                if (cursor.moveToFirst()) {
                    PreviousArchiveMeta(
                        syncedMs = cursor.getLong(0),
                        finalized = cursor.getInt(1) == 1,
                        totalDurationMs = cursor.getLong(2),
                        earliestSessionStartMs = if (cursor.isNull(3)) null else cursor.getLong(3)
                    )
                } else null
            }
            val replayBase = if (!hasDayEvents && previous != null) load(key) else null
            when (decideSave(day, syncedMs, hasDayEvents, previous, replayBase)) {
                SaveDecision.SKIP -> return@transaction
                SaveDecision.FINALIZE_EXISTING_ONLY -> {
                    execSQL("UPDATE days SET is_finalized=1 WHERE day=?", arrayOf(key))
                    return@transaction
                }
                SaveDecision.WRITE -> Unit
            }

            delete("days", "day=?", arrayOf(key))
            execSQL(
                "INSERT INTO days VALUES(?,?,?,?,?)",
                arrayOf(key, day.dayStartMs, day.dayEndMs, syncedMs, if (shouldFinalize(day.dayEndMs, syncedMs)) 1 else 0)
            )
            for (session in day.sessions) {
                execSQL("INSERT INTO sessions VALUES(?,?,?)", arrayOf(key, session.startMs, session.endMs))
                for (slice in session.appSlices) {
                    execSQL(
                        "INSERT INTO slices VALUES(?,?,?,?,?)",
                        arrayOf(key, session.startMs, slice.packageName, slice.startMs, slice.endMs)
                    )
                }
            }
        }
    }

    fun load(key: String): DayTimeline? = loadSnapshot(key)?.day

    internal fun loadSnapshot(key: String): ArchivedDay? {
        val db = readableDatabase
        val args = arrayOf(key)
        val bounds = db.rawQuery(
            "SELECT start_ms, end_ms, synced_ms, is_finalized FROM days WHERE day=?", args
        ).use {
            if (!it.moveToFirst()) return null
            longArrayOf(it.getLong(0), it.getLong(1), it.getLong(2), it.getLong(3))
        }
        val slices = mutableMapOf<Long, MutableList<AppSlice>>()
        db.rawQuery(
            "SELECT session_ms, package, start_ms, end_ms FROM slices WHERE day=? ORDER BY session_ms, start_ms",
            args
        ).use { cursor ->
            while (cursor.moveToNext()) {
                slices.getOrPut(cursor.getLong(0)) { mutableListOf() }
                    .add(AppSlice(cursor.getString(1), cursor.getLong(2), cursor.getLong(3)))
            }
        }
        val sessions = mutableListOf<ScreenSession>()
        db.rawQuery("SELECT start_ms, end_ms FROM sessions WHERE day=? ORDER BY start_ms", args).use {
            while (it.moveToNext()) {
                val start = it.getLong(0)
                sessions.add(ScreenSession(start, it.getLong(1), slices[start].orEmpty()))
            }
        }
        return ArchivedDay(DayTimeline(key, bounds[0], bounds[1], sessions), bounds[2], bounds[3] == 1L)
    }
}
