package com.journalscreentime.app.core

import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test
import java.time.OffsetDateTime

class SharedVaultConfigTest {
    private val now = "2026-12-29T14:12:00+08:00"
    private val dictionary = """
        {"schemaVersion":1,"categories":[
          {"id":"browse","name":"浏览","color":"#47aaF0","keywords":[" 刷B站 "," 看书", "看书", ""]},
          {"id":"study","name":"学习","color":"#00ffff","keywords":["刷B站:课程","看书"]}
        ]}
    """.trimIndent()
    private val config = SharedVaultConfig(SharedVaultJson.categories(dictionary))
    private val pc = """[{"pattern":"[a-z]\"\\\n","extra":[null,{},9007199254740993,true],"path":"D:\\文档"}]"""
    private val remote = """{"schemaVersion":1,"updatedAt":"old","pcRules":$pc,"other":null,"mobileRules":[{"matchType":"app","packageName":"remote","appLabel":"读","itemName":"看书","categoryId":"browse","updatedAt":"old","extra":42}]}"""

    @Test fun exactSubItemTakesPrecedenceOverMainTitleFallbackWithoutPartialMatching() {
        assertEquals(2, config.categories.size)
        assertEquals(listOf("刷B站", "看书"), config.categories.first().keywords)
        // 统一规范化：去除首尾与各级冒号两侧空白、全角冒号转半角、空子项裁掉冒号
        assertEquals("手机:背单词", SharedVaultJson.normalizeHierarchyTitle(" 手机 ： 背单词 "))
        assertEquals("手机", SharedVaultJson.normalizeHierarchyTitle("手机:"))
        assertEquals("手机", SharedVaultJson.normalizeHierarchyTitle(" 手机 ： "))
        assertEquals("刷B站:课程:第一章", SharedVaultJson.normalizeHierarchyTitle("刷B站 : 课程：第一章"))

        // 先精确查规范化完整名，未命中且含冒号时再回退查主事项名
        assertEquals("学习", config.category(" 刷B站:课程 ")?.name)
        assertEquals("学习", config.category("刷B站 ： 课程")?.name)
        assertEquals("浏览", config.category("刷B站:放松")?.name)
        assertEquals("浏览", config.category("刷B站：直播")?.name)
        assertEquals("#47aaF0", config.category(" 看书 : 随笔")?.color)
        val colonOnly = SharedVaultConfig(listOf(DiaryCategory("study", "学习", "#00ffff", listOf("刷B站 ： 课程"))))
        assertEquals("学习", colonOnly.category("刷B站:课程")?.name)
        assertNull(colonOnly.category("刷B站"))
        assertNull(colonOnly.category("刷B站:放松"))
        assertNull(config.category("看书评"))
        assertNull(config.category("读:看书"))
        assertNull(config.category(""))
        assertNull(config.category("   "))
    }

    @Test fun badDictionaryIsNeverAcceptedAsAnEmptyCache() {
        for (bad in listOf("{}", dictionary.replace("#47aaF0", "red"), dictionary.replace(":1,", ":2,"),
            dictionary + "{}", dictionary.replace("\"categories\"", "categories"))) {
            assertThrows(Exception::class.java) { SharedVaultJson.categories(bad) }
        }
    }

    @Test fun pendingChangesPreservePcRulesAndOtherPhonesAndUnknownFields() {
        val local = config.edit("a", "B站", "刷B站:放松", now)
        val text = SharedVaultJson.merge(remote, local, setOf("a"), now)!!
        assertTrue(text.contains(pc))
        assertTrue(text.startsWith("{") && text.endsWith("}\n") && '\r' !in text)
        val root = JsonParser.parseString(text).asJsonObject
        assertEquals(now, root["updatedAt"].asString)
        assertTrue(root["other"].isJsonNull)
        assertEquals(42, root.getAsJsonArray("mobileRules")[0].asJsonObject["extra"].asInt)
        val rules = SharedVaultJson.rules(text)
        assertEquals(setOf("remote", "a"), rules.keys)
        assertEquals("browse", rules["a"]?.categoryId)
        assertEquals("刷B站:放松", rules["a"]?.itemName)
        assertEquals(local.rules, SharedVaultJson.rules(SharedVaultJson.localBackup(local)))
    }

