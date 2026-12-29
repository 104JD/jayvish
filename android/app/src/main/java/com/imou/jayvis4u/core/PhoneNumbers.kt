package com.imou.jayvis4u.core

/** Phone-number helpers. Pure Kotlin so they run in JVM unit tests. */
object PhoneNumbers {
    /**
     * Digits only, in international form without '+':
     * 10-digit Indian mobile -> "91" prefix; leading 0 dropped; "0091..." -> "91...".
     */
    fun normalize(raw: String?): String {
        var d = (raw ?: "").filter { it.isDigit() }
        if (d.startsWith("00")) d = d.drop(2)
        if (d.length == 11 && d.startsWith("0")) d = d.drop(1)
        if (d.length == 10) d = "91$d"
        return d
    }

    /** Good enough to open a WhatsApp chat: 10..15 digits after normalization. */
    fun isUsable(raw: String?): Boolean = normalize(raw).length in 10..15
}
