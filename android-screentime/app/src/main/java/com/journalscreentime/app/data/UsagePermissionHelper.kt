package com.journalscreentime.app.data

import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings

object UsagePermissionHelper {
    @Suppress("DEPRECATION")
    fun hasAccess(context: Context): Boolean {
        val ops = context.getSystemService(AppOpsManager::class.java) ?: return false
        val mode = if (Build.VERSION.SDK_INT >= 29) {
            ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        } else {
            ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        }
        if (mode != AppOpsManager.MODE_ALLOWED && mode != AppOpsManager.MODE_DEFAULT) return false
        return try {
            val now = System.currentTimeMillis()
            val manager = context.getSystemService(UsageStatsManager::class.java) ?: return false
            val events = manager.queryEvents(now - 60_000, now) ?: return false
            // 已授权但一分钟内没有任何事件也是有效结果。
            mode == AppOpsManager.MODE_ALLOWED || events.hasNextEvent()
        } catch (_: SecurityException) {
            false
        }
    }

    fun openSettings(context: Context): Boolean {
        val target = Uri.fromParts("package", context.packageName, null)
        return listOf(
            Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, target),
            Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS),
            Intent(Settings.ACTION_SETTINGS)
        ).any { intent ->
            try {
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            } catch (_: android.content.ActivityNotFoundException) {
                false
            } catch (_: SecurityException) {
                false
            }
        }
    }
}
