package com.journalscreentime.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.journalscreentime.app.core.AppUsageStat
import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.DetailFlowGroup
import com.journalscreentime.app.core.RankingFilter
import com.journalscreentime.app.core.UsageTimelineEngine.duration
import com.journalscreentime.app.core.UsageTimelineEngine.time
import com.journalscreentime.app.core.UsageTimelineEngine.timeWithSeconds
import com.journalscreentime.app.data.AppMetadataCache
import kotlin.math.roundToInt

@Composable
internal fun DetailFlowRow(
    group: DetailFlowGroup, dayEnd: Long, names: Map<String, String>,
    config: SharedVaultConfig, edit: (String) -> Unit
) {
    var expanded by rememberSaveable(group.startMs) { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val preview = remember(group, names) {
        val totals = LinkedHashMap<String, Long>()
        for (slice in group.slices) {
            totals[slice.packageName] = (totals[slice.packageName] ?: 0L) + slice.durationMs
        }
        val ranked = totals.entries.sortedWith(
            compareByDescending<Map.Entry<String, Long>> { it.value }.thenBy { it.key }
        )
        val top = ranked.take(3).joinToString(" · ") { names[it.key] ?: it.key }
        if (ranked.size > 3) "$top 等 ${ranked.size} 个应用" else top
    }
    Surface(shape = RoundedCornerShape(16.dp), color = colors.surface) {
        Column(
            Modifier.fillMaxWidth().clickable { expanded = !expanded }
                .padding(horizontal = 16.dp, vertical = 14.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    val range = "${time(group.startMs, dayEnd)} – ${time(group.endMs, dayEnd)}"
                    Text("$range（${duration(group.activeDurationMs)}）", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(4.dp))
                    Text(preview, color = colors.onSurfaceVariant,
                        style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Text("${group.slices.size} 条", color = colors.onSurfaceVariant,
                    style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(end = 6.dp))
                Icon(if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                    if (expanded) "收起" else "展开", tint = colors.primary)
            }
            if (expanded) {
                HorizontalDivider(Modifier.padding(vertical = 10.dp), color = colors.surfaceVariant)
                group.slices.forEach { slice ->
                    Row(Modifier.fillMaxWidth().clickable { edit(slice.packageName) }
                        .heightIn(min = 46.dp).padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("${timeWithSeconds(slice.startMs, dayEnd)} – ${timeWithSeconds(slice.endMs, dayEnd)}",
                            color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                        Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
                            Text(names[slice.packageName] ?: slice.packageName, style = MaterialTheme.typography.bodyMedium)
                            BindingBadge(config, slice.packageName)
                        }
                        Text(duration(slice.durationMs), style = MaterialTheme.typography.labelLarge, color = colors.primary)
                    }
                }
            }
        }
    }
}

@Composable
fun RankingOptions(filter: RankingFilter, filteredCount: Int, change: (RankingFilter) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        // 单选时长阈值组固定在第一行，避免与独立开关混排导致语义混淆。
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            listOf(0L, 3L, 5L, 10L, 30L).forEach { seconds ->
                FilterChip(
                    selected = filter.minSliceDurationMs == seconds * 1000,
                    onClick = { change(filter.copy(minSliceDurationMs = seconds * 1000)) },
                    label = { Text(if (seconds == 0L) "不过滤" else "<${seconds}秒") }
                )
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            FilterChip(
                selected = filter.hideSystemUi,
                onClick = { change(filter.copy(hideSystemUi = !filter.hideSystemUi)) },
                leadingIcon = if (filter.hideSystemUi) {
                    { Icon(Icons.Rounded.Check, null, Modifier.size(16.dp)) }
                } else null,
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = colors.surfaceVariant,
                    selectedLabelColor = colors.onSurface,
                    selectedLeadingIconColor = colors.primary
                ),
                label = { Text("隐藏桌面/系统") }
            )
        }
        Text(
            "已忽略 $filteredCount 次短时使用 · 占比按有效使用时长计算",
            modifier = Modifier.padding(top = 2.dp),
            style = MaterialTheme.typography.bodySmall,
            color = colors.onSurfaceVariant
        )
    }
}

@Composable
internal fun AppIcon(pkg: String, name: String, cache: AppMetadataCache) {
    val bitmap by produceState<android.graphics.Bitmap?>(null, pkg) { value = cache.icon(pkg) }
    val icon = bitmap
    if (icon != null) {
        Image(icon.asImageBitmap(), null, Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)))
    } else {
        Surface(Modifier.size(40.dp), shape = RoundedCornerShape(10.dp), color = MaterialTheme.colorScheme.primaryContainer) {
            Box(contentAlignment = Alignment.Center) { Text(name.take(1)) }
        }
    }
}

@Composable
internal fun RankingRow(
    stat: AppUsageStat, sum: Long, name: String, cache: AppMetadataCache,
    config: SharedVaultConfig, edit: (String) -> Unit
) {
    val fraction = stat.totalDurationMs.toFloat() / sum.coerceAtLeast(1)
    val colors = MaterialTheme.colorScheme
    Surface(onClick = { edit(stat.packageName) }, shape = RoundedCornerShape(16.dp), color = colors.surface) {
        Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            AppIcon(stat.packageName, name, cache)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(name, Modifier.weight(1f).padding(end = 6.dp), fontWeight = FontWeight.Medium,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(duration(stat.totalDurationMs), color = colors.primary, style = MaterialTheme.typography.titleSmall)
                }
                BindingBadge(config, stat.packageName)
                Spacer(Modifier.height(7.dp))
                LinearProgressIndicator(
                    progress = { fraction },
                    modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)),
                    color = colors.primary,
                    trackColor = colors.surfaceVariant,
                    gapSize = 0.dp,
                    drawStopIndicator = {}
                )
                Spacer(Modifier.height(5.dp))
                val rounded = (fraction * 100f).roundToInt()
                val percent = if (fraction > 0f && rounded == 0) "<1%" else "${rounded}%"
                Text("$percent · 打开 ${stat.launchCount} 次", style = MaterialTheme.typography.labelMedium,
                    color = colors.onSurfaceVariant)
            }
        }
    }
}
