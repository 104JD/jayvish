package com.imou.jayvis4u.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import com.imou.jayvis4u.core.ReminderSchedulerLogic
import com.imou.jayvis4u.core.ReminderSource
import com.imou.jayvis4u.core.SpeechChunker

class ReminderAlarmReceiver : BroadcastReceiver() {

    companion object {
        private const val RECEIVER_WAKELOCK_MS = 30_000L
        private const val PRE_SPEAK_STALE_SYNC_MS = 15L * 60_000L
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val pending = goAsync()
        val appCtx = context.applicationContext

        val receiverWl = try {
            appCtx.getSystemService(PowerManager::class.java)?.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Jayvis4U:AlarmReceiver"
            )?.apply {
                setReferenceCounted(false)
                acquire(RECEIVER_WAKELOCK_MS)
            }
        } catch (_: Exception) {
            null
        }

        Thread {
            try {
                if (action == ReminderAlarmManager.ACTION_FIRE_TEST) {
                    ReminderWakeLock.acquireHandoff(appCtx)
                    ReminderSpeakService.startSpeak(
                        context = appCtx,
                        text = ReminderSpeakService.LOCK_SCREEN_TEST_LINE,
                        timeLabel = "Lock-screen test",
                        useAlarmStream = true
                    )
                    return@Thread
                }

                val store = ReminderStore(appCtx)
                if (!store.isEnabled()) {
                    ReminderAlarmManager.cancelAll(appCtx)
                    return@Thread
                }

                when (action) {
                    ReminderAlarmManager.ACTION_FIRE_REMINDER -> {
                        val id = intent.getStringExtra(ReminderAlarmManager.EXTRA_ID).orEmpty()
                        val date = intent.getStringExtra(ReminderAlarmManager.EXTRA_DATE).orEmpty()
                        val fallbackText = intent.getStringExtra(ReminderAlarmManager.EXTRA_TEXT).orEmpty()
                        val time = intent.getStringExtra(ReminderAlarmManager.EXTRA_TIME).orEmpty()
                        val source = intent.getStringExtra(ReminderAlarmManager.EXTRA_SOURCE).orEmpty()
                        val triggerMs = intent.getLongExtra(ReminderAlarmManager.EXTRA_TRIGGER_MS, 0L)
                        val now = System.currentTimeMillis()

                        var textToSpeak = fallbackText
                        var didFreshSync = false
                        if (
                            source == ReminderSource.CALENDAR.name &&
                            CalendarFeedSync.hasCalendarPermission(appCtx) &&
                            now - store.getLastSyncMillis() > PRE_SPEAK_STALE_SYNC_MS
                        ) {
                            val syncRes = CalendarFeedSync.sync(appCtx, now)
                            didFreshSync = syncRes.ok
                            if (syncRes.ok && id.isNotEmpty() && date.isNotEmpty()) {
                                val fresh = ReminderSchedulerLogic.findItemById(
                                    id = id,
                                    date = date,
                                    calendarDays = store.getCachedDays(),
                                    customs = store.getCustomReminders()
                                )
                                if (fresh != null && fresh.text.isNotBlank()) {
                                    textToSpeak = fresh.text
                                }
                            }
                        }

                        val disabled = store.getDisabledIds()
                        val fired = store.getFiredIds()
                        if (
                            id.isNotEmpty() &&
                            textToSpeak.isNotEmpty() &&
                            id !in disabled &&
                            id !in fired &&
                            ReminderSchedulerLogic.shouldFireReminder(triggerMs, now)
                        ) {
                            store.markFired(id)
                            val stored = ReminderSchedulerLogic.findItemById(
                                id = id,
                                date = date,
                                calendarDays = store.getCachedDays(),
                                customs = store.getCustomReminders()
                            )
                            val lectureUrl = if (stored != null) stored.url
                                else intent.getStringExtra(ReminderAlarmManager.EXTRA_URL)
                            val label = if (time.isNotEmpty()) ReminderSchedulerLogic.formatTime12Hour(time) else ""
                            val useAlarm = SpeechChunker.isWakeupAlarmWindow(time)
                            ReminderWakeLock.acquireHandoff(appCtx)
                            ReminderSpeakService.startSpeak(appCtx, textToSpeak, label, useAlarm, lectureUrl)
                        }

                        if (didFreshSync) {
                            ReminderAlarmManager.scheduleNext(appCtx, System.currentTimeMillis())
                        } else {
                            ReminderAlarmManager.syncAndSchedule(appCtx, System.currentTimeMillis())
                        }
                    }

                    ReminderAlarmManager.ACTION_EARLY_SYNC,
                    ReminderAlarmManager.ACTION_PERIODIC_SYNC -> {
                        ReminderAlarmManager.syncAndSchedule(appCtx, System.currentTimeMillis())
                    }
                }
            } finally {
                try {
                    receiverWl?.let { if (it.isHeld) it.release() }
                } catch (_: Exception) { }
                pending.finish()
            }
        }.start()
    }
}
