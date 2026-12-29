package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReminderLectureUrlTest {
    private val url = "https://www.youtube.com/watch?v=EXAMPLE1234&list=PLAYLIST"

    @Test fun calendarReminderCarriesInlineLectureUrl() {
        val item = ReminderFeedParser.parseDayDescription(
            "2026-12-30",
            "[jayvis-day]\n07:10 | Time to leave. Your lecture is ready. $url"
        ).single()
        assertEquals(url, ReminderLectureUrl.extract(item.text, item.url))
        assertEquals("Time to leave. Your lecture is ready.", ReminderLectureUrl.spokenText(item.text))
        assertNull(item.url)
    }

    @Test fun legacyRemindersWithoutUrlsAreUnchanged() {
        val text = "Keep going | stay focused."
        val item = ReminderFeedParser.parseDayDescription("2026-12-30", "[jayvis-day]\n08:00 | $text").single()
        assertNull(ReminderLectureUrl.extract(item.text, item.url))
        assertEquals(text, ReminderLectureUrl.spokenText(item.text))
        assertEquals("cal:2026-12-30:08:00:" + ReminderFeedParser.stableTextHash(text), item.id)
        assertNull(CustomReminder("c1", "08:00", setOf(1), "Hello").url)
    }

    @Test fun explicitUrlTakesPriorityWithFallbackToText() {
        val explicit = "https://youtu.be/EXAMPLE1234"
        assertEquals(explicit, ReminderLectureUrl.extract("Listen here $url", explicit))
        assertEquals(explicit, ReminderLectureUrl.extract("Time to leave.", explicit))
        assertEquals(url, ReminderLectureUrl.extract("Listen here $url", "javascript:alert(1)"))
        val custom = CustomReminder("c1", "07:10", setOf(3), "Time to leave.", url = explicit)
        assertEquals(explicit, ReminderSchedulerLogic.expandCustomReminders("2026-12-30", listOf(custom)).single().url)
    }

    @Test fun recognizesCommonLinkFormats() {
        assertEquals("https://youtu.be/abc", ReminderLectureUrl.extract("Open (https://youtu.be/abc)."))
        assertEquals(url, ReminderLectureUrl.extract("Watch <a href=\"https://www.youtube.com/watch?v=EXAMPLE1234&amp;list=PLAYLIST\">today's lecture</a>"))
        assertEquals("Watch today's lecture", ReminderLectureUrl.spokenText("Watch <a href=\"$url\">today's lecture</a>"))
        assertEquals("Watch today's lecture", ReminderLectureUrl.spokenText("Watch [today's lecture](https://youtu.be/abc)"))
        assertEquals("https://en.wikipedia.org/wiki/Cell_(biology)", ReminderLectureUrl.extract("https://en.wikipedia.org/wiki/Cell_(biology)"))
        assertEquals("Time to leave.", ReminderLectureUrl.spokenText("Time to leave. | https://youtu.be/abc"))
        assertEquals("Your lecture is ready. Tap Play lecture to open it.", ReminderLectureUrl.spokenText(url))
    }

    @Test fun rejectsUnsupportedOrInvalidLinks() {
        for (bad in listOf("javascript:alert(1)", "intent://scan", "file:///tmp/a", "content://example/a", "https://", "https:///missing")) {
            assertNull(bad, ReminderLectureUrl.extract(bad))
            assertNull(bad, ReminderLectureUrl.validate(bad))
        }
    }
}
