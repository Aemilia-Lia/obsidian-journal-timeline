package com.journalscreentime.app.core

data class DetailFlowGroup(
    val startMs: Long,
    val endMs: Long,
    val activeDurationMs: Long,
    val slices: List<AppSlice>
)

object DetailFlowBuilder {
    const val MIN_ROW_ACTIVE_MS = 5 * 60 * 1000L
    const val GAP_SPLIT_MS = 5 * 60 * 1000L
    const val MIN_ROW_SPAN_MS = MIN_ROW_ACTIVE_MS
    const val MIN_SLICE_DURATION_MS = 3_000L

    private data class AppBlock(
        val startMs: Long,
        val endMs: Long,
        val activeMs: Long,
        val packageName: String,
        val slices: MutableList<AppSlice>
    )

    private data class MutableGroup(
        val startMs: Long,
        var endMs: Long,
        var activeMs: Long,
        val slices: MutableList<AppSlice>
    )

    /**
     * 按统一「明细流水」口径聚合当日有效应用记录：
     * 1. 过滤系统桌面、系统界面、最近任务、无有效应用切片的纯锁屏查看会话及 <3 秒瞬态短切片；
     * 2. 以 >=5 分钟息屏空档划分活跃簇；簇内连续同一应用归为不可切断的原子应用块，以应用切换为边界；
     * 3. 簇内按累计有效活跃时长 >=5 分钟切分，空档左侧残尾（<5 分钟）并入上一行，空档右侧短开头自动并入下一行；
     * 4. 前后均隔 >=5 分钟空档且总活跃 <5 分钟的零星亮屏独占一行（全天理论上限严格 <=288 行）。
     */
    fun build(
        sessions: List<ScreenSession>,
        homePackages: Set<String> = emptySet(),
        minRowActiveMs: Long = MIN_ROW_ACTIVE_MS,
        gapSplitMs: Long = GAP_SPLIT_MS,
        minSliceDurationMs: Long = MIN_SLICE_DURATION_MS
    ): List<DetailFlowGroup> {
        val minSlice = minSliceDurationMs.coerceAtLeast(1L)
        val slices = mutableListOf<AppSlice>()
        for (session in sessions) {
            for (slice in session.appSlices) {
                if (slice.durationMs < minSlice) continue
                val pkg = slice.packageName
                if (pkg.isBlank() || UsageTimelineEngine.isSystemUi(pkg, homePackages)) continue
                slices.add(slice)
            }
        }
        if (slices.isEmpty()) return emptyList()
        slices.sortBy { it.startMs }

        val minActive = minRowActiveMs.coerceAtLeast(1L)
        val gapThreshold = gapSplitMs.coerceAtLeast(1L)

        val clusters = mutableListOf<MutableList<AppSlice>>()
        var clusterEnd = slices[0].endMs
        var currentCluster = mutableListOf(slices[0])
        for (i in 1 until slices.size) {
            val slice = slices[i]
            if (slice.startMs - clusterEnd >= gapThreshold) {
                clusters.add(currentCluster)
                currentCluster = mutableListOf(slice)
                clusterEnd = slice.endMs
            } else {
                currentCluster.add(slice)
                clusterEnd = maxOf(clusterEnd, slice.endMs)
            }
        }
        clusters.add(currentCluster)

        val result = mutableListOf<DetailFlowGroup>()
        for (cluster in clusters) {
            val blocks = mutableListOf<AppBlock>()
            for (slice in cluster) {
                val last = blocks.lastOrNull()
                if (last != null && last.packageName == slice.packageName) {
                    last.slices.add(slice)
                    blocks[blocks.lastIndex] = last.copy(
                        endMs = maxOf(last.endMs, slice.endMs),
                        activeMs = last.activeMs + slice.durationMs
                    )
                } else {
                    blocks.add(AppBlock(slice.startMs, slice.endMs, slice.durationMs, slice.packageName, mutableListOf(slice)))
                }
            }

            val clusterGroups = mutableListOf<MutableGroup>()
            val pending = mutableListOf<AppSlice>()
            var rowStart = 0L
            var rowEnd = 0L
            var rowActive = 0L

            fun pushRow() {
                if (pending.isEmpty()) return
                clusterGroups.add(MutableGroup(rowStart, rowEnd, rowActive, pending.toMutableList()))
                pending.clear()
                rowActive = 0L
            }

            for (block in blocks) {
                if (pending.isNotEmpty() && rowActive >= minActive) {
                    pushRow()
                }
                if (pending.isEmpty()) {
                    rowStart = block.startMs
                    rowEnd = block.endMs
                } else {
                    rowEnd = maxOf(rowEnd, block.endMs)
                }
                pending.addAll(block.slices)
                rowActive += block.activeMs
            }

            if (pending.isNotEmpty()) {
                if (clusterGroups.isNotEmpty() && rowActive < minActive) {
                    // 空档左侧的短残尾直接并入上一行。
                    val prev = clusterGroups.last()
                    prev.endMs = maxOf(prev.endMs, rowEnd)
                    prev.activeMs += rowActive
                    prev.slices.addAll(pending)
                } else {
                    pushRow()
                }
            }

            for (g in clusterGroups) {
                result.add(DetailFlowGroup(g.startMs, g.endMs, g.activeMs, g.slices.toList()))
            }
        }
        return result
    }
}
