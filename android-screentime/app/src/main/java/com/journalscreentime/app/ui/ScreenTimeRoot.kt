package com.journalscreentime.app.ui

import android.content.ActivityNotFoundException
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Timelapse
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.journalscreentime.app.core.AuditDiscrepancy
import com.journalscreentime.app.core.UsageTimelineEngine.aggregateRanking
import com.journalscreentime.app.core.WeekSummary
import com.journalscreentime.app.data.ScreenTimeRepository
import com.journalscreentime.app.data.SyncStatus
import com.journalscreentime.app.data.UsagePermissionHelper
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate

private val light = lightColorScheme(
    primary = Color(0xFF006B5B), onPrimary = Color.White, primaryContainer = Color(0xFFB2F1DC),
    onPrimaryContainer = Color(0xFF00392F), secondaryContainer = Color(0xFFCBEEE2),
    onSecondaryContainer = Color(0xFF00483A), tertiary = Color(0xFFC05024),
    background = Color(0xFFF1F5F3), onBackground = Color(0xFF152622),
    surface = Color.White, onSurface = Color(0xFF162420),
    surfaceVariant = Color(0xFFE2EBE7), onSurfaceVariant = Color(0xFF4A6058),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF8FBF9),
    surfaceContainer = Color(0xFFF3F7F5),
    surfaceContainerHigh = Color(0xFFEDF3F0),
    surfaceContainerHighest = Color(0xFFE5EEEA),
    outline = Color(0xFF748A81), outlineVariant = Color(0xFFC6D5CE)
)
private val dark = darkColorScheme(
    primary = Color(0xFF72DFC4), onPrimary = Color(0xFF00382D), primaryContainer = Color(0xFF005043),
    onPrimaryContainer = Color(0xFFABF3DC), secondaryContainer = Color(0xFF224C40),
    onSecondaryContainer = Color(0xFFB4F0DE), tertiary = Color(0xFFFFAC7D),
    background = Color(0xFF0D1513), onBackground = Color(0xFFE4EFEB),
    surface = Color(0xFF17211E), onSurface = Color(0xFFE4EFEB),
    surfaceVariant = Color(0xFF30403A), onSurfaceVariant = Color(0xFFB3C8C0),
    surfaceContainerLowest = Color(0xFF0B1210),
    surfaceContainerLow = Color(0xFF131C19),
    surfaceContainer = Color(0xFF17221F),
    surfaceContainerHigh = Color(0xFF1E2B27),
    surfaceContainerHighest = Color(0xFF273631),
    outline = Color(0xFF7F948C), outlineVariant = Color(0xFF384A44)
)

internal data class Report(
    val week: WeekSummary,
    val archived: Set<LocalDate>,
    val archivedDurations: Map<LocalDate, Long>,
    val names: Map<String, String>,
    val home: Set<String>,
    val recent: List<String>,
    val discrepancies: List<AuditDiscrepancy> = emptyList()
)

