package com.imou.jayvis4u.core

import java.net.URI

enum class Route {
    /** Keep inside the WebView (Jayvis 4U pages, about:, data:, blob:). */
    IN_APP,
    /** Hand to Android (WhatsApp, Gmail, dialer, LinkedIn, Groww, browser...). */
    EXTERNAL,
    /** intent:// URL -> Intent.parseUri. */
    INTENT_URI,
    /** javascript:, file:, content: -> block. */
    BLOCK
}

object UrlRouter {
    const val HOME = "https://104jd.github.io/jayvish/"
    private const val APP_HOST = "104jd.github.io"

    fun route(url: String?): Route {
        val u = (url ?: "").trim()
        if (u.isEmpty()) return Route.BLOCK
        val lower = u.lowercase()
        val scheme = lower.substringBefore(':', "")
        return when (scheme) {
            "http", "https" -> {
                val host = try { URI(u).host?.lowercase() } catch (e: Exception) { null }
                if (host == APP_HOST && lower.startsWith("https://$APP_HOST/jayvish")) Route.IN_APP else Route.EXTERNAL
            }
            "intent" -> Route.INTENT_URI
            "about", "data", "blob" -> Route.IN_APP
            "javascript", "file", "content", "" -> Route.BLOCK
            else -> Route.EXTERNAL   // whatsapp:, mailto:, tel:, sms:, smsto:, market:, linkedin:, groww: ...
        }
    }

    /** Map a speech-mode from the page ("hinglish" | "en-IN" | "hi-IN") to a recognizer language tag. */
    fun speechLang(mode: String?): String = when ((mode ?: "").trim().lowercase()) {
        "hi-in", "hi", "hindi" -> "hi-IN"
        else -> "en-IN"   // hinglish + English: en-IN writes Hindi words in Roman script, which the parser reads
    }

    /** TTS locale language tag. Devanagari text is spoken with the Hindi voice. */
    fun ttsLang(text: String?, mode: String?): String =
        if ((text ?: "").any { it.code in 0x0900..0x097F }) "hi-IN" else speechLang(mode)
}
