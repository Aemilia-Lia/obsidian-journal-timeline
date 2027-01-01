package com.journalscreentime.app.data

import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.SharedVaultJson
import kotlinx.coroutines.CancellationException
import java.time.OffsetDateTime

internal data class SharedSyncResult(
    val issues: List<String>,
    val blockedByDictionary: Boolean = false,
    val dictionaryFailed: Boolean = false,
    val bindingsFailed: Boolean = false
)

internal object SharedSync {
    fun refresh(
        cached: SharedVaultConfig, pending: Set<String>,
        dictionary: () -> String?, cacheDictionary: (String, SharedVaultConfig) -> Unit,
        bindings: () -> String?, write: (String?, String) -> Unit,
        cacheRules: (SharedVaultConfig) -> Unit,
        pendingCategories: Map<String, String> = emptyMap(),
        writeDictionary: (String?, String) -> Unit = { _, _ -> },
        clearPendingCategories: () -> Unit = {},
        nowMs: Long = System.currentTimeMillis(),
        legacyBindings: () -> String? = { null }
    ): SharedSyncResult {
        val issues = mutableListOf<String>()
        var config = cached
        var blockedByDictionary = false
        var dictionaryFailed = false
        var bindingsFailed = false
        try {
            val text = dictionary()
            if (pendingCategories.isNotEmpty()) {
                if (text == null && cached.categories.isEmpty()) {
                    issues.add("未找到日记词典，保留本机缓存。")
                    dictionaryFailed = true
                    blockedByDictionary = true
                } else {
                    val baseCategories = if (text != null) SharedVaultJson.categories(text) else cached.categories
                    val baseIds = baseCategories.mapTo(mutableSetOf()) { it.id }
                    val missingTargets = pendingCategories.filter { (_, target) ->
                        val trimmed = target.trim()
                        trimmed.isNotEmpty() && trimmed !in baseIds
                    }
                    val mergedDict = SharedVaultJson.mergeDictionary(text, pendingCategories, nowMs, cached.categories)
                    if (mergedDict != null && mergedDict != text) {
                        writeDictionary(text, mergedDict)
                    }
                    val finalText = mergedDict ?: text
                    if (finalText != null) {
                        val categories = SharedVaultJson.categories(finalText)
                        val updated = cached.withRefreshedCategories(categories)
                        cacheDictionary(finalText, updated)
                        config = updated
                    }
                    clearPendingCategories()
                    if (missingTargets.isNotEmpty()) {
                        issues.add("部分目标分类在日记词典中已不存在，已按最新词典重新归类。")
                    }
                }
            } else if (text == null) {
                issues.add("未找到日记词典，保留本机缓存。")
                dictionaryFailed = true
            } else {
                val categories = SharedVaultJson.categories(text)
                val updated = cached.withRefreshedCategories(categories)
                if (updated != cached) {
                    cacheDictionary(text, updated)
                    config = updated
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            dictionaryFailed = true
            if (pendingCategories.isNotEmpty()) {
                blockedByDictionary = true
                issues.add("分类词典同步失败，已保留本机修改，请重试。")
            } else {
                issues.add("词典读取失败，保留本机缓存。")
            }
        }
        // 待提交词典尚未落盘时，严禁将未提交的预览分类写入远端 item-bindings.json 或清空 pending。
        if (blockedByDictionary) {
            return SharedSyncResult(
                issues = issues,
                blockedByDictionary = true,
                dictionaryFailed = true,
                bindingsFailed = false
            )
        }
        try {
            val remote = bindings()
            val legacy = if (remote == null) legacyBindings() else null
            val merged = SharedVaultJson.merge(
                remote, config, pending, OffsetDateTime.now().toString(),
                legacy = legacy, refreshCategories = pendingCategories.isNotEmpty()
            )
            val rawRules = merged?.let(SharedVaultJson::rules).orEmpty()
            val reconciledRules = config.reconcileRules(rawRules)
            if (merged != null && merged != remote) write(remote, merged)
            if (reconciledRules != cached.rules || reconciledRules != config.rules || pending.isNotEmpty()) {
                cacheRules(config.copy(rules = reconciledRules))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            bindingsFailed = true
            issues.add("事项绑定同步失败，已保留本机记录，请重试。")
        }
        return SharedSyncResult(
            issues = issues,
            blockedByDictionary = false,
            dictionaryFailed = dictionaryFailed,
            bindingsFailed = bindingsFailed
        )
    }
}
