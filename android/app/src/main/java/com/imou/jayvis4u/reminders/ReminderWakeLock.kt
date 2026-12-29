package com.imou.jayvis4u.reminders

import android.content.Context
import android.os.PowerManager

/**
 * Holds a short partial WakeLock across the BroadcastReceiver -> ForegroundService
 * handoff so the CPU cannot re-enter sleep before ReminderSpeakService starts.
 */
object ReminderWakeLock {
    private val lock = Any()
    private var handoffWakeLock: PowerManager.WakeLock? = null

    fun acquireHandoff(context: Context, timeoutMs: Long = 30_000L) {
        synchronized(lock) {
            try {
                val pm = context.applicationContext.getSystemService(PowerManager::class.java) ?: return
                val wl = handoffWakeLock ?: pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "Jayvis4U:AlarmHandoff"
                ).apply {
                    setReferenceCounted(false)
                    handoffWakeLock = this
                }
                wl.acquire(timeoutMs)
            } catch (_: Exception) { }
        }
    }

    fun releaseHandoff() {
        synchronized(lock) {
            try {
                handoffWakeLock?.let { if (it.isHeld) it.release() }
            } catch (_: Exception) { }
        }
    }
}
