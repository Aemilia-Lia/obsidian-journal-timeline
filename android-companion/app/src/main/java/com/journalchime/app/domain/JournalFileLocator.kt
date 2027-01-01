package com.journalchime.app.domain

import org.json.JSONObject
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter

object JournalFileLocator {

    private val PROTECTED_SEGMENTS = setOf("自由笔记", "notes", "可能箱", "屏幕时间")
    private val DATE_FMT = DateTimeFormatter.ISO_LOCAL_DATE

    fun isProtectedRelativePath(relPath: String): Boolean {
        if (relPath.isBlank()) return false
        return relPath
            .replace('\\', '/')
            .split('/')
            .filter { it.isNotEmpty() }
            .any { seg -> seg.lowercase() in PROTECTED_SEGMENTS }
    }

    fun resolveDiaryFolder(vaultRoot: File, overrideFolder: String): String {
        val manual = overrideFolder.trim().replace('\\', '/').trim('/')
        if (manual.isNotEmpty()) return manual

        val candidates = listOf(
            File(vaultRoot, ".obsidian-mobile/plugins/obsidian-journal-timeline/data.json"),
            File(vaultRoot, ".obsidian/plugins/obsidian-journal-timeline/data.json")
        ).filter { it.isFile && it.canRead() }
            .sortedByDescending { it.lastModified() }

        for (file in candidates) {
            val folder = runCatching {
                val raw = file.readText(Charsets.UTF_8).removePrefix("\uFEFF")
                JSONObject(raw).optString("diaryFolder", "").trim().replace('\\', '/').trim('/')
            }.getOrNull()
            if (!folder.isNullOrEmpty()) return folder
        }
        return "日记"
    }

    fun resolveDiaryRoot(vaultRoot: File, diaryFolder: String): File? {
        if (!vaultRoot.isDirectory) return null
        val clean = diaryFolder.trim().replace('\\', '/').trim('/').ifEmpty { "日记" }
        val segments = clean.split('/').filter { it.isNotEmpty() }
        if (segments.any { it == ".." }) return null
        if (isProtectedRelativePath(clean)) return null
        val target = File(vaultRoot, segments.joinToString(File.separator))
        val vaultCanonical = runCatching { vaultRoot.canonicalPath }.getOrElse { vaultRoot.absolutePath }
        val targetCanonical = runCatching { target.canonicalPath }.getOrElse { target.absolutePath }
        if (targetCanonical != vaultCanonical &&
            !targetCanonical.startsWith(vaultCanonical + File.separator)
        ) {
            return null
        }
        return target
    }

    fun findDiaryFile(vaultRoot: File, diaryFolder: String, date: LocalDate): File? {
        val diaryRoot = resolveDiaryRoot(vaultRoot, diaryFolder) ?: return null
        val dateStr = date.format(DATE_FMT)
        val year = dateStr.substring(0, 4)
        val month = dateStr.substring(5, 7)

        val standard = File(File(File(diaryRoot, year), month), "$dateStr.md")
        if (standard.isFile) {
            val rel = relativePath(vaultRoot, standard)
            if (!isProtectedRelativePath(rel)) return standard
        }

        if (!diaryRoot.isDirectory) return null
        val targetLower = "$dateStr.md".lowercase()
        val matches = mutableListOf<File>()

        fun walk(dir: File) {
            val children = dir.listFiles() ?: return
            for (child in children) {
                val rel = relativePath(vaultRoot, child)
                if (isProtectedRelativePath(rel)) continue
                if (child.isDirectory) {
                    walk(child)
                } else if (child.isFile && child.name.lowercase() == targetLower) {
                    matches.add(child)
                }
            }
        }
        walk(diaryRoot)

        return matches.sortedWith(
            compareByDescending<File> { it.lastModified() }.thenBy { it.absolutePath }
        ).firstOrNull()
    }

    fun computeVaultStamp(vaultRoot: File, diaryFolder: String, today: LocalDate): String {
        val todayFile = findDiaryFile(vaultRoot, diaryFolder, today)
        val prevFile = findDiaryFile(vaultRoot, diaryFolder, today.minusDays(1))
        val tPart = todayFile?.let { "${it.absolutePath}|${it.lastModified()}|${it.length()}" } ?: "NONE"
        val pPart = prevFile?.let { "${it.absolutePath}|${it.lastModified()}|${it.length()}" } ?: "NONE"
        return "${today.format(DATE_FMT)}#$tPart#$pPart"
    }

    fun collectWatchDirectories(vaultRoot: File, diaryFolder: String, today: LocalDate): List<File> {
        val diaryRoot = resolveDiaryRoot(vaultRoot, diaryFolder) ?: return emptyList()
        if (!diaryRoot.isDirectory) return emptyList()
        val dirs = linkedSetOf<File>()
        dirs.add(diaryRoot)
        val yearDir = File(diaryRoot, today.year.toString())
        if (yearDir.isDirectory) {
            dirs.add(yearDir)
            val monthDir = File(yearDir, String.format("%02d", today.monthValue))
            if (monthDir.isDirectory) dirs.add(monthDir)
        }
        val yesterday = today.minusDays(1)
        val yYearDir = File(diaryRoot, yesterday.year.toString())
        if (yYearDir.isDirectory) {
            dirs.add(yYearDir)
            val yMonthDir = File(yYearDir, String.format("%02d", yesterday.monthValue))
            if (yMonthDir.isDirectory) dirs.add(yMonthDir)
        }
        return dirs.toList()
    }

    private fun relativePath(root: File, file: File): String {
        val rootPath = root.absolutePath.trimEnd('\\', '/')
        val filePath = file.absolutePath
        return if (filePath.startsWith(rootPath + File.separator, ignoreCase = true)) {
            filePath.substring(rootPath.length + 1).replace('\\', '/')
        } else {
            file.name
        }
    }
}
