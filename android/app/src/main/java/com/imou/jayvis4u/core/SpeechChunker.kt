package com.imou.jayvis4u.core

object SpeechChunker {
    const val DEFAULT_MAX_CHUNK_CHARS = 200
    const val MIN_WATCHDOG_MS = 60_000L
    const val MAX_WATCHDOG_MS = 180_000L

    private val WHITESPACE_RE = Regex("\\s+")
    private val SENTENCE_SPLIT_RE = Regex("(?<=[.!?])\\s+")
    private val CLAUSE_SPLIT_RE = Regex("(?<=[,;:\\u2014\\u2013])\\s+")

    /**
     * Splits long reminder text into natural sentence/clause chunks so Android TTS
     * synthesizes quickly and reliably without stalling or truncating long briefings.
     */
    fun splitForTts(text: String, maxChunkChars: Int = DEFAULT_MAX_CHUNK_CHARS): List<String> {
        val cleaned = text.trim().replace(WHITESPACE_RE, " ")
        if (cleaned.isEmpty()) return emptyList()
        val limit = maxChunkChars.coerceAtLeast(40)
        if (cleaned.length <= limit) return listOf(cleaned)

        val rawSentences = cleaned.split(SENTENCE_SPLIT_RE).map { it.trim() }.filter { it.isNotEmpty() }
        val expanded = mutableListOf<String>()
        for (sentence in rawSentences) {
            if (sentence.length <= limit) {
                expanded.add(sentence)
            } else {
                expanded.addAll(splitLongSentence(sentence, limit))
            }
        }

        val merged = mutableListOf<String>()
        val current = StringBuilder()
        for (part in expanded) {
            if (current.isEmpty()) {
                current.append(part)
            } else if (current.length + 1 + part.length <= limit) {
                current.append(' ').append(part)
            } else {
                merged.add(current.toString())
                current.setLength(0)
                current.append(part)
            }
        }
        if (current.isNotEmpty()) {
            merged.add(current.toString())
        }
        return merged
    }

    private fun splitLongSentence(sentence: String, limit: Int): List<String> {
        val clauses = sentence.split(CLAUSE_SPLIT_RE).map { it.trim() }.filter { it.isNotEmpty() }
        val out = mutableListOf<String>()
        for (clause in clauses) {
            if (clause.length <= limit) {
                out.add(clause)
            } else {
                out.addAll(splitByWords(clause, limit))
            }
        }
        return out
    }

    private fun splitByWords(text: String, limit: Int): List<String> {
        val words = text.split(' ').filter { it.isNotEmpty() }
        val out = mutableListOf<String>()
        val cur = StringBuilder()
        for (w in words) {
            if (w.length > limit) {
                if (cur.isNotEmpty()) {
                    out.add(cur.toString())
                    cur.setLength(0)
                }
                var i = 0
                while (i < w.length) {
                    out.add(w.substring(i, minOf(i + limit, w.length)))
                    i += limit
                }
            } else if (cur.isEmpty()) {
                cur.append(w)
            } else if (cur.length + 1 + w.length <= limit) {
                cur.append(' ').append(w)
            } else {
                out.add(cur.toString())
                cur.setLength(0)
                cur.append(w)
            }
        }
        if (cur.isNotEmpty()) out.add(cur.toString())
        return out
    }

    /**
     * Computes a safe watchdog timeout for speaking all chunks at ~0.92x speech rate,
     * ensuring long morning briefings never get cut off mid-sentence.
     */
    fun estimateTimeoutMs(
        chunks: List<String>,
        minMs: Long = MIN_WATCHDOG_MS,
        maxMs: Long = MAX_WATCHDOG_MS
    ): Long {
        val chars = chunks.sumOf { it.length }
        val estimated = chars * 130L + 35_000L
        return estimated.coerceIn(minMs, maxMs)
    }

    /**
     * Early-morning wake-up window (04:30 to 07:15 IST): uses USAGE_ALARM so spoken
     * guidance is audible even when media/ringer volume is muted or DND is active overnight.
     */
    fun isWakeupAlarmWindow(time24: String): Boolean {
        val norm = ReminderFeedParser.normalizeTime(time24) ?: return false
        val hour = norm.substring(0, 2).toInt()
        val minute = norm.substring(3, 5).toInt()
        val totalMinutes = hour * 60 + minute
        return totalMinutes in (4 * 60 + 30)..(7 * 60 + 15)
    }
}
