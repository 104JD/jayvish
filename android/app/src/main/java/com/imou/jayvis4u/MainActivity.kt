package com.imou.jayvis4u

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.speech.tts.TextToSpeech
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import com.imou.jayvis4u.core.ContactMatcher
import com.imou.jayvis4u.core.PhoneNumbers
import com.imou.jayvis4u.core.Route
import com.imou.jayvis4u.core.UrlRouter
import com.imou.jayvis4u.reminders.ReminderAlarmManager
import com.imou.jayvis4u.reminders.ReminderStore
import com.imou.jayvis4u.reminders.RemindersActivity
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

class MainActivity : Activity(), TextToSpeech.OnInitListener {

    companion object {
        private const val REQ_MIC = 101
        private const val REQ_CONTACTS = 102
        private const val HOME = UrlRouter.HOME
    }

    private val main = Handler(Looper.getMainLooper())
    private var web: WebView? = null
    private var root: FrameLayout? = null
    private var remindersBtn: Button? = null
    private var bridgeJs: String = ""

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val ttsQueue = mutableListOf<Pair<String, String>>()

    private lateinit var micEngine: MicVoiceEngine
    private var listenLang = "en-IN"
    private var pendingListenAfterPermission = false
    private var askedContactsThisSession = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        bridgeJs = try { assets.open("bridge.js").bufferedReader().use { it.readText() } } catch (e: Exception) { "" }
        tts = TextToSpeech(this, this)

        micEngine = MicVoiceEngine(applicationContext, object : MicVoiceEngine.Listener {
            override fun onStatus(message: String) {
                js("window.__jayvisNativeStatus && window.__jayvisNativeStatus(" + JSONObject.quote(message) + ");")
            }
            override fun onListeningStarted() {
                js("window.__jayvisNativeListening && window.__jayvisNativeListening();")
            }
            override fun onPartial(text: String) {
                js("window.__jayvisNativePartial && window.__jayvisNativePartial(" + JSONObject.quote(text) + ");")
            }
            override fun onResult(text: String) {
                deliverResult(text)
            }
            override fun onError(message: String) {
                jsError(message)
            }
        })
        micEngine.prepareModel()

