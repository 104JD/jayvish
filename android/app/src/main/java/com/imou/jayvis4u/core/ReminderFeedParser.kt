package com.imou.jayvis4u.core

import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

object ReminderFeedParser {
    const val FEED_TAG = "[jayvis-day]"

    private val DATE_RE = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val TIME_RE = Regex("^(\\d{1,2}):(\\d{2})$")
    private val UTC_TZ: TimeZone = TimeZone.getTimeZone("UTC")
    private val IST_TZ: TimeZone = TimeZone.getTimeZone("Asia/Kolkata")

    fun isFeedDescription(description: String?): Boolean {
        if (description.isNullOrBlank()) return false
        val firstNonBlank = description.lineSequence()
            .map { it.trim() }
            .firstOrNull { it.isNotEmpty() }
            ?: return false
        return firstNonBlank == FEED_TAG
    }

    fun normalizeTime(raw: String): String? {
        val m = TIME_RE.matchEntire(raw.trim()) ?: return null
        val hour = m.groupValues[1].toIntOrNull() ?: return null
        val minute = m.groupValues[2].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        return String.format(Locale.US, "%02d:%02d", hour, minute)
    }

    /**
     * Calendar lines: HH:mm | spoken reminder text
     * Optional lecture link (append to the same line):
     * 07:10 | Time to leave. Your lecture is ready. https://www.youtube.com/watch?v=VIDEO_ID
     * Reminder JSON can also carry an optional "url" field. See ReminderLectureUrl.
     */
    fun parseDayDescription(date: String, description: String?): List<ReminderItem> {
        val cleanDate = date.trim()
        if (!DATE_RE.matches(cleanDate) || !isFeedDescription(description)) return emptyList()
        val lines = description!!.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
        if (lines.isEmpty() || lines.first() != FEED_TAG) return emptyList()

        val result = mutableListOf<ReminderItem>()
        val seenIds = mutableSetOf<String>()
        for (line in lines.drop(1)) {
            val sep = line.indexOf('|')
            if (sep <= 0 || sep >= line.length - 1) continue
            val time = normalizeTime(line.substring(0, sep)) ?: continue
            val text = line.substring(sep + 1).trim()
            if (text.isEmpty()) continue

            val baseId = "cal:$cleanDate:$time:${stableTextHash(text)}"
            var id = baseId
            var suffix = 2
            while (!seenIds.add(id)) {
                id = "$baseId:$suffix"
                suffix++
            }
            result.add(ReminderItem(id = id, date = cleanDate, time = time, text = text, source = ReminderSource.CALENDAR))
        }
        return result.sortedWith(compareBy<ReminderItem> { it.time }.thenBy { it.id })
    }

    /**
     * Android CalendarContract stores all-day event DTSTART at midnight UTC of the event date.
     * Formatting in UTC preserves the exact calendar date regardless of device timezone.
     */
    fun formatCalendarEventDate(dtStartMillis: Long, allDay: Boolean): String {
        val cal = Calendar.getInstance(if (allDay) UTC_TZ else IST_TZ)
        cal.timeInMillis = dtStartMillis
        val y = cal.get(Calendar.YEAR)
        val m = cal.get(Calendar.MONTH) + 1
        val d = cal.get(Calendar.DAY_OF_MONTH)
        return String.format(Locale.US, "%04d-%02d-%02d", y, m, d)
    }

    fun stableTextHash(text: String): String {
        var h = 0x811c9dc5.toInt()
        for (ch in text) {
            h = h xor ch.code
            h *= 0x01000193
        }
        return String.format(Locale.US, "%08x", h)
    }
}
