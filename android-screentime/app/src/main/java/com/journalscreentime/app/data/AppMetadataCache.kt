package com.journalscreentime.app.data

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.util.LruCache
import androidx.core.graphics.drawable.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.ConcurrentHashMap

@Suppress("DEPRECATION")
class AppMetadataCache(context: Context) {
    private val pm = context.packageManager
    private val names = ConcurrentHashMap<String, String>()
    private val icons = LruCache<String, Bitmap>(96)
    private val pixels = (40 * context.resources.displayMetrics.density).toInt().coerceIn(40, 160)

    // 在 IO 线程先批量加载可见日期的名称，图标按需加载。
    fun name(pkg: String): String = names.getOrPut(pkg) {
        try {
            pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString().ifBlank { pkg }
        } catch (_: PackageManager.NameNotFoundException) {
            pkg
        }
    }

    suspend fun icon(pkg: String): Bitmap? = withContext(Dispatchers.IO) {
        icons.get(pkg) ?: try {
            pm.getApplicationIcon(pkg).mutate().toBitmap(pixels, pixels).also { icons.put(pkg, it) }
        } catch (_: PackageManager.NameNotFoundException) {
            null
        } catch (_: android.content.res.Resources.NotFoundException) {
            null
        }
    }

    fun homePackages(): Set<String> {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        val pkg = pm.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        return setOfNotNull(pkg?.takeUnless { it == "android" })
    }
}