@Composable
fun ScreenTimeRoot(repo: ScreenTimeRepository, resumeCount: Int, clockMs: Long) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var manual by remember { mutableIntStateOf(0) }
    var allowed by remember { mutableStateOf<Boolean?>(null) }
    var today by remember { mutableStateOf(LocalDate.now()) }
    var date by rememberSaveable { mutableStateOf(today) }
    var weekly by rememberSaveable { mutableStateOf(false) }
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val config by repo.config.collectAsState()
    var filter by remember { mutableStateOf(repo.filter) }
    var newestFirst by remember { mutableStateOf(repo.newestFirst) }
    var snapshot by remember { mutableLongStateOf(0L) }
    var busy by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var report by remember(date) { mutableStateOf<Report?>(null) }

    var syncStatus by remember { mutableStateOf(SyncStatus.unbound) }
    var syncingCount by remember { mutableIntStateOf(0) }
    val syncing = syncingCount > 0
    var pendingTree by rememberSaveable { mutableStateOf<Uri?>(null) }
    var forceSync by rememberSaveable { mutableStateOf(false) }
    var showSync by rememberSaveable { mutableStateOf(false) }
    val treePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            pendingTree = uri
            manual++
        }
    }

    fun notify(message: String) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            snackbar.showSnackbar(message)
        }
    }

    val current = LocalDate.now()
    LaunchedEffect(resumeCount, manual, current) {
        if (resumeCount == 0) return@LaunchedEffect
        busy = true
        failure = null
        if (date == today || date > current) date = current
        today = current
        try {
            allowed = withContext(Dispatchers.IO) { UsagePermissionHelper.hasAccess(context) }
            if (allowed == true) {
                withContext(Dispatchers.IO) { repo.syncRecent() }
                snapshot = System.currentTimeMillis()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: SecurityException) {
            allowed = false
        } catch (_: Exception) {
            failure = "无法更新屏幕时间，请检查授权和可用存储空间。"
        } finally {
            busy = false
        }
    }

    // 仓库授权、目录选择和写入独立于使用情况权限检查，失败时仍可查看本机归档。
    LaunchedEffect(snapshot) {
        if (snapshot == 0L) return@LaunchedEffect
        syncingCount++
        val selected = pendingTree
        val force = forceSync
        try {
            syncStatus = withContext(Dispatchers.IO) { repo.syncLedger(force = force, selectedTree = selected) }
            if (selected != null || force) showSync = true
            pendingTree = null
            forceSync = false
        } finally {
            syncingCount = (syncingCount - 1).coerceAtLeast(0)
        }
    }

    LaunchedEffect(date, snapshot, allowed) {
        if (snapshot == 0L || allowed != true) return@LaunchedEffect
        val selected = date
        try {
            report = withContext(Dispatchers.IO) {
                val week = repo.week(selected)
                val durations = repo.archivedDurations()
                val home = repo.metadata.homePackages()
                val recentSessions = (0L..6L).flatMap { offset ->
                    val key = today.minusDays(offset)
                    val index = key.toEpochDay() - week.monday.toEpochDay()
                    if (index in 0L..6L) week.days[index.toInt()].sessions else repo.day(key).sessions
                }
                val recent = aggregateRanking(recentSessions, systemPackages = home)
                    .filter { it.launchCount > 0 }.map { it.packageName }
                val discrepancies = runCatching { repo.auditDay(selected, home) }.getOrDefault(emptyList())
                val packages = week.sessions.flatMap { it.appSlices }.map { it.packageName }.toSet() +
                    recent + discrepancies.map { it.packageName }
                Report(
                    week, durations.keys, durations, packages.associateWith(repo.metadata::name),
                    home, recent, discrepancies
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failure = "无法读取本机归档，请重试。"
        }
    }

    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) dark else light) {
        Scaffold(snackbarHost = { SnackbarHost(snackbar) }) { padding ->
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                val data = report
                when {
                    failure != null -> Column(Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(failure.orEmpty())
                        Button(onClick = { manual++ }) { Text("重试") }
                    }
                    allowed == false -> PermissionGuide {
                        if (!UsagePermissionHelper.openSettings(context)) notify("请在系统设置中搜索「使用情况访问权限」")
                    }
                    allowed != true || data == null -> CircularProgressIndicator()
                    else -> {
                        val day = data.week.days[date.dayOfWeek.value - 1]
                        val sessions = if (weekly) data.week.sessions else day.sessions
                        val stats = remember(sessions, filter, data.home) {
                            aggregateRanking(sessions, filter, data.home)
                        }
                        Dashboard(
                            data, date, today, weekly, clockMs, busy, repo.metadata, stats,
                            filter, newestFirst,
                            onMode = { weekly = it },
                            onDate = { date = it },
                            onFilter = { filter = it; repo.filter = it },
                            onSort = { newestFirst = !newestFirst; repo.newestFirst = newestFirst },
                            onRefresh = { manual++ },
                            syncStatus = syncStatus, syncing = syncing, showSync = showSync,
                            onToggleSync = { showSync = !showSync },
                            onBind = {
                                try {
                                    treePicker.launch(null)
                                } catch (_: ActivityNotFoundException) {
                                    syncStatus = SyncStatus.pickerError
                                } catch (_: SecurityException) {
                                    syncStatus = SyncStatus.pickerError
                                }
                            },
                            onSync = { forceSync = true; manual++ },
                            tab = tab, onTab = { tab = it }, config = config,
                            onSave = { pkg, label, item, categoryId, classify ->
                                scope.launch {
                                    syncingCount++
                                    try {
                                        syncStatus = withContext(Dispatchers.IO) {
                                            repo.saveBinding(pkg, label, item, categoryId, classify)
                                        }
                                        when {
                                            syncStatus.error -> showSync = true
                                            !syncStatus.bound -> notify("已保存在本机，绑定日记库后同步")
                                            else -> notify(if (item == null) "已清除绑定并同步" else "已保存绑定并同步")
                                        }
                                    } finally {
                                        syncingCount = (syncingCount - 1).coerceAtLeast(0)
                                    }
                                }
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PermissionGuide(grant: () -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Icon(Icons.Rounded.Timelapse, null, Modifier.size(64.dp), tint = MaterialTheme.colorScheme.primary)
        Text("屏幕时间", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
        Text("查看每一次亮屏、应用切换和一周使用时长。")
        Text("只需开启「使用情况访问权限」。记录保存在本机，绑定日记库后会同步手机底账。纯离线，无广告，不使用无障碍服务，也没有常驻后台。",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (Build.VERSION.SDK_INT < 28) {
            Text("当前系统可能不提供亮屏事件，部分记录会缺失。")
        }
        Button(onClick = grant, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
            Text("开启使用情况访问权限")
        }
    }
}
