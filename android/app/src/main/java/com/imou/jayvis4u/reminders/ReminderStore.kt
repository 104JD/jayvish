package com.imou.jayvis4u.reminders

import android.content.Context
import com.imou.jayvis4u.core.CustomReminder
import com.imou.jayvis4u.core.ReminderLectureUrl
import com.imou.jayvis4u.core.ReminderItem
import com.imou.jayvis4u.core.ReminderSchedulerLogic
import com.imou.jayvis4u.core.ReminderSource
import org.json.JSONArray
import org.json.JSONObject

class ReminderStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isEnabled(): Boolean = prefs.getBoolean(KEY_ENABLED, false)

    fun setEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply()
    }

    fun getLastSyncMillis(): Long = prefs.getLong(KEY_LAST_SYNC, 0L)

    fun getCachedDays(): Map<String, List<ReminderItem>> {
        val raw = prefs.getString(KEY_CACHED_DAYS, null) ?: return emptyMap()
        val out = linkedMapOf<String, List<ReminderItem>>()
        try {
            val root = JSONObject(raw)
            val keys = root.keys()
            while (keys.hasNext()) {
                val date = keys.next()
                val arr = root.optJSONArray(date) ?: continue
                val list = mutableListOf<ReminderItem>()
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val id = o.optString("id")
                    val time = o.optString("time")
                    val text = o.optString("text")
                    if (id.isNotEmpty() && time.isNotEmpty() && text.isNotEmpty()) {
                        list.add(ReminderItem(id = id, date = date, time = time, text = text, source = ReminderSource.CALENDAR, url = readUrl(o)))
                    }
                }
                out[date] = list.sortedBy { it.time }
            }
        } catch (_: Exception) { }
        return out
    }

    fun saveCachedDays(days: Map<String, List<ReminderItem>>, syncMillis: Long) {
        val today = ReminderSchedulerLogic.formatDateIst(syncMillis)
        val minDate = ReminderSchedulerLogic.addDaysIst(today, -1)
        val root = JSONObject()
        for ((date, items) in days) {
            if (date < minDate) continue
            val arr = JSONArray()
            for (item in items) {
                val obj = JSONObject()
                    .put("id", item.id)
                    .put("time", item.time)
                    .put("text", item.text)
                ReminderLectureUrl.validate(item.url)?.let { obj.put("url", it) }
                arr.put(obj)
            }
            root.put(date, arr)
        }
        prefs.edit()
            .putString(KEY_CACHED_DAYS, root.toString())
            .putLong(KEY_LAST_SYNC, syncMillis)
            .apply()
        pruneOldState(minDate)
    }

    fun getCustomReminders(): List<CustomReminder> {
        val raw = prefs.getString(KEY_CUSTOM, null) ?: return emptyList()
        val out = mutableListOf<CustomReminder>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id")
                val time = o.optString("time")
                val text = o.optString("text")
                val enabled = o.optBoolean("enabled", true)
                val daysArr = o.optJSONArray("days") ?: JSONArray()
                val days = mutableSetOf<Int>()
                for (j in 0 until daysArr.length()) {
                    val d = daysArr.optInt(j, -1)
                    if (d in 1..7) days.add(d)
                }
                if (id.isNotEmpty() && time.isNotEmpty() && text.isNotEmpty() && days.isNotEmpty()) {
                    out.add(CustomReminder(id = id, time = time, daysOfWeek = days, text = text, enabled = enabled, url = readUrl(o)))
                }
            }
        } catch (_: Exception) { }
        return out.sortedBy { it.time }
    }

    fun saveCustomReminders(list: List<CustomReminder>) {
        val arr = JSONArray()
        for (c in list) {
            val daysArr = JSONArray()
            c.daysOfWeek.sorted().forEach { daysArr.put(it) }
            val obj = JSONObject()
                .put("id", c.id)
                .put("time", c.time)
                .put("text", c.text)
                .put("enabled", c.enabled)
                .put("days", daysArr)
            ReminderLectureUrl.validate(c.url)?.let { obj.put("url", it) }
            arr.put(obj)
        }
        prefs.edit().putString(KEY_CUSTOM, arr.toString()).apply()
    }

    /** Optional lecture URL; absent, null, or invalid values preserve legacy behavior. */
    private fun readUrl(o: JSONObject): String? =
        ReminderLectureUrl.validate(o.opt("url") as? String)

    fun addCustomReminder(reminder: CustomReminder) {
        val current = getCustomReminders().toMutableList()
        current.add(reminder)
        saveCustomReminders(current)
    }

    fun deleteCustomReminder(id: String) {
        val current = getCustomReminders().filterNot { it.id == id }
        saveCustomReminders(current)
    }

    fun toggleCustomReminder(id: String, enabled: Boolean) {
        val current = getCustomReminders().map { if (it.id == id) it.copy(enabled = enabled) else it }
        saveCustomReminders(current)
    }

    fun getDisabledIds(): Set<String> = prefs.getStringSet(KEY_DISABLED_IDS, emptySet())?.toSet() ?: emptySet()

    fun setReminderEnabled(id: String, enabled: Boolean) {
        val updated = getDisabledIds().toMutableSet()
        if (enabled) updated.remove(id) else updated.add(id)
        prefs.edit().putStringSet(KEY_DISABLED_IDS, updated).apply()
    }

    fun getFiredIds(): Set<String> = prefs.getStringSet(KEY_FIRED_IDS, emptySet())?.toSet() ?: emptySet()

    fun markFired(id: String) {
        val updated = getFiredIds().toMutableSet()
        updated.add(id)
        prefs.edit().putStringSet(KEY_FIRED_IDS, updated).apply()
    }

    private fun pruneOldState(minDate: String) {
        val dateRe = Regex("\\d{4}-\\d{2}-\\d{2}")
        fun keep(id: String): Boolean {
            val m = dateRe.find(id) ?: return true
            return m.value >= minDate
        }
        val disabled = getDisabledIds().filter(::keep).toSet()
        val fired = getFiredIds().filter(::keep).toSet()
        prefs.edit()
            .putStringSet(KEY_DISABLED_IDS, disabled)
            .putStringSet(KEY_FIRED_IDS, fired)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "jayvis_reminders_v1"
        private const val KEY_ENABLED = "enabled"
        private const val KEY_CACHED_DAYS = "cached_days"
        private const val KEY_CUSTOM = "custom_reminders"
        private const val KEY_DISABLED_IDS = "disabled_ids"
        private const val KEY_FIRED_IDS = "fired_ids"
        private const val KEY_LAST_SYNC = "last_sync_ms"
    }
}
