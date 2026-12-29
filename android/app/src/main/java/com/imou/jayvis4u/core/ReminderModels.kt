package com.imou.jayvis4u.core

enum class ReminderSource {
    CALENDAR,
    CUSTOM
}

data class ReminderItem(
    val id: String,
    val date: String,
    val time: String,
    val text: String,
    val source: ReminderSource,
    val url: String? = null
)

/**
 * A user-created repeating reminder stored only on the phone.
 * daysOfWeek uses ISO day numbers: 1 = Monday .. 7 = Sunday.
 */
data class CustomReminder(
    val id: String,
    val time: String,
    val daysOfWeek: Set<Int>,
    val text: String,
    val enabled: Boolean = true,
    val url: String? = null
)

data class ResolvedReminder(
    val item: ReminderItem,
    val enabled: Boolean,
    val triggerMillis: Long
)

data class ScheduledReminder(
    val item: ReminderItem,
    val triggerMillis: Long
)
