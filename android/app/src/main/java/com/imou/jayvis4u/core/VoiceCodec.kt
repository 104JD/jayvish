package com.imou.jayvis4u.core

import kotlin.math.sqrt

/**
 * Pure-Kotlin helpers for Vosk JSON parsing, PCM RMS calculation, and silence/timeout tracking.
 * Kept free of Android framework dependencies so every rule is covered by fast JVM unit tests.
 */
object VoiceCodec {

    private val TEXT_REGEX = Regex("\"text\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"")
    private val PARTIAL_REGEX = Regex("\"partial\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"")

    /** Extract the recognized text from Vosk's result or finalResult JSON string. */
    fun parseVoskText(json: String?): String = extractField(json, TEXT_REGEX)

    /** Extract the live partial hypothesis from Vosk's partialResult JSON string. */
    fun parseVoskPartial(json: String?): String = extractField(json, PARTIAL_REGEX)

    private fun extractField(json: String?, regex: Regex): String {
        if (json.isNullOrBlank()) return ""
        val raw = regex.find(json)?.groupValues?.getOrNull(1) ?: return ""
        return unescapeJson(raw).trim()
    }

    private fun unescapeJson(s: String): String {
        if (!s.contains('\\')) return s
        val out = StringBuilder(s.length)
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c == '\\' && i + 1 < s.length) {
                when (val n = s[i + 1]) {
                    '"', '\\', '/' -> { out.append(n); i += 2 }
                    'n' -> { out.append(' '); i += 2 }
                    'r' -> { out.append(' '); i += 2 }
                    't' -> { out.append(' '); i += 2 }
                    'u' -> {
                        if (i + 5 < s.length) {
                            val code = s.substring(i + 2, i + 6).toIntOrNull(16)
                            if (code != null) { out.append(code.toChar()); i += 6 }
                            else { out.append(c); i++ }
                        } else { out.append(c); i++ }
                    }
                    else -> { out.append(n); i += 2 }
                }
            } else {
                out.append(c); i++
            }
        }
        return out.toString()
    }

    /** Combine accumulated finalized utterance chunks with an optional current partial/final chunk. */
    fun joinTranscript(parts: List<String>, tail: String = ""): String {
        val sb = StringBuilder()
        for (p in parts) {
            val t = p.trim()
            if (t.isNotEmpty()) {
                if (sb.isNotEmpty()) sb.append(' ')
                sb.append(t)
            }
        }
        val extra = tail.trim()
        if (extra.isNotEmpty()) {
            if (sb.isNotEmpty()) sb.append(' ')
            sb.append(extra)
        }
        return sb.toString().trim()
    }

    /** Root-mean-square amplitude of 16-bit signed PCM samples (0.0 .. 32768.0). */
    fun computeRms(samples: ShortArray, count: Int): Double {
        val n = minOf(count, samples.size)
        if (n <= 0) return 0.0
        var sumSq = 0.0
        for (i in 0 until n) {
            val v = samples[i].toDouble()
            sumSq += v * v
        }
        return sqrt(sumSq / n)
    }

    /** Count non-zero samples in a PCM buffer to detect silent/muted hardware paths. */
    fun countNonZero(samples: ShortArray, count: Int): Int {
        val n = minOf(count, samples.size)
        var nz = 0
        for (i in 0 until n) {
            if (samples[i].toInt() != 0) nz++
        }
        return nz
    }
}

/**
 * Deterministic silence and duration state machine for live AudioRecord streaming.
 */
class SilenceTracker(
    private val startedAtMs: Long,
    private val silenceAfterSpeechMs: Long = 1800L,
    private val initialNoSpeechTimeoutMs: Long = 6000L,
    private val maxDurationMs: Long = 15000L,
    private val speechRmsThreshold: Double = 350.0
) {
    enum class Action { CONTINUE, FINALIZE_SPEECH, TIMEOUT_NO_SPEECH, MAX_DURATION }

    var heardWords: Boolean = false
        private set
    var lastActivityMs: Long = startedAtMs
        private set
    var peakRms: Double = 0.0
        private set
    var totalNonZeroSamples: Long = 0L
        private set

    private var lastTranscript: String = ""

    fun onChunk(nowMs: Long, rms: Double, transcript: String, nonZeroCount: Int): Action {
        if (rms > peakRms) peakRms = rms
        totalNonZeroSamples += nonZeroCount

        val clean = transcript.trim()
        val textChanged = clean.isNotEmpty() && clean != lastTranscript
        if (textChanged) {
            lastTranscript = clean
            heardWords = true
            lastActivityMs = nowMs
        } else if (heardWords && rms >= speechRmsThreshold) {
            lastActivityMs = nowMs
        }

        val elapsed = nowMs - startedAtMs
        if (elapsed >= maxDurationMs) return Action.MAX_DURATION
        if (heardWords && (nowMs - lastActivityMs) >= silenceAfterSpeechMs) return Action.FINALIZE_SPEECH
        if (!heardWords && elapsed >= initialNoSpeechTimeoutMs) return Action.TIMEOUT_NO_SPEECH
        return Action.CONTINUE
    }

    /** True if the microphone delivered real non-zero audio energy during the session. */
    fun hasReceivedAudio(): Boolean = totalNonZeroSamples > 0L && peakRms >= 25.0
}
