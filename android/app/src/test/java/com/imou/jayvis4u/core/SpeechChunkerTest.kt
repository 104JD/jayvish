package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechChunkerTest {

    @Test
    fun handlesBlankAndShortText() {
        assertTrue(SpeechChunker.splitForTts("   ").isEmpty())
        assertEquals(listOf("Time to drink water."), SpeechChunker.splitForTts("  Time   to drink water. "))
    }

    @Test
    fun splitsLongMorningBriefingIntoNaturalSentenceChunks() {
        val longBriefing =
            "Good morning. Time to wake up and have a glass of water. " +
            "How did you sleep, and how are you feeling this morning? " +
            "Let me walk you through your day. You have two sessions today: " +
            "Batch A at nine, and Batch B at twelve thirty, plus a doubt slot from four to five forty in room five zero three. " +
            "For food, keep breakfast simple like oats or eggs, pack fruit or nuts for your break, a balanced lunch, and a light dinner. " +
            "Take your morning vitamins with breakfast, and calcium with lunch. " +
            "Today's one push: do your twenty-minute workout at six ten and finish chapter revision in your morning gap. You've got this."

        val chunks = SpeechChunker.splitForTts(longBriefing, maxChunkChars = 200)
        assertTrue("Expected multiple chunks for long briefing", chunks.size >= 3)
        assertTrue("Every chunk should respect max length", chunks.all { it.length <= 200 })
        // Rejoining chunks should preserve all words
        assertEquals(longBriefing, chunks.joinToString(" "))
    }

    @Test
    fun splitsVeryLongSingleSentenceAtClausesAndWords() {
        val singleSentence =
            "First remember to stretch your shoulders, then pack your water bottle, " +
            "check your notes for the morning lecture, review the summary slides, " +
            "grab your keys from the table, and leave on time without rushing."
        val chunks = SpeechChunker.splitForTts(singleSentence, maxChunkChars = 80)
        assertTrue(chunks.size >= 3)
        assertTrue(chunks.all { it.length <= 80 })
        assertEquals(singleSentence, chunks.joinToString(" "))
    }

    @Test
    fun estimatesDynamicTimeoutWithHeadroomForLongBriefings() {
        val shortTimeout = SpeechChunker.estimateTimeoutMs(listOf("Drink water."))
        assertEquals(SpeechChunker.MIN_WATCHDOG_MS, shortTimeout)

        val longChunks = List(4) { "a".repeat(195) } // 780 chars
        val longTimeout = SpeechChunker.estimateTimeoutMs(longChunks)
        assertTrue("Long briefing timeout should exceed 120s, was $longTimeout", longTimeout > 120_000L)
        assertTrue("Long briefing timeout should be capped at 180s", longTimeout <= SpeechChunker.MAX_WATCHDOG_MS)
    }

    @Test
    fun classifiesWakeupAlarmWindowCorrectly() {
        assertFalse(SpeechChunker.isWakeupAlarmWindow("04:29"))
        assertTrue(SpeechChunker.isWakeupAlarmWindow("04:30"))
        assertTrue(SpeechChunker.isWakeupAlarmWindow("06:00"))
        assertTrue(SpeechChunker.isWakeupAlarmWindow("06:10"))
        assertTrue(SpeechChunker.isWakeupAlarmWindow("07:08"))
        assertTrue(SpeechChunker.isWakeupAlarmWindow("07:15"))
        assertFalse(SpeechChunker.isWakeupAlarmWindow("07:16"))
        assertFalse(SpeechChunker.isWakeupAlarmWindow("08:50"))
        assertFalse(SpeechChunker.isWakeupAlarmWindow("14:00"))
        assertFalse(SpeechChunker.isWakeupAlarmWindow("22:15"))
        assertFalse(SpeechChunker.isWakeupAlarmWindow("invalid"))
    }
}
