package com.imou.jayvis4u.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.imou.jayvis4u.core.ReminderSchedulerLogic
import com.imou.jayvis4u.core.ScheduledReminder

object ReminderAlarmManager {
    const val ACTION_FIRE_REMINDER = "com.imou.jayvis4u.reminders.ACTION_FIRE_REMINDER"
    const val ACTION_PERIODIC_SYNC = "com.imou.jayvis4u.reminders.ACTION_PERIODIC_SYNC"
    const val ACTION_EARLY_SYNC = "com.imou.jayvis4u.reminders.ACTION_EARLY_SYNC"
    const val ACTION_FIRE_TEST = "com.imou.jayvis4u.reminders.ACTION_FIRE_TEST"

    const val EXTRA_ID = "extra_reminder_id"
    const val EXTRA_DATE = "extra_reminder_date"
    const val EXTRA_TEXT = "extra_reminder_text"
    const val EXTRA_TIME = "extra_reminder_time"
    const val EXTRA_SOURCE = "extra_reminder_source"
    const val EXTRA_TRIGGER_MS = "extra_reminder_trigger_ms"
    const val EXTRA_URL = "extra_reminder_url"

    private const val REQ_NEXT_REMINDER = 4101
    private const val REQ_PERIODIC_SYNC = 4102
    private const val REQ_SHOW_ACTIVITY = 4103
    private const val REQ_EARLY_SYNC = 4104
    private const val REQ_TEST_REMINDER = 4105

    private const val PERIODIC_SYNC_INTERVAL_MS = 60L * 60_000L
    const val EARLY_SYNC_HOUR_IST = 5
    const val EARLY_SYNC_MINUTE_IST = 40

    fun canScheduleExact(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(AlarmManager::class.java) ?: return false
        return am.canScheduleExactAlarms()
    }

    fun syncAndSchedule(context: Context, nowMillis: Long = System.currentTimeMillis()): ScheduledReminder? {
        val store = ReminderStore(context)
        if (!store.isEnabled()) {
            cancelAll(context)
            return null
        }
        CalendarFeedSync.sync(context, nowMillis)
        return scheduleNext(context, nowMillis)
    }

    fun scheduleNext(context: Context, nowMillis: Long = System.currentTimeMillis()): ScheduledReminder? {
        val store = ReminderStore(context)
        val am = context.getSystemService(AlarmManager::class.java) ?: return null
        if (!store.isEnabled()) {
            cancelAll(context)
            return null
        }

        schedulePeriodicSync(context, nowMillis)
        scheduleEarlyMorningSync(context, nowMillis)

        val next = ReminderSchedulerLogic.findNextReminder(
            nowMillis = nowMillis,
            calendarDays = store.getCachedDays(),
            customs = store.getCustomReminders(),
            disabledIds = store.getDisabledIds(),
            firedIds = store.getFiredIds()
        )

        if (next == null) {
            am.cancel(firePendingIntent(context, null))
            return null
        }

        val pi = firePendingIntent(context, next)
        scheduleAlarmClockWithFallback(context, am, next.triggerMillis, pi)
        return next
    }

    /**
     * Schedules a real AlarmClock test 10 seconds from now so the user can lock the screen
     * and verify end-to-end Doze wake-up and TTS playback.
     */
    fun scheduleLockScreenTest(context: Context, delayMs: Long = 10_000L): Long {
        val am = context.getSystemService(AlarmManager::class.java) ?: return 0L
        val triggerMs = System.currentTimeMillis() + delayMs.coerceAtLeast(3_000L)
        val pi = testPendingIntent(context)
        scheduleAlarmClockWithFallback(context, am, triggerMs, pi)
        return triggerMs
    }

    fun schedulePeriodicSync(context: Context, nowMillis: Long = System.currentTimeMillis()) {
        val am = context.getSystemService(AlarmManager::class.java) ?: return
        val pi = syncPendingIntent(context)
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nowMillis + PERIODIC_SYNC_INTERVAL_MS, pi)
    }

    /**
     * Schedules a dedicated 5:40 AM IST exact sync so overnight calendar updates (e.g. 5:15 AM)
     * are pulled before the 6:00 AM spoken briefing fires.
     */
    fun scheduleEarlyMorningSync(context: Context, nowMillis: Long = System.currentTimeMillis()) {
        val am = context.getSystemService(AlarmManager::class.java) ?: return
        val pi = earlySyncPendingIntent(context)
        val triggerMs = ReminderSchedulerLogic.nextEarlyMorningSyncMillis(
            nowMillis = nowMillis,
            hourIst = EARLY_SYNC_HOUR_IST,
            minuteIst = EARLY_SYNC_MINUTE_IST
        )
        try {
            if (canScheduleExact(context)) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pi)
        }
    }

    fun cancelAll(context: Context) {
        val am = context.getSystemService(AlarmManager::class.java) ?: return
        am.cancel(firePendingIntent(context, null))
        am.cancel(syncPendingIntent(context))
        am.cancel(earlySyncPendingIntent(context))
        am.cancel(testPendingIntent(context))
    }

    private fun scheduleAlarmClockWithFallback(
        context: Context,
        am: AlarmManager,
        triggerMs: Long,
        pi: PendingIntent
    ) {
        try {
            if (canScheduleExact(context)) {
                val showIntent = PendingIntent.getActivity(
                    context,
                    REQ_SHOW_ACTIVITY,
                    Intent(context, RemindersActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                am.setAlarmClock(AlarmManager.AlarmClockInfo(triggerMs, showIntent), pi)
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pi)
            }
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerMs, pi)
        }
    }

    private fun firePendingIntent(context: Context, reminder: ScheduledReminder?): PendingIntent {
        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_FIRE_REMINDER
            if (reminder != null) {
                putExtra(EXTRA_ID, reminder.item.id)
                putExtra(EXTRA_DATE, reminder.item.date)
                putExtra(EXTRA_TEXT, reminder.item.text)
                putExtra(EXTRA_TIME, reminder.item.time)
                putExtra(EXTRA_SOURCE, reminder.item.source.name)
                putExtra(EXTRA_TRIGGER_MS, reminder.triggerMillis)
                reminder.item.url?.let { putExtra(EXTRA_URL, it) }
            }
        }
        return PendingIntent.getBroadcast(
            context,
            REQ_NEXT_REMINDER,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun syncPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_PERIODIC_SYNC
        }
        return PendingIntent.getBroadcast(
            context,
            REQ_PERIODIC_SYNC,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun earlySyncPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_EARLY_SYNC
        }
        return PendingIntent.getBroadcast(
            context,
            REQ_EARLY_SYNC,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun testPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_FIRE_TEST
        }
        return PendingIntent.getBroadcast(
            context,
            REQ_TEST_REMINDER,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