    @Test fun deletionTombstoneAndNoChangesDoNotResurrectOrOverwrite() {
        val local = config.copy(rules = SharedVaultJson.rules(remote)).edit("remote", "读", null, now)
        assertEquals(remote, SharedVaultJson.merge(remote, local, emptySet(), now))
        assertNull(SharedVaultJson.merge(null, local, emptySet(), now))
        val deleted = SharedVaultJson.merge(remote, local, setOf("remote"), now)!!
        assertTrue(SharedVaultJson.rules(deleted).isEmpty())
        assertTrue(deleted.contains(pc))
    }

    @Test fun keepsFormattedPcArrayLiteralIncludingEscapesAndNestedKeys() {
        val literal = """
            [
              { "mobileRules": [1.00, { "pcRules": "},\"\\[" }], "label": "\u9605\u8bfb" }
            ]
        """.trimIndent()
        val source = remote.replace(pc, literal).replace("\n", "\r\n")
        val local = config.edit("a", "读", "看书", now)
        val merged = SharedVaultJson.merge(source, local, setOf("a"), now)!!
        assertTrue(merged.contains(literal))
        assertFalse('\r' in merged)
        assertEquals("看书", SharedVaultJson.rules(merged).getValue("a").itemName)
    }

    @Test fun optionalLedgerFieldsRoundTripInBothArraysIncludingAllControlCharacters() {
        val chars = "\"\\" + (0..31).joinToString("") { it.toChar().toString() } + "💡"
        val item = "读" + chars + "尾"
        val label = "书" + chars
        val category = DiaryCategory("a", "类" + chars, "#FFFFFF", listOf(item))
        val local = SharedVaultConfig(listOf(category)).edit("app", label, item, now)
            .edit("free", "自由", "未收录", now)
        val merged = SharedVaultJson.merge(null, local, local.rules.keys, now)!!
        assertEquals(local.rules, SharedVaultJson.rules(merged))
        val slices = listOf(AppSlice("app", 0, 3000), AppSlice("free", 3000, 6000), AppSlice("plain", 6000, 9000))
        val day = DayTimeline("2026-12-29", 0, 86400000, listOf(ScreenSession(0, 9000, slices)))
        val text = VaultLedgerBuilder.build(day, OffsetDateTime.parse(now), config = local) { label }!!
        assertFalse(text.contains('\r'))
        val doc = JsonParser.parseString(text).asJsonObject
        assertEquals(1, doc["schemaVersion"].asInt)
        for (array in listOf("apps", "timeline")) {
            val byId = doc.getAsJsonArray(array).map { it.asJsonObject }.associateBy { it["id"].asString }
            assertEquals(item, byId.getValue("app")["boundItem"].asString)
            assertEquals(label, byId.getValue("app")["name"].asString)
            assertEquals(category.name, byId.getValue("app")["category"].asString)
            assertEquals("未收录", byId.getValue("free")["boundItem"].asString)
            assertFalse(byId.getValue("free").has("category"))
            assertFalse(byId.getValue("plain").has("boundItem"))
            assertFalse(byId.getValue("plain").has("category"))
        }
    }

