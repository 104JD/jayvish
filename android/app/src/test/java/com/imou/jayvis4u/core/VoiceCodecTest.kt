package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceCodecTest {

    @Test fun parseVoskTextExtractsTrimmedText() {
        assertEquals("open whatsapp find anjali", VoiceCodec.parseVoskText("""{ "text" : "  open whatsapp find anjali  " }"""))
        assertEquals("", VoiceCodec.parseVoskText("""{ "text" : "" }"""))
        assertEquals("", VoiceCodec.parseVoskText(null))
        assertEquals("", VoiceCodec.parseVoskText("not json"))
    }

    @Test fun parseVoskPartialExtractsTrimmedPartial() {
        assertEquals("message priya", VoiceCodec.parseVoskPartial("""{ "partial" : "message priya" }"""))
        assertEquals("", VoiceCodec.parseVoskPartial("""{ "partial" : "   " }"""))
    }

    @Test fun parseVoskUnescapesJsonChars() {
        assertEquals("hello \"world\"", VoiceCodec.parseVoskText("""{"text":"hello \"world\""}"""))
    }

    @Test fun joinTranscriptCombinesSegmentsCleanly() {
        assertEquals("open whatsapp send hi", VoiceCodec.joinTranscript(listOf("open whatsapp", "  "), "send hi"))
        assertEquals("hello", VoiceCodec.joinTranscript(emptyList(), " hello "))
        assertEquals("", VoiceCodec.joinTranscript(emptyList(), "  "))
    }

    @Test fun computeRmsAndNonZero() {
        val silence = ShortArray(100) { 0 }
        assertEquals(0.0, VoiceCodec.computeRms(silence, 100), 0.001)
        assertEquals(0, VoiceCodec.countNonZero(silence, 100))

        val tone = ShortArray(100) { 1000 }
        assertEquals(1000.0, VoiceCodec.computeRms(tone, 100), 0.001)
        assertEquals(100, VoiceCodec.countNonZero(tone, 100))
    }

    @Test fun silenceTrackerFinalizesAfterSpeechAndSilence() {
        val tracker = SilenceTracker(startedAtMs = 1000L, silenceAfterSpeechMs = 1800L, initialNoSpeechTimeoutMs = 6000L, maxDurationMs = 15000L)
        assertEquals(SilenceTracker.Action.CONTINUE, tracker.onChunk(1500L, 500.0, "hello", 50))
        assertTrue(tracker.heardWords)
        assertTrue(tracker.hasReceivedAudio())
        // Still silent for 1.5s -> continue
        assertEquals(SilenceTracker.Action.CONTINUE, tracker.onChunk(3000L, 10.0, "hello", 50))
        // Silent for 1.8s -> finalize
        assertEquals(SilenceTracker.Action.FINALIZE_SPEECH, tracker.onChunk(3300L, 10.0, "hello", 50))
    }

    @Test fun silenceTrackerTimesOutWhenNoSpeechHeard() {
        val tracker = SilenceTracker(startedAtMs = 0L, silenceAfterSpeechMs = 1800L, initialNoSpeechTimeoutMs = 6000L, maxDurationMs = 15000L)
        assertEquals(SilenceTracker.Action.CONTINUE, tracker.onChunk(3000L, 0.0, "", 0))
        assertFalse(tracker.hasReceivedAudio())
        assertEquals(SilenceTracker.Action.TIMEOUT_NO_SPEECH, tracker.onChunk(6000L, 0.0, "", 0))
    }

    @Test fun silenceTrackerEnforcesMaxDuration() {
        val tracker = SilenceTracker(startedAtMs = 0L, silenceAfterSpeechMs = 1800L, initialNoSpeechTimeoutMs = 6000L, maxDurationMs = 15000L)
        assertEquals(SilenceTracker.Action.CONTINUE, tracker.onChunk(14000L, 600.0, "still talking", 100))
        assertEquals(SilenceTracker.Action.MAX_DURATION, tracker.onChunk(15000L, 600.0, "still talking now", 100))
    }
}
