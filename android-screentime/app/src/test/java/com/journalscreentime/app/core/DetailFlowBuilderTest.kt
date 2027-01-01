package com.journalscreentime.app.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DetailFlowBuilderTest {
    private val base = 1_700_000_000_000L
    private fun min(m: Long) = base + m * 60_000L
    private fun sec(s: Long) = base + s * 1_000L

    @Test
    fun filtersLauncherSystemUiAndLockScreenOnlySessions() {
        val sessions = listOf(
            ScreenSession(min(0), min(1), emptyList()),
            ScreenSession(
                min(2), min(6),
                listOf(
                    AppSlice("com.oplus.launcher", min(2), min(3)),
                    AppSlice("com.android.systemui", min(3), min(4)),
                    AppSlice("com.custom.home", min(4), min(6))
                )
            )
        )
        assertTrue(DetailFlowBuilder.build(sessions, setOf("com.custom.home")).isEmpty())
    }

    @Test
    fun keepsSingleAppIntactAcrossFilteredSystemUiInterruptions() {
        val sessions = listOf(
            ScreenSession(
                min(0), min(25),
                listOf(
                    AppSlice("com.app.reader", min(0), min(10)),
                    AppSlice("com.oppo.launcher", min(10), sec(603)),
                    AppSlice("com.app.reader", sec(603), min(25))
                )
            )
        )
        val groups = DetailFlowBuilder.build(sessions)
        assertEquals(1, groups.size)
        val group = groups.single()
        assertEquals(min(0), group.startMs)
        assertEquals(min(25), group.endMs)
        assertEquals(2, group.slices.size)
        assertEquals(25 * 60_000L - 3_000L, group.activeDurationMs)
    }

    @Test
    fun absorbsShortTailBeforeGapAndShortHeadAfterGapWhileKeepingSporadicSolo() {
        val sessions = listOf(
            // 连续 8 分钟 + 短息屏 1 分钟 + 1 分钟短尾（空档左边）-> 合并进上一行
            ScreenSession(min(0), min(8), listOf(AppSlice("com.app.video", min(0), min(8)))),
            ScreenSession(min(9), min(10), listOf(AppSlice("com.app.chat", min(9), min(10)))),
            // 隔 40 分钟息屏空档后的孤立零星亮屏 -> 独占一行
            ScreenSession(min(50), min(51), listOf(AppSlice("com.app.delivery", min(50), min(51)))),
            // 再隔 49 分钟空档后：1 分钟短开头（空档右边）+ 短息屏 1 分钟 + 10 分钟连续使用 -> 合并进下一行
            ScreenSession(min(100), min(101), listOf(AppSlice("com.app.chat", min(100), min(101)))),
            ScreenSession(min(102), min(112), listOf(AppSlice("com.app.read", min(102), min(112))))
        )
        val groups = DetailFlowBuilder.build(sessions)
        assertEquals(3, groups.size)
        assertEquals(min(0), groups[0].startMs)
        assertEquals(min(10), groups[0].endMs)
        assertEquals(9 * 60_000L, groups[0].activeDurationMs)
        assertEquals(min(50), groups[1].startMs)
        assertEquals(min(51), groups[1].endMs)
        assertEquals(60_000L, groups[1].activeDurationMs)
        assertEquals(min(100), groups[2].startMs)
        assertEquals(min(112), groups[2].endMs)
        assertEquals(11 * 60_000L, groups[2].activeDurationMs)
    }

    @Test
    fun requiresFullFiveMinutesActiveDurationAndAbsorbsShortClusterTail() {
        val sessions = listOf(
            ScreenSession(
                min(0), min(10),
                listOf(
                    AppSlice("com.app.a", sec(0), sec(140)),
                    AppSlice("com.app.b", sec(180), sec(330)), // 跨度 330s 但有效仅 290s (<300s)
                    AppSlice("com.app.c", sec(330), sec(420)), // 累计 380s (>=300s)
                    AppSlice("com.app.d", sec(420), sec(540))  // 残尾 120s (<300s) 并入上一行
                )
            )
        )
        val groups = DetailFlowBuilder.build(sessions)
        val single = groups.single()
        assertEquals(4, single.slices.size)
        assertEquals(500_000L, single.activeDurationMs)
    }

    @Test
    fun fullDayRapidSwitchingAndSporadicBurstsNeverExceed288Rows() {
        val slices = (0 until 1440).map { minute ->
            AppSlice("com.app.${minute % 7}", min(minute.toLong()), min(minute + 1L))
        }
        val groups = DetailFlowBuilder.build(listOf(ScreenSession(min(0), min(1440), slices)))
        assertEquals(288, groups.size)
        assertEquals(1440 * 60_000L, groups.sumOf { it.activeDurationMs })
        assertTrue(groups.all { it.activeDurationMs >= DetailFlowBuilder.MIN_ROW_ACTIVE_MS })

        val sporadic = (0 until 278).map { i ->
            val start = base + i * 310_000L
            ScreenSession(start, start + 10_000L,
                listOf(AppSlice("com.app.chat", start, start + 10_000L)))
        }
        val sporadicGroups = DetailFlowBuilder.build(sporadic)
        assertEquals(278, sporadicGroups.size)
        assertTrue(sporadicGroups.size <= 288)
    }

    @Test
    fun filtersSubThreeSecondTransientSlicesWithoutSplittingAppBlockOrCreatingMicroRows() {
        val sessions = listOf(
            // 10 分钟连续阅读中间插入 200ms 瞬态闪切：过滤后仍归为同一原子块
            ScreenSession(
                min(0), min(10),
                listOf(
                    AppSlice("com.app.reader", min(0), min(5)),
                    AppSlice("com.app.flash", min(5), min(5) + 200L),
                    AppSlice("com.app.reader", min(5) + 200L, min(10))
                )
            ),
            // 隔 10 分钟后的孤立 500ms 瞬态闪屏与 2999ms 边界片均过滤，不生成碎行
            ScreenSession(
                min(20), min(20) + 500L,
                listOf(AppSlice("com.app.glitch", min(20), min(20) + 500L))
            ),
            ScreenSession(
                min(30), min(30) + 2_999L,
                listOf(AppSlice("com.app.short", min(30), min(30) + 2_999L))
            ),
            // 恰好 3000ms 的有效片段予以保留
            ScreenSession(
                min(40), min(40) + 3_000L,
                listOf(AppSlice("com.app.valid", min(40), min(40) + 3_000L))
            )
        )
        val groups = DetailFlowBuilder.build(sessions)
        assertEquals(2, groups.size)
        assertEquals(min(0), groups[0].startMs)
        assertEquals(min(10), groups[0].endMs)
        assertEquals(2, groups[0].slices.size)
        assertTrue(groups[0].slices.all { it.packageName == "com.app.reader" })
        assertEquals(10 * 60_000L - 200L, groups[0].activeDurationMs)

        assertEquals(min(40), groups[1].startMs)
        assertEquals(min(40) + 3_000L, groups[1].endMs)
        assertEquals("com.app.valid", groups[1].slices.single().packageName)
        assertEquals(3_000L, groups[1].activeDurationMs)
    }
}
