package com.imou.jayvis4u.reminders

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager

class ReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val supported = setOf(
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED,
            Intent.ACTION_TIMEZONE_CHANGED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED
        )
        if (action !in supported) return

        val pending = goAsync()
        val appCtx = context.applicationContext
        val wl = try {
            appCtx.getSystemService(PowerManager::class.java)?.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Jayvis4U:BootSync"
            )?.apply {
                setReferenceCounted(false)
                acquire(20_000L)
            }
        } catch (_: Exception) {
            null
        }

        Thread {
            try {
                ReminderVolume.get(appCtx)?.recover()
                val store = ReminderStore(appCtx)
                if (store.isEnabled()) {
                    ReminderAlarmManager.syncAndSchedule(appCtx, System.currentTimeMillis())
                }
            } finally {
                try {
                    wl?.let { if (it.isHeld) it.release() }
                } catch (_: Exception) { }
                pending.finish()
            }
        }.start()
    }
}
