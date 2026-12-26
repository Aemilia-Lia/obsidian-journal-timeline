package com.journalchime.app.domain

import com.journalchime.app.journal.JournalCoordinator
import com.journalchime.app.model.JournalConfig
import com.journalchime.app.model.TodoReminderItem
import com.journalchime.app.ui.MainViewModel
import com.journalchime.app.ui.TtsVoiceOption
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class JournalEnginesTest {

    private val zone = ZoneId.of("Asia/Shanghai")
    private val today = LocalDate.of(2026, 12, 26)

    @Test
    fun protectedPathsAreAlwaysExcluded() {
        assertTrue(JournalFileLocator.isProtectedRelativePath("自由笔记/2026-12-26.md"))
        assertTrue(JournalFileLocator.isProtectedRelativePath("日记/Notes/2026-12-26.md"))
        assertTrue(JournalFileLocator.isProtectedRelativePath("日记/2026/可能箱/2026-12-26.md"))
        assertFalse(JournalFileLocator.isProtectedRelativePath("日记/2026/12/2026-12-26.md"))
    }

    @Test
    fun parsesRemindersFiltersTagsAndMatchesCompletedEvents() {
        val diary = """
            ---
            date: 2026-12-26
            ---
            ## 时间轴
            - [ ] [每日] 喝水 0900 (T=5
            - [ ] [1/3] 拉伸 10:30（T
            - [ ] [2/3] 浇花 1100 (T
            - [ ] [3] 交房租 1200 (T
            - [ ] [2026-12-27] 明天开会 1400 (T
            - [ ] 复盘1)2)=1500)1800-1900) (T=10
            - [ ] 吃午饭 .1300 (T=15
            - [x] 晨跑 0800 (T

            08 05晨跑00
            15 00.20复盘1)00
        """.trimIndent()

        val items = JournalTodoEngine.collectTodayTodoReminders(diary, today)
        assertEquals(4, items.size)

        // 08:55 喝水
        assertEquals("喝水", items[0].displayTitle)
        assertEquals("08:55", items[0].triggerTime)
        assertEquals("09:00", items[0].targetTime)
        assertEquals("start", items[0].mode)

        // 10:29 拉伸
        assertEquals("拉伸", items[1].displayTitle)
        assertEquals("10:29", items[1].triggerTime)

        // 12:45 吃午饭 (end mode)
        assertEquals("吃午饭", items[2].displayTitle)
        assertEquals("12:45", items[2].triggerTime)
        assertEquals("end", items[2].mode)

        // 17:50 复盘2) (1) already completed in timeline)
        assertEquals("复盘2)", items[3].displayTitle)
        assertEquals("17:50", items[3].triggerTime)
    }

    @Test
    fun bareStartWithImmediateNamedEndDoesNotStealLaterPlan() {
        val diary = """
            ## 时间轴
            - [ ] 喝药:午后 1330 (T=5
            - [ ] 蛋白粉 1200 (T

            11 59
            12 .08蛋白粉00
            13 喝药:午后30
        """.trimIndent()

        val items = JournalTodoEngine.collectTodayTodoReminders(diary, today)
        assertEquals(1, items.size)
        assertEquals("喝药:午后", items[0].displayTitle)
        assertEquals("13:25", items[0].triggerTime)
    }

    @Test
    fun mergesMultipleDueItemsInSameMinuteAndFormatsSpeech() {
        val diary = """
            ## 时间轴
            - [ ] 吃药 1400 (T=5
            - [ ] 开会 1405 (T=10
        """.trimIndent()

        val nowMillis = today.atTime(13, 55, 0).atZone(zone).toInstant().toEpochMilli()
        val eval = JournalTodoEngine.evaluateNow(
            todayContent = diary,
            todayDate = today,
            prevContent = null,
            sentIds = emptySet(),
            nowMillis = nowMillis,
            catchupGraceMinutes = 2,
            zoneId = zone
        )

        assertEquals(2, eval.dueItems.size)
        assertTrue(eval.notificationText.contains("「吃药」"))
        assertTrue(eval.notificationText.contains("「开会」"))
        assertTrue(eval.speechText.startsWith("有2条待办提醒："))
        assertNull(eval.nextTriggerAtMillis)
    }

    @Test
    fun hourlyReminderHandlesQuietWindowThresholdAndCooldown() {
        val cfg = JournalConfig(
            hourlyEnabled = true,
            hourlyThresholdMinutes = 60,
            hourlyRepeatMinutes = 15,
            hourlyQuietEnabled = true,
            hourlyQuietStartHour = 23,
            hourlyQuietStartMinute = 0,
            hourlyQuietEndHour = 8,
            hourlyQuietEndMinute = 0
        )

        // 1. Quiet hours (23:30) -> skip and align next trigger to 08:00:05 next day
        val quietNow = today.atTime(23, 30, 0).atZone(zone).toInstant().toEpochMilli()
        val dQuiet = JournalHourlyEngine.evaluate(
            config = cfg,
            todayDate = today,
            todayDiaryModifiedAt = today.atTime(20, 0, 0).atZone(zone).toInstant().toEpochMilli(),
            existingState = JournalHourlyEngine.HourlyState(),
            nowMillis = quietNow,
            zoneId = zone
        )
        assertEquals(JournalHourlyEngine.Action.SKIP_QUIET, dQuiet.action)
        val expectedResume = today.plusDays(1).atTime(8, 0, 5).atZone(zone).toInstant().toEpochMilli()
        assertEquals(expectedResume, dQuiet.nextTriggerAtMillis)

        // 2. Over threshold (11:10 vs mtime 10:00) -> NOTIFY
        val mtime = today.atTime(10, 0, 0).atZone(zone).toInstant().toEpochMilli()
        val dueNow = today.atTime(11, 10, 0).atZone(zone).toInstant().toEpochMilli()
        val dNotify = JournalHourlyEngine.evaluate(
            config = cfg,
            todayDate = today,
            todayDiaryModifiedAt = mtime,
            existingState = JournalHourlyEngine.HourlyState(),
            nowMillis = dueNow,
            zoneId = zone
        )
        assertEquals(JournalHourlyEngine.Action.NOTIFY, dNotify.action)
        assertTrue(dNotify.notificationBody.contains("1小时10分钟"))
        assertNotNull(dNotify.nextTriggerAtMillis)

        // 3. Within repeat cooldown (11:15) -> SKIP_COOLDOWN
        val coolNow = today.atTime(11, 15, 0).atZone(zone).toInstant().toEpochMilli()
        val dCool = JournalHourlyEngine.evaluate(
            config = cfg,
            todayDate = today,
            todayDiaryModifiedAt = mtime,
            existingState = dNotify.updatedState,
            nowMillis = coolNow,
            zoneId = zone
        )
        assertEquals(JournalHourlyEngine.Action.SKIP_COOLDOWN, dCool.action)
    }

    @Test
    fun privacyModeHidesTitlesInSpeechWhileKeepingNotificationDetails() {
        val secretItem1 = TodoReminderItem(
            id = "2026-12-26|start|14:00|13:55|私密体检",
            date = "2026-12-26",
            title = "私密体检",
            displayTitle = "私密体检",
            linkMarker = null,
            mode = "start",
            targetMin = 14 * 60,
            targetTime = "14:00",
            leadMinutes = 5,
            triggerMin = 13 * 60 + 55,
            triggerTime = "13:55"
        )
        val secretItem2 = TodoReminderItem(
            id = "2026-12-26|start|14:00|13:55|给妈妈打电话",
            date = "2026-12-26",
            title = "给妈妈打电话",
            displayTitle = "给妈妈打电话",
            linkMarker = null,
            mode = "start",
            targetMin = 14 * 60,
            targetTime = "14:00",
            leadMinutes = 5,
            triggerMin = 13 * 60 + 55,
            triggerTime = "13:55"
        )
        val secretItem3 = TodoReminderItem(
            id = "2026-12-26|start|14:05|13:55|心理咨询",
            date = "2026-12-26",
            title = "心理咨询",
            displayTitle = "心理咨询",
            linkMarker = null,
            mode = "start",
            targetMin = 14 * 60 + 5,
            targetTime = "14:05",
            leadMinutes = 10,
            triggerMin = 13 * 60 + 55,
            triggerTime = "13:55"
        )

        // Single item: before target (left > 0), exact (left == 0), and overdue (left < 0)
        val beforeSpeech = JournalTodoEngine.formatSpeechText(listOf(secretItem1), 13 * 60 + 55, privacyMode = true)
        assertEquals("待办还有5分钟。", beforeSpeech)
        assertFalse(beforeSpeech.contains("私密体检"))

        val exactSpeech = JournalTodoEngine.formatSpeechText(listOf(secretItem1), 14 * 60, privacyMode = true)
        assertEquals("待办时间到了。", exactSpeech)
        assertFalse(exactSpeech.contains("私密体检"))

        val lateSpeech = JournalTodoEngine.formatSpeechText(listOf(secretItem1), 14 * 60 + 2, privacyMode = true)
        assertEquals("待办时间已过2分钟。", lateSpeech)
        assertFalse(lateSpeech.contains("私密体检"))

        // Multiple items with identical left minutes
        val multiSameBefore = JournalTodoEngine.formatSpeechText(listOf(secretItem1, secretItem2), 13 * 60 + 55, privacyMode = true)
        assertEquals("有2条待办，还有5分钟。", multiSameBefore)
        assertFalse(multiSameBefore.contains("私密体检"))
        assertFalse(multiSameBefore.contains("给妈妈打电话"))

        val multiSameExact = JournalTodoEngine.formatSpeechText(listOf(secretItem1, secretItem2), 14 * 60, privacyMode = true)
        assertEquals("有2条待办，时间到了。", multiSameExact)

        val multiSameLate = JournalTodoEngine.formatSpeechText(listOf(secretItem1, secretItem2), 14 * 60 + 3, privacyMode = true)
        assertEquals("有2条待办，已过3分钟。", multiSameLate)

        // Multiple items with distinct left minutes
        val multiMixed = JournalTodoEngine.formatSpeechText(listOf(secretItem1, secretItem3), 13 * 60 + 55, privacyMode = true)
        assertEquals("有2条待办：还有5分钟；还有10分钟。", multiMixed)
        assertFalse(multiMixed.contains("私密体检"))
        assertFalse(multiMixed.contains("心理咨询"))

        // End-to-end via evaluateNow(..., privacyMode = true): speech hides title, notification keeps title
        val diary = """
            ## 时间轴
            - [ ] 吃药 1400 (T=5
            - [ ] 开会 1405 (T=10
        """.trimIndent()
        val nowMillis = today.atTime(13, 55, 0).atZone(zone).toInstant().toEpochMilli()
        val eval = JournalTodoEngine.evaluateNow(
            todayContent = diary,
            todayDate = today,
            prevContent = null,
            sentIds = emptySet(),
            nowMillis = nowMillis,
            catchupGraceMinutes = 2,
            zoneId = zone,
            privacyMode = true
        )
        assertEquals(2, eval.dueItems.size)
        assertTrue(eval.notificationText.contains("「吃药」"))
        assertTrue(eval.notificationText.contains("「开会」"))
        assertEquals("有2条待办：还有5分钟；还有10分钟。", eval.speechText)
        assertFalse(eval.speechText.contains("吃药"))
        assertFalse(eval.speechText.contains("开会"))
    }

    @Test
    fun triggerSourceLabelsAreMappedToChinese() {
        assertEquals("待办闹钟", JournalCoordinator.formatTriggerSourceLabel("todo-alarm"))
        assertEquals("超期闹钟", JournalCoordinator.formatTriggerSourceLabel("hourly-alarm"))
        assertEquals("零点换日", JournalCoordinator.formatTriggerSourceLabel("midnight-00:00"))
        assertEquals("文件实时监听", JournalCoordinator.formatTriggerSourceLabel("file-observer"))
        assertEquals("息屏补检", JournalCoordinator.formatTriggerSourceLabel("screen-off"))
        assertEquals("后台定期巡检", JournalCoordinator.formatTriggerSourceLabel("periodic-worker"))
        assertEquals("后台定期巡检", JournalCoordinator.formatTriggerSourceLabel("periodic-15m"))
        assertEquals("手动同步", JournalCoordinator.formatTriggerSourceLabel("manual-button"))
        assertEquals("手动同步", JournalCoordinator.formatTriggerSourceLabel("manual"))
        assertEquals("设置更新", JournalCoordinator.formatTriggerSourceLabel("settings-updated"))
        assertEquals("启动同步", JournalCoordinator.formatTriggerSourceLabel("app-init"))
        assertEquals("切回刷新", JournalCoordinator.formatTriggerSourceLabel("resume"))
        assertEquals("开机自启", JournalCoordinator.formatTriggerSourceLabel("boot"))
        assertEquals("开机自启", JournalCoordinator.formatTriggerSourceLabel("system-android.intent.action.BOOT_COMPLETED"))
        assertEquals("系统触发", JournalCoordinator.formatTriggerSourceLabel("unknown-internal-source"))
        assertEquals("系统触发", JournalCoordinator.formatTriggerSourceLabel(""))
    }

    @Test
    fun offlineVoiceCodeExtractionAndLabelDeduplication() {
        assertEquals("ccc", MainViewModel.extractVoiceCode("cmn-cn-x-ccc-local"))
        assertEquals("ccd", MainViewModel.extractVoiceCode("cmn-cn-x-ccd-local"))
        assertEquals("adh", MainViewModel.extractVoiceCode("zh-cn-x-adh-local#female_1"))
        assertEquals("SMTf00", MainViewModel.extractVoiceCode("zh-CN-SMTf00"))
        assertEquals("标准", MainViewModel.extractVoiceCode("zh-CN-language"))

        val duplicated = listOf(
            TtsVoiceOption("zh-CN-language", "中文(简体) · 标准 (离线)", isOffline = true, isChinese = true),
            TtsVoiceOption("zh-CN-local", "中文(简体) · 标准 (离线)", isOffline = true, isChinese = true),
            TtsVoiceOption("cmn-cn-x-ccc-local", "中文(简体) · ccc (离线)", isOffline = true, isChinese = true)
        )
        val unique = MainViewModel.disambiguateVoiceOptions(duplicated)
        assertEquals(3, unique.map { it.label }.toSet().size)
        assertEquals("中文(简体) · 标准 (离线) #1", unique[0].label)
        assertEquals("中文(简体) · 标准 (离线) #2", unique[1].label)
        assertEquals("中文(简体) · ccc (离线)", unique[2].label)
    }
}
