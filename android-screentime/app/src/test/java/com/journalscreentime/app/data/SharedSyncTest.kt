package com.journalscreentime.app.data

import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.SharedVaultJson
import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CancellationException

class SharedSyncTest {
    private val local = SharedVaultConfig().edit("pkg", "浏览器", "搜索:资料", "now")
    private val dict = """{"schemaVersion":1,"categories":[{"id":"read","name":"阅读","color":"#7799AA","keywords":["搜索"]}]}"""
    private val remote = """{"schemaVersion":1,"pcRules":[{"file":"a"}],"mobileRules":[]}"""

    @Test fun neverTruncateWhenReadOrValidationFails() {
        for (bad in listOf("", "{", "{}", remote + " bad", remote.replace(""""pcRules":[{"file":"a"}]""", """"pcRules":123"""),
            remote.replace("mobileRules", "pcRules"), remote.replace(":1,", ":2,"), remote.replace("[]", "null"))) {
            var cached = false
            val result = SharedSync.refresh(local, setOf("pkg"), { dict }, { _, _ -> cached = true }, { bad },
                { _, _ -> fail("非法文件不能覆盖") }, { fail("保留待重试标记") })
            assertTrue(cached)
            assertTrue(result.bindingsFailed)
            assertTrue(result.issues.single().contains("绑定"))
        }
    }

    @Test fun firstSyncClassifiesPendingEditAndPreservesPcRules() {
        var written: String? = null
        var saved: SharedVaultConfig? = null
        val result = SharedSync.refresh(local, setOf("pkg"), { dict }, { _, _ -> }, { remote },
            { old, new -> assertEquals(remote, old); written = new }, { saved = it })
        assertTrue(result.issues.isEmpty())
        assertFalse(result.blockedByDictionary)
        assertTrue(written!!.contains(""""pcRules":[{"file":"a"}]"""))
        assertEquals("read", SharedVaultJson.rules(written!!).getValue("pkg").categoryId)
        assertEquals("阅读", saved!!.categories.single().name)
    }

    @Test fun failedWriteDoesNotClearLocalChangesAndDoesNotAffectUsagePermission() {
        val result = SharedSync.refresh(local, setOf("pkg"), { throw SecurityException() }, { _, _ -> }, { remote },
            { _, _ -> throw IOException() }, { fail("必须等待写入成功") })
        assertEquals(2, result.issues.size)
        assertTrue(result.dictionaryFailed)
        assertTrue(result.bindingsFailed)
        assertTrue(result.issues.none { it.contains("使用情况") })
        assertThrows(CancellationException::class.java) {
            SharedSync.refresh(local, setOf("pkg"), { dict }, { _, _ -> }, { throw CancellationException() }, { _, _ -> }, {})
        }
    }

    @Test fun readOnlySyncAcceptsRemoteDeletionAndKeepsCachedDictionaryOnError() {
        val cache = local.copy(categories = SharedVaultJson.categories(dict))
        var saved: SharedVaultConfig? = null
        val result = SharedSync.refresh(cache, emptySet(), { "bad" }, { _, _ -> fail() }, { remote },
            { _, _ -> fail("无编辑不应写入") }, { saved = it })
        assertTrue(result.dictionaryFailed)
        assertFalse(result.blockedByDictionary)
        assertTrue(result.issues.single().contains("词典"))
        assertTrue(saved!!.rules.isEmpty())
        assertEquals(cache.categories, saved!!.categories)
    }

