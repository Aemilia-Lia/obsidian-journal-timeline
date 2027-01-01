package com.journalscreentime.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.journalscreentime.app.core.AppUsageStat
import com.journalscreentime.app.core.AuditDiscrepancy
import com.journalscreentime.app.core.DetailFlowBuilder
import com.journalscreentime.app.core.RankingFilter
import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.UsageTimelineEngine.duration
import com.journalscreentime.app.data.AppMetadataCache
import com.journalscreentime.app.data.SyncStatus
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.Locale

private val dateLabel = DateTimeFormatter.ofPattern("yyyy年M月d日 EEE", Locale.CHINA)
private val shortLabel = DateTimeFormatter.ofPattern("M月d日", Locale.CHINA)
private val auditTimeLabel = DateTimeFormatter.ofPattern("MM-dd HH:mm", Locale.ROOT)

@Composable
internal fun Dashboard(
    data: Report, date: LocalDate, today: LocalDate, weekly: Boolean, clockMs: Long, busy: Boolean,
    cache: AppMetadataCache, stats: List<AppUsageStat>, filter: RankingFilter, newestFirst: Boolean,
    onMode: (Boolean) -> Unit, onDate: (LocalDate) -> Unit, onFilter: (RankingFilter) -> Unit,
    onSort: () -> Unit, onRefresh: () -> Unit,
    syncStatus: SyncStatus, syncing: Boolean, showSync: Boolean,
    onToggleSync: () -> Unit, onBind: () -> Unit, onSync: () -> Unit,
    tab: Int, onTab: (Int) -> Unit, config: SharedVaultConfig,
    onSave: (String, String, String?, String?, Boolean) -> Unit
) {
    var picker by remember { mutableStateOf(false) }
    val monday = data.week.monday
    val day = data.week.days[date.dayOfWeek.value - 1]
    val colors = MaterialTheme.colorScheme
    val ranking = remember(stats) { stats.filter { it.launchCount > 0 } }
    val sum = remember(ranking) { ranking.sumOf { it.totalDurationMs } }
    val flowGroups = remember(day, data.home) { DetailFlowBuilder.build(day.sessions, data.home) }
    var editing by remember { mutableStateOf<String?>(null) }
    var auditDismissed by remember(date, data.discrepancies) { mutableStateOf(false) }
    val edit: (String) -> Unit = { editing = it }
    val showRanking = weekly || tab == 1
    val weekHasArchive = remember(monday, data.archived) {
        (0L..6L).any { monday.plusDays(it) in data.archived }
    }
    val listState = rememberLazyListState()
    LaunchedEffect(showSync, weekly, date) { listState.scrollToItem(0) }
    val scrolled by remember {
        derivedStateOf { listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 0 }
    }

    Column(Modifier.widthIn(max = 680.dp).fillMaxSize().padding(horizontal = 16.dp)) {
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Surface(color = colors.surfaceVariant, shape = RoundedCornerShape(28.dp)) {
                Row(Modifier.padding(3.dp)) {
                    listOf(false, true).forEach { weekMode ->
                        val active = weekMode == weekly
                        Surface(
                            onClick = { onMode(weekMode) },
                            color = if (active) colors.primary else colors.surfaceVariant,
                            contentColor = if (active) colors.onPrimary else colors.onSurfaceVariant,
                            shape = RoundedCornerShape(24.dp)
                        ) {
                            Box(Modifier.size(56.dp, 38.dp), contentAlignment = Alignment.Center) {
                                Text(if (weekMode) "周" else "日", fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onToggleSync) {
                if (syncing) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                else Icon(Icons.Rounded.FolderOpen, null, Modifier.size(18.dp))
                Spacer(Modifier.width(5.dp))
                Text("日记库同步")
            }
            IconButton(onClick = onRefresh, enabled = !busy && !syncing) {
                if (busy) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                else Icon(Icons.Rounded.Refresh, "刷新")
            }
        }
        HorizontalDivider(
            color = if (scrolled) colors.surfaceVariant else Color.Transparent,
            thickness = 1.dp
        )

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            state = listState,
            verticalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(top = 6.dp, bottom = 24.dp)
        ) {
            if (showSync || syncStatus.error) item {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    color = if (syncStatus.error) colors.errorContainer else colors.surface
                ) {
                    Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                        Text(if (syncing) "正在同步词典、事项绑定和手机底账…" else syncStatus.message,
                            style = MaterialTheme.typography.bodyMedium)
                        if (showSync) {
                            Text("同步手机底账、事项绑定与分类词典归类，不改动日记正文。",
                                style = MaterialTheme.typography.bodySmall)
                            Row {
                                TextButton(onClick = onBind, enabled = !busy && !syncing) {
                                    Text(if (syncStatus.bound) "重新绑定" else "选择仓库根目录")
                                }
                                if (syncStatus.bound) TextButton(onClick = onSync, enabled = !busy && !syncing) {
                                    Text("刷新近 7 天")
                                }
                            }
                        }
                    }
                }
            }
            item {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { onDate(if (weekly) date.minusWeeks(1) else date.minusDays(1)) }) {
                        Icon(Icons.Rounded.ChevronLeft, if (weekly) "上一周" else "前一天")
                    }
                    TextButton(onClick = { picker = true }, modifier = Modifier.weight(1f)) {
                        val label = if (weekly) {
                            "${monday.year}年${monday.format(shortLabel)} – ${monday.plusDays(6).format(shortLabel)}"
                        } else date.format(dateLabel)
                        Text(label, style = MaterialTheme.typography.titleSmall)
                        Icon(Icons.Rounded.ArrowDropDown, "选择日期")
                    }
                    val hasNext = if (weekly) monday.plusWeeks(1) <= today else date < today
                    IconButton(enabled = hasNext, onClick = {
                        onDate(if (weekly) minOf(date.plusWeeks(1), today) else date.plusDays(1))
                    }) {
                        Icon(Icons.Rounded.ChevronRight, if (weekly) "下一周" else "后一天")
                    }
                }
            }
            item {
                if (weekly) WeekChart(data.week, today, data.archived) {
                    onDate(it)
                    onMode(false)
                    onTab(0)
                } else DayChart(day, clockMs, flowGroups, config, data.names)
            }
            if (!weekly && !auditDismissed && data.discrepancies.isNotEmpty()) {
                item {
                    AuditNoticeCard(
                        discrepancies = data.discrepancies,
                        names = data.names,
                        dayStartMs = day.dayStartMs,
                        dayEndMs = day.dayEndMs,
                        onDismiss = { auditDismissed = true }
                    )
                }
            }
            if (!weekly) {
                item {
                    TabRow(
                        selectedTabIndex = tab, containerColor = colors.background,
                        contentColor = colors.primary
                    ) {
                        listOf("明细流水", "应用排行", "事项绑定").forEachIndexed { index, title ->
                            Tab(selected = tab == index, onClick = { onTab(index) }, text = { Text(title) })
                        }
                    }
                }
            }
            if (!weekly && tab == 2) {
                bindingRows(data, cache, config, !busy && !syncing, onSync, edit)
            } else if (!weekly && date !in data.archived) {
                item { EmptyMessage("当天暂无归档记录", "系统可能未提供或已清理该日事件") }
            } else if (weekly && !weekHasArchive) {
                item { EmptyMessage("本周暂无归档记录", "系统可能未提供或已清理该周事件") }
            } else if (showRanking) {
                item { RankingOptions(filter, stats.sumOf { it.filteredShortCount }, onFilter) }
                if (ranking.isEmpty()) {
                    item { EmptyMessage("没有符合条件的应用记录", "可调低短时过滤阈值或取消隐藏系统应用") }
                }
                items(ranking, key = { it.packageName }) { stat ->
                    RankingRow(stat, sum, data.names[stat.packageName] ?: stat.packageName, cache, config, edit)
                }
            } else {
                item {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("共 ${flowGroups.size} 行明细流水", Modifier.weight(1f),
                            color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                        TextButton(onClick = onSort) {
                            Icon(Icons.Rounded.SwapVert, "切换排序", Modifier.size(18.dp))
                            Text(if (newestFirst) "倒序" else "正序")
                        }
                    }
                }
                if (flowGroups.isEmpty()) item { EmptyMessage("当天无有效明细流水", "已自动过滤系统桌面与纯锁屏查看") }
                items(if (newestFirst) flowGroups.asReversed() else flowGroups, key = { it.startMs }) {
                    DetailFlowRow(it, day.dayEndMs, data.names, config, edit)
                }
            }
        }
    }

    editing?.let { pkg ->
        val name = data.label(pkg, config)
        BindingDialog(pkg, name, config, enabled = !busy && !syncing, dismiss = { editing = null }) { item, categoryId, classify ->
            editing = null
            onSave(pkg, name, item, categoryId, classify)
        }
    }

    if (picker) {
        val archivedWeeks = remember(data.archivedDurations) {
            data.archivedDurations.entries
                .groupBy { it.key.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)) }
                .entries
                .sortedByDescending { it.key }
                .map { (weekStart, entries) -> weekStart to entries.sumOf { it.value } }
        }
        val historyDays = remember(data.archivedDurations, today) {
            data.archivedDurations.entries
                .filter { it.key < today }
                .sortedByDescending { it.key }
        }
        AlertDialog(
            onDismissRequest = { picker = false },
            containerColor = colors.surface,
            title = { Text(if (weekly) "选择归档周" else "选择归档日期") },
            text = {
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 380.dp)) {
                    if (weekly) {
                        items(archivedWeeks, key = { it.first.toString() }) { (weekStart, totalMs) ->
                            val selected = weekStart == monday
                            val rangeText = "${weekStart.year}年${weekStart.format(shortLabel)} – ${weekStart.plusDays(6).format(shortLabel)}"
                            Row(
                                Modifier.fillMaxWidth()
                                    .clickable { picker = false; onDate(minOf(weekStart, today)) }
                                    .padding(vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(rangeText, Modifier.weight(1f),
                                    color = if (selected) colors.primary else colors.onSurface,
                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                                Text(duration(totalMs), style = MaterialTheme.typography.labelLarge,
                                    color = if (selected) colors.primary else colors.onSurfaceVariant)
                            }
                        }
                        if (archivedWeeks.isEmpty()) item { Text("暂无归档周记录", color = colors.onSurfaceVariant) }
                    } else {
                        items(historyDays, key = { it.key.toString() }) { (archived, totalMs) ->
                            val selected = date == archived
                            Row(
                                Modifier.fillMaxWidth()
                                    .clickable { picker = false; onDate(archived) }
                                    .padding(vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(archived.format(dateLabel), Modifier.weight(1f),
                                    color = if (selected) colors.primary else colors.onSurface,
                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                                Text(duration(totalMs), style = MaterialTheme.typography.labelLarge,
                                    color = if (selected) colors.primary else colors.onSurfaceVariant)
                            }
                        }
                        if (historyDays.isEmpty()) item { Text("暂无历史归档", color = colors.onSurfaceVariant) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { picker = false; onDate(today) }) {
                    Text(if (weekly) "本周" else "今天")
                }
            },
            dismissButton = { TextButton(onClick = { picker = false }) { Text("取消") } }
        )
    }
}

@Composable
private fun AuditNoticeCard(
    discrepancies: List<AuditDiscrepancy>,
    names: Map<String, String>,
    dayStartMs: Long,
    dayEndMs: Long,
    onDismiss: () -> Unit
) {
    val colors = MaterialTheme.colorScheme
    val zone = remember { ZoneId.systemDefault() }
    val preview = discrepancies.take(3)
    val first = preview.first()
    val crossesDay = first.bucketStartMs < dayStartMs || first.bucketEndMs > dayEndMs
    val windowHint = if (crossesDay) {
        val from = auditTimeLabel.format(Instant.ofEpochMilli(first.bucketStartMs).atZone(zone))
        val to = auditTimeLabel.format(Instant.ofEpochMilli(first.bucketEndMs).atZone(zone))
        "对账窗口 $from – $to（系统按桶聚合，分屏/小窗也可能产生差异）"
    } else {
        "按系统当日统计窗口对账，分屏或小窗场景也可能产生差异"
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = colors.surfaceContainerHigh
    ) {
        Column(
            modifier = Modifier.padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    Icons.Rounded.Info,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                    tint = colors.tertiary
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    "系统统计对账提示（${discrepancies.size} 项差异 ≥ 5 分钟）",
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.onSurface
                )
                IconButton(onClick = onDismiss, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Rounded.Close, "关闭提示", modifier = Modifier.size(16.dp))
                }
            }
            for (item in preview) {
                val appName = names[item.packageName] ?: item.packageName
                Text(
                    "$appName：系统 ${duration(item.systemMs)}，本机 ${duration(item.recordedMs)}（少 ${duration(item.missingMs)}）",
                    modifier = Modifier.padding(end = 8.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurface
                )
            }
            if (discrepancies.size > preview.size) {
                Text(
                    "另有 ${discrepancies.size - preview.size} 项差异未展开",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant
                )
            }
            Text(
                windowHint,
                modifier = Modifier.padding(end = 8.dp),
                style = MaterialTheme.typography.labelSmall,
                color = colors.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun EmptyMessage(title: String, subtitle: String? = null) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(title, style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface, textAlign = TextAlign.Center)
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            }
        }
    }
}
