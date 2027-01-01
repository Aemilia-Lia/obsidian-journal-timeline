package com.journalscreentime.app.data

import com.journalscreentime.app.data.DiarySafStorage.Node
import org.junit.Assert.*
import org.junit.Test

class DiarySafStorageTest {
    private val root = Node("primary:Documents/MyNotes", "MyNotes", true)
    private val marker = Node("child", ".obsidian", true)

    @Test fun protectedRootsRejectBothVisibleNamesAndAncestorsEvenWithMarker() {
        for (name in listOf("自由笔记", "Notes", "nOTes", "可能箱", "日记", "2026", "01", "12", "屏幕时间")) {
            for (node in listOf(
                Node("opaque", name, true),
                root.copy(id = "primary:$name/仓库"),
                root.copy(id = "primary:Documents\\$name\\仓库"),
                root.copy(id = "primary:Documents/$name")
            )) {
                assertThrows(InvalidVaultRoot::class.java) {
                    DiarySafStorage.validateRoot(node) { fail("不应列举受保护目录"); listOf(marker) }
                }
            }
        }
    }

    @Test fun onlyDirectConfigurationDirectoriesQualify() {
        for (children in listOf(emptyList(), listOf(marker.copy(directory = false)),
            listOf(marker.copy(name = "nested/.obsidian")), listOf(marker.copy(name = ".obsidian-copy")))) {
            assertThrows(InvalidVaultRoot::class.java) { DiarySafStorage.validateRoot(root) { children } }
        }
        assertThrows(InvalidVaultRoot::class.java) {
            DiarySafStorage.validateRoot(root.copy(directory = false)) { listOf(marker) }
        }
        for (name in listOf(".obsidian", ".obsidian-mobile")) {
            DiarySafStorage.validateRoot(root) { listOf(marker.copy(name = name), Node("x", "日记", true)) }
        }
    }

    @Test fun invalidOldBindingStopsBeforeAnyWriteAndRequiresRebinding() {
        var wrote = false
        val result = LedgerSync.guarded {
            DiarySafStorage.validateRoot(Node("primary:我的库/日记", "日记", true)) { listOf(marker) }
            wrote = true
            SyncStatus("不应到达")
        }
        assertFalse(wrote)
        assertTrue(result.error)
        assertFalse(result.bound)
        assertTrue(result.message.contains("重新选择"))
    }

    @Test fun writeIfChangedSkipsTruncatingWriteWhenBytesMatchAndWritesOnCreateOrChange() {
        val fileNode = Node("primary:MyNotes/屏幕时间/2027-01/2027-01-01.mobile.json", "2027-01-01.mobile.json", false)
        var existing: Node? = null
        var stored: ByteArray? = null
        var createCount = 0
        var writeCount = 0

        val payload1 = """{"schemaVersion":1,"date":"2027-01-01","totalActiveSec":120}""" + "\n"
        val created = DiarySafStorage.writeIfChanged(
            json = payload1,
            findExisting = { existing },
            readBytes = { stored!! },
            createFile = { createCount++; existing = fileNode; fileNode },
            writeBytes = { _, bytes -> writeCount++; stored = bytes }
        )
        assertTrue(created)
        assertEquals(1, createCount)
        assertEquals(1, writeCount)

        // 目标文件已存在且字节完全一致时跳过截断覆写
        val skipped = DiarySafStorage.writeIfChanged(
            json = payload1,
            findExisting = { existing },
            readBytes = { stored!! },
            createFile = { fail("不应重复创建"); fileNode },
            writeBytes = { _, _ -> fail("同内容不得触发 wt 截断覆写") }
        )
        assertFalse(skipped)
        assertEquals(1, writeCount)

        // 内容变化时直接覆写既有节点
        val payload2 = """{"schemaVersion":1,"date":"2027-01-01","totalActiveSec":180}""" + "\n"
        val updated = DiarySafStorage.writeIfChanged(
            json = payload2,
            findExisting = { existing },
            readBytes = { stored!! },
            createFile = { fail("已存在文件不应重建"); fileNode },
            writeBytes = { node, bytes -> assertEquals(fileNode, node); writeCount++; stored = bytes }
        )
        assertTrue(updated)
        assertEquals(2, writeCount)
        assertEquals(payload2, stored!!.decodeToString())
    }
}
