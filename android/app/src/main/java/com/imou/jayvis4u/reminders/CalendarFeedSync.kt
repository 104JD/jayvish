package com.imou.jayvis4u.reminders

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CalendarContract
import com.imou.jayvis4u.core.ReminderFeedParser
import com.imou.jayvis4u.core.ReminderItem

object CalendarFeedSync {

    data class SyncResult(val ok: Boolean, val daysCount: Int, val itemsCount: Int)

    fun hasCalendarPermission(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    fun sync(context: Context, nowMillis: Long = System.currentTimeMillis()): SyncResult {
        val store = ReminderStore(context)
        if (!hasCalendarPermission(context)) {
            val cached = store.getCachedDays()
            return SyncResult(ok = false, daysCount = cached.size, itemsCount = cached.values.sumOf { it.size })
        }

        val windowStart = nowMillis - 2L * 86_400_000L
        val windowEnd = nowMillis + 15L * 86_400_000L
        val parsedByDate = linkedMapOf<String, MutableList<ReminderItem>>()

        val projection = arrayOf(
            CalendarContract.Events.DTSTART,
            CalendarContract.Events.ALL_DAY,
            CalendarContract.Events.DESCRIPTION
        )
        val selection =
            "${CalendarContract.Events.DELETED} != 1 AND " +
            "${CalendarContract.Events.DTSTART} >= ? AND " +
            "${CalendarContract.Events.DTSTART} <= ? AND " +
            "${CalendarContract.Events.DESCRIPTION} LIKE ?"
        val args = arrayOf(
            windowStart.toString(),
            windowEnd.toString(),
            "%${ReminderFeedParser.FEED_TAG}%"
        )

        return try {
            context.contentResolver.query(
                CalendarContract.Events.CONTENT_URI,
                projection,
                selection,
                args,
                "${CalendarContract.Events.DTSTART} ASC"
            )?.use { cursor ->
                val idxStart = cursor.getColumnIndex(CalendarContract.Events.DTSTART)
                val idxAllDay = cursor.getColumnIndex(CalendarContract.Events.ALL_DAY)
                val idxDesc = cursor.getColumnIndex(CalendarContract.Events.DESCRIPTION)
                while (cursor.moveToNext()) {
                    val desc = if (idxDesc >= 0) cursor.getString(idxDesc) else null
                    if (!ReminderFeedParser.isFeedDescription(desc)) continue
                    val dtStart = if (idxStart >= 0) cursor.getLong(idxStart) else continue
                    val allDay = idxAllDay >= 0 && cursor.getInt(idxAllDay) == 1
                    val date = ReminderFeedParser.formatCalendarEventDate(dtStart, allDay)
                    val items = ReminderFeedParser.parseDayDescription(date, desc)
                    if (items.isNotEmpty()) {
                        val bucket = parsedByDate.getOrPut(date) { mutableListOf() }
                        bucket.addAll(items)
                    }
                }
            }

            val deduped = parsedByDate.mapValues { (_, list) ->
                list.distinctBy { it.id }.sortedWith(compareBy<ReminderItem> { it.time }.thenBy { it.id })
            }
            store.saveCachedDays(deduped, nowMillis)
            SyncResult(ok = true, daysCount = deduped.size, itemsCount = deduped.values.sumOf { it.size })
        } catch (_: SecurityException) {
            val cached = store.getCachedDays()
            SyncResult(ok = false, daysCount = cached.size, itemsCount = cached.values.sumOf { it.size })
        } catch (_: Exception) {
            val cached = store.getCachedDays()
            SyncResult(ok = false, daysCount = cached.size, itemsCount = cached.values.sumOf { it.size })
        }
    }
}