    @Test fun pendingCategoryEditsMergeOntoRemoteDictionaryBeforeWritingBindingsAndBlockBindingsOnFailure() {
        val remoteDict = """{"schemaVersion":1,"updatedAtMs":50,"categories":[{"id":"read","name":"阅读","color":"#7799AA","keywords":["搜索","Obsidian新词"]},{"id":"play","name":"娱乐","color":"#F59E0B","keywords":[]}]}"""
        val pendingCats = linkedMapOf("刷视频" to "play")
        val previewCats = SharedVaultJson.applyCategoryEdits(SharedVaultJson.categories(remoteDict), pendingCats)
        val localEdited = SharedVaultConfig(previewCats).edit("tv.bili", "哔哩哔哩", "刷视频：B站", "now", "play", classify = true)

        // 写入词典失败时：不得清除 pendingCategories，且严禁继续写 item-bindings.json 或清空 pending！
        var cleared = false
        val failResult = SharedSync.refresh(
            localEdited, setOf("tv.bili"), { remoteDict }, { _, _ -> fail("写失败不应更新远端缓存") },
            { fail("词典未落盘时不应继续同步绑定"); null },
            { _, _ -> fail("严禁用未落盘预览污染 item-bindings.json") },
            { fail("严禁清空 pending") },
            pendingCategories = pendingCats,
            writeDictionary = { _, _ -> throw IOException("saf busy") },
            clearPendingCategories = { cleared = true },
            nowMs = 100L
        )
        assertFalse(cleared)
        assertTrue(failResult.blockedByDictionary)
        assertTrue(failResult.dictionaryFailed)
        assertTrue(failResult.issues.any { it.contains("分类词典同步失败") })

        // 写入成功时保留远端 Obsidian新词、递增 updatedAtMs、清空待提交词典改动，并将最新 categoryId 写入 item-bindings.json
        var writtenDict: String? = null
        var writtenBindings: String? = null
        var savedConfig: SharedVaultConfig? = null
        val okResult = SharedSync.refresh(
            localEdited, setOf("tv.bili"), { remoteDict }, { _, cfg -> savedConfig = cfg },
            { remote }, { _, text -> writtenBindings = text }, { savedConfig = it },
            pendingCategories = pendingCats,
            writeDictionary = { old, new -> assertEquals(remoteDict, old); writtenDict = new },
            clearPendingCategories = { cleared = true },
            nowMs = 100L
        )
        assertTrue(okResult.issues.isEmpty())
        assertFalse(okResult.blockedByDictionary)
        assertTrue(cleared)
        assertNotNull(writtenDict)
        assertTrue(writtenDict!!.contains(""""updatedAtMs": 100"""))
        val mergedCats = SharedVaultJson.categories(writtenDict!!)
        assertEquals(listOf("搜索", "Obsidian新词"), mergedCats[0].keywords)
        assertEquals(listOf("刷视频"), mergedCats[1].keywords)
        assertEquals("play", SharedVaultJson.rules(writtenBindings!!).getValue("tv.bili").categoryId)
        assertEquals("娱乐", savedConfig!!.category("刷视频：B站")?.name)
    }

    @Test fun missingOrCorruptDictionaryWithPendingCategoriesBlocksBindingsAndKeepsPending() {
        val pendingCats = linkedMapOf("新事项" to "play")
        val emptyLocal = SharedVaultConfig().edit("pkg.new", "新应用", "新事项", "now")
        var cleared = false
        for (badDict in listOf<String?>(null, "{broken")) {
            val res = SharedSync.refresh(
                emptyLocal, setOf("pkg.new"), { badDict }, { _, _ -> fail() },
                { fail("词典未提交不应同步绑定"); null },
                { _, _ -> fail("不得写绑定") },
                { fail("不得清 pending") },
                pendingCategories = pendingCats,
                writeDictionary = { _, _ -> fail("不得写词典") },
                clearPendingCategories = { cleared = true }
            )
            assertFalse(cleared)
            assertTrue(res.blockedByDictionary)
            assertTrue(res.dictionaryFailed)
            assertTrue(res.issues.isNotEmpty())
        }
    }

