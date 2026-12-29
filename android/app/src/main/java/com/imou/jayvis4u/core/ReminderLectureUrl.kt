package com.imou.jayvis4u.core

import java.net.URI

/**
 * Optional lecture link for spoken reminders (v1.2.2+).
 *
 * Calendar event description:
 *   [jayvis-day]
 *   07:10 | Time to leave. Your lecture is ready. https://www.youtube.com/watch?v=VIDEO_ID
 *
 * Put the full http:// or https:// URL on the same line, at the end of the reminder text.
 * Reminder JSON objects can instead use an optional "url" property:
 *   {"id":"lecture-1","time":"07:10","text":"Time to leave. Your lecture is ready.","url":"https://www.youtube.com/watch?v=VIDEO_ID"}
 *
 * A valid explicit "url" takes priority; otherwise the first valid URL in the text is used.
 * Reminders without a URL keep their existing behavior.
 */
object ReminderLectureUrl {
    private val URL_RE = Regex(
        """(?<![A-Za-z0-9_+./-])https?://[^\s<>"'`]+""",
        RegexOption.IGNORE_CASE
    )
    private val ANCHOR_RE = Regex(
        """<a\s+[^>]*?href\s*=\s*["'](https?://[^"']+)["'][^>]*>(.*?)</a\s*>""",
        setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
    )
    private val MARKDOWN_RE = Regex("""\[([^\]]+)\]\((https?://[^\s)]+)\)""", RegexOption.IGNORE_CASE)

    fun validate(raw: String?): String? {
        val value = raw?.trim()?.replace("&amp;", "&") ?: return null
        if (value.isEmpty() || value.any { it.isWhitespace() }) return null
        return try {
            val uri = URI(value)
            val scheme = uri.scheme?.lowercase()
            if ((scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()) value else null
        } catch (_: Exception) {
            null
        }
    }

    fun extract(text: String?, explicitUrl: String? = null): String? {
        validate(explicitUrl)?.let { return it }
        if (text.isNullOrEmpty()) return null
        for (anchor in ANCHOR_RE.findAll(text)) {
            validate(anchor.groupValues[1])?.let { return it }
        }
        for (match in URL_RE.findAll(text)) {
            validate(trimEnd(match.value))?.let { return it }
        }
        return null
    }

    /** Removes lecture links from speech and notification text, preserving link-free text exactly. */
    fun spokenText(text: String): String {
        if (extract(text) == null) return text
        var result = ANCHOR_RE.replace(text) { match ->
            val url = validate(match.groupValues[1])
            if (url == null) match.value
            else {
                val label = match.groupValues[2].trim()
                if (label.isEmpty() || extract(label) != null) "" else label
            }
        }
        result = MARKDOWN_RE.replace(result) { match ->
            if (validate(match.groupValues[2]) != null) match.groupValues[1] else match.value
        }
        result = URL_RE.replace(result) { match ->
            val url = trimEnd(match.value)
            if (validate(url) != null) match.value.substring(url.length) else match.value
        }
        result = result
            .replace("<>", "")
            .replace("()", "")
            .replace(Regex("""\s+"""), " ")
            .trim()
            .replace(Regex("""\s+([.,!?;:])"""), "$1")
            .replace(Regex("""\s*\|$"""), "")
            .trim()
        return result.ifEmpty { "Your lecture is ready. Tap Play lecture to open it." }
    }

    private fun trimEnd(value: String): String {
        var url = value
        while (url.isNotEmpty()) {
            val last = url.last()
            val remove = when (last) {
                '.', ',', ';', ':', '!', '?', '।', ']', '}', '*' -> {
                    last != ']' || url.count { it == ']' } > url.count { it == '[' }
                }
                ')' -> url.count { it == ')' } > url.count { it == '(' }
                else -> false
            }
            if (!remove) break
            url = url.dropLast(1)
        }
        return url
    }
}
