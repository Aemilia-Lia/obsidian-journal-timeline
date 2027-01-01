package com.journalscreentime.app.data

import com.journalscreentime.app.core.DayTimeline
import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.VaultLedgerBuilder
import kotlinx.coroutines.CancellationException
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

internal data class ArchivedDay(val day: DayTimeline, val syncedMs: Long, val finalized: Boolean)
internal data class SyncStatus(val message: String, val error: Boolean = false, val bound: Boolean = true) {
    companion object {
        val unbound = SyncStatus("选择日记库根目录后，自动同步近 7 天有记录的手机底账。", bound = false)
        val pickerError = SyncStatus("无法打开文件选择器，请检查系统文件应用。", error = true, bound = false)
    }
}

internal object LedgerSync {
    /** SAF 的异常在此终止，不能进入使用情况权限引导。 */
    fun guarded(block: () -> SyncStatus): SyncStatus = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: InvalidVaultRoot) {
        SyncStatus("目录不符合要求，请重新选择含 .obsidian 或 .obsidian-mobile 的日记库根目录。", true, false)
    } catch (_: SecurityException) {
        SyncStatus("日记库读写授权失效，请重新选择仓库根目录。", true, false)
    } catch (_: Exception) {
        SyncStatus("日记库同步失败，请检查目录和可用空间后重试。", true)
    }

    fun sync(
        today: LocalDate, days: Int, zone: ZoneId, vaultName: String,
        alreadySynced: Set<String>, force: Boolean,
        load: (String) -> ArchivedDay?, homePackages: Set<String>, nameOf: (String) -> String,
        write: (LocalDate, String) -> Unit, markSynced: (Set<String>) -> Unit,
        config: SharedVaultConfig = SharedVaultConfig(),
        allowFinalize: Boolean = true
    ): SyncStatus {
        val recent = (0L..6L).map { today.minusDays(it).toString() }
        val done = alreadySynced.intersect(recent.toSet()).toMutableSet()
        var written = 0
        var skipped = 0
        var failures = 0
        for ((index, key) in recent.take(days).withIndex()) {
            val alwaysSync = index <= 1
            if (!force && !alwaysSync && key in done) {
                skipped++
                continue
            }
            val snapshot = try {
                load(key) ?: continue
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                failures++
                continue
            }
            val updatedAt = Instant.ofEpochMilli(snapshot.syncedMs).atZone(zone).toOffsetDateTime()
            val json = VaultLedgerBuilder.build(snapshot.day, updatedAt, homePackages, config, nameOf) ?: continue
            // 强制刷新有可能在截断后失败。先撤销旧标记，确保下次自动同步能补写。
            if (done.remove(key)) markSynced(done.toSet())
            try {
                write(LocalDate.parse(key), json)
            } catch (_: IOException) {
                failures++
                continue
            }
            written++
            if (allowFinalize && snapshot.finalized && done.add(key)) markSynced(done.toSet())
        }
        val message = when {
            failures > 0 -> "已写入 $written 天，$failures 天读写失败，请重试。"
            written + skipped == 0 -> "近 $days 天暂无有效记录，已保留原底账。"
            else -> "近 $days 天已同步 ${written + skipped} 天，更新 $written 天。"
        }
        return SyncStatus("$vaultName · $message", error = failures > 0)
    }
}