    @Test fun missingTargetCategoryRecomputesRulesAndCleansDanglingRemoteCategoryId() {
        val oldDict = """{"schemaVersion":1,"updatedAtMs":10,"categories":[{"id":"read","name":"阅读","color":"#7799AA","keywords":["看书"]},{"id":"temp","name":"临时","color":"#F59E0B","keywords":["看漫画"]}]}"""
        // 远端词典已删除 temp 分类
        val remoteDict = """{"schemaVersion":1,"updatedAtMs":20,"categories":[{"id":"read","name":"阅读","color":"#7799AA","keywords":["看书"]}]}"""
        val remoteBindings = """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"pkg.comic","appLabel":"漫画","itemName":"看漫画","categoryId":"temp","updatedAt":"old"},{"matchType":"app","packageName":"pkg.book","appLabel":"书城","itemName":"看书","categoryId":"read","updatedAt":"old","extra":7}]}"""

        val cached = SharedVaultConfig(
            SharedVaultJson.categories(oldDict),
            SharedVaultJson.rules(remoteBindings)
        ).edit("pkg.comic2", "漫画2", "看漫画:第2话", "now", "temp", classify = true)

        var dictWritten = false
        var bindingsWritten: String? = null
        var cleared = false
        var latestConfig: SharedVaultConfig? = null
        val result = SharedSync.refresh(
            cached = cached,
            pending = setOf("pkg.comic2"),
            dictionary = { remoteDict },
            cacheDictionary = { _, cfg -> latestConfig = cfg },
            bindings = { remoteBindings },
            write = { _, text -> bindingsWritten = text },
            cacheRules = { latestConfig = it },
            pendingCategories = linkedMapOf("看漫画" to "temp"),
            writeDictionary = { _, _ -> dictWritten = true },
            clearPendingCategories = { cleared = true },
            nowMs = 100L
        )
        assertFalse(dictWritten)
        assertFalse(result.blockedByDictionary)
        assertFalse(result.dictionaryFailed)
        assertFalse(result.bindingsFailed)
        assertTrue(cleared)
        assertTrue(result.issues.any { it.contains("已不存在") })
        assertNotNull(bindingsWritten)
        val syncedRules = SharedVaultJson.rules(bindingsWritten!!)
        // 两个绑定看漫画的规则均已清空悬空 temp categoryId
        assertEquals("", syncedRules.getValue("pkg.comic").categoryId)
        assertEquals("", syncedRules.getValue("pkg.comic2").categoryId)
        assertEquals("read", syncedRules.getValue("pkg.book").categoryId)
        // 未受影响的规则保留原样及未知字段
        val bookJson = JsonParser.parseString(bindingsWritten!!).asJsonObject
            .getAsJsonArray("mobileRules")
            .first { it.asJsonObject["packageName"].asString == "pkg.book" }
            .asJsonObject
        assertEquals(7, bookJson["extra"].asInt)
        assertEquals("", latestConfig!!.rules.getValue("pkg.comic").categoryId)
        assertEquals("", latestConfig!!.rules.getValue("pkg.comic2").categoryId)
    }

    @Test fun remoteDictionaryUnclassifyClearsStaleRuleCategoryIdInSnapshot() {
        val oldDict = """{"schemaVersion":1,"updatedAtMs":10,"categories":[{"id":"read","name":"阅读","color":"#7799AA","keywords":["看书"]}]}"""
        val newDict = """{"schemaVersion":1,"updatedAtMs":20,"categories":[{"id":"read","name":"阅读","color":"#7799AA","keywords":[]}]}"""
        val remoteBindings = """{"schemaVersion":1,"pcRules":[],"mobileRules":[{"matchType":"app","packageName":"pkg.book","appLabel":"书城","itemName":"看书","categoryId":"read","updatedAt":"old"}]}"""
        val cached = SharedVaultConfig(
            SharedVaultJson.categories(oldDict),
            SharedVaultJson.rules(remoteBindings)
        )
        assertEquals("read", cached.rules.getValue("pkg.book").categoryId)

        var dictSnapshot: SharedVaultConfig? = null
        var rulesSnapshot: SharedVaultConfig? = null
        val result = SharedSync.refresh(
            cached = cached,
            pending = emptySet(),
            dictionary = { newDict },
            cacheDictionary = { _, cfg -> dictSnapshot = cfg },
            bindings = { remoteBindings },
            write = { _, _ -> fail("只读刷新不应写入 item-bindings.json") },
            cacheRules = { rulesSnapshot = it }
        )
        assertTrue(result.issues.isEmpty())
        assertEquals("", dictSnapshot!!.rules.getValue("pkg.book").categoryId)
        assertEquals("", rulesSnapshot!!.rules.getValue("pkg.book").categoryId)
        assertNull(rulesSnapshot!!.category("看书"))
    }

