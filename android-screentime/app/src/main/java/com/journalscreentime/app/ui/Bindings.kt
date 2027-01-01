package com.journalscreentime.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.journalscreentime.app.core.DiaryCategory
import com.journalscreentime.app.core.SharedVaultConfig
import com.journalscreentime.app.core.SharedVaultJson
import com.journalscreentime.app.data.AppMetadataCache

internal fun DiaryCategory.tint(): Color {
    val rgb = SharedVaultJson.toRgbHex(color)
    return Color(0xFF000000L or rgb.drop(1).toLong(16))
}

internal data class BindingSelectionState(
    val input: String,
    val selectedCategoryId: String?,
    val lastNormalizedItem: String,
    val manualTargetItem: String? = null
) {
    companion object {
        fun initial(config: SharedVaultConfig, initialItem: String): BindingSelectionState =
            BindingSelectionState(
                input = initialItem,
                selectedCategoryId = if (config.categories.isNotEmpty()) config.category(initialItem)?.id else null,
                lastNormalizedItem = SharedVaultJson.normalizeHierarchyTitle(initialItem),
                manualTargetItem = null
            )
    }

    fun onInputChanged(next: String, config: SharedVaultConfig): BindingSelectionState {
        val nextNormalized = SharedVaultJson.normalizeHierarchyTitle(next)
        if (nextNormalized == lastNormalizedItem) return copy(input = next)
        if (manualTargetItem == "") {
            return copy(input = next, lastNormalizedItem = nextNormalized)
        }
        val nextManual = if (manualTargetItem != null && nextNormalized != manualTargetItem) null else manualTargetItem
        val nextCategory = if (nextManual == null) config.category(next)?.id else selectedCategoryId
        return copy(
            input = next,
            selectedCategoryId = nextCategory,
            lastNormalizedItem = nextNormalized,
            manualTargetItem = nextManual
        )
    }

    fun onCategoryPicked(categoryId: String?): BindingSelectionState {
        val currentNormalized = SharedVaultJson.normalizeHierarchyTitle(input)
        return copy(
            selectedCategoryId = categoryId,
            lastNormalizedItem = currentNormalized,
            manualTargetItem = currentNormalized
        )
    }

    fun onKeywordPicked(item: String, categoryId: String): BindingSelectionState =
        copy(
            input = item,
            selectedCategoryId = categoryId,
            lastNormalizedItem = SharedVaultJson.normalizeHierarchyTitle(item),
            manualTargetItem = null
        )
}

internal fun shouldClassify(config: SharedVaultConfig, item: String, selectedCategoryId: String?): Boolean {
    if (config.categories.isEmpty()) return false
    val normalized = SharedVaultJson.normalizeHierarchyTitle(item)
    if (!SharedVaultJson.isBindable(normalized)) return false
    val main = SharedVaultJson.extractMainTitle(normalized)
    val hasSubItem = main != normalized
    val exactId = config.exactCategory(normalized)?.id
    val mainId = if (hasSubItem) config.exactCategory(main)?.id else null
    if (hasSubItem && mainId != null) {
        val wantsInherit = selectedCategoryId.isNullOrBlank() || selectedCategoryId == mainId
        return if (wantsInherit) exactId != null else selectedCategoryId != exactId
    }
    val currentId = config.category(normalized)?.id
    return selectedCategoryId != currentId
}

internal fun bindingCategoryHint(config: SharedVaultConfig, input: String, selectedCategoryId: String?): String {
    if (input.isNotBlank() && !SharedVaultJson.isBindable(input)) {
        return "请使用「主事项」或「主事项:子事项」，主事项不能为空"
    }
    if (config.categories.isEmpty()) return "可自由输入事项名；绑定日记库同步词典后可归类"
    val normalized = SharedVaultJson.normalizeHierarchyTitle(input)
    val main = SharedVaultJson.extractMainTitle(normalized)
    val hasSubItem = normalized.isNotEmpty() && main != normalized
    val mainCategory = if (hasSubItem) config.exactCategory(main) else null
    val exactCategory = if (normalized.isNotEmpty()) config.exactCategory(normalized) else null
    val currentDictCategory = config.category(input)
    val selectedCategory = config.categories.firstOrNull { it.id == selectedCategoryId }
    if (hasSubItem && mainCategory != null) {
        return when {
            selectedCategory == null || selectedCategory.id == mainCategory.id ->
                "不设子项独立分类（跟随主事项归入 ${mainCategory.name}）"
            selectedCategory.id != exactCategory?.id ->
                "子项独立归入「${selectedCategory.name}」（保存后同步至日记词典）"
            else -> "当前子项独立分类：${selectedCategory.name}"
        }
    }
    return when {
        selectedCategory != null && normalized.isNotEmpty() && selectedCategory.id != currentDictCategory?.id ->
            "归入「${selectedCategory.name}」（保存后同步至日记词典）"
        selectedCategory != null -> "当前分类：${selectedCategory.name}"
        normalized.isNotEmpty() && currentDictCategory != null ->
            "设为未分类（保存后从日记词典移除）"
        else -> "未分类 · 可在下方点选分类直接归类"
    }
}

