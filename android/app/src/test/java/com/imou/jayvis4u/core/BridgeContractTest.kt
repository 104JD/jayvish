package com.imou.jayvis4u.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The JS shim injected on page load must honour the native bridge contract. */
class BridgeContractTest {
    private val js = File("src/main/assets/bridge.js").readText()
    private val activity = File("src/main/java/com/imou/jayvis4u/MainActivity.kt").readText()
    private val micEngine = File("src/main/java/com/imou/jayvis4u/MicVoiceEngine.kt").readText()

    @Test fun shimCallsNativeMethods() {
        listOf("JayvisNative", "startListening(", "stopListening(", "speak(", "stopSpeaking(", "lookupContact(", "contactsLines(", "openUrl(")
            .forEach { assertTrue("shim missing " + it, js.contains(it)) }
    }
    @Test fun shimOverridesMicInCapturePhaseAndRunsCommand() {
        assertTrue(js.contains("}, true);"))
        assertTrue(js.contains("stopImmediatePropagation"))
        assertTrue(js.contains("__jayvisNativeResult"))
        assertTrue(js.contains("__jayvisNativeStatus"))
        assertTrue(js.contains("requestSubmit"))
        assertTrue(js.contains("\"listening\""))
    }
    @Test fun shimResolvesWhatsAppAndMailWithoutNumber() {
        assertTrue(js.contains("__jayvisResolveLink"))
        assertTrue(js.contains("wa\\.me"))
        assertTrue(js.contains("mailto"))
        assertTrue(js.contains("jayvish.settings"))
    }
    @Test fun nativeSideExposesBridgeMethods() {
        listOf("fun startListening(", "fun stopListening(", "fun speak(", "fun stopSpeaking(", "fun lookupContact(", "fun contactsLines(", "fun openUrl(")
            .forEach { assertTrue("activity missing " + it, activity.contains(it)) }
        assertTrue(activity.contains("addJavascriptInterface(Bridge(), \"JayvisNative\")"))
        assertTrue(activity.contains("onPageFinished"))
    }
    @Test fun directMicUsesAudioSourceMicAndBypassesGoogleSpeech() {
        assertTrue(micEngine.contains("MediaRecorder.AudioSource.MIC"))
        assertFalse(micEngine.contains("VOICE_RECOGNITION"))
        assertFalse(activity.contains("SpeechRecognizer"))
        assertFalse(activity.contains("RecognizerIntent"))
        assertFalse(micEngine.contains("SpeechRecognizer"))
        assertFalse(micEngine.contains("RecognizerIntent"))
    }
    @Test fun noForbiddenName() {
        val bad = "Sal" + "oni"
        assertTrue(!js.contains(bad, true) && !activity.contains(bad, true) && !micEngine.contains(bad, true))
    }
}
