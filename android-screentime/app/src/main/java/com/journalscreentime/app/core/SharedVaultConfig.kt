package com.journalscreentime.app.core

import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.StringReader
import java.time.Instant

data class DiaryCategory(val id: String, val name: String, val color: String, val keywords: List<String>)

data class MobileRule(
    val packageName: String,
    val appLabel: String,
    val itemName: String,
    val categoryId: String,
    val updatedAt: String
)

data class SharedVaultConfig(
    val categories: List<DiaryCategory> = emptyList(),
    val rules: Map<String, MobileRule> = emptyMap()
) {
    private val index = buildMap {
        for (category in categories) {
            for (keyword in category.keywords) {
                val normalized = SharedVaultJson.normalizeHierarchyTitle(keyword)
                if (normalized.isNotEmpty()) putIfAbsent(normalized, category)
            }
        }
    }

    fun exactCategory(item: String): DiaryCategory? {
        val normalized = SharedVaultJson.normalizeHierarchyTitle(item)
        if (normalized.isEmpty()) return null
        return index[normalized]
    }

    fun category(item: String): DiaryCategory? {
        val normalized = SharedVaultJson.normalizeHierarchyTitle(item)
        if (normalized.isEmpty()) return null
        index[normalized]?.let { return it }
        // 三级及更深的词条只认精确匹配，只有一级子事项可以继承主项。
        if (!SharedVaultJson.isBindable(normalized)) return null
        val main = SharedVaultJson.extractMainTitle(normalized)
        return if (main != normalized && main.isNotEmpty()) index[main] else null
    }

    fun reconcileRules(targetRules: Map<String, MobileRule>): Map<String, MobileRule> {
        if (categories.isEmpty()) return targetRules
        var changed = false
        val refreshed = targetRules.mapValues { (_, rule) ->
            val resolved = category(rule.itemName)?.id.orEmpty()
            if (rule.categoryId == resolved) rule else {
                changed = true
                rule.copy(categoryId = resolved)
            }
        }
        return if (changed) refreshed else targetRules
    }

    fun withRefreshedCategories(newCategories: List<DiaryCategory>): SharedVaultConfig {
        val updated = copy(categories = newCategories)
        if (newCategories.isEmpty()) return updated
        val refreshedRules = updated.reconcileRules(updated.rules)
        return if (refreshedRules === updated.rules) updated else updated.copy(rules = refreshedRules)
    }

    fun edit(
        pkg: String, label: String, item: String?, now: String,
        categoryId: String? = null, classify: Boolean = false
    ): SharedVaultConfig {
        require(pkg.isNotBlank())
        val name = item?.trim().orEmpty()
        if (name.isEmpty()) return copy(rules = rules - pkg)
        require(SharedVaultJson.isBindable(name)) { "请输入主事项或主事项:子事项" }
        if (!classify) {
            val rule = MobileRule(pkg, label.ifBlank { pkg }, name, category(name)?.id.orEmpty(), now)
            return copy(rules = rules + (pkg to rule))
        }
        val nextCategories = SharedVaultJson.applyCategoryEdits(categories, linkedMapOf(name to categoryId.orEmpty()))
        val updated = copy(categories = nextCategories)
        val resolvedId = if (updated.categories.isNotEmpty()) updated.category(name)?.id.orEmpty()
            else categoryId?.trim().orEmpty()
        val refreshedRules = updated.reconcileRules(rules)
        val rule = MobileRule(pkg, label.ifBlank { pkg }, name, resolvedId, now)
        return updated.copy(rules = refreshedRules + (pkg to rule))
    }
}

/** 只合并本机待提交的包名与词典归类改动。待提交集合中的缺项代表离线删除，不能由远端旧值复活。 */
internal object SharedVaultJson {
    private const val MAX_SAFE_TIMESTAMP_MS = 8_640_000_000_000_000L
    private val adapter = Gson().getAdapter(JsonElement::class.java)

    fun normalizeHierarchyTitle(raw: String): String {
        val text = raw.trim()
        if (text.isEmpty()) return ""
        val parts = text.split(':', '：')
        val first = parts[0].trim()
        if (first.isEmpty()) return text
        val cleaned = buildList {
            add(first)
            for (i in 1 until parts.size) {
                val part = parts[i].trim()
                if (part.isNotEmpty()) add(part)
            }
        }
        return cleaned.joinToString(":")
    }

    fun isSecondLevelSubItem(title: String): Boolean {
        val normalized = normalizeHierarchyTitle(title)
        return normalized.count { it == ':' } >= 2
    }