@Composable
internal fun BindingBadge(config: SharedVaultConfig, pkg: String) {
    val item = config.rules[pkg]?.itemName ?: return
    val valid = SharedVaultJson.isBindable(item)
    val category = if (valid) config.category(item) else null
    val status = if (valid) category?.name ?: "未分类" else "待改绑，未导出"
    val tint = category?.tint() ?: Color(0xFF94A3B8)
    Surface(Modifier.padding(top = 3.dp), color = tint.copy(alpha = 0.14f), shape = RoundedCornerShape(7.dp)) {
        Row(Modifier.padding(horizontal = 6.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(7.dp).background(tint, CircleShape))
            Text("$item · $status", Modifier.padding(start = 5.dp),
                style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

internal fun LazyListScope.bindingRows(
    data: Report, cache: AppMetadataCache, config: SharedVaultConfig, enabled: Boolean,
    refresh: () -> Unit, edit: (String) -> Unit
) {
    val bound = config.rules.keys.sortedBy { config.rules[it]?.appLabel }
    val recent = data.recent.filterNot { it in config.rules }
    item {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("日记词典", style = MaterialTheme.typography.titleMedium)
                Text("${config.categories.size} 个分类 · ${config.categories.sumOf { it.keywords.size }} 个关键词",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            TextButton(onClick = refresh, enabled = enabled) { Text("刷新词典") }
        }
    }
    item { Text("已绑定 · ${bound.size}", style = MaterialTheme.typography.titleSmall) }
    if (bound.isEmpty()) item { Text("点击应用、排行或展开后的流水即可绑定。", style = MaterialTheme.typography.bodySmall) }
    fun applications(packages: List<String>) {
        items(packages, key = { "binding:$it" }) { pkg ->
            val name = data.label(pkg, config)
            Surface(onClick = { edit(pkg) }, shape = RoundedCornerShape(16.dp)) {
                Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    AppIcon(pkg, name, cache)
                    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                        Text(name, fontWeight = FontWeight.Medium)
                        Text(pkg, style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                        BindingBadge(config, pkg)
                    }
                    Icon(Icons.Rounded.ChevronRight, if (pkg in config.rules) "编辑或清除绑定" else "绑定事项")
                }
            }
        }
    }
    applications(bound)
    item { Text("近 7 天常用 · 未绑定", style = MaterialTheme.typography.titleSmall) }
    if (recent.isEmpty()) item { Text("暂无未绑定的常用应用", style = MaterialTheme.typography.bodySmall) }
    applications(recent)
}

internal fun Report.label(pkg: String, config: SharedVaultConfig) =
    names[pkg]?.takeUnless { it == pkg } ?: config.rules[pkg]?.appLabel ?: pkg

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BindingDialog(
    pkg: String, name: String, config: SharedVaultConfig, enabled: Boolean,
    dismiss: () -> Unit, save: (String?, String?, Boolean) -> Unit
) {
    val rule = config.rules[pkg]
    val initialItem = rule?.itemName.orEmpty()
    val initialState = remember(pkg, initialItem, config.categories) {
        BindingSelectionState.initial(config, initialItem)
    }
    var input by rememberSaveable(pkg) { mutableStateOf(initialState.input) }
    var selectedCategoryId by rememberSaveable(pkg) { mutableStateOf(initialState.selectedCategoryId) }
    var lastNormalizedItem by rememberSaveable(pkg) { mutableStateOf(initialState.lastNormalizedItem) }
    var manualTargetItem by rememberSaveable(pkg) { mutableStateOf(initialState.manualTargetItem) }
    fun currentState() = BindingSelectionState(input, selectedCategoryId, lastNormalizedItem, manualTargetItem)
    fun applyState(next: BindingSelectionState) {
        input = next.input
        selectedCategoryId = next.selectedCategoryId
        lastNormalizedItem = next.lastNormalizedItem
        manualTargetItem = next.manualTargetItem
    }

    val bindable = SharedVaultJson.isBindable(input)
    val bindableCategories = remember(config.categories) {
        config.categories.mapNotNull { cat ->
            val allowed = cat.keywords.filter(SharedVaultJson::isBindable)
            if (allowed.isEmpty()) null else cat.copy(keywords = allowed)
        }
    }

    AlertDialog(
        onDismissRequest = dismiss,
        title = {
            Column {
                Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(pkg, style = MaterialTheme.typography.bodySmall)
            }
        },
        text = {
            Column {
                OutlinedTextField(
                    value = input,
                    onValueChange = { next -> applyState(currentState().onInputChanged(next, config)) },
                    singleLine = true,
                    isError = input.isNotBlank() && !bindable,
                    label = { Text("绑定事项") },
                    modifier = Modifier.fillMaxWidth(),
                    supportingText = {
                        Text(bindingCategoryHint(config, input, selectedCategoryId))
                    }
                )
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 340.dp)) {
                    if (config.categories.isNotEmpty()) {
                        item(key = "category_picker") {
                            val normalized = SharedVaultJson.normalizeHierarchyTitle(input)
                            val main = SharedVaultJson.extractMainTitle(normalized)
                            val sectionTitle = if (normalized.isNotEmpty() && main != normalized) {
                                "子事项归类 · 仅作用于「$normalized」（不改主事项「$main」）"
                            } else {
                                "事项归类 · 同步至日记词典"
                            }
                            Text(
                                sectionTitle,
                                Modifier.padding(top = 6.dp, bottom = 4.dp),
                                style = MaterialTheme.typography.labelLarge
                            )
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                FilterChip(
                                    selected = selectedCategoryId == null,
                                    onClick = { applyState(currentState().onCategoryPicked(null)) },
                                    label = { Text("未分类") }
                                )
                                config.categories.forEach { category ->
                                    val tint = category.tint()
                                    val isSelected = selectedCategoryId == category.id
                                    FilterChip(
                                        selected = isSelected,
                                        onClick = { applyState(currentState().onCategoryPicked(category.id)) },
                                        leadingIcon = {
                                            Box(Modifier.size(8.dp).background(tint, CircleShape))
                                        },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = tint.copy(alpha = 0.16f),
                                            selectedLabelColor = MaterialTheme.colorScheme.onSurface
                                        ),
                                        border = FilterChipDefaults.filterChipBorder(
                                            enabled = true,
                                            selected = isSelected,
                                            selectedBorderColor = tint,
                                            selectedBorderWidth = 1.2.dp
                                        ),
                                        label = { Text(category.name) }
                                    )
                                }
                            }
                            if (bindableCategories.isNotEmpty()) {
                                Text(
                                    "或点选词典已有事项",
                                    Modifier.padding(top = 10.dp),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                    items(bindableCategories, key = { "kw:${it.id}" }) { category ->
                        Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(9.dp).background(category.tint(), CircleShape))
                            Text(category.name, Modifier.padding(start = 7.dp), style = MaterialTheme.typography.labelLarge)
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            category.keywords.forEach { item ->
                                FilterChip(
                                    selected = SharedVaultJson.normalizeHierarchyTitle(input) ==
                                        SharedVaultJson.normalizeHierarchyTitle(item),
                                    onClick = { applyState(currentState().onKeywordPicked(item, category.id)) },
                                    label = { Text(item) }
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val trimmed = input.trim()
                    if (!bindable) return@TextButton
                    val classify = shouldClassify(config, trimmed, selectedCategoryId)
                    save(trimmed, selectedCategoryId, classify)
                },
                enabled = enabled && bindable
            ) { Text("保存") }
        },
        dismissButton = {
            Row {
                if (rule != null) TextButton(onClick = { save(null, null, false) }, enabled = enabled) {
                    Text("清除绑定", color = MaterialTheme.colorScheme.error)
                }
                TextButton(onClick = dismiss) { Text("取消") }
            }
        }
    )
}
