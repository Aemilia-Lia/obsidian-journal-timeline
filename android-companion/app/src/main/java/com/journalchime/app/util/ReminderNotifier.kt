package com.journalchime.app.util

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import androidx.core.app.NotificationCompat
import com.journalchime.app.MainActivity
import java.util.concurrent.atomic.AtomicInteger

object ReminderNotifier {

    const val CHANNEL_TODO_ID = "journal_todo_reminder"
    const val CHANNEL_HOURLY_ID = "journal_hourly_reminder"
    const val CHANNEL_MANUAL_ID = "manual_rule_reminder"
    const val CHANNEL_WATCHER_ID = "journal_watcher_silent"

    private const val TODO_ID_MIN = 7401
    private const val TODO_ID_MAX = 7499
    private const val HOURLY_NOTIFICATION_ID = 7501
    const val WATCHER_NOTIFICATION_ID = 7510
    private const val MANUAL_ID_MIN = 7601
    private const val MANUAL_ID_MAX = 7699

    private val todoNotifySeq = AtomicInteger(TODO_ID_MIN)
    private val manualNotifySeq = AtomicInteger(MANUAL_ID_MIN)

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val defaultSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val notificationAudioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val todoChannel = NotificationChannel(
            CHANNEL_TODO_ID,
            "日记待办提醒",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Obsidian 日记待办到时提醒通知（点击直跳今日日记）"
            setSound(defaultSoundUri, notificationAudioAttrs)
            enableVibration(true)
        }

        val hourlyChannel = NotificationChannel(
            CHANNEL_HOURLY_ID,
            "写日记超期提醒",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "超过设定时长未更新今日日记时提醒记录时间轴"
            setSound(defaultSoundUri, notificationAudioAttrs)
            enableVibration(true)
        }

        val manualChannel = NotificationChannel(
            CHANNEL_MANUAL_ID,
            "定时通知提醒",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "定时规则仅系统通知模式的提醒（响系统默认通知提示音）"
            setSound(defaultSoundUri, notificationAudioAttrs)
            enableVibration(true)
        }

        val watcherChannel = NotificationChannel(
            CHANNEL_WATCHER_ID,
            "日记文件监听（静默）",
            NotificationManager.IMPORTANCE_MIN
        ).apply {
            description = "保持日记目录变更 2 秒内自动重排闹钟，可随时在系统通知设置中折叠隐藏"
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
        }

        nm.createNotificationChannel(todoChannel)
        nm.createNotificationChannel(hourlyChannel)
        nm.createNotificationChannel(manualChannel)
        nm.createNotificationChannel(watcherChannel)
    }

    fun buildObsidianPendingIntent(context: Context, vaultName: String, requestCode: Int): PendingIntent {
        val obsidianIntent = Intent(Intent.ACTION_VIEW, PermissionHelper.buildObsidianTodayUri(vaultName)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val canResolve = obsidianIntent.resolveActivity(context.packageManager) != null
        val targetIntent = if (canResolve) {
            obsidianIntent
        } else {
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
        }
        return PendingIntent.getActivity(
            context,
            requestCode,
            targetIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun showTodoNotification(
        context: Context,
        title: String,
        body: String,
        vaultName: String,
        silent: Boolean = false
    ): Int {
        ensureChannels(context)
        val notifyId = nextTodoNotificationId()
        val openPending = buildObsidianPendingIntent(context, vaultName, notifyId)

        val builder = NotificationCompat.Builder(context, CHANNEL_TODO_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body.lineSequence().firstOrNull().orEmpty())
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_edit, "打开今日日记", openPending)

        if (silent) {
            builder.setSilent(true)
        } else {
            builder.setDefaults(NotificationCompat.DEFAULT_ALL)
        }

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(notifyId, builder.build())
        return notifyId
    }

    fun showHourlyNotification(
        context: Context,
        title: String,
        body: String,
        vaultName: String,
        silent: Boolean = false
    ) {
        ensureChannels(context)
        val openPending = buildObsidianPendingIntent(context, vaultName, HOURLY_NOTIFICATION_ID)

        val builder = NotificationCompat.Builder(context, CHANNEL_HOURLY_ID)
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_edit, "打开今日日记", openPending)

        if (silent) {
            builder.setSilent(true)
        } else {
            builder.setDefaults(NotificationCompat.DEFAULT_ALL)
        }

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(HOURLY_NOTIFICATION_ID, builder.build())
    }

    fun showManualRuleNotification(
        context: Context,
        title: String,
        body: String
    ): Int {
        ensureChannels(context)
        val notifyId = nextManualNotificationId()
        val openPending = PendingIntent.getActivity(
            context,
            notifyId,
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_MANUAL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title.ifBlank { "定时提醒" })
            .setContentText(body.lineSequence().firstOrNull().orEmpty())
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()

        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(notifyId, notification)
        return notifyId
    }

    fun showFallbackBroadcastNotification(
        context: Context,
        title: String,
        body: String,
        vaultName: String? = null
    ) {
        ensureChannels(context)
        val notifyId = nextTodoNotificationId()
        val openPending = if (vaultName != null) {
            buildObsidianPendingIntent(context, vaultName, notifyId)
        } else {
            PendingIntent.getActivity(
                context,
                notifyId,
                Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
        val notification = NotificationCompat.Builder(context, CHANNEL_TODO_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(notifyId, notification)
    }

    private fun nextTodoNotificationId(): Int {
        while (true) {
            val cur = todoNotifySeq.get()
            val next = if (cur >= TODO_ID_MAX) TODO_ID_MIN else cur + 1
            if (todoNotifySeq.compareAndSet(cur, next)) return cur
        }
    }

    private fun nextManualNotificationId(): Int {
        while (true) {
            val cur = manualNotifySeq.get()
            val next = if (cur >= MANUAL_ID_MAX) MANUAL_ID_MIN else cur + 1
            if (manualNotifySeq.compareAndSet(cur, next)) return cur
        }
    }
}
