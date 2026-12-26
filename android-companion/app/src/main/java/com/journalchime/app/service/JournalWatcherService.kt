package com.journalchime.app.service

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.FileObserver
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.journalchime.app.JournalChimeApp
import com.journalchime.app.MainActivity
import com.journalchime.app.domain.JournalFileLocator
import com.journalchime.app.util.PermissionHelper
import com.journalchime.app.util.ReminderNotifier
import java.io.File
import java.time.LocalDate

/**
 * Lightweight optional foreground watcher (zero accessibility):
 * 1. Watches local diary folders via FileObserver with 2s debounce.
 * 2. Listens to ACTION_SCREEN_OFF with 2s debounce to catch just-before-lock edits.
 */
class JournalWatcherService : Service() {

    private val observers = mutableListOf<FileObserver>()
    private var workerThread: HandlerThread? = null
    private var workerHandler: Handler? = null
    private var screenReceiverRegistered = false

    private val debouncedFileSync = Runnable {
        val app = applicationContext as? JournalChimeApp ?: return@Runnable
        runCatching {
            app.journalCoordinator.checkDirtyAndSync("file-observer")
        }
    }

    private val debouncedScreenOffSync = Runnable {
        val app = applicationContext as? JournalChimeApp ?: return@Runnable
        runCatching {
            app.journalCoordinator.checkDirtyAndSync("screen-off")
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            if (action == Intent.ACTION_SCREEN_OFF) {
                workerHandler?.removeCallbacks(debouncedScreenOffSync)
                workerHandler?.postDelayed(debouncedScreenOffSync, 2_000L)
            } else if (action == Intent.ACTION_DATE_CHANGED) {
                workerHandler?.post { rebuildObservers() }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ReminderNotifier.ensureChannels(this)
        workerThread = HandlerThread("JournalWatcher").apply { start() }
        workerHandler = Handler(workerThread!!.looper)
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_DATE_CHANGED)
        }
        ContextCompat.registerReceiver(this, screenReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        screenReceiverRegistered = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        val app = applicationContext as JournalChimeApp
        val cfg = app.repository.settings.value.journal
        if (!cfg.realtimeWatcherEnabled ||
            cfg.vaultPath.isBlank() ||
            (!cfg.todoEnabled && !cfg.hourlyEnabled) ||
            !PermissionHelper.hasStoragePermission(this)
        ) {
            stopSelf()
            return START_NOT_STICKY
        }

        startWatcherForeground()
        app.journalCoordinator.setWatcherRunning(true)
        workerHandler?.post { rebuildObservers() }
        return START_STICKY
    }

    private fun startWatcherForeground() {
        val openPending = PendingIntent.getActivity(
            this,
            7511,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification: Notification = NotificationCompat.Builder(this, ReminderNotifier.CHANNEL_WATCHER_ID)
            .setSmallIcon(android.R.drawable.ic_menu_agenda)
            .setContentTitle("日记提醒实时监听中")
            .setContentText("编辑日记后自动重排闹钟 · 可在系统通知设置中折叠")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(openPending)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(
                ReminderNotifier.WATCHER_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            )
        } else {
            startForeground(ReminderNotifier.WATCHER_NOTIFICATION_ID, notification)
        }
    }

    private fun rebuildObservers() {
        stopObservers()
        val app = applicationContext as? JournalChimeApp ?: return
        val cfg = app.repository.settings.value.journal
        val vaultRoot = File(cfg.vaultPath.trim())
        if (!vaultRoot.isDirectory) return
        val diaryFolder = JournalFileLocator.resolveDiaryFolder(vaultRoot, cfg.diaryFolderOverride)
        val dirs = JournalFileLocator.collectWatchDirectories(vaultRoot, diaryFolder, LocalDate.now())
        val mask = FileObserver.CLOSE_WRITE or FileObserver.MOVED_TO or FileObserver.CREATE

        for (dir in dirs) {
            val observer = createDirObserver(dir, mask)
            runCatching { observer.startWatching() }
            observers.add(observer)
        }
    }

    @Suppress("DEPRECATION")
    private fun createDirObserver(dir: File, mask: Int): FileObserver {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            object : FileObserver(dir, mask) {
                override fun onEvent(event: Int, path: String?) {
                    onFileSystemEvent(path)
                }
            }
        } else {
            object : FileObserver(dir.absolutePath, mask) {
                override fun onEvent(event: Int, path: String?) {
                    onFileSystemEvent(path)
                }
            }
        }
    }

    private fun onFileSystemEvent(path: String?) {
        if (path != null && path.endsWith(".tmp", ignoreCase = true)) return
        workerHandler?.removeCallbacks(debouncedFileSync)
        workerHandler?.postDelayed(debouncedFileSync, 2_000L)
    }

    private fun stopObservers() {
        observers.forEach { obs -> runCatching { obs.stopWatching() } }
        observers.clear()
    }

    override fun onDestroy() {
        (applicationContext as? JournalChimeApp)?.journalCoordinator?.setWatcherRunning(false)
        stopObservers()
        if (screenReceiverRegistered) {
            runCatching { unregisterReceiver(screenReceiver) }
            screenReceiverRegistered = false
        }
        workerHandler?.removeCallbacksAndMessages(null)
        workerThread?.quitSafely()
        workerThread = null
        workerHandler = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.journalchime.app.ACTION_START_WATCHER"
        const val ACTION_STOP = "com.journalchime.app.ACTION_STOP_WATCHER"

        fun startSafe(context: Context) {
            val intent = Intent(context, JournalWatcherService::class.java).apply {
                action = ACTION_START
            }
            runCatching { ContextCompat.startForegroundService(context, intent) }
        }

        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context, JournalWatcherService::class.java))
            }
        }
    }
}
