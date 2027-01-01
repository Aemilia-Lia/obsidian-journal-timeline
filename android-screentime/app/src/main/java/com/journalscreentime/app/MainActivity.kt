package com.journalscreentime.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import com.journalscreentime.app.ui.ScreenTimeRoot

class MainActivity : ComponentActivity() {
    private var resumeCount by mutableIntStateOf(0)
    private var clockMs by mutableLongStateOf(System.currentTimeMillis())
    private val clock = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            clockMs = System.currentTimeMillis()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ScreenTimeRoot((application as ScreenTimeApp).repository, resumeCount, clockMs)
        }
    }

    override fun onResume() {
        super.onResume()
        clockMs = System.currentTimeMillis()
        resumeCount++
        // 仅前台接收系统整分钟通知，移动时刻线，不轮询使用记录。
        ContextCompat.registerReceiver(this, clock, IntentFilter(Intent.ACTION_TIME_TICK),
            ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onPause() {
        unregisterReceiver(clock)
        super.onPause()
    }
}