    @Test fun mergeDictionaryClassifiesMainTitleBumpsMonotonicVersionAndSupportsUnclassify() {
        val seed = """
            {"schemaVersion":1,"updatedAtMs":4000000000000,"categories":[
              {"id":"browse","name":"浏览","color":"#47aaF0","keywords":["刷B站","Obsidian原词"]},
              {"id":"study","name":"学习","color":"#0F766E","keywords":["论文"]}
            ]}
        """.trimIndent()
        // 1. 新子事项带全角冒号归入 study -> 规范化为半角「刷小红书:探店」写入，且版本号严格大于远端
        val merged1 = SharedVaultJson.mergeDictionary(seed, linkedMapOf("刷小红书 ： 探店" to "study"), nowMs = 1000L)!!
        assertFalse('\r' in merged1)
        assertTrue(merged1.endsWith("\n"))
        val doc1 = JsonParser.parseString(merged1).asJsonObject
        assertEquals(4000000000001L, doc1["updatedAtMs"].asLong)
        val cats1 = SharedVaultJson.categories(merged1)
        assertEquals(listOf("刷B站", "Obsidian原词"), cats1[0].keywords)
        assertEquals(listOf("论文", "刷小红书:探店"), cats1[1].keywords)

        // 2. 将主事项「刷B站」迁移至 study 并把子事项「刷小红书:探店」显式改为未分类（""）
        val edits = SharedVaultJson.upsertCategoryEdit(
            SharedVaultJson.upsertCategoryEdit(emptyMap(), "刷B站", "study"),
            "刷小红书：探店",
            null
        )
        val restoredEdits = SharedVaultJson.decodeCategoryEdits(SharedVaultJson.encodeCategoryEdits(edits))
        assertEquals(edits, restoredEdits)
        val merged2 = SharedVaultJson.mergeDictionary(merged1, restoredEdits, nowMs = 1000L)!!
        val doc2 = JsonParser.parseString(merged2).asJsonObject
        assertEquals(4000000000002L, doc2["updatedAtMs"].asLong)
        val cats2 = SharedVaultJson.categories(merged2)
        assertEquals(listOf("Obsidian原词"), cats2[0].keywords)
        assertEquals(listOf("论文", "刷B站"), cats2[1].keywords)

        // 3. 本地 SharedVaultConfig.edit(classify = true) 仅修改对应子事项，不误伤同主事项其他规则
        val c0 = SharedVaultConfig(cats1)
            .edit("pkg.xhs", "小红书", "刷小红书：探店", now)
            .edit("pkg.xhs.lite", "小红书极速版", "刷小红书", now)
        assertEquals("study", c0.rules.getValue("pkg.xhs").categoryId)
        assertEquals("", c0.rules.getValue("pkg.xhs.lite").categoryId)
        val unclassified = c0.edit("pkg.xhs", "小红书", "刷小红书：探店", now, categoryId = null, classify = true)
        assertEquals("", unclassified.rules.getValue("pkg.xhs").categoryId)
        assertEquals("", unclassified.rules.getValue("pkg.xhs.lite").categoryId)
        val bindingsJson = SharedVaultJson.merge(null, unclassified, unclassified.rules.keys, now)!!
        assertEquals("", SharedVaultJson.rules(bindingsJson).getValue("pkg.xhs").categoryId)
    }

    @Test fun mergeRejectsCorruptAndDuplicateRemoteMobileRulesEvenWhenCoveredByPending() {
        val local = config.edit("bad.pkg", "测试", "看书", now)
        val corruptCases = listOf(
            // 缺 itemName 且包名恰好在 pending 中
            """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"bad.pkg"}]}""",
            // matchType 非法且包名恰好在 pending 中
            """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"domain","packageName":"bad.pkg","itemName":"看书"}]}""",
            // 非对象元素
            """{"schemaVersion":1,"pcRules":[],"mobileRules":[null]}""",
            // appLabel 为非法数值类型
            """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"bad.pkg","appLabel":123,"itemName":"看书"}]}""",
            // 重复 packageName（即使在 pending 中覆盖也不能绕过校验）
            """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"bad.pkg","itemName":"看书"},{"matchType":"app","packageName":"bad.pkg","itemName":"刷B站"}]}"""
        )
        for (badRemote in corruptCases) {
            assertThrows(Exception::class.java) {
                SharedVaultJson.merge(badRemote, local, setOf("bad.pkg"), now)
            }
            assertThrows(Exception::class.java) {
                SharedVaultJson.merge(badRemote, local, emptySet(), now)
            }
        }
    }

    @Test fun rulesAcceptsNullOptionalFieldsAndRejectsNonStringValues() {
        val withNulls = """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"pkg.null","appLabel":null,"itemName":"看书","categoryId":null,"updatedAt":null}]}"""
        val parsed = SharedVaultJson.rules(withNulls).getValue("pkg.null")
        assertEquals("pkg.null", parsed.appLabel)
        assertEquals("看书", parsed.itemName)
        assertEquals("", parsed.categoryId)
        assertEquals("", parsed.updatedAt)

        for (badField in listOf(""""appLabel":42""", """"categoryId":true""", """"updatedAt":123""")) {
            val bad = """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"pkg.bad","itemName":"看书",$badField}]}"""
            assertThrows(Exception::class.java) { SharedVaultJson.rules(bad) }
        }
    }