        val r = FrameLayout(this)
        r.setBackgroundColor(Color.parseColor("#0F172A"))
        root = r
        setContentView(r)
        r.setOnApplyWindowInsetsListener { v, ins ->
            @Suppress("DEPRECATION") v.setPadding(0, ins.systemWindowInsetTop, 0, ins.systemWindowInsetBottom); ins
        }
        showWeb()
    }

    // ------------------------------------------------------------------ WebView
    private fun online(): Boolean {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return true
        return cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showWeb() {
        val r = root ?: return
        r.removeAllViews()
        web?.destroy()
        val w = WebView(this)
        web = w
        with(w.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = if (online()) WebSettings.LOAD_DEFAULT else WebSettings.LOAD_CACHE_ELSE_NETWORK
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = userAgentString + " Jayvis4UApp/1.2"
        }
        w.setBackgroundColor(Color.parseColor("#0F172A"))
        w.addJavascriptInterface(Bridge(), "JayvisNative")
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, req: WebResourceRequest): Boolean = handleUrl(req.url.toString())

            override fun onPageFinished(v: WebView, url: String) {
                if (url.startsWith("https://104jd.github.io/jayvish") && bridgeJs.isNotEmpty()) v.evaluateJavascript(bridgeJs, null)
            }

            override fun onReceivedError(v: WebView, req: WebResourceRequest, e: WebResourceError) {
                if (req.isForMainFrame) showOffline()
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            // window.open / target=_blank -> open in the right Android app instead of a dead popup
            override fun onCreateWindow(v: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                val tmp = WebView(this@MainActivity)
                tmp.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(tv: WebView, req: WebResourceRequest): Boolean {
                        val u = req.url.toString()
                        if (!handleUrl(u) && UrlRouter.route(u) == Route.IN_APP) web?.loadUrl(u)
                        tv.destroy()
                        return true
                    }
                }
                (resultMsg.obj as WebView.WebViewTransport).webView = tmp
                resultMsg.sendToTarget()
                return true
            }

            // Only if something in the page itself asks for the mic.
            override fun onPermissionRequest(request: PermissionRequest) {
                main.post {
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (wantsAudio && has(Manifest.permission.RECORD_AUDIO)) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    else request.deny()
                }
            }
        }
        r.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        attachRemindersButton(r)
        w.loadUrl(HOME)
    }

    private fun showOffline() {
        val r = root ?: return
        web?.destroy(); web = null
        r.removeAllViews()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(dp(28), dp(28), dp(28), dp(28))
        }
        box.addView(TextView(this).apply { text = "📶 Internet nahi hai"; textSize = 26f; setTextColor(Color.WHITE); gravity = Gravity.CENTER })
        box.addView(TextView(this).apply {
            text = "Jayvis 4U kholne ke liye internet chahiye. Internet on karke dobara try karo."
            textSize = 16f; setTextColor(Color.parseColor("#94A3B8")); gravity = Gravity.CENTER; setPadding(0, dp(14), 0, dp(24))
        })
        box.addView(Button(this).apply {
            text = "🔄 Dobara try karo"; setBackgroundColor(Color.parseColor("#38BDF8")); setTextColor(Color.parseColor("#082F49"))
            setOnClickListener { showWeb() }
        })
        r.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    /** Returns true if the URL was handled outside the WebView. */
    private fun handleUrl(url: String): Boolean {
        return when (UrlRouter.route(url)) {
            Route.IN_APP -> false
            Route.BLOCK -> true
            Route.INTENT_URI -> { launchIntentUri(url); true }
            Route.EXTERNAL -> {
                if (needsContactResolution(url)) resolveThenOpen(url) else openExternal(url)
                true
            }
        }
    }

    private fun needsContactResolution(url: String): Boolean {
        val l = url.lowercase()
        return l.startsWith("https://wa.me/?") || l == "https://wa.me/" || l.startsWith("https://wa.me?") ||
            (l.startsWith("whatsapp://send") && !l.contains("phone=")) ||
            l.startsWith("mailto:?") || l == "mailto:"
    }

    private fun resolveThenOpen(url: String) {
        val w = web ?: return openExternal(url)
        w.evaluateJavascript("(window.__jayvisResolveLink ? window.__jayvisResolveLink(" + JSONObject.quote(url) + ") : " + JSONObject.quote(url) + ")") { res ->
            val fixed = try { JSONArray("[" + res + "]").getString(0) } catch (e: Exception) { url }
            openExternal(fixed.ifBlank { url })
        }
    }

    private fun openExternal(url: String) {
        val uri = Uri.parse(url)
        val intent = when {
            url.startsWith("mailto:", true) -> Intent(Intent.ACTION_SENDTO, uri)
            url.startsWith("tel:", true) -> Intent(Intent.ACTION_DIAL, uri)
            url.startsWith("sms:", true) || url.startsWith("smsto:", true) -> Intent(Intent.ACTION_SENDTO, uri)
            else -> Intent(Intent.ACTION_VIEW, uri)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            val m = Regex("^whatsapp://send\\?(.*)$", RegexOption.IGNORE_CASE).find(url)
            if (m != null) {
                val params = m.groupValues[1].split("&")
                val phone = params.firstOrNull { it.startsWith("phone=") }?.removePrefix("phone=") ?: ""
                val text = params.firstOrNull { it.startsWith("text=") } ?: ""
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/" + phone + if (text.isNotEmpty()) "?" + text else "")))
                    return
                } catch (e2: Exception) { }
            }
            toast("Is link ko kholne wala app phone mein nahi mila.")
        } catch (e: Exception) {
            toast("Ye link nahi khul paya.")
        }
    }

    private fun launchIntentUri(url: String) {
        try {
            val i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
            val pkg = i.getPackage()
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            i.addCategory(Intent.CATEGORY_BROWSABLE)
            i.component = null
            i.selector = null
            try {
                startActivity(i)
            } catch (e: ActivityNotFoundException) {
                val fallback = i.getStringExtra("browser_fallback_url")
                if (!fallback.isNullOrBlank()) openExternal(fallback)
                else if (pkg != null) {
                    try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg))) } catch (e2: Exception) { toast("App nahi mila.") }
                } else toast("App nahi mila.")
            }
        } catch (e: Exception) {
            toast("Ye link nahi khul paya.")
        }
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    // ------------------------------------------------------------------ permissions
    private fun has(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(rc: Int, perms: Array<out String>, res: IntArray) {
        super.onRequestPermissionsResult(rc, perms, res)
        val ok = res.isNotEmpty() && res[0] == PackageManager.PERMISSION_GRANTED
        when (rc) {
            REQ_MIC -> {
                if (pendingListenAfterPermission) {
                    pendingListenAfterPermission = false
                    if (ok) startDirectMicListening() else {
                        jsError("Mic ki permission nahi mili. Phone Settings > Apps > Jayvis 4U > Permissions mein Microphone allow karo, ya neeche type karo.")
                    }
                }
            }
            REQ_CONTACTS -> {
                if (ok) js("window.__jayvisContactsChanged && window.__jayvisContactsChanged();")
                else toast("Contacts permission nahi mili. Naam se WhatsApp ke liye Settings mein contact add kar sakti hain.")
            }
        }
    }

    // ------------------------------------------------------------------ direct AudioRecord + Vosk speech recognition
    private fun startDirectMicListening() {
        try { tts?.stop() } catch (_: Exception) {}
        micEngine.startListening()
    }

    private fun requestMic() {
        pendingListenAfterPermission = true
        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
    }

    private fun deliverResult(t: String) {
        js("window.__jayvisNativeResult && window.__jayvisNativeResult(" + JSONObject.quote(t) + ");")
    }

    private fun jsError(msg: String) = js("window.__jayvisNativeError && window.__jayvisNativeError(" + JSONObject.quote(msg) + ");")

    private fun js(code: String) { main.post { web?.evaluateJavascript(code, null) } }

    // ------------------------------------------------------------------ TTS
    override fun onInit(status: Int) {
        ttsReady = status == TextToSpeech.SUCCESS
        if (ttsReady) {
            val q = ttsQueue.toList(); ttsQueue.clear()
            q.forEach { speakNative(it.first, it.second) }
        }
    }

    private fun speakNative(text: String, mode: String) {
        if (text.isBlank()) return
        if (!ttsReady) { ttsQueue.add(text to mode); return }
        val t = tts ?: return
        val tag = UrlRouter.ttsLang(text, mode)
        val locale = if (tag == "hi-IN") Locale("hi", "IN") else Locale("en", "IN")
        val r = try { t.setLanguage(locale) } catch (e: Exception) { TextToSpeech.LANG_NOT_SUPPORTED }
        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
            try { t.setLanguage(Locale("en", "IN")) } catch (e: Exception) {}
        }
        t.setSpeechRate(1.0f)
        t.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jayvis-" + System.currentTimeMillis())
    }

    // ------------------------------------------------------------------ contacts
    private fun lookupContactJson(name: String): String {
        if (!has(Manifest.permission.READ_CONTACTS)) {
            askContacts()
            return "{\"found\":false,\"needsPermission\":true,\"name\":\"\",\"phone\":\"\",\"email\":\"\"}"
        }
        val best = ContactMatcher.best(name, ContactsRepo.readAll(this))
        return ContactMatcher.toJson(best)
    }

    private fun askContacts() {
        if (askedContactsThisSession) return
        askedContactsThisSession = true
        main.post { requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), REQ_CONTACTS) }
    }

    /** Phone-book lines for the page's contacts list: "name, phone, email", plus aliases for each name word. */
    private fun contactsLines(): String {
        if (!has(Manifest.permission.READ_CONTACTS)) { askContacts(); return "__needs_permission__" }
        val all = ContactsRepo.readAll(this)
        fun clean(s: String) = s.replace(",", " ").replace("\n", " ").trim()
        val lines = LinkedHashMap<String, String>()
        for (e in all) {
            val phone = if (PhoneNumbers.isUsable(e.phone)) PhoneNumbers.normalize(e.phone) else ""
            val email = clean(e.email)
            if (phone.isEmpty() && email.isEmpty()) continue
            val full = clean(e.name).lowercase()
            if (full.isEmpty()) continue
            lines.putIfAbsent(full, full + ", " + phone + ", " + email)
        }
        val words = HashSet<String>()
        for (e in all) clean(e.name).lowercase().split(" ").filter { it.length >= 2 }.forEach { words.add(it) }
        for (wd in words) {
            if (lines.containsKey(wd)) continue
            val best = ContactMatcher.best(wd, all) ?: continue
            val phone = if (PhoneNumbers.isUsable(best.phone)) PhoneNumbers.normalize(best.phone) else ""
            val email = clean(best.email)
            if (phone.isEmpty() && email.isEmpty()) continue
            lines[wd] = wd + ", " + phone + ", " + email
        }
        return lines.values.joinToString("\n")
    }

    // ------------------------------------------------------------------ JS bridge
    inner class Bridge {
        @JavascriptInterface
        fun startListening(lang: String?) {
            listenLang = UrlRouter.speechLang(lang)
            main.post {
                if (!has(Manifest.permission.RECORD_AUDIO)) requestMic() else startDirectMicListening()
            }
        }

        @JavascriptInterface
        fun stopListening() {
            main.post {
                micEngine.stopAndFinalize()
            }
        }

        @JavascriptInterface
        fun speak(text: String?, lang: String?) { main.post { speakNative(text ?: "", lang ?: "hinglish") } }

        @JavascriptInterface
        fun stopSpeaking() { main.post { try { tts?.stop() } catch (e: Exception) {} } }

        @JavascriptInterface
        fun lookupContact(name: String?): String = lookupContactJson(name ?: "")

        @JavascriptInterface
        fun contactsLines(): String = contactsLines()

        @JavascriptInterface
        fun hasContactsPermission(): Boolean = has(Manifest.permission.READ_CONTACTS)

        @JavascriptInterface
        fun openUrl(url: String?) {
            val u = url ?: return
            main.post {
                val handled = handleUrl(u)
                if (!handled && UrlRouter.route(u) == Route.IN_APP) web?.loadUrl(u)
            }
        }

        @JavascriptInterface
        fun pageReady() { }

        @JavascriptInterface
        fun isNativeApp(): Boolean = true
    }

    // ------------------------------------------------------------------ lifecycle
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val w = web
        if (w != null && w.canGoBack()) w.goBack() else { @Suppress("DEPRECATION") super.onBackPressed() }
    }

    private fun attachRemindersButton(container: FrameLayout) {
        val d = resources.displayMetrics.density
        val btn = Button(this).apply {
            isAllCaps = false
            textSize = 12f
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            minimumHeight = 0
            setPadding((11 * d).toInt(), (6 * d).toInt(), (11 * d).toInt(), (6 * d).toInt())
            elevation = 8 * d
            setOnClickListener {
                startActivity(Intent(this@MainActivity, RemindersActivity::class.java))
            }
        }
        remindersBtn = btn
        updateRemindersButtonStyle()
        val lp = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.END
        ).apply {
            topMargin = (8 * d).toInt()
            marginEnd = (10 * d).toInt()
        }
        container.addView(btn, lp)
    }

    private fun updateRemindersButtonStyle() {
        val btn = remindersBtn ?: return
        val on = ReminderStore(this).isEnabled()
        val d = resources.displayMetrics.density
        btn.text = if (on) "● Reminders" else "Reminders"
        btn.setTextColor(if (on) Color.parseColor("#38BDF8") else Color.parseColor("#CBD5E1"))
        btn.background = GradientDrawable().apply {
            setColor(Color.parseColor("#CC1E293B"))
            cornerRadius = 18 * d
            setStroke((1 * d).toInt().coerceAtLeast(1), Color.parseColor(if (on) "#38BDF8" else "#475569"))
        }
    }

    override fun onResume() {
        super.onResume()
        updateRemindersButtonStyle()
        if (ReminderStore(this).isEnabled()) {
            Thread { ReminderAlarmManager.syncAndSchedule(applicationContext) }.start()
        }
    }

    override fun onPause() {
        super.onPause()
        micEngine.cancel()
        js("window.__jayvisNativeError && window.__jayvisNativeError('Mic dabao aur bolo');")
    }

    override fun onDestroy() {
        micEngine.release()
        try { tts?.stop(); tts?.shutdown() } catch (e: Exception) {}
        web?.destroy()
        super.onDestroy()
    }
}