    @Test fun migratesLegacyMobileRulesOnceIntoDedicatedMobileFileWithoutPcRules() {
        val legacy = """{"schemaVersion":1,"pcRules":[{"matchType":"app","processName":"code","pattern":"","itemName":"编程"}],"mobileRules":[{"matchType":"app","packageName":"pkg.legacy","appLabel":"阅读器","itemName":"搜索","categoryId":"","updatedAt":"old"}]}"""
        var writtenPrev: String? = "UNSET"
        var writtenBody: String? = null
        var saved: SharedVaultConfig? = null
        val result = SharedSync.refresh(
            cached = SharedVaultConfig(),
            pending = emptySet(),
            dictionary = { dict },
            cacheDictionary = { _, _ -> },
            bindings = { null },
            write = { prev, body -> writtenPrev = prev; writtenBody = body },
            cacheRules = { saved = it },
            legacyBindings = { legacy }
        )
        assertTrue(result.issues.isEmpty())
        assertNull(writtenPrev)
        assertNotNull(writtenBody)
        val root = JsonParser.parseString(writtenBody!!).asJsonObject
        assertEquals("mobile", root["device"].asString)
        assertFalse(root.has("pcRules"))
        assertEquals(1, root.getAsJsonArray("mobileRules").size())
        assertEquals("搜索", saved!!.rules.getValue("pkg.legacy").itemName)
        assertEquals("read", saved!!.rules.getValue("pkg.legacy").categoryId)
    }

    @Test fun pendingSubItemAndMainItemEditsRefreshAffectedRemoteRulesAccurately() {
        val remoteDict = """{"schemaVersion":1,"updatedAtMs":10,"categories":[{"id":"play","name":"娱乐","color":"#F59E0B","keywords":["手机"]},{"id":"study","name":"学习","color":"#0F766E","keywords":[]},{"id":"read","name":"阅读","color":"#7799AA","keywords":[]}]}"""
        val remoteBindings = """{"schemaVersion":1,"device":"mobile","mobileRules":[
            {"matchType":"app","packageName":"pkg.words","appLabel":"背单词","itemName":"手机 ： 背单词","categoryId":"play","updatedAt":"old"},
            {"matchType":"app","packageName":"pkg.video","appLabel":"短视频","itemName":"手机:刷视频","categoryId":"play","updatedAt":"old","extra":9},
            {"matchType":"app","packageName":"pkg.phone","appLabel":"浏览器","itemName":"手机","categoryId":"play","updatedAt":"old"}
        ]}"""

        // 1. 仅改子事项「手机:背单词」到 study：仅更新 pkg.words，保留 pkg.video 的原样与未知字段
        var writtenDict1: String? = null
        var writtenBindings1: String? = null
        val res1 = SharedSync.refresh(
            cached = SharedVaultConfig(SharedVaultJson.categories(remoteDict), SharedVaultJson.rules(remoteBindings)),
            pending = emptySet(),
            dictionary = { remoteDict },
            cacheDictionary = { _, _ -> },
            bindings = { remoteBindings },
            write = { _, text -> writtenBindings1 = text },
            cacheRules = {},
            pendingCategories = linkedMapOf("手机:背单词" to "study"),
            writeDictionary = { _, text -> writtenDict1 = text },
            clearPendingCategories = {},
            nowMs = 20L
        )
        assertTrue(res1.issues.isEmpty())
        assertNotNull(writtenDict1)
        val rules1 = SharedVaultJson.rules(writtenBindings1!!)
        assertEquals("study", rules1.getValue("pkg.words").categoryId)
        assertEquals("play", rules1.getValue("pkg.video").categoryId)
        assertEquals("play", rules1.getValue("pkg.phone").categoryId)
        val videoJson1 = JsonParser.parseString(writtenBindings1!!).asJsonObject
            .getAsJsonArray("mobileRules")
            .first { it.asJsonObject["packageName"].asString == "pkg.video" }
            .asJsonObject
        assertEquals(9, videoJson1["extra"].asInt)

        // 2. 改主事项「手机」到 read：同步更新 pkg.phone 与继承主事项的 pkg.video，但不覆盖已独立归类的 pkg.words
        var writtenBindings2: String? = null
        val res2 = SharedSync.refresh(
            cached = SharedVaultConfig(SharedVaultJson.categories(writtenDict1!!), rules1),
            pending = emptySet(),
            dictionary = { writtenDict1 },
            cacheDictionary = { _, _ -> },
            bindings = { writtenBindings1 },
            write = { _, text -> writtenBindings2 = text },
            cacheRules = {},
            pendingCategories = linkedMapOf("手机" to "read"),
            writeDictionary = { _, _ -> },
            clearPendingCategories = {},
            nowMs = 30L
        )
        assertTrue(res2.issues.isEmpty())
        val rules2 = SharedVaultJson.rules(writtenBindings2!!)
        assertEquals("study", rules2.getValue("pkg.words").categoryId)
        assertEquals("read", rules2.getValue("pkg.video").categoryId)
        assertEquals("read", rules2.getValue("pkg.phone").categoryId)
    }