    fun isBindable(title: String): Boolean {
        val text = title.trim()
        return text.isNotEmpty() && text.first() != ':' && text.first() != '：' && !isSecondLevelSubItem(text)
    }

    fun extractMainTitle(title: String): String {
        val normalized = normalizeHierarchyTitle(title)
        val index = normalized.indexOf(':')
        return if (index > 0) normalized.substring(0, index) else normalized
    }

    fun validateHexColor(raw: String): String {
        val trimmed = raw.trim()
        require(
            trimmed.length in setOf(4, 5, 7, 9) && trimmed[0] == '#' &&
                trimmed.drop(1).all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }
        )
        return trimmed
    }

    fun toRgbHex(raw: String): String {
        val trimmed = validateHexColor(raw)
        return if (trimmed.length == 4 || trimmed.length == 5) {
            "#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}"
        } else {
            trimmed.substring(0, 7)
        }
    }

    fun applyCategoryEdits(categories: List<DiaryCategory>, edits: Map<String, String>): List<DiaryCategory> {
        if (categories.isEmpty() || edits.isEmpty()) return categories
        var current = categories
        for ((rawItem, rawTarget) in edits) {
            val key = normalizeHierarchyTitle(rawItem)
            if (!isBindable(key)) continue
            val target = rawTarget.trim()
            if (target.isNotEmpty() && current.none { it.id == target }) continue
            val main = extractMainTitle(key)
            val isSubItem = main != key
            val effectiveTarget = if (isSubItem) {
                val mainCatId = current.firstOrNull { cat ->
                    cat.keywords.any { normalizeHierarchyTitle(it) == main }
                }?.id
                // 子事项清空分类或设为与已归类主事项相同分类时，仅移除子项独立词条回退继承，绝不篡改主事项分类。
                if (target.isEmpty() || (mainCatId != null && target == mainCatId)) "" else target
            } else {
                target
            }
            current = current.map { cat ->
                val filtered = cat.keywords.filter { kw -> normalizeHierarchyTitle(kw) != key }
                if (effectiveTarget.isNotEmpty() && cat.id == effectiveTarget) cat.copy(keywords = filtered + key)
                else cat.copy(keywords = filtered)
            }
        }
        return current
    }

    fun upsertCategoryEdit(existing: Map<String, String>, item: String, categoryId: String?): Map<String, String> {
        val key = normalizeHierarchyTitle(item)
        if (key.isEmpty()) return existing
        val next = LinkedHashMap<String, String>()
        for ((k, v) in existing) {
            val existingKey = normalizeHierarchyTitle(k)
            if (existingKey.isNotEmpty() && existingKey != key) next[existingKey] = v
        }
        next[key] = categoryId?.trim().orEmpty()
        return next
    }

    fun encodeCategoryEdits(edits: Map<String, String>): String = JsonArray().apply {
        for ((item, categoryId) in edits) {
            add(JsonObject().apply {
                addProperty("item", item)
                addProperty("categoryId", categoryId)
            })
        }
    }.toString()

    fun decodeCategoryEdits(text: String?): Map<String, String> {
        if (text.isNullOrBlank()) return emptyMap()
        return runCatching {
            val arr = adapter.fromJson(text).asJsonArray
            var result: Map<String, String> = emptyMap()
            for (entry in arr) {
                val obj = entry.asJsonObject
                val item = obj["item"]?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
                val catId = obj["categoryId"]?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
                result = upsertCategoryEdit(result, item, catId)
            }
            result
        }.getOrDefault(emptyMap())
    }

    // Gson 2.10 即使关闭宽松模式也会接受字符串中的裸控制字符，解码后无法再区分。
    private fun checkStringControls(text: String) {
        var quoted = false
        var escaped = false
        for (c in text) {
            if (quoted) require(c >= ' ')
            if (escaped) escaped = false
            else if (quoted && c == '\\') escaped = true
            else if (c == '"') quoted = !quoted
        }
    }

    // 在 Gson 折叠同名属性前逐层检查，数组中的对象也必须独立校验。
    private fun readValue(reader: JsonReader, depth: Int = 0): JsonElement {
        require(depth <= 128)
        return when (reader.peek()) {
            JsonToken.BEGIN_OBJECT -> JsonObject().apply {
                reader.beginObject()
                while (reader.hasNext()) {
                    val key = reader.nextName()
                    require(!has(key))
                    add(key, readValue(reader, depth + 1))
                }
                reader.endObject()
            }
            JsonToken.BEGIN_ARRAY -> JsonArray().apply {
                reader.beginArray()
                while (reader.hasNext()) add(readValue(reader, depth + 1))
                reader.endArray()
            }
            else -> adapter.read(reader)
        }
    }

    private fun root(text: String): JsonObject {
        checkStringControls(text)
        val result = JsonReader(StringReader(text)).use { reader ->
            val doc = readValue(reader).asJsonObject
            require(reader.peek() == JsonToken.END_DOCUMENT)
            doc
        }
        require(result["schemaVersion"]?.toString() == "1")
        return result
    }

    private fun JsonElement.string(): String {
        require(isJsonPrimitive && asJsonPrimitive.isString)
        return asString
    }

    private fun JsonObject.required(key: String) =
        get(key)?.string()?.also { require(it.isNotBlank()) } ?: throw IllegalArgumentException("missing $key")

    private fun parseCategories(doc: JsonObject): List<DiaryCategory> {
        val arr = doc["categories"]?.takeIf { it.isJsonArray }?.asJsonArray
        require(arr != null && arr.size() > 0)
        val seenIds = mutableSetOf<String>()
        return arr.map { entry ->
            val obj = entry.asJsonObject
            val id = obj.required("id").trim().also { require(seenIds.add(it)) }
            val name = obj.required("name").trim()
            val color = validateHexColor(obj.required("color"))
            val kwArr = obj["keywords"]?.takeIf { it.isJsonArray }?.asJsonArray ?: throw IllegalArgumentException()
            DiaryCategory(
                id, name, color,
                kwArr.map { it.string().trim() }.filter { it.isNotEmpty() }.distinct()
            )
        }
    }

    private fun parseUpdatedAtMs(doc: JsonObject): Long {
        val el = doc["updatedAtMs"] ?: return 0L
        require(el.isJsonPrimitive && el.asJsonPrimitive.isNumber)
        val raw = el.asJsonPrimitive.asString
        require('.' !in raw && 'e' !in raw && 'E' !in raw)
        val value = raw.toLongOrNull() ?: throw IllegalArgumentException()
        require(value in 0L..MAX_SAFE_TIMESTAMP_MS)
        return value
    }

    fun categories(text: String): List<DiaryCategory> = parseCategories(root(text))

    private fun quote(value: String) = buildString {
        append('"')
        for (c in value) when (c) {
            '"', '\\' -> append('\\').append(c)
            '\b' -> append("\\b")
            '\u000c' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            in '\u0000'..'\u001f' -> append("\\u").append(c.code.toString(16).padStart(4, '0'))
            else -> append(c)
        }
        append('"')
    }

    private fun serializeDictionary(categories: List<DiaryCategory>, updatedAtMs: Long): String {
        val entries = categories.joinToString(",\n    ") { cat ->
            val kws = if (cat.keywords.isEmpty()) "[]" else {
                "[\n        ${cat.keywords.joinToString(",\n        ") { quote(it) }}\n      ]"
            }
            """{
      "id": ${quote(cat.id)},
      "name": ${quote(cat.name)},
      "color": ${quote(cat.color)},
      "keywords": $kws
    }"""
        }
        return """{
  "schemaVersion": 1,
  "updatedAt": ${quote(Instant.ofEpochMilli(updatedAtMs).toString())},
  "updatedAtMs": $updatedAtMs,
  "categories": [
    $entries
  ]
}
"""
    }

    fun mergeDictionary(
        text: String?,
        edits: Map<String, String>,
        nowMs: Long,
        fallback: List<DiaryCategory> = emptyList()
    ): String? {
        if (edits.isEmpty()) return text
        if (text != null) {
            val doc = root(text)
            val prevMs = parseUpdatedAtMs(doc)
            val base = parseCategories(doc)
            val updated = applyCategoryEdits(base, edits)
            if (updated == base) return text
            val nextMs = maxOf(nowMs, prevMs + 1L)
            require(nextMs in 1L..MAX_SAFE_TIMESTAMP_MS)
            return serializeDictionary(updated, nextMs)
        }
        if (fallback.isEmpty()) return null
        val updated = applyCategoryEdits(fallback, edits)
        val nextMs = maxOf(nowMs, 1L)
        require(nextMs in 1L..MAX_SAFE_TIMESTAMP_MS)
        return serializeDictionary(updated, nextMs)
    }

    private fun MobileRule.json() = JsonObject().apply {
        addProperty("matchType", "app")
        addProperty("packageName", packageName)
        addProperty("appLabel", appLabel)
        addProperty("itemName", itemName)
        addProperty("categoryId", categoryId)
        addProperty("updatedAt", updatedAt)
    }

    private fun document(text: String?): JsonObject {
        if (text == null) return JsonObject().apply {
            addProperty("schemaVersion", 1)
            addProperty("device", "mobile")
            add("mobileRules", JsonArray())
        }
        return root(text).also {
            require(it["mobileRules"]?.isJsonArray == true)
            require(!it.has("pcRules") || it["pcRules"]?.isJsonArray == true)
        }
    }

    fun localBackup(config: SharedVaultConfig): String = document(null).apply {
        for (rule in config.rules.values) getAsJsonArray("mobileRules").add(rule.json())
    }.toString()

    private fun parseRules(doc: JsonObject): Map<String, MobileRule> = buildMap {
        for (entry in doc.getAsJsonArray("mobileRules")) {
            require(entry.isJsonObject)
            val obj = entry.asJsonObject
            require(obj.required("matchType") == "app")
            val pkg = obj.required("packageName")
            require(pkg !in this)
            put(
                pkg,
                MobileRule(
                    pkg,
                    obj["appLabel"]?.takeUnless { it.isJsonNull }?.string().orEmpty().ifBlank { pkg },
                    obj.required("itemName"),
                    obj["categoryId"]?.takeUnless { it.isJsonNull }?.string().orEmpty(),
                    obj["updatedAt"]?.takeUnless { it.isJsonNull }?.string().orEmpty()
                )
            )
        }
    }

    fun rules(text: String): Map<String, MobileRule> = parseRules(document(text))

    fun merge(
        text: String?, local: SharedVaultConfig, pending: Set<String>, now: String,
        legacy: String? = null, refreshCategories: Boolean = false
    ): String? {
        val source = text ?: legacy
        val doc = document(source)
        val remoteRules = parseRules(doc)
        val changes = if (source == null) pending + local.rules.keys else pending
        var changed = changes.isNotEmpty() || (text == null && legacy != null)
        val merged = JsonArray()
        for (entry in doc.getAsJsonArray("mobileRules")) {
            val obj = entry.asJsonObject
            val pkg = obj.required("packageName")
            if (pkg in changes) continue
            // 以远端现存绑定为准，派生分类只改 categoryId，保留改绑、时间戳与扩展字段。
            if ((refreshCategories || text == null) && local.categories.isNotEmpty()) {
                val rule = remoteRules.getValue(pkg)
                val resolved = local.category(rule.itemName)?.id.orEmpty()
                if (rule.categoryId != resolved) {
                    obj.addProperty("categoryId", resolved)
                    changed = true
                }
            }
            merged.add(obj)
        }
        if (!changed) return text
        for (pkg in changes) {
            val rule = local.rules[pkg] ?: continue
            val id = if (local.categories.isNotEmpty()) local.category(rule.itemName)?.id.orEmpty() else rule.categoryId
            merged.add(rule.copy(categoryId = id).json())
        }
        val fields = if (text == null) mutableListOf(""""schemaVersion":1""", """"device":"mobile"""")
            else unchangedFields(text, doc)
        fields.add(""""mobileRules":$merged""")
        fields.add(""""updatedAt":${JsonPrimitive(now)}""")
        return fields.joinToString(",\n", "{\n", "\n}\n")
    }

    // 只在完整解析后按顶层成员顺序取原文，避免重序列化改变电脑规则中的转义、缩进或大数。
    private fun unchangedFields(text: String, doc: JsonObject): MutableList<String> {
        val keys = doc.keySet().iterator()
        val fields = mutableListOf<String>()
        var depth = 0
        var quoted = false
        var escaped = false
        var start = text.indexOf('{') + 1
        for ((i, c) in text.withIndex()) {
            if (quoted) {
                if (escaped) escaped = false
                else if (c == '\\') escaped = true
                else if (c == '"') quoted = false
                continue
            }
            if (depth == 1 && (c == ',' || c == '}')) {
                val key = keys.next()
                if (key != "mobileRules" && key != "updatedAt") {
                    fields.add(text.substring(start, i).trim().replace("\r\n", "\n").replace('\r', '\n'))
                }
                start = i + 1
            }
            when (c) {
                '"' -> quoted = true
                '[', '{' -> depth++
                ']', '}' -> depth--
            }
        }
        require(!keys.hasNext() && depth == 0 && !quoted)
        return fields
    }
}
