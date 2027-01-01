package com.journalscreentime.app.data

import android.content.Context
import android.net.Uri
import androidx.core.content.edit
import com.journalscreentime.app.core.AuditDiscrepancy
import com.journalscreentime.app.core.DayTimeline
import com.journalscreentime.app.core.RankingFilter
import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.SharedVaultJson
import com.journalscreentime.app.core.UsageAudit
import com.journalscreentime.app.core.UsageTimelineEngine
import com.journalscreentime.app.core.WeekSummary
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.temporal.TemporalAdjusters

internal data class BindingEdits(
    val config: SharedVaultConfig,
    val pending: Set<String>,
    val categories: Map<String, String>
) {
    fun edit(pkg: String, label: String, item: String?, now: String, categoryId: String?, classify: Boolean): BindingEdits {
        val preview = config.edit(pkg, label, item, now, categoryId, classify)
        val edits = if (classify && !item.isNullOrBlank()) {
            SharedVaultJson.upsertCategoryEdit(categories, item, categoryId)
        } else categories
        // 预览会联动刷新其他应用的分类，只有用户实际编辑或删除的包名可以替换整条规则。
        return BindingEdits(preview, pending + pkg, edits)
    }
}

class ScreenTimeRepository(context: Context) {
    private val appPackageName = context.packageName
    private val resolver = context.contentResolver
    private val ledgerLock = Any()
    private val db = ArchiveDatabase(context)
    private val collector = SystemUsageCollector(context)
    val metadata = AppMetadataCache(context)
    private val prefs = context.getSharedPreferences("display", Context.MODE_PRIVATE)
    private val currentConfig = MutableStateFlow(SharedVaultConfig())
    val config = currentConfig.asStateFlow()

    // 按授权树隔离缓存与待提交修改，第一次选择仓库时迁移尚未绑定的本机编辑。
    private fun cached(tree: Uri?): SharedVaultConfig {
        val dict = prefs.getString("dictionary:$tree", null)
        val rules = prefs.getString("rules:$tree", null)
        // 旧版本可能缓存过带重复键的词典，允许后续从仓库刷新修复。
        val baseCategories = dict?.let { runCatching { SharedVaultJson.categories(it) }.getOrNull() }.orEmpty()
        val effectiveCategories = SharedVaultJson.applyCategoryEdits(baseCategories, pendingCategories(tree))
        val parsedRules = rules?.let(SharedVaultJson::rules).orEmpty()
        return SharedVaultConfig(effectiveCategories, parsedRules).withRefreshedCategories(effectiveCategories)
    }

    private fun pending(tree: Uri?) = prefs.getStringSet("pending:$tree", null).orEmpty()

    private fun pendingCategories(tree: Uri?) =
        SharedVaultJson.decodeCategoryEdits(prefs.getString("pending_categories:$tree", null))

    private fun storeRules(tree: Uri?, config: SharedVaultConfig, dirty: Set<String>) {
        check(prefs.edit().putString("rules:$tree", SharedVaultJson.localBackup(config))
            .putStringSet("pending:$tree", dirty).remove("ledger_finalized_v1").commit())
        currentConfig.value = config
    }

    internal fun saveBinding(
        pkg: String, label: String, item: String?,
        categoryId: String? = null, classify: Boolean = false
    ): SyncStatus = synchronized(ledgerLock) {
        LedgerSync.guarded {
            val tree = prefs.getString("diary_tree_uri", null)?.let(Uri::parse)
            val edited = BindingEdits(cached(tree), pending(tree), pendingCategories(tree))
                .edit(pkg, label, item, OffsetDateTime.now().toString(), categoryId, classify)
            check(
                prefs.edit()
                    .putString("rules:$tree", SharedVaultJson.localBackup(edited.config))
                    .putStringSet("pending:$tree", edited.pending)
                    .putString("pending_categories:$tree", SharedVaultJson.encodeCategoryEdits(edited.categories))
                    .remove("ledger_finalized_v1")
                    .commit()
            )
            currentConfig.value = edited.config
            syncLedger()
        }
    }

    var filter: RankingFilter
        get() = RankingFilter(prefs.getLong("minimum_ms", 3000), prefs.getBoolean("hide_system", true))
        set(value) = prefs.edit {
            putLong("minimum_ms", value.minSliceDurationMs)
            putBoolean("hide_system", value.hideSystemUi)
        }

    var newestFirst: Boolean
        get() = prefs.getBoolean("newest_first", false)
        set(value) = prefs.edit { putBoolean("newest_first", value) }

    private fun blank(date: LocalDate, zone: ZoneId) = DayTimeline(
        date.toString(),
        date.atStartOfDay(zone).toInstant().toEpochMilli(),
        date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(),
        emptyList()
    )

    // Activity 与后台任务共用 Application 中的同一实例，所有归档读取和同步在 IO 线程串行执行。
    @Synchronized
    fun syncRecent(days: Int = 7) {
        val zone = ZoneId.systemDefault()
        val now = System.currentTimeMillis()
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        for (offset in 0 until days) {
            val date = today.minusDays(offset.toLong())
            val day = blank(date, zone)
            if (db.finalized(day.dateKey)) continue
            val events = collector.collect(day.dayStartMs, day.dayEndMs, now)
            if (events.isEmpty()) continue
            val timeline = UsageTimelineEngine.buildDayTimeline(
                day.dateKey, day.dayStartMs, day.dayEndMs, now, events
            )
            db.save(timeline, now, events.any { it.timestampMs in day.dayStartMs..day.dayEndMs })
        }
    }

