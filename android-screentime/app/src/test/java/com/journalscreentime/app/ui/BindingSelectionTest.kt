package com.journalscreentime.app.ui

import androidx.compose.ui.graphics.Color
import com.journalscreentime.app.core.DiaryCategory
import com.journalscreentime.app.core.MobileRule
import com.journalscreentime.app.core.SharedVaultConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BindingSelectionTest {
    private val categories = listOf(
        DiaryCategory("browse", "浏览", "#47aaF080", listOf("刷B站")),
        DiaryCategory("study", "学习", "#0FA8", listOf("看书", "手机:背单词")),
        DiaryCategory("diet", "饮食", "#F5A", listOf("吃")),
        DiaryCategory("play", "娱乐", "#0F766E", listOf("手机"))
    )
    private val staleRule = MobileRule("pkg.stale", "旧应用", "已取消归类", "browse", "old")
    private val config = SharedVaultConfig(categories, mapOf(staleRule.packageName to staleRule))

    @Test
    fun initialIgnoresStaleRuleCategoryIdWhenDictionaryIsLoaded() {
        val state = BindingSelectionState.initial(config, staleRule.itemName)
        assertNull(state.selectedCategoryId)
        assertEquals("已取消归类", state.lastNormalizedItem)
    }

    @Test
    fun switchingBetweenSubItemsImmediatelyRefreshesIndependentCategory() {
        var state = BindingSelectionState.initial(config, "手机:刷视频")
        assertEquals("play", state.selectedCategoryId)

        // 从继承主事项的「手机:刷视频」改到已独立归类的「手机:背单词」，分类胶囊立即切为学习
        state = state.onInputChanged("手机:背单词", config)
        assertEquals("study", state.selectedCategoryId)
        assertEquals("手机:背单词", state.lastNormalizedItem)

        // 改回普通子项时切回主事项分类
        state = state.onInputChanged("手机：刷视频", config)
        assertEquals("play", state.selectedCategoryId)
        assertEquals("手机:刷视频", state.lastNormalizedItem)
    }

    @Test
    fun manualSelectionIsPreservedForNormalizedEquivalentInputOnly() {
        var state = BindingSelectionState.initial(config, "刷B站")
        assertEquals("browse", state.selectedCategoryId)
        state = state.onCategoryPicked("study")
        assertEquals("study", state.selectedCategoryId)

        // 末尾冒号或空白规范化等价，保留手选
        state = state.onInputChanged("刷B站:", config)
        assertEquals("study", state.selectedCategoryId)
        state = state.onInputChanged(" 刷B站 ： ", config)
        assertEquals("study", state.selectedCategoryId)

        // 键入具体子项后目标项变更，自动切回词典分类避免误覆盖
        state = state.onInputChanged("刷B站:课程", config)
        assertEquals("browse", state.selectedCategoryId)
        assertNull(state.manualTargetItem)
    }

    @Test
    fun preselectedCategoryOnBlankInputSurvivesSingleCharDictionaryKeywordPrefix() {
        var state = BindingSelectionState.initial(config, "")
        assertNull(state.selectedCategoryId)
        state = state.onCategoryPicked("play")
        assertEquals("play", state.selectedCategoryId)

        // 先键入命中单字词条「吃」再补全为「吃鸡」，不得静默重置为「饮食」或清空
        state = state.onInputChanged("吃", config)
        assertEquals("play", state.selectedCategoryId)
        state = state.onInputChanged("吃鸡", config)
        assertEquals("play", state.selectedCategoryId)
        state = state.onInputChanged("吃鸡:双排", config)
        assertEquals("play", state.selectedCategoryId)
    }

    @Test
    fun switchingMainTitleFromNonBlankManualSelectionUpdatesToNewDictionaryCategory() {
        var state = BindingSelectionState.initial(config, "刷B站")
            .onCategoryPicked(null) // 手选未分类
        assertNull(state.selectedCategoryId)

        // 改绑为另一个已有主事项「看书」时自动切回其词典分类，避免误把「看书」移除出词典
        state = state.onInputChanged("看书", config)
        assertEquals("study", state.selectedCategoryId)

        // 点选已有词条胶囊同样同步分类并解除手选锁
        state = state.onCategoryPicked("play").onKeywordPicked("刷B站", "browse")
        assertEquals("刷B站", state.input)
        assertEquals("browse", state.selectedCategoryId)
        assertNull(state.manualTargetItem)
    }

    @Test
    fun subItemSafeguardHintAndClassifyDecisionHandleInheritanceCleanly() {
        // 输入含子项且主事项「手机」已归入「娱乐」：选未分类或「娱乐」均提示不设子项独立分类
        assertEquals(
            "不设子项独立分类（跟随主事项归入 娱乐）",
            bindingCategoryHint(config, "手机:背单词", null)
        )
        assertEquals(
            "不设子项独立分类（跟随主事项归入 娱乐）",
            bindingCategoryHint(config, "手机 ： 背单词", "play")
        )
        assertEquals(
            "当前子项独立分类：学习",
            bindingCategoryHint(config, "手机:背单词", "study")
        )
        assertEquals(
            "子项独立归入「浏览」（保存后同步至日记词典）",
            bindingCategoryHint(config, "手机:刷视频", "browse")
        )

        // 已有独立词条「手机:背单词」(study)：选未分类或主事项分类 play 均需触发 classify 以移除独立词条回退继承
        assertTrue(shouldClassify(config, "手机:背单词", null))
        assertTrue(shouldClassify(config, "手机:背单词", "play"))
        assertFalse(shouldClassify(config, "手机:背单词", "study"))
        assertTrue(shouldClassify(config, "手机:背单词", "browse"))

        // 尚无独立词条「手机:刷视频」：选未分类或主事项分类 play 无需无意义写词典；选其他分类才写入
        assertFalse(shouldClassify(config, "手机:刷视频", null))
        assertFalse(shouldClassify(config, "手机:刷视频", "play"))
        assertTrue(shouldClassify(config, "手机:刷视频", "study"))
    }

    @Test
    fun categoryTintSupportsThreeFourSixAndEightDigitHexColors() {
        assertEquals(Color(0xFF47AAF0L), categories[0].tint())
        assertEquals(Color(0xFF00FFAAL), categories[1].tint())
        assertEquals(Color(0xFFFF55AAL), categories[2].tint())
        assertEquals(Color(0xFF0F766EL), categories[3].tint())
    }
}
