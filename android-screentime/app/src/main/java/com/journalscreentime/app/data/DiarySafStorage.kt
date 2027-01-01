package com.journalscreentime.app.data

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.IOException
import java.time.LocalDate
import java.time.YearMonth

internal class InvalidVaultRoot : Exception()

/** 只在本次同步内复用，访问入口限定为日底账、分类词典和共享绑定（不改动日记正文）。 */
internal class DiarySafStorage private constructor(
    private val resolver: ContentResolver,
    private val tree: Uri
) {
    internal data class Node(val id: String, val name: String, val directory: Boolean)
    private val rootId = DocumentsContract.getTreeDocumentId(tree)
    private val root = query(document(rootId)).singleOrNull() ?: throw InvalidVaultRoot()
    val displayName get() = root.name

    companion object {
        private const val grants = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        private const val DICTIONARY = "categories-dict.json"
        private const val BINDINGS = "item-bindings.mobile.json"
        private const val LEGACY_BINDINGS = "item-bindings.json"
        private val protected = setOf("日记", "自由笔记", "notes", "可能箱", "屏幕时间", ".", "..")
        private val datePart = Regex("[0-9]{4}|[0-9]{2}")

        internal fun isProtectedRoot(rootDocId: String, displayName: String?): Boolean =
            sequenceOf(rootDocId, displayName.orEmpty()).flatMap { it.split(':', '/', '\\').asSequence() }
                .any { it.trim().lowercase() in protected || datePart.matches(it.trim()) }

        internal fun validateRoot(root: Node, children: () -> List<Node>) {
            if (!root.directory || root.name.isBlank() || isProtectedRoot(root.id, root.name) ||
                children().none { it.directory && (it.name == ".obsidian" || it.name == ".obsidian-mobile") }
            ) throw InvalidVaultRoot()
        }

        fun open(resolver: ContentResolver, tree: Uri, binding: Boolean): DiarySafStorage {
            if (!DocumentsContract.isTreeUri(tree)) throw InvalidVaultRoot()
            if (!binding && resolver.persistedUriPermissions.none {
                    it.uri == tree && it.isReadPermission && it.isWritePermission
                }) throw SecurityException()
            val vault = DiarySafStorage(resolver, tree)
            if (vault.root.id != vault.rootId) throw InvalidVaultRoot()
            validateRoot(vault.root) { vault.children(vault.rootId) }
            if (binding) resolver.takePersistableUriPermission(tree, grants)
            return vault
        }

        fun release(resolver: ContentResolver, previous: Uri) {
            resolver.releasePersistableUriPermission(previous, grants)
        }

        internal fun writeIfChanged(
            json: String,
            findExisting: () -> Node?,
            readBytes: (Node) -> ByteArray,
            createFile: () -> Node,
            writeBytes: (Node, ByteArray) -> Unit
        ): Boolean {
            require(json.isNotBlank())
            val targetBytes = json.toByteArray(Charsets.UTF_8)
            val existing = findExisting()
            if (existing != null && readBytes(existing).contentEquals(targetBytes)) {
                return false
            }
            val file = existing ?: createFile()
            writeBytes(file, targetBytes)
            return true
        }
    }

    private val folder by lazy { child(root, "屏幕时间", Document.MIME_TYPE_DIR) }
    private val months = mutableMapOf<YearMonth, Node>()

    fun write(date: LocalDate, json: String) {
        require(json.isNotBlank())
        val month = YearMonth.from(date)
        val dir = months.getOrPut(month) { child(folder, month.toString(), Document.MIME_TYPE_DIR) }
        val name = "$date.mobile.json"
        writeIfChanged(
            json = json,
            findExisting = { find(dir, name, "application/json", create = false) },
            readBytes = ::readRawBytes,
            createFile = { child(dir, name, "application/json") },
            writeBytes = ::writeRawBytes
        )
    }

    fun dictionary() = readJson(DICTIONARY)
    fun bindings() = readJson(BINDINGS)
    fun legacyBindings() = readJson(LEGACY_BINDINGS)

    private fun readJson(name: String): String? {
        val file = find(folder, name, "application/json", create = false) ?: return null
        return read(file)
    }

    private fun readRawBytes(file: Node): ByteArray {
        val stream = resolver.openInputStream(document(file.id)) ?: throw IOException()
        return stream.use { it.readBytes() }
    }

    private fun read(file: Node): String = readRawBytes(file).decodeToString(throwOnInvalidSequence = true)

    fun writeDictionary(previous: String?, json: String) = writeChecked(DICTIONARY, previous, json)
    fun writeBindings(previous: String?, json: String) = writeChecked(BINDINGS, previous, json)

    private fun writeChecked(name: String, previous: String?, json: String) {
        // 再核对同一文档内容，避免备份期间对端已替换配置或刚创建文件。
        val file = if (previous == null) {
            find(folder, name, "application/json", create = true, exclusive = true) ?: throw IOException()
        } else {
            val current = find(folder, name, "application/json", create = false) ?: throw IOException()
            if (read(current) != previous) throw IOException()
            current
        }
        writeJson(file, json)
    }

    private fun writeRawBytes(file: Node, bytes: ByteArray) {
        val stream = resolver.openOutputStream(document(file.id), "wt") ?: throw IOException()
        stream.use { it.write(bytes) }
    }

    private fun writeJson(file: Node, json: String) {
        writeRawBytes(file, json.toByteArray(Charsets.UTF_8))
    }

    private fun child(parent: Node, name: String, mime: String) =
        find(parent, name, mime, create = true) ?: throw IOException()

    private fun find(parent: Node, name: String, mime: String, create: Boolean, exclusive: Boolean = false): Node? {
        val matches = children(parent.id).filter { it.name == name }
        if (matches.isEmpty() && !create) return null
        if (matches.isNotEmpty() && exclusive) throw IOException()
        val node = when (matches.size) {
            0 -> {
                val uri = DocumentsContract.createDocument(resolver, document(parent.id), mime, name)
                    ?: throw IOException()
                query(uri).singleOrNull() ?: throw IOException()
            }
            1 -> matches.single()
            else -> throw IOException()
        }
        // 拒绝同名异型、提供方自动改名或重定向到其他路径的文档。
        if (node.name != name || node.directory != (mime == Document.MIME_TYPE_DIR) ||
            node.id == parent.id || (tree.authority == "com.android.externalstorage.documents" &&
                node.id != parent.id.trimEnd('/') + "/" + name)
        ) throw IOException()
        return node
    }

    private fun document(id: String) = DocumentsContract.buildDocumentUriUsingTree(tree, id)
    private fun children(id: String) = query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, id))

    // 查询失败或提供方还在加载时，不能将结果视为空目录继续创建。
    private fun query(uri: Uri): List<Node> {
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        val cursor = resolver.query(uri, columns, null, null, null) ?: throw IOException()
        return cursor.use {
            if (it.extras.getBoolean(DocumentsContract.EXTRA_LOADING) ||
                it.extras.containsKey(DocumentsContract.EXTRA_ERROR)) throw IOException()
            val nodes = mutableListOf<Node>()
            while (it.moveToNext()) {
                val id = it.getString(0) ?: throw IOException()
                val name = it.getString(1) ?: throw IOException()
                val mime = it.getString(2) ?: throw IOException()
                nodes.add(Node(id, name, mime == Document.MIME_TYPE_DIR))
            }
            nodes
        }
    }
}