    // SAF IO 不占用归档锁。仅在读取单日本机快照时与采集、仪表盘互斥。
    internal fun syncLedger(days: Int = 7, force: Boolean = false, selectedTree: Uri? = null): SyncStatus =
        synchronized(ledgerLock) {
            LedgerSync.guarded {
                val previous = prefs.getString("diary_tree_uri", null)?.takeIf { it.isNotBlank() }?.let(Uri::parse)
                currentConfig.value = cached(previous)
                val tree = selectedTree ?: previous ?: return@guarded SyncStatus.unbound
                val vault = DiarySafStorage.open(resolver, tree, binding = selectedTree != null)
                if (selectedTree != null) {
                    prefs.edit(commit = true) {
                        if (previous == null) {
                            putString("dictionary:$tree", prefs.getString("dictionary:null", null))
                            putString("rules:$tree", prefs.getString("rules:null", null))
                            putStringSet("pending:$tree", pending(null))
                            putString("pending_categories:$tree", prefs.getString("pending_categories:null", null))
                            remove("dictionary:null")
                            remove("rules:null")
                            remove("pending:null")
                            remove("pending_categories:null")
                        }
                        putString("diary_tree_uri", tree.toString())
                        remove("ledger_finalized_v1")
                    }
                    if (previous != null && previous != tree) {
                        runCatching { DiarySafStorage.release(resolver, previous) }
                    }
                }
                if (tree != previous) currentConfig.value = cached(tree)
                val syncResult = SharedSync.refresh(
                    currentConfig.value, pending(tree), vault::dictionary,
                    cacheDictionary = { text, updated ->
                        check(
                            prefs.edit()
                                .putString("dictionary:$tree", text)
                                .putString("rules:$tree", SharedVaultJson.localBackup(updated))
                                .remove("ledger_finalized_v1")
                                .commit()
                        )
                        currentConfig.value = updated
                    },
                    bindings = vault::bindings,
                    write = { previousText, text ->
                        // 在 wt 截断前保存本机绑定副本，即使提供方中途断开仍可恢复。
                        check(prefs.edit().putString("bindings_backup:$tree", text).commit())
                        vault.writeBindings(previousText, text)
                    },
                    cacheRules = { storeRules(tree, it, emptySet()) },
                    pendingCategories = pendingCategories(tree),
                    writeDictionary = { previousText, text ->
                        check(prefs.edit().putString("dictionary_backup:$tree", text).commit())
                        vault.writeDictionary(previousText, text)
                    },
                    clearPendingCategories = {
                        check(prefs.edit().remove("pending_categories:$tree").commit())
                    },
                    legacyBindings = vault::legacyBindings
                )
                if (syncResult.blockedByDictionary) {
                    return@guarded SyncStatus(
                        "${vault.displayName} · 分类词典尚未同步，已暂缓更新绑定与底账。\n${syncResult.issues.joinToString("\n")}",
                        error = true
                    )
                }
                val allowFinalize = !syncResult.dictionaryFailed && !syncResult.bindingsFailed &&
                    pendingCategories(tree).isEmpty() && pending(tree).isEmpty()
                val zone = ZoneId.systemDefault()
                val status = LedgerSync.sync(
                    today = LocalDate.now(zone), days = days, zone = zone, vaultName = vault.displayName,
                    alreadySynced = prefs.getStringSet("ledger_finalized_v1", null).orEmpty(),
                    force = force, load = { key -> synchronized(this) { db.loadSnapshot(key) } },
                    homePackages = metadata.homePackages(), nameOf = metadata::name,
                    write = vault::write,
                    markSynced = { dates -> prefs.edit { putStringSet("ledger_finalized_v1", dates) } },
                    config = currentConfig.value,
                    allowFinalize = allowFinalize
                )
                if (syncResult.issues.isEmpty()) status else status.copy(
                    message = (listOf(status.message) + syncResult.issues).joinToString("\n"), error = true
                )
            }
        }

    @Synchronized
    fun archivedDates(): List<LocalDate> = db.archivedDates().map { LocalDate.parse(it) }

    @Synchronized
    fun archivedDurations(): Map<LocalDate, Long> = db.archivedDurations().entries.associate {
        LocalDate.parse(it.key) to it.value
    }

    @Synchronized
    fun day(date: LocalDate): DayTimeline = db.load(date.toString()) ?: blank(date, ZoneId.systemDefault())

    fun auditDay(date: LocalDate, homePackages: Set<String>): List<AuditDiscrepancy> {
        val zone = ZoneId.systemDefault()
        val now = System.currentTimeMillis()
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        if (date.isAfter(today) || date.isBefore(today.minusDays(7))) return emptyList()
        val day = blank(date, zone)
        val buckets = collector.collectSystemBuckets(day.dayStartMs, day.dayEndMs, now)
        if (buckets.isEmpty()) return emptyList()
        val neededDates = buckets
            .filter { it.endMs > it.startMs && it.endMs - it.startMs <= UsageAudit.MAX_BUCKET_SPAN_MS }
            .filter { it.endMs > day.dayStartMs && it.startMs < day.dayEndMs }
            .flatMap { UsageAudit.coveredDates(it.startMs, it.endMs, zone) }
            .toSet()
        if (neededDates.isEmpty()) return emptyList()
        val archived = synchronized(this) {
            neededDates.mapNotNull { d -> db.load(d.toString())?.let { d to it } }.toMap()
        }
        return UsageAudit.findDiscrepancies(
            dayStartMs = day.dayStartMs,
            dayEndMs = day.dayEndMs,
            buckets = buckets,
            daysByDate = archived,
            zone = zone,
            homePackages = homePackages,
            selfPackage = appPackageName
        )
    }

    @Synchronized
    fun week(date: LocalDate): WeekSummary {
        val monday = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        return WeekSummary(monday, (0L..6L).map { day(monday.plusDays(it)) })
    }
}
