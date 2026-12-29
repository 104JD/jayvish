package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar
import java.util.TimeZone

class ReminderFeedParserTest {

    @Test
    fun detectsFeedTagOnlyOnFirstNonBlankLine() {
        assertTrue(ReminderFeedParser.isFeedDescription("[jayvis-day]\n08:00 | Time to wake up."))
        assertTrue(ReminderFeedParser.isFeedDescription("  \n  [jayvis-day]  \n09:00 | Stretch now."))
        assertFalse(ReminderFeedParser.isFeedDescription("Regular meeting notes"))
        assertFalse(ReminderFeedParser.isFeedDescription("Notes first\n[jayvis-day]\n09:00 | Ignored"))
        assertFalse(ReminderFeedParser.isFeedDescription(null))
        assertFalse(ReminderFeedParser.isFeedDescription("   "))
    }

    @Test
    fun parsesAndSortsValidLinesIgnoringMalformed() {
        val desc = """
            [jayvis-day]
            14:30 | Time for a short study session.
            7:05 | Good morning. Have a glass of water.
            bad line without separator
            25:00 | Invalid hour
            10:61 | Invalid minute
            09:00 |
            10:15 | Keep going | stay focused.
        """.trimIndent()

        val items = ReminderFeedParser.parseDayDescription("2026-12-29", desc)
        assertEquals(3, items.size)
        assertEquals("07:05", items[0].time)
        assertEquals("Good morning. Have a glass of water.", items[0].text)
        assertEquals("10:15", items[1].time)
        assertEquals("Keep going | stay focused.", items[1].text)
        assertEquals("14:30", items[2].time)
        assertEquals(ReminderSource.CALENDAR, items[0].source)
    }

    @Test
    fun producesStableDeterministicIds() {
        val a = ReminderFeedParser.parseDayDescription("2026-12-29", "[jayvis-day]\n08:00 | Drink water.")
        val b = ReminderFeedParser.parseDayDescription("2026-12-29", "[jayvis-day]\n07:00 | Wake up.\n08:00 | Drink water.")
        assertEquals(a[0].id, b[1].id)
    }

    @Test
    fun normalizesTimes() {
        assertEquals("06:05", ReminderFeedParser.normalizeTime("6:05"))
        assertEquals("23:59", ReminderFeedParser.normalizeTime("23:59"))
        assertEquals("00:00", ReminderFeedParser.normalizeTime("0:00"))
        assertNull(ReminderFeedParser.normalizeTime("24:00"))
        assertNull(ReminderFeedParser.normalizeTime("12:60"))
        assertNull(ReminderFeedParser.normalizeTime("abc"))
    }

    @Test
    fun formatsAllDayUtcMidnightDateAccurately() {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.clear()
        cal.set(2026, Calendar.DECEMBER, 29, 0, 0, 0)
        assertEquals("2026-12-29", ReminderFeedParser.formatCalendarEventDate(cal.timeInMillis, allDay = true))
    }
}