    @Test fun offlinePreviewDoesNotClaimOtherAppsOrResurrectRemoteDeletions() {
        val base = SharedVaultConfig(SharedVaultJson.categories(dict))
            .edit("p", "甲", "搜索", "before")
            .edit("q", "乙", "搜索:资料", "before")
        val edits = BindingEdits(base, emptySet(), emptyMap()).edit("p", "甲", "搜索", "now", null, true)
        assertEquals("", edits.config.rules.getValue("q").categoryId)
        assertEquals(setOf("p"), edits.pending)
        assertEquals(mapOf("搜索" to ""), edits.categories)
        val deleted = edits.edit("r", "丙", null, "later", null, false)
        assertEquals(setOf("p", "r"), deleted.pending)

        for (target in listOf(null, "ZZ", "搜索:资料")) {
            val row = if (target == null) "" else """
                {"matchType":"app","packageName":"q","appLabel":"远端","itemName":"$target",
                 "categoryId":"read","updatedAt":"new","extra":{"n":7}}
            """
            val current = """{"schemaVersion":1,"mobileRules":[$row]}"""
            var written = ""
            var saved = SharedVaultConfig()
            val result = SharedSync.refresh(
                edits.config, edits.pending, { dict }, { _, _ -> }, { current },
                { old, body -> assertEquals(current, old); written = body }, { saved = it },
                pendingCategories = edits.categories
            )
            assertTrue(result.issues.isEmpty())
            val rules = SharedVaultJson.rules(written)
            assertEquals(rules, saved.rules)
            assertEquals("搜索", rules.getValue("p").itemName)
            if (target == null) {
                assertFalse("q" in rules)
            } else {
                val q = rules.getValue("q")
                assertEquals(target, q.itemName)
                assertEquals("远端", q.appLabel)
                assertEquals("new", q.updatedAt)
                assertEquals("", q.categoryId)
                val obj = JsonParser.parseString(written).asJsonObject.getAsJsonArray("mobileRules")
                    .single { it.asJsonObject["packageName"].asString == "q" }.asJsonObject
                assertEquals(7, obj.getAsJsonObject("extra")["n"].asInt)
            }
        }
    }

    @Test fun nestedDuplicatesAndRawControlsBlockAllWritesAndKeepEditsForRetry() {
        val withDeep = dict.replace("搜索", "搜索:资料:原词")
        val pending = mapOf("新词" to "read")
        val badInputs = listOf(
            withDeep.replace("""["搜索:资料:原词"]""", """["搜索:资料:原词"],"keywords":[]"""),
            withDeep.replace(""""keywords":""", """"key\u0077ords":[],"keywords":"""),
            withDeep.replace(""""id":""", """"extra":[{"n":1,"n":2}],"id":""")
        ) + (0..31).map { withDeep.replace("原词", "原" + it.toChar() + "词") }
        for (bad in badInputs) {
            assertThrows(Exception::class.java) { SharedVaultJson.categories(bad) }
            assertThrows(Exception::class.java) { SharedVaultJson.mergeDictionary(bad, pending, 10L) }
            val result = SharedSync.refresh(
                local, setOf("pkg"), { bad }, { _, _ -> fail() }, { fail(); null },
                { _, _ -> fail() }, { fail() }, pendingCategories = pending,
                writeDictionary = { _, _ -> fail() }, clearPendingCategories = { fail() }
            )
            assertTrue(result.blockedByDictionary && result.dictionaryFailed)
        }
        val valid = withDeep.replace("原词", """原\n词""")
        val merged = SharedVaultJson.mergeDictionary(valid, pending, 10L)!!
        assertEquals(listOf("搜索:资料:原\n词", "新词"), SharedVaultJson.categories(merged).single().keywords)
    }
}
