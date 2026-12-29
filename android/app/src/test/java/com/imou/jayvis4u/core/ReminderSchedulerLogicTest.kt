package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReminderSchedulerLogicTest {

    @Test
    fun convertsIstDatesAndTimesAccurately() {
        val ms = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "06:00")
        assertNotNull(ms)
        assertEquals("2026-12-29", ReminderSchedulerLogic.formatDateIst(ms!!))
        assertEquals("2026-12-30", ReminderSchedulerLogic.addDaysIst("2026-12-29", 1))
        assertEquals("2027-01-01", ReminderSchedulerLogic.addDaysIst("2026-12-31", 1))
        // 2026-12-28 is Monday (ISO 1), 2026-12-29 is Tuesday (ISO 2)
        assertEquals(1, ReminderSchedulerLogic.dayOfWeekIsoIst("2026-12-28"))
        assertEquals(2, ReminderSchedulerLogic.dayOfWeekIsoIst("2026-12-29"))
        assertEquals(7, ReminderSchedulerLogic.dayOfWeekIsoIst("2027-01-03"))
    }

    @Test
    fun findsNextReminderSkippingPastDisabledAndFired() {
        val day1 = ReminderFeedParser.parseDayDescription(
            "2026-12-29",
            """
            [jayvis-day]
            06:00 | Wake up.
            08:00 | Start commute.
            14:00 | Lunch break.
            """.trimIndent()
        )
        val day2 = ReminderFeedParser.parseDayDescription(
            "2026-12-30",
            """
            [jayvis-day]
            06:00 | Good morning.
            """.trimIndent()
        )
        val calDays = mapOf("2026-12-29" to day1, "2026-12-30" to day2)
        val now = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "07:00")!!

        // 06:00 is past, so 08:00 should be next
        val next1 = ReminderSchedulerLogic.findNextReminder(now, calDays, emptyList(), emptySet(), emptySet())
        assertEquals("08:00", next1?.item?.time)

        // If 08:00 is disabled, 14:00 should be next
        val next2 = ReminderSchedulerLogic.findNextReminder(now, calDays, emptyList(), setOf(day1[1].id), emptySet())
        assertEquals("14:00", next2?.item?.time)

        // If 08:00 is disabled and 14:00 already fired, next should roll over to tomorrow 06:00
        val next3 = ReminderSchedulerLogic.findNextReminder(
            now,
            calDays,
            emptyList(),
            setOf(day1[1].id),
            setOf(day1[2].id)
        )
        assertEquals("2026-12-30", next3?.item?.date)
        assertEquals("06:00", next3?.item?.time)
    }

    @Test
    fun mergesCustomRepeatingRemindersByDayOfWeek() {
        val customs = listOf(
            CustomReminder(id = "c1", time = "07:30", daysOfWeek = setOf(2, 4), text = "Water break.", enabled = true),
            CustomReminder(id = "c2", time = "07:15", daysOfWeek = setOf(1), text = "Monday only.", enabled = true),
            CustomReminder(id = "c3", time = "07:10", daysOfWeek = setOf(2), text = "Disabled.", enabled = false)
        )
        val now = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "07:00")!! // Tuesday (2)
        val next = ReminderSchedulerLogic.findNextReminder(now, emptyMap(), customs, emptySet(), emptySet())
        assertNotNull(next)
        assertEquals("07:30", next?.item?.time)
        assertEquals("Water break.", next?.item?.text)
        assertEquals(ReminderSource.CUSTOM, next?.item?.source)
    }

    @Test
    fun skipsRemindersThatAreLongPast() {
        val scheduled = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "08:00")!!
        assertTrue(ReminderSchedulerLogic.shouldFireReminder(scheduled, scheduled))
        assertTrue(ReminderSchedulerLogic.shouldFireReminder(scheduled, scheduled + 5 * 60_000L))
        assertTrue(ReminderSchedulerLogic.shouldFireReminder(scheduled, scheduled + 15 * 60_000L))
        assertFalse(ReminderSchedulerLogic.shouldFireReminder(scheduled, scheduled + 16 * 60_000L))
        assertFalse(ReminderSchedulerLogic.shouldFireReminder(scheduled, scheduled - 5 * 60_000L))
    }

    @Test
    fun returnsNullWhenNoUpcomingRemindersExist() {
        val now = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "23:00")!!
        val next = ReminderSchedulerLogic.findNextReminder(now, emptyMap(), emptyList(), emptySet(), emptySet())
        assertNull(next)
    }

    @Test
    fun formats12HourTimes() {
        assertEquals("12:00 AM", ReminderSchedulerLogic.formatTime12Hour("00:00"))
        assertEquals("6:05 AM", ReminderSchedulerLogic.formatTime12Hour("06:05"))
        assertEquals("12:30 PM", ReminderSchedulerLogic.formatTime12Hour("12:30"))
        assertEquals("9:15 PM", ReminderSchedulerLogic.formatTime12Hour("21:15"))
    }

    @Test
    fun computesNextEarlyMorningSyncIstCorrectly() {
        // Before 05:40 IST -> schedules for today 05:40 IST
        val before = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "02:00")!!
        val expectedToday = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "05:40")!!
        assertEquals(expectedToday, ReminderSchedulerLogic.nextEarlyMorningSyncMillis(before))

        // At 05:40 IST -> schedules for tomorrow 05:40 IST
        val atSlot = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "05:40")!!
        val expectedTomorrow = ReminderSchedulerLogic.toEpochMillisIst("2026-12-30", "05:40")!!
        assertEquals(expectedTomorrow, ReminderSchedulerLogic.nextEarlyMorningSyncMillis(atSlot))

        // Evening -> schedules for tomorrow 05:40 IST
        val evening = ReminderSchedulerLogic.toEpochMillisIst("2026-12-29", "21:30")!!
        assertEquals(expectedTomorrow, ReminderSchedulerLogic.nextEarlyMorningSyncMillis(evening))
    }

    @Test
    fun findsItemByIdFromCalendarOrCustom() {
        val dayItems = ReminderFeedParser.parseDayDescription(
            "2026-12-29",
            """
            [jayvis-day]
            06:00 | Updated morning briefing with room 503.
            """.trimIndent()
        )
        val calDays = mapOf("2026-12-29" to dayItems)
        val found = ReminderSchedulerLogic.findItemById(dayItems[0].id, "2026-12-29", calDays, emptyList())
        assertNotNull(found)
        assertEquals("Updated morning briefing with room 503.", found?.text)
    }
}
