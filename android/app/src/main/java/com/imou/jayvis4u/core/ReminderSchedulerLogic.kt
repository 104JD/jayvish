package com.imou.jayvis4u.core

import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

object ReminderSchedulerLogic {
    val IST: TimeZone = TimeZone.getTimeZone("Asia/Kolkata")
    const val MAX_STALE_MS: Long = 15L * 60_000L
    const val EARLY_FIRE_TOLERANCE_MS: Long = 60_000L

    private val DATE_RE = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$")

    fun formatDateIst(epochMillis: Long): String {
        val cal = Calendar.getInstance(IST)
        cal.timeInMillis = epochMillis
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        )
    }

    fun addDaysIst(date: String, deltaDays: Int): String {
        val parts = parseDateParts(date) ?: return date
        val cal = Calendar.getInstance(IST)
        cal.clear()
        cal.set(parts.first, parts.second - 1, parts.third, 12, 0, 0)
        cal.add(Calendar.DAY_OF_MONTH, deltaDays)
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        )
    }

    /** Returns ISO day of week in Asia/Kolkata: 1 = Monday .. 7 = Sunday. */
    fun dayOfWeekIsoIst(date: String): Int {
        val parts = parseDateParts(date) ?: return 1
        val cal = Calendar.getInstance(IST)
        cal.clear()
        cal.set(parts.first, parts.second - 1, parts.third, 12, 0, 0)
        return when (cal.get(Calendar.DAY_OF_WEEK)) {
            Calendar.MONDAY -> 1
            Calendar.TUESDAY -> 2
            Calendar.WEDNESDAY -> 3
            Calendar.THURSDAY -> 4
            Calendar.FRIDAY -> 5
            Calendar.SATURDAY -> 6
            Calendar.SUNDAY -> 7
            else -> 1
        }
    }

    fun toEpochMillisIst(date: String, time: String): Long? {
        val parts = parseDateParts(date) ?: return null
        val norm = ReminderFeedParser.normalizeTime(time) ?: return null
        val hour = norm.substring(0, 2).toInt()
        val minute = norm.substring(3, 5).toInt()
        val cal = Calendar.getInstance(IST)
        cal.clear()
        cal.set(Calendar.YEAR, parts.first)
        cal.set(Calendar.MONTH, parts.second - 1)
        cal.set(Calendar.DAY_OF_MONTH, parts.third)
        cal.set(Calendar.HOUR_OF_DAY, hour)
        cal.set(Calendar.MINUTE, minute)
        cal.set(Calendar.SECOND, 0)
        cal.set(Calendar.MILLISECOND, 0)
        return cal.timeInMillis
    }

    fun expandCustomReminders(date: String, customs: List<CustomReminder>): List<ReminderItem> {
        if (parseDateParts(date) == null) return emptyList()
        val dow = dayOfWeekIsoIst(date)
        return customs
            .filter { it.enabled && dow in it.daysOfWeek && it.text.isNotBlank() }
            .mapNotNull { c ->
                val norm = ReminderFeedParser.normalizeTime(c.time) ?: return@mapNotNull null
                ReminderItem(
                    id = "custom:${c.id}:$date",
                    date = date,
                    time = norm,
                    text = c.text.trim(),
                    source = ReminderSource.CUSTOM,
                    url = c.url
                )
            }
            .sortedWith(compareBy<ReminderItem> { it.time }.thenBy { it.id })
    }

    fun buildDayReminders(
        date: String,
        calendarDays: Map<String, List<ReminderItem>>,
        customs: List<CustomReminder>,
        disabledIds: Set<String>
    ): List<ResolvedReminder> {
        val merged = (calendarDays[date].orEmpty() + expandCustomReminders(date, customs))
        return merged.mapNotNull { item ->
            val ts = toEpochMillisIst(item.date, item.time) ?: return@mapNotNull null
            ResolvedReminder(
                item = item,
                enabled = item.id !in disabledIds,
                triggerMillis = ts
            )
        }.sortedWith(compareBy<ResolvedReminder> { it.triggerMillis }.thenBy { it.item.id })
    }

    fun findNextReminder(
        nowMillis: Long,
        calendarDays: Map<String, List<ReminderItem>>,
        customs: List<CustomReminder>,
        disabledIds: Set<String>,
        firedIds: Set<String>,
        lookaheadDays: Int = 7
    ): ScheduledReminder? {
        val today = formatDateIst(nowMillis)
        for (offset in 0..lookaheadDays) {
            val date = addDaysIst(today, offset)
            val dayItems = buildDayReminders(date, calendarDays, customs, disabledIds)
            val next = dayItems.firstOrNull { r ->
                r.enabled && r.item.id !in firedIds && r.triggerMillis > nowMillis
            }
            if (next != null) {
                return ScheduledReminder(next.item, next.triggerMillis)
            }
        }
        return null
    }

    fun shouldFireReminder(
        scheduledMillis: Long,
        nowMillis: Long,
        maxStaleMs: Long = MAX_STALE_MS
    ): Boolean {
        val delta = nowMillis - scheduledMillis
        return delta >= -EARLY_FIRE_TOLERANCE_MS && delta <= maxStaleMs
    }

    fun formatTime12Hour(time24: String): String {
        val norm = ReminderFeedParser.normalizeTime(time24) ?: return time24
        val hour = norm.substring(0, 2).toInt()
        val minute = norm.substring(3, 5).toInt()
        val amPm = if (hour < 12) "AM" else "PM"
        val h12 = when {
            hour == 0 -> 12
            hour > 12 -> hour - 12
            else -> hour
        }
        return String.format(Locale.US, "%d:%02d %s", h12, minute, amPm)
    }


    /**
     * Computes the next occurrence of the early-morning pre-briefing sync (default 05:40 IST),
     * scheduled after overnight calendar updates so the 06:00 briefing always has fresh text.
     */
    fun nextEarlyMorningSyncMillis(
        nowMillis: Long,
        hourIst: Int = 5,
        minuteIst: Int = 40
    ): Long {
        val today = formatDateIst(nowMillis)
        val timeStr = String.format(Locale.US, "%02d:%02d", hourIst, minuteIst)
        val todaySlot = toEpochMillisIst(today, timeStr) ?: (nowMillis + 60L * 60_000L)
        return if (todaySlot > nowMillis) {
            todaySlot
        } else {
            val tomorrow = addDaysIst(today, 1)
            toEpochMillisIst(tomorrow, timeStr) ?: (todaySlot + 86_400_000L)
        }
    }

    fun findItemById(
        id: String,
        date: String,
        calendarDays: Map<String, List<ReminderItem>>,
        customs: List<CustomReminder>
    ): ReminderItem? {
        calendarDays[date]?.firstOrNull { it.id == id }?.let { return it }
        return expandCustomReminders(date, customs).firstOrNull { it.id == id }
    }

    private fun parseDateParts(date: String): Triple<Int, Int, Int>? {
        val m = DATE_RE.matchEntire(date.trim()) ?: return null
        val y = m.groupValues[1].toIntOrNull() ?: return null
        val mo = m.groupValues[2].toIntOrNull() ?: return null
        val d = m.groupValues[3].toIntOrNull() ?: return null
        if (mo !in 1..12 || d !in 1..31) return null
        return Triple(y, mo, d)
    }
}
