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

    private fun writingTriggers(row: String, tasks: String = "- [ ] 写作0910.0930(T=5"): List<String> {
        val diary = "## 时间轴\n$tasks\n\n09 $row\n\n---"
        return JournalTodoEngine.collectTodayTodoReminders(diary, today).map { it.triggerTime }
    }

    @Test
    fun manuallyCheckedPlanStillMakesAnUnclaimedCrossHourRecordAmbiguous() {
        for (status in listOf(" ", "x")) {
            val tasks = "- [$status] 写作0810\n- [ ] 写作1020(T"
            assertEquals(listOf("10:19"), writingTriggers("05.15写作\n10 写作20", tasks))
        }
    }

    @Test
    fun sameHourAndExactMatchesLeaveOnlyOneCrossHourCandidate() {
        for (status in listOf(" ", "x")) {
            for (early in listOf("10.15写作", "10.15写作10")) {
                val diary = "## 时间轴\n- [$status] 写作0810\n- [ ] 写作1020(T\n\n" +
                    "08 $early\n09 05.15写作\n10 写作20\n\n---"
                assertTrue(diary, JournalTodoEngine.collectTodayTodoReminders(diary, today).isEmpty())
            }
        }
    }

    @Test
    fun invalidRangeAndEndHintsCannotSeedMinuteGroups() {
        for (time in listOf("10.30", ".30")) {
            for (body in listOf("{甲,}", "{，甲}", "{甲>}", "{甲A)}", "{甲;乙}", "{=甲}", "{甲", "{{甲}}")) {
                val row = "$time$body .40{写作10m}"
                assertEquals(row, listOf("09:44"), writingTriggers(row, "- [ ] 写作0945(T"))
            }
        }
        assertEquals(listOf("09:44"), writingTriggers(".00{} .40{写作10m}", "- [ ] 写作0945(T"))
    }

    @Test
    fun validRangeAndEndHintsSeedMinuteGroups() {
        for (time in listOf("10.30", ".30")) {
            for (body in listOf("{}", "{甲，乙；=甲:细,乙→+,丙>丁,-戊}")) {
                val row = "$time$body .40{写作10m}"
                assertEquals(row, emptyList<String>(), writingTriggers(row, "- [ ] 写作0945(T"))
            }
        }
    }

    @Test
    fun invalidOpenHintStillConsumesItsClosingPoint() {
        assertEquals(listOf("09:44"), writingTriggers("10{甲>} .30 写作45", "- [ ] 写作0945(T"))
    }

    @Test
    fun unfinishedHintsBlockMinuteGroupsWithOmittedStarts() {
        for (hint in listOf("10{}", "int", "int{甲,乙}")) {
            val diary = "## 时间轴\n- [ ] 读书 0800 (T\n\n08 00.30吃早饭\n" +
                "09 $hint {读书10m/刷手机10m} .30\n\n---"
            assertEquals(hint, listOf("07:59"), JournalTodoEngine.collectTodayTodoReminders(diary, today).map { it.triggerTime })
        }
    }

    @Test
    fun bareIntBlocksImplicitStartsAndIgnoresReversedCloses() {
        for (hint in listOf("int", "int{}", "int{甲,乙}")) {
            for (tail in listOf(".40写作", "int写作 45.50走路", ".40{写作10m}", ".05 .40写作")) {
                val row = "00.10早餐 $hint $tail"
                assertEquals(row, listOf("09:44"), writingTriggers(row, "- [ ] 写作0945(T"))
            }
        }
    }

    @Test
    fun bareIntReleasesStandaloneClosesAndExplicitStarts() {
        for (hint in listOf("int", "int{}", "int{甲,乙}")) {
            for (tail in listOf(".30 写作45", "30. 写作45", "20.30散步 .40{写作10m}")) {
                val row = "00.10早餐 $hint $tail"
                assertEquals(row, emptyList<String>(), writingTriggers(row, "- [ ] 写作0945(T"))
            }
        }
    }

    @Test
    fun invalidIntHintsAndRealMinuteGroupsDoNotOpenPlaceholders() {
        for (row in listOf("00.10早餐 int{甲>} .40写作", "00.10早餐 int{写作10m} 20.30散步")) {
            assertEquals(row, emptyList<String>(), writingTriggers(row, "- [ ] 写作0945(T"))
        }
    }

    @Test
    fun rejectedStartsAndCompanionsKeepTheActivePlaceholder() {
        for (token in listOf("05.08甲", "05甲", "05.08{}", "05{} .08", "05.08", "05", "20.25↑", "20.25+听书")) {
            assertEquals(token, listOf("09:05"), writingTriggers("10{} $token .30 写作10.30"))
        }
    }

    @Test
    fun implicitStartsCannotUseAnAnchorBeforeTheOpenPlaceholder() {
        for (token in listOf(".25甲", "25.甲", ".25↓")) {
            assertEquals(token, listOf("09:05"), writingTriggers("10{} $token .30 写作10.30"))
        }
        assertEquals(listOf("09:05"), writingTriggers("00.05乙 10{} int↓ 20.25丙 写作10.30"))
    }

    @Test
    fun acceptedBareStartsRangesAndNamedEndsReleaseThePlaceholder() {
        for (row in listOf(
            "10{} 20.25 .30 甲20.25 写作10.30",
            "10{} 20 .25 .30 甲20.25 写作10.30",
            "10{} 20 .25甲 .30 写作10.30"
        )) {
            assertEquals(row, emptyList<String>(), writingTriggers(row))
        }
    }

    @Test
    fun silentPlanOwnsItsOccurrenceBeforeAndAfterDelayedCheck() {
        for (status in listOf(" ", "x")) {
            val tasks = "- [$status] 写作0910\n- [ ] 写作0920(T"
            assertEquals(listOf("09:19"), writingTriggers("10.15写作 写作10 写作20", tasks))
            assertEquals(listOf("09:19"), writingTriggers("10.15写作10 写作20", tasks))
        }
        assertEquals(listOf("09:20"), writingTriggers("写作10 写作20", "- [ ] 写作0910\n- [ ] 写作0920(T=0"))
    }

    @Test
    fun reminderParityForUnplannedTasksAndCompanionIntervals() {
        fun check(title: String, rows: String, expected: Int, extra: String = "") {
            val diary = listOfNotNull("## 时间轴", extra.takeIf { it.isNotEmpty() },
                "- [ ] $title 0855 (T", "", rows, "", "---").joinToString("\n")
            val items = JournalTodoEngine.collectTodayTodoReminders(diary, LocalDate.of(2026, 12, 20))
            assertEquals(diary, List(expected) { title }, items.map { it.title })
        }
        check("喝水", "07\n08 00.10{喝水5m/读书5m}  喝水55", 1, "- [x] 喝水")
        check("喝水", "07 00.10{喝水5m/读书5m}\n08 喝水55", 1, "- [x] 喝水")
        check("喝水", "07 00.10{喝水5m/读书5m}\n08 喝水55", 1, "- [ ] 喝水")
        check("乙", "08 00.10早餐  10.30+{听书20m}  .40{甲10m/乙10m}", 0)
        check("甲", "08 00.30{甲15m/乙15m}+{听书0m}", 1)
        check("甲", "08 00+{甲15m/乙15m}  .30+", 0)
        check("听书", "08 00.30{甲15m/乙15m}+听书", 0)
        check("工作", "08 00.30工作+{甲15m/乙15m}", 0)
        check("喝水", "08 00.10{喝水5m/读书5m}55", 0, "- [x] 喝水")
        check("喝水", "08 00.10{喝水5m/喝水5m}", 0, "- [x] 喝水")
        check("甲", "08 00.30{甲15m/乙15m}+", 1)
        check("乙", "08 00+{甲15m/乙15m}  .15+", 1)
        check("乙", "08 00+{甲15m/乙15m}  .30+{甲15m/乙15m}", 0)
        check("乙", "08 00.50+听书  10.30{甲10m/乙10m}", 0)
        check("乙", "08 00.50+听书  10.30工作  .55{甲10m/乙10m}", 0)
        check("乙", "08 00工作+{甲15m/乙15m}  .25工作+{甲15m/乙15m}", 0)
        check("乙", "08 00.05早餐  int工作+{甲10m/乙10m}  25.30散步", 0)
        check("乙", "08 00+{甲10m/乙10m}  05+听歌  .10+  .25+", 0)
        check("甲", "08 00+{甲10m/乙10m}", 1)
        check("喝水", "07 00.10{喝水5m/读书5m}\n08 00.10喝水", 0, "- [x] 喝水")
        check("喝水", "07 00.10{喝水5m/喝水5m}\n08 喝水55", 1, "- [x] 喝水")
        check("甲", "08 00.10{甲5m/乙5m}+{丙5m/坏0m}  10.30+{丁10m/戊5m}", 1)
        check("乙", "08 00.05早餐  .20+{甲10m/乙10m}", 1)
    }

    @Test
    fun protectedPathsAreAlwaysExcluded() {
        assertTrue(JournalFileLocator.isProtectedRelativePath("自由笔记/2026-12-26.md"))
        assertTrue(JournalFileLocator.isProtectedRelativePath("日记/Notes/2026-12-26.md"))
        assertTrue(JournalFileLocator.isProtectedRelativePath("日记/2026/可能箱/2026-12-26.md"))
        assertTrue(JournalFileLocator.isProtectedRelativePath("日记\\屏幕时间\\2026-12\\2026-12-26.md"))
        assertTrue(JournalFileLocator.isProtectedRelativePath("屏幕时间"))
        assertFalse(JournalFileLocator.isProtectedRelativePath("日记/2026/12/2026-12-26.md"))
    }

    @Test
    fun minuteGroupsConsumeOnlyResolvedTitlesAndKeepClippedReminders() {
        val diary = """
            ## 时间轴
            - [ ] 散步1)0805 (T
            - [ ] 学习:算法1)0815 (T
            - [ ] 学习 0815 (T
            - [ ] 阅读 0900 (T
            - [ ] 写字 0930 (T
            - [ ] 复习 1000 (T
            - [ ] 复习 1000 (T
            - [ ] 听课 1100 (T
            - [ ] 写作 1110 (T

            08 00.50{散步#运动户外15m/学习:算法20m}1)05.30+听歌
            09 00.20{阅读25m/写字5m}#休闲
            10 00{复习10m/练习15m} .40
            11 00.50+{听课40m/休息10m} 10.30{写作20m}
        """.trimIndent()
        assertEquals(listOf("学习", "写字", "复习"),
            JournalTodoEngine.collectTodayTodoReminders(diary, today).map { it.title })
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

    @Test
    fun companionUpDownAndMarkedPlanResolutionMatchesCore() {
        val diary = """
            ## 时间轴
            - [ ] 喝药 0850 (T
            - [ ] 散步 0930 (T
            - [ ] 读书1) 1010 (T
            - [ ] 吃药1) 1110 (T

            08 喝药50
            09 05.15+↑  20.30+↓  散步30
            10 00.15工作+读书1)  读书1)10
            11 00+吃药1)  .20+  吃药1)10
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(diary, today).map { it.displayTitle })

        val namedUp = """
            ## 时间轴
            - [ ] 喝药 0850 (T

            08 喝药50
            09 05.15+喝药↑
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(namedUp, today).map { it.displayTitle })
    }

    @Test
    fun overnightCompanionAndMinuteGroupClampingAndPrevCarryIsolation() {
        val prevClosed = "## 时间轴\n23 30.50看书\n"
        val todayIntComp = """
            ## 时间轴
            - [ ] 听歌 0010 (T

            00 int工作+听歌  20.25散步
        """.trimIndent()
        assertEquals(
            emptyList<String>(),
            JournalTodoEngine.collectTodayTodoReminders(todayIntComp, today, prevClosed).map { it.title }
        )

        val todaySingleComp = """
            ## 时间轴
            - [ ] 听歌 0010 (T

            00 .20+听歌
        """.trimIndent()
        assertEquals(
            listOf("听歌"),
            JournalTodoEngine.collectTodayTodoReminders(todaySingleComp, today, prevClosed).map { it.title }
        )

        val prevOpenComp = "## 时间轴\n23 30+听歌\n"
        val todayClosePrevComp = """
            ## 时间轴
            - [ ] 听歌 0010 (T

            00 .20+
        """.trimIndent()
        assertEquals(
            listOf("听歌"),
            JournalTodoEngine.collectTodayTodoReminders(todayClosePrevComp, today, prevOpenComp).map { it.title }
        )

        val todayOvernightMinute = """
            ## 时间轴
            - [ ] 喝水 0010 (T

            00 int{喝水15m/读书10m}  20.25散步
        """.trimIndent()
        assertEquals(
            emptyList<String>(),
            JournalTodoEngine.collectTodayTodoReminders(todayOvernightMinute, today, prevClosed).map { it.title }
        )

        val todayOvernightFallback = """
            ## 时间轴
            - [ ] 喝水 0015 (T

            00 .10喝水
        """.trimIndent()
        assertEquals(
            emptyList<String>(),
            JournalTodoEngine.collectTodayTodoReminders(todayOvernightFallback, today, prevClosed).map { it.title }
        )
    }

    @Test
    fun minuteGroupStartTimeSortingAndStrictValidationAndUpRefBoundaries() {
        // B2 startMin sort order: 07:50-08:20 starts before 08:00-08:10 even though it ends later
        val b2Sort = """
            ## 时间轴
            - [x] 喝水
            - [ ] 喝水 0855 (T

            07 50+{喝水30m/休息10m}
            08 00.10喝水  .30+
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(b2Sort, today).map { it.title })

        // Strict minuteParts validation rejects malformed tokens (including sibling items in the same group) and accepts valid ones
        val badMinutes = """
            ## 时间轴
            - [ ] 喝咖啡 0810 (T
            - [ ] 喝水 0820 (T
            - [ ] 读书 0830 (T
            - [ ] 项目 0840 (T
            - [ ] 散步 0845 (T
            - [ ] 写代码 0910 (T
            - [ ] 查文档 0920 (T
            - [ ] 跑步 0940 (T

            08 00.20{写论文-5m/喝咖啡15m}  20.30{15m/喝水5m}  30.40{202615m/读书5m}  40.55{项目#15m/散步5m}
            09 00.35{写代码20m/查文档15m}  35.59{跑步#运动户外15m/休息9m}
        """.trimIndent()
        assertEquals(
            listOf("喝咖啡", "喝水", "散步", "读书", "项目"),
            JournalTodoEngine.collectTodayTodoReminders(badMinutes, today).map { it.title }.sorted()
        )

        // resolveUpRef must be strictly earlier hour (pl.hr < hr) and support previousNight carry-over for 00-05
        val sameHourBareUp = """
            ## 时间轴
            - [ ] 喝药 0810 (T

            08 喝药10  20.30↑
        """.trimIndent()
        assertEquals(listOf("喝药"), JournalTodoEngine.collectTodayTodoReminders(sameHourBareUp, today).map { it.title })

        val sameHourCompUp = """
            ## 时间轴
            - [ ] 喝药 0810 (T

            08 喝药10  20.30+↑
        """.trimIndent()
        assertEquals(listOf("喝药"), JournalTodoEngine.collectTodayTodoReminders(sameHourCompUp, today).map { it.title })

        val prevNightPlan = "## 时间轴\n23 喝药50\n"
        val todayOvernightUp = """
            ## 时间轴
            - [ ] 喝药 0110 (T

            01 05.15+喝药↑
        """.trimIndent()
        // Claims yesterday's 23:50 plan -> belongs to previous day, so today's 01:10 reminder stays active
        assertEquals(
            listOf("喝药"),
            JournalTodoEngine.collectTodayTodoReminders(todayOvernightUp, today, prevNightPlan).map { it.title }
        )

        // Opposite-edge explicit plan conflict alignment
        val oppStart = """
            ## 时间轴
            - [ ] 喝药 0810 (T

            08 00.30喝药.40
        """.trimIndent()
        assertEquals(listOf("喝药"), JournalTodoEngine.collectTodayTodoReminders(oppStart, today).map { it.title })

        val oppEnd = """
            ## 时间轴
            - [ ] 喝药 .0840 (T

            08 00.30喝药10
        """.trimIndent()
        assertEquals(listOf("喝药"), JournalTodoEngine.collectTodayTodoReminders(oppEnd, today).map { it.title })
    }

    @Test
    fun astraFinalAuditRegressions() {
        val auditDay = LocalDate.of(2026, 12, 29)
        val unrelatedPrev = "## 今日待办\n\n10 00.10看书\n"

        // 1) >30m nearest cross-hour planned end (.40 on 08:05 resolves to 07:40, conflicting with .0840)
        val poc1 = """
            ## 今日待办
            - [ ] 喝药 .0840 (T

            08 00.05{写作2m/喝药3m}.40
        """.trimIndent()
        val items1 = JournalTodoEngine.collectTodayTodoReminders(poc1, auditDay)
        assertEquals(1, items1.size)
        assertEquals("喝药", items1[0].title)
        assertEquals("end", items1[0].mode)
        assertEquals("08:40", items1[0].targetTime)
        assertEquals("08:39", items1[0].triggerTime)

        // Cross-hour named close with inline planStartMin anchors to open hour, not close hour
        val crossHourCloseStart = """
            ## 今日待办
            - [ ] 读书 0850 (T
            - [ ] 读书 0950 (T

            08 55读书
            09 .10读书50
        """.trimIndent()
        assertEquals(
            listOf("09:50"),
            JournalTodoEngine.collectTodayTodoReminders(crossHourCloseStart, auditDay).map { it.targetTime }
        )

        // 2) Range todo single-edge match must reject opposite-edge explicit plan conflict
        val poc2 = """
            ## 今日待办
            - [ ] 喝药 0810-0840 (T

            08 00.05喝药10.50
        """.trimIndent()
        val items2 = JournalTodoEngine.collectTodayTodoReminders(poc2, auditDay)
        assertEquals(1, items2.size)
        assertEquals("喝药", items2[0].title)
        assertEquals("08:10", items2[0].targetTime)
        assertEquals("08:09", items2[0].triggerTime)

        val poc2Rev = """
            ## 今日待办
            - [ ] 喝药 0810-0840 (T

            08 00.05喝药20.40
        """.trimIndent()
        assertEquals(listOf("喝药"), JournalTodoEngine.collectTodayTodoReminders(poc2Rev, auditDay).map { it.title })

        val poc2OpenConflict = """
            ## 今日待办
            - [ ] 喝药 0810-0840 (T

            08 05喝药10.50
        """.trimIndent()
        assertEquals(listOf("喝药"), JournalTodoEngine.collectTodayTodoReminders(poc2OpenConflict, auditDay).map { it.title })

        val poc2BothPriority = """
            ## 今日待办
            - [x] 喝药 0810-0840
            - [ ] 喝药 0810 (T

            08 00.05喝药10  05.40喝药10.40
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(poc2BothPriority, auditDay).map { it.title })

        // 3) Single-day vs multi-day ordering consistency (invariant to unrelated prev day)
        val poc3 = """
            ## 今日待办
            - [x] 喝水
            - [ ] 喝水 0855 (T

            07 50+{喝水30m/休息10m}
            08 00.10喝水  .30+
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(poc3, auditDay).map { it.title })
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(poc3, auditDay, unrelatedPrev).map { it.title })
    }

    @Test
    fun sameDayVariableSyntaxResolvesAcrossTasksTimelineBracesAndCompanions() {
        // Task var def `喝药:早餐后A) .0940 (T=15` strips A) for pure title, and matches `09 .35A)`
        val pendingVarTask = """
            ## 今日待办
            - [ ] 喝药:早餐后A) .0940 (T=15

            09 00.10早饭
        """.trimIndent()
        val pendingItems = JournalTodoEngine.collectTodayTodoReminders(pendingVarTask, today)
        assertEquals(1, pendingItems.size)
        assertEquals("喝药:早餐后", pendingItems[0].title)
        assertEquals("end", pendingItems[0].mode)
        assertEquals("09:40", pendingItems[0].targetTime)
        assertEquals("09:25", pendingItems[0].triggerTime)

        val directRef = """
            ## 今日待办
            - [ ] 喝药:早餐后A) .0940 (T=15

            09 00.10早饭  .35A)
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(directRef, today).map { it.title })

        // Task var def matched inside `{洗漱10m/A)5m}`
        val braceRef = """
            ## 今日待办
            - [ ] 喝药:早餐后A) .0940 (T=15

            09 00.40{洗漱10m/A)5m}
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(braceRef, today).map { it.title })

        // Sequential task expansion `A):子项B)`, fullwidth `）`/`：`, companion `+A)`, unmatched paren `复习(A)`, duplicate def keeps first
        val fullVars = """
            ## 今日待办
            - [ ] 插件开发:收账A) 0900-1000 (T
            - [ ] A):写测试B) 1030 (T
            - [ ] 听播客C） 1100 (T
            - [ ] 复习(A) 1130 (T
            - [ ] 写论文 1400 (T
            - [ ] 写论文：终稿 1500 (T
            - [ ] 写论文:校对 1530 (T
            - [ ] 未命中 1600 (T

            09 00.30A)00.30
            10 00.20+A)  20.40B)
            11 00.20吃饭+C)  20.40复习(A)
            14 00.15写论文D)1)00.30  15.25乙D)  25.45{D)12m/摸鱼8m}
            15 00.20D）：终稿E）  20.30E)  30.45D）:校对
            16 00.15Z)
        """.trimIndent()
        assertEquals(
            listOf("未命中"),
            JournalTodoEngine.collectTodayTodoReminders(fullVars, today).map { it.title }
        )

        // Variable defined on cancelled/inactive task is still available in timeline; pure title strips A)
        val inactiveDef = """
            ## 今日待办
            - [-] 写周报A)
            - [ ] 写周报:初稿 0900 (T

            09 00.20A):初稿
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(inactiveDef, today).map { it.title })
    }

    @Test
    fun companionDecouplingDoesNotAdvanceMainAnchorOrTruncateIntOrInheritMainEnd() {
        // 1) Standalone companion does NOT advance main lastEndMin
        val anchorDoc = """
            ## 今日待办
            - [ ] 乙 0855 (T

            08 00.10吃饭  20.50+听歌  .35{甲10m/乙10m}
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(anchorDoc, today).map { it.title })

        // 2) Standalone companions (`mm.mm+` and `mm+`) do NOT truncate `int`
        val intRangeComp = """
            ## 今日待办
            - [ ] 乙 0855 (T

            08 00.10早饭  int{甲10m/乙10m}  15.25+听歌  30.40散步
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(intRangeComp, today).map { it.title })

        val intOpenComp = """
            ## 今日待办
            - [ ] 乙 0855 (T

            08 00.10早饭  int{甲10m/乙10m}  15+听歌  30.40散步
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(intOpenComp, today).map { it.title })

        // 3) Unmatched `.20+听歌` does NOT inherit main lastEndMin (skipped cleanly)
        val unmatchedCompClose = """
            ## 今日待办
            - [ ] 听歌 0820 (T

            08 00.10吃饭  .20+听歌
        """.trimIndent()
        assertEquals(listOf("听歌"), JournalTodoEngine.collectTodayTodoReminders(unmatchedCompClose, today).map { it.title })

        // 4) Attached composite companions share main start/end on closed range, open->bare close, open->next start, open->named close
        val attachedComp = """
            ## 今日待办
            - [ ] 听播客甲 0810 (T
            - [ ] 听播客乙 0910 (T
            - [ ] 听播客丙 1010 (T
            - [ ] 听播客丁 1110 (T

            08 00.30吃饭+听播客甲
            09 00吃饭+听播客乙  .30
            10 00吃饭+听播客丙  30.40散步
            11 00吃饭+听播客丁  .30吃饭
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(attachedComp, today).map { it.title })
        val attachedCompUnfinished = """
            ## 今日待办
            - [ ] 听播客甲 0810 (T
            - [ ] 听播客乙 0910 (T
            - [ ] 听播客丙 1010 (T
            - [ ] 听播客丁 1110 (T

            09 00吃饭+听播客乙
        """.trimIndent()
        assertEquals(
            listOf("听播客甲", "听播客乙", "听播客丙", "听播客丁"),
            JournalTodoEngine.collectTodayTodoReminders(attachedCompUnfinished, today).map { it.title }
        )
    }

    @Test
    fun trailingDigitDisambiguationQuoteRestoresOriginalTitlesAcrossTasksTimelineAndBraces() {
        val diary = """
            ## 今日待办
            - [ ] PS5' 0900 (T=5
            - [ ] 电脑:FF14' 1000-1030 (T=5
            - [ ] PS5' 1100 (T=5
            - [ ] 电脑:FF14' 1200 (T=5

            09 00.20PS5'
            10 00.20电脑:FF14'00.30
            11 00.20{PS5'12m/摸鱼8m}
        """.trimIndent()
        val items = JournalTodoEngine.collectTodayTodoReminders(diary, today)
        assertEquals(listOf("电脑:FF14"), items.map { it.title })
        assertEquals(listOf("12:00"), items.map { it.targetTime })
    }

    @Test
    fun intPriorityPlaceholderSkippedWithoutPollutingEventsAnchorsVarsOrPlans() {
        val diary = """
            ## 今日待办
            - [ ] 看视频 0820 (T
            - [ ] 刷手机 0830 (T
            - [ ] 写作 0855 (T
            - [ ] 乙 0955 (T
            - [ ] 丙 1055 (T

            08 00.10早饭  int{看视频,刷手机}  40.50出门  写作55
            09 00.10早饭  int{看视频，刷手机A)}  .30{甲10m/乙10m}  40.50A)
            10 00.10早饭  int{丙10m/丁10m}  30.40出门
        """.trimIndent()
        // 看视频/刷手机/写作 remain active (int{...} skipped and never swallows 写作55);
        // 09:30 inherits 09:10 anchor (20m) so 乙 completes; 10:10-10:30 real int{丙10m/丁10m} completes 丙;
        // A) inside int{...} is NOT defined so 09 40.50A) does not resolve to 刷手机.
        assertEquals(
            listOf("看视频", "刷手机", "写作"),
            JournalTodoEngine.collectTodayTodoReminders(diary, today).map { it.title }
        )
    }

    @Test
    fun crossDayVariablesAreStrictlyIsolatedWhileOvernightEventsKeepRestoredTitles() {
        val prevDiary = """
            ## 今日待办
            - [ ] 写论文A)

            23 50A)
        """.trimIndent()
        val todayDiary = """
            ## 今日待办
            - [ ] 写论文 0810 (T

            00 .10写论文
            08 00.15A)
        """.trimIndent()
        // Yesterday's `23 50A)` resolved to `写论文` and carried over -> `00 .10写论文` closes yesterday's overnight open (isPrev=true);
        // Today's `08 00.15A)` must NOT inherit yesterday's varMap (`A` stays literal `A)`), so today's `写论文` reminder remains active!
        assertEquals(
            listOf("写论文"),
            JournalTodoEngine.collectTodayTodoReminders(todayDiary, today, prevDiary).map { it.title }
        )
    }

    @Test
    fun legacyHashTagsStillStrippedSilentlyAlongsidePlansMarkersArrowsBracesVarsAndQuotes() {
        val diary = """
            ## 今日待办
            - [ ] 写代码A) 0800 (T
            - [ ] 散步1) 0905 (T
            - [ ] 喝药 1010 (T
            - [ ] PS5' 1100 (T

            08 00.20A)00.30#工作学习
            09 00.30{散步#运动户外15m/休息15m}1)05.30#日常
            10 喝药10#健康
            11 00.10喝药↑#健康  10.30PS5'#休闲
        """.trimIndent()
        assertEquals(emptyList<String>(), JournalTodoEngine.collectTodayTodoReminders(diary, today).map { it.title })
    }

    @Test
    fun omittedStartMinuteGroupCompletesTodosWhilePlanOnlyBraceStaysPending() {
        val prevClosed = "## 今日待办\n\n23 40.50洗漱\n"
        val diary = """
            ## 今日待办
            - [ ] 算法A)
            - [ ] 刷手机 0005 (T
            - [ ] 编程 0930 (T
            - [ ] 看文档 0936 (T
            - [ ] 听歌 0935 (T
            - [ ] 查资料 0945 (T
            - [ ] 复习 1050 (T

            00 {A)10m/刷手机10m}  10.30睡觉
            09 14.30日课:晨祷  {编程6m/看文档4m}+听歌  40.45蛋白粉40  {查资料10m/看视频10m}
            10 .05  {复习10m/笔记10m}50
        """.trimIndent()
        val items = JournalTodoEngine.collectTodayTodoReminders(diary, today, prevClosed)
        assertEquals(listOf("复习"), items.map { it.title })
    }

    @Test
    fun sameTitleCrossHourRangeMatchesClosedEventInEndHourSoSecondTodoStillReminds() {
        val diary = """
            ## 今日待办
            - [ ] 阅读 0900-1030 (T
            - [ ] 阅读 1045 (T

            09 阅读00
            10 15.30阅读  阅读.30  阅读45
        """.trimIndent()
        val items = JournalTodoEngine.collectTodayTodoReminders(diary, today)
        assertEquals(1, items.size)
        assertEquals("阅读", items[0].title)
        assertEquals("10:45", items[0].targetTime)
        assertEquals("10:44", items[0].triggerTime)
    }
}
