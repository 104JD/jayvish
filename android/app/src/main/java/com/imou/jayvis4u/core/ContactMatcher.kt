package com.imou.jayvis4u.core

/** One phone-book entry (phone or email may be empty). */
data class ContactEntry(val name: String, val phone: String = "", val email: String = "")

/** Case-insensitive contact matching: exact name > name starts with > whole word > substring. */
object ContactMatcher {
    fun norm(s: String?): String =
        (s ?: "").lowercase().replace(Regex("[^\\p{L}\\p{N}@.+ ]"), " ").replace(Regex("\\s+"), " ").trim()

    /** Higher is better; 0 = no match. */
    fun score(query: String?, candidate: String?): Int {
        val q = norm(query); val c = norm(candidate)
        if (q.isEmpty() || c.isEmpty()) return 0
        if (c == q) return 100
        if (c.startsWith("$q ")) return 80
        val words = c.split(" ")
        if (words.contains(q)) return 70
        if (c.startsWith(q)) return 50
        if (words.any { it.startsWith(q) } && q.length >= 3) return 40
        if (c.contains(q) && q.length >= 3) return 20
        return 0
    }

    /**
     * Best entry for [query]. Entries for the same person (same normalized name) are merged so the
     * phone and the email can come from different rows. Ties: prefer one that has a phone, then shorter name.
     */
    fun best(query: String?, entries: List<ContactEntry>): ContactEntry? {
        val merged = LinkedHashMap<String, ContactEntry>()
        for (e in entries) {
            val k = norm(e.name)
            if (k.isEmpty()) continue
            val old = merged[k]
            merged[k] = if (old == null) e.copy(name = e.name.trim())
            else old.copy(phone = old.phone.ifBlank { e.phone }, email = old.email.ifBlank { e.email })
        }
        return merged.values
            .map { it to score(query, it.name) }
            .filter { it.second > 0 }
            .sortedWith(compareByDescending<Pair<ContactEntry, Int>> { it.second }
                .thenByDescending { it.first.phone.isNotBlank() })
            .firstOrNull()?.first
    }

    /** JSON {name, phone, email, found} with the phone normalized for wa.me. */
    fun toJson(e: ContactEntry?): String {
        if (e == null) return "{\"found\":false,\"name\":\"\",\"phone\":\"\",\"email\":\"\"}"
        val phone = if (PhoneNumbers.isUsable(e.phone)) PhoneNumbers.normalize(e.phone) else ""
        return "{\"found\":true,\"name\":\"${esc(e.name)}\",\"phone\":\"${esc(phone)}\",\"email\":\"${esc(e.email.trim())}\"}"
    }

    fun esc(s: String): String = buildString {
        for (ch in s) when (ch) {
            '\\' -> append("\\\\"); '"' -> append("\\\"")
            '\n' -> append("\\n"); '\r' -> append("\\r"); '\t' -> append("\\t")
            else -> if (ch < ' ') append("\\u%04x".format(ch.code)) else append(ch)
        }
    }
}