    @Test fun mergeDictionaryPreservesAlphaAndShorthandHexColors() {
        val seed = """
            {"schemaVersion":1,"updatedAtMs":100,"categories":[
              {"id":"browse","name":"浏览","color":"#47aaF080","keywords":["刷B站"]},
              {"id":"study","name":"学习","color":"#0FA8","keywords":["论文"]},
              {"id":"play","name":"娱乐","color":"#F5A","keywords":[]},
              {"id":"life","name":"生活","color":"#0F766E","keywords":[]}
            ]}
        """.trimIndent()
        val merged = SharedVaultJson.mergeDictionary(seed, linkedMapOf("写代码" to "study"), nowMs = 200L)!!
        val cats = SharedVaultJson.categories(merged).associateBy { it.id }
        assertEquals("#47aaF080", cats.getValue("browse").color)
        assertEquals("#0FA8", cats.getValue("study").color)
        assertEquals("#F5A", cats.getValue("play").color)
        assertEquals("#0F766E", cats.getValue("life").color)
        assertEquals("#47aaF0", SharedVaultJson.toRgbHex("#47aaF080"))
        assertEquals("#00FFAA", SharedVaultJson.toRgbHex("#0FA8"))
        assertEquals("#FF55AA", SharedVaultJson.toRgbHex("#F5A"))
        assertEquals("#0F766E", SharedVaultJson.toRgbHex("#0F766E"))
    }

    @Test fun subItemIndependentClassificationAndFallbackInheritancePreserveMainTitle() {
        val base = listOf(
            DiaryCategory("play", "娱乐", "#F59E0B", listOf("手机", "看剧")),
            DiaryCategory("study", "学习", "#0F766E", listOf("论文"))
        )
        // 1. 为「手机 ： 背单词」设与主事项不同的独立分类 study -> 仅写入「手机:背单词」，不动主事项「手机」
        val queued1 = SharedVaultJson.upsertCategoryEdit(emptyMap(), "手机 ： 背单词", "study")
        assertEquals(mapOf("手机:背单词" to "study"), queued1)
        val applied1 = SharedVaultJson.applyCategoryEdits(base, queued1)
        assertEquals(listOf("手机", "看剧"), applied1[0].keywords)
        assertEquals(listOf("论文", "手机:背单词"), applied1[1].keywords)
        val cfg1 = SharedVaultConfig(applied1)
        assertEquals("学习", cfg1.category("手机:背单词")?.name)
        assertEquals("娱乐", cfg1.category("手机:刷视频")?.name)
        assertEquals("娱乐", cfg1.category("手机")?.name)

        // 2. 对「手机:背单词」设为与主事项相同分类 play -> 仅移除独立词条，回退继承主事项 play，绝不写入冗余词条
        val appliedSameAsMain = SharedVaultJson.applyCategoryEdits(applied1, mapOf("手机:背单词" to "play"))
        assertEquals(listOf("手机", "看剧"), appliedSameAsMain[0].keywords)
        assertEquals(listOf("论文"), appliedSameAsMain[1].keywords)
        assertEquals("娱乐", SharedVaultConfig(appliedSameAsMain).category("手机:背单词")?.name)

        // 3. 对「手机:背单词」清空分类（""）-> 同样仅移除独立词条并回退继承主事项 play，绝不篡改主事项「手机」
        val appliedCleared = SharedVaultJson.applyCategoryEdits(applied1, mapOf("手机 : 背单词" to ""))
        assertEquals(listOf("手机", "看剧"), appliedCleared[0].keywords)
        assertEquals(listOf("论文"), appliedCleared[1].keywords)
        assertEquals("娱乐", SharedVaultConfig(appliedCleared).category("手机:背单词")?.name)

        // 4. 序列化与反序列化保持规范化子项键不截断
        val encoded = """[{"item":"手机 ： 背单词","categoryId":"study"}]"""
        assertEquals(mapOf("手机:背单词" to "study"), SharedVaultJson.decodeCategoryEdits(encoded))
    }

