package com.imou.jayvis4u.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneNumbersTest {
    @Test fun tenDigitIndianGetsCountryCode() { assertEquals("919876543210", PhoneNumbers.normalize("98765 43210")) }
    @Test fun plusNinetyOneKept() { assertEquals("919876543210", PhoneNumbers.normalize("+91 98765-43210")) }
    @Test fun leadingZeroDropped() { assertEquals("919876543210", PhoneNumbers.normalize("098765 43210")) }
    @Test fun doubleZeroPrefixDropped() { assertEquals("919876543210", PhoneNumbers.normalize("0091 9876543210")) }
    @Test fun nullAndJunk() { assertEquals("", PhoneNumbers.normalize(null)); assertFalse(PhoneNumbers.isUsable("abc")) }
    @Test fun usableLengths() { assertTrue(PhoneNumbers.isUsable("9876543210")); assertFalse(PhoneNumbers.isUsable("12345")) }
}

class ContactMatcherTest {
    private val book = listOf(
        ContactEntry("Anjali Sharma", "98765 43210", ""),
        ContactEntry("Anjali Sharma", "", "anjali.sharma@example.com"),
        ContactEntry("Anjali Verma", "9123456780", ""),
        ContactEntry("Ravi Kumar", "+91 90000 11111", "ravi@example.com"),
        ContactEntry("Mummy", "098111 22233", "")
    )

    @Test fun exactNameWins() { assertEquals("Anjali Verma", ContactMatcher.best("anjali verma", book)?.name) }
    @Test fun firstNameMatchesFullName() { assertEquals("Anjali Sharma", ContactMatcher.best("Anjali", book)?.name) }
    @Test fun mergesPhoneAndEmailOfSamePerson() {
        val b = ContactMatcher.best("anjali sharma", book)!!
        assertEquals("98765 43210", b.phone); assertEquals("anjali.sharma@example.com", b.email)
    }
    @Test fun caseInsensitiveAndPunctuation() { assertEquals("Ravi Kumar", ContactMatcher.best("RAVI,", book)?.name) }
    @Test fun substringNeedsThreeLetters() { assertEquals(0, ContactMatcher.score("vi", "Ravi Kumar")) }
    @Test fun noMatchReturnsNull() { assertNull(ContactMatcher.best("Priya", book)); assertNull(ContactMatcher.best("", book)) }
    @Test fun jsonNormalizesPhone() {
        val j = ContactMatcher.toJson(ContactMatcher.best("mummy", book))
        assertTrue(j.contains("\"phone\":\"919811122233\"")); assertTrue(j.contains("\"found\":true"))
    }
    @Test fun jsonForMissing() { assertTrue(ContactMatcher.toJson(null).contains("\"found\":false")) }
    @Test fun jsonEscapesQuotes() { assertEquals("a\\\"b", ContactMatcher.esc("a\"b")) }
}

class UrlRouterTest {
    @Test fun jayvisPagesStayInApp() {
        assertEquals(Route.IN_APP, UrlRouter.route("https://104jd.github.io/jayvish/"))
        assertEquals(Route.IN_APP, UrlRouter.route("https://104jd.github.io/jayvish/?v=5"))
    }
    @Test fun whatsappLinksGoToAndroid() {
        assertEquals(Route.EXTERNAL, UrlRouter.route("https://wa.me/919876543210?text=hi"))
        assertEquals(Route.EXTERNAL, UrlRouter.route("whatsapp://send?phone=919876543210&text=hi"))
    }
    @Test fun mailPhoneSmsGoToAndroid() {
        assertEquals(Route.EXTERNAL, UrlRouter.route("mailto:someone@example.com?subject=Hi"))
        assertEquals(Route.EXTERNAL, UrlRouter.route("tel:9876543210"))
        assertEquals(Route.EXTERNAL, UrlRouter.route("smsto:9876543210"))
    }
    @Test fun linkedInGrowwGoogleOpenOutside() {
        assertEquals(Route.EXTERNAL, UrlRouter.route("https://www.linkedin.com/feed/?shareActive=true&text=x"))
        assertEquals(Route.EXTERNAL, UrlRouter.route("https://groww.in/"))
        assertEquals(Route.EXTERNAL, UrlRouter.route("https://www.google.com/search?q=x"))
    }
    @Test fun intentUri() {
        assertEquals(Route.INTENT_URI, UrlRouter.route("intent://groww.in/#Intent;scheme=https;package=com.nextbillion.groww;end"))
    }
    @Test fun dangerousSchemesBlocked() {
        assertEquals(Route.BLOCK, UrlRouter.route("javascript:alert(1)"))
        assertEquals(Route.BLOCK, UrlRouter.route("file:///sdcard/x"))
        assertEquals(Route.BLOCK, UrlRouter.route(""))
    }
    @Test fun otherGithubPagesAreExternal() {
        assertEquals(Route.EXTERNAL, UrlRouter.route("https://104jd.github.io/other/"))
        assertEquals(Route.EXTERNAL, UrlRouter.route("http://104jd.github.io/jayvish/"))
    }
    @Test fun speechLanguages() {
        assertEquals("en-IN", UrlRouter.speechLang("hinglish"))
        assertEquals("en-IN", UrlRouter.speechLang("en-IN"))
        assertEquals("hi-IN", UrlRouter.speechLang("hi-IN"))
        assertEquals("en-IN", UrlRouter.speechLang(null))
    }
    @Test fun ttsPicksHindiForDevanagari() {
        assertEquals("hi-IN", UrlRouter.ttsLang("नमस्ते, आज क्लास है", "hinglish"))
        assertEquals("en-IN", UrlRouter.ttsLang("Aaj class hai", "hinglish"))
    }
}