    @Test fun secondLevelSubItemsBlockedOnBindAndPreservedInDictionary() {
        val base = listOf(
            DiaryCategory("core", "学习", "#0F766E", listOf("手机", "手机:浏览器:查资料")),
            DiaryCategory("play", "娱乐", "#F59E0B", listOf("手机:浏览器:看番", "手机:刷视频"))
        )
        assertEquals("手机:浏览器:看番", SharedVaultJson.normalizeHierarchyTitle(" 手机 ： 浏览器 : 看番 "))
        assertTrue(SharedVaultJson.isSecondLevelSubItem("手机:浏览器:看番"))
        assertFalse(SharedVaultJson.isSecondLevelSubItem("手机:刷视频"))

        val cfg = SharedVaultConfig(base)
        assertEquals("娱乐", cfg.category("手机 ： 浏览器 ： 看番")?.name)
        assertEquals("学习", cfg.category("手机:浏览器:查资料")?.name)

        // 绑定编辑时禁止直接绑定到二级子事项
        var rejected = false
        try {
            cfg.edit("com.demo.app", "Demo", "手机:浏览器:看番", "2026-12-30T10:00:00Z")
        } catch (_: IllegalArgumentException) {
            rejected = true
        }
        assertTrue(rejected)

        // applyCategoryEdits 必须跳过二级子事项，绝不误删词典中已有的三级词条
        val patched = SharedVaultJson.applyCategoryEdits(
            base,
            mapOf("手机:浏览器:查资料" to "core", "手机:浏览器:看番" to "")
        )
        assertTrue("手机:浏览器:查资料" in patched[0].keywords)
        assertTrue("手机:浏览器:看番" in patched[1].keywords)
    }

    @Test fun historicalDeepBindingsRemainEditableButNeverAppearInEitherLedgerArray() {
        val legacy = """{"schemaVersion":1,"mobileRules":[
            {"matchType":"app","packageName":"p","itemName":"刷B站：课程：第一章"},
            {"matchType":"app","packageName":"q","itemName":"刷B站:课程:第二章"},
            {"matchType":"app","packageName":"r","itemName":"：刷B站：课程"}
        ]}"""
        val deep = DiaryCategory("chapter", "章节", "#123456", listOf("刷B站:课程:第一章"))
        val cfg = SharedVaultConfig(config.categories + deep)
        val migrated = SharedVaultJson.merge(null, cfg, emptySet(), now, legacy = legacy)!!
        val loaded = cfg.copy(rules = SharedVaultJson.rules(migrated))
        assertEquals("章节", loaded.category("刷B站 ： 课程 ： 第一章")?.name)
        assertNull(loaded.category("刷B站:课程:第二章"))
        assertNull(loaded.category("刷B站:课程:第一章:小节"))
        assertEquals("学习", loaded.category("刷B站:课程")?.name)
        assertEquals("浏览", loaded.category("刷B站:直播")?.name)
        assertEquals(setOf("p", "q", "r"), loaded.rules.keys)
        val slices = listOf(AppSlice("p", 0, 3000), AppSlice("q", 3000, 6000), AppSlice("r", 6000, 9000))
        val day = DayTimeline("2026-12-29", 0, 86400000, listOf(ScreenSession(0, 9000, slices)))
        val json = VaultLedgerBuilder.build(day, OffsetDateTime.parse(now), config = loaded)!!
        for (key in listOf("apps", "timeline")) {
            val rows = JsonParser.parseString(json).asJsonObject.getAsJsonArray(key)
            assertEquals(3, rows.size())
            for (row in rows) {
                assertFalse(row.asJsonObject.has("boundItem"))
                assertFalse(row.asJsonObject.has("category"))
            }
        }
        val fixed = loaded.edit("p", "甲", "刷B站:课程", now).edit("q", "乙", null, now)
        val merged = SharedVaultJson.merge(migrated, fixed, setOf("p", "q"), now)!!
        assertEquals(fixed.rules, SharedVaultJson.rules(merged))
        assertEquals("刷B站:课程", fixed.rules.getValue("p").itemName)
        assertFalse("q" in fixed.rules)
        assertEquals(loaded.rules["r"], fixed.rules["r"])
    }

    @Test fun rejectsEmptyMainWithEitherColonEvenBeforeNormalization() {
        for (item in listOf(":主:一:二", "：主：一：二", "  ：主", ":主")) {
            assertFalse(SharedVaultJson.isBindable(item))
            assertThrows(IllegalArgumentException::class.java) { config.edit("p", "甲", item, now) }
            assertEquals(config.categories, SharedVaultJson.applyCategoryEdits(config.categories, mapOf(item to "study")))
        }
    }
}
