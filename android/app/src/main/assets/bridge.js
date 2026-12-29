/* Jayvis 4U Android bridge shim. Injected by MainActivity.onPageFinished.
 * Connects the web page to native Android speech recognition, TTS, contacts and app launching.
 * Does not change the web source; safe to re-inject on every page load. */
(function () {
  "use strict";
  var N = window.JayvisNative;
  if (!N) return;
  if (window.__jayvisAndroidShim) { try { window.__jayvisAndroidShim.refresh(); } catch (e) {} return; }

  var $ = function (id) { return document.getElementById(id); };
  function mode() { try { return localStorage.getItem("jayvish.lang") || "hinglish"; } catch (e) { return "hinglish"; } }
  function setStatus(t) { var s = $("status"); if (s && t) s.textContent = t; }
  var listening = false;

  // ---------- microphone: native Android speech recognition ----------
  function micEl(t) { var m = $("mic"); return m && (t === m || (m.contains && m.contains(t))) ? m : null; }
  function setListening(on) {
    listening = on;
    var m = $("mic"); if (!m) return;
    m.classList.remove("starting", "armed", "hf");
    m.classList.toggle("listening", on);
  }
  function enableMic() {
    var m = $("mic");
    if (m && m.disabled) { m.disabled = false; setStatus("Mic dabao aur bolo"); }
  }
  document.addEventListener("click", function (e) {
    var m = micEl(e.target);
    if (!m) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.stopPropagation();
    try { N.stopSpeaking(); } catch (x) {}
    if (listening) { try { N.stopListening(); } catch (x) {} setListening(false); return; }
    var h = $("heard"); if (h) h.textContent = "";
    setListening(true);
    setStatus("Sun raha hoon… boliye");
    try { N.startListening(mode()); } catch (x) { setListening(false); setStatus("Mic shuru nahi hua. Dobara mic dabao, ya neeche type karo."); }
  }, true);

  window.__jayvisNativeStatus = function (msg) { setStatus(msg); };
  window.__jayvisNativeListening = function () { setListening(true); setStatus("Sun raha hoon… boliye"); };
  window.__jayvisNativePartial = function (t) { var h = $("heard"); if (h && t) h.textContent = "… " + t; };
  window.__jayvisNativeResult = function (text) {
    setListening(false);
    text = String(text || "").trim();
    if (!text) { setStatus("Kuch sunai nahi diya. Mic dabao aur phir bolo."); return; }
    var h = $("heard"); if (h) h.textContent = "“" + text + "”";
    var cmd = $("cmd"), form = $("form");
    if (cmd) cmd.value = text;
    if (form) {
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  };
  window.__jayvisNativeError = function (msg) {
    setListening(false);
    setStatus(msg || "Kuch sunai nahi diya. Mic dabao aur phir bolo.");
  };

  // ---------- voice output: native Android TextToSpeech ----------
  var synth = window.speechSynthesis;
  if (synth) {
    try {
      synth.speak = function (u) {
        var text = u && u.text ? String(u.text) : "";
        if (!text) return;
        try { synth.__nativeCancel && synth.__nativeCancel(); } catch (x) {}
        N.speak(text, (u && u.lang) || mode());
        try { if (u) { setTimeout(function () { if (typeof u.onend === "function") u.onend({}); }, 300); } } catch (x) {}
      };
      synth.__nativeCancel = synth.cancel ? synth.cancel.bind(synth) : null;
      synth.cancel = function () { try { N.stopSpeaking(); } catch (x) {} };
    } catch (e) {}
  } else {
    // No WebView speechSynthesis: speak the answer shown in #result when it changes.
    var last = "";
    var obs = function () {
      var r = $("result"), sb = $("speak");
      if (!r) return;
      var t = (r.textContent || "").replace(/^\s*/, "");
      var route = r.querySelector(".route"); if (route) t = t.slice((route.textContent || "").length);
      t = t.trim();
      if (!t || t === last) return;
      last = t;
      if (!sb || sb.checked) N.speak(t, mode());
    };
    try { new MutationObserver(obs).observe(document.body, { childList: true, subtree: true, characterData: true }); } catch (e) {}
  }

  // ---------- contacts: fall back to the Android phone book ----------
  // The page builds its contacts map from the text in Settings (jayvish.settings -> contacts,
  // "Name, phone, email" per line) and looks names up by exact lowercase key.
  // We append phone-book entries (full name + each name word as an alias) after the saved lines,
  // so names saved in Settings still win, and any other name is found in her phone contacts.
  var pbCache = null, pbAt = 0;
  function phonebookLines() {
    var now = Date.now();
    if (pbCache !== null && now - pbAt < 60000) return pbCache;
    var t = "";
    try { t = N.contactsLines() || ""; } catch (e) { t = ""; }
    if (t === "__needs_permission__") return "";      // permission dialog shown; don't cache
    pbCache = t; pbAt = now;
    return t;
  }
  window.__jayvisContactsChanged = function () { pbCache = null; };

  var origGet = Storage.prototype.getItem;
  Storage.prototype.getItem = function (k) {
    var v = origGet.call(this, k);
    if (k !== "jayvish.settings") return v;
    try {
      if (this !== window.localStorage) return v;
    } catch (e) { return v; }
    try {
      var st = JSON.parse(v || "{}") || {};
      var extra = phonebookLines();
      if (!extra) return v;
      var saved = {};
      String(st.contacts || "").split(/\n/).forEach(function (line) {
        var n = line.split(",")[0].trim().toLowerCase();
        if (n) saved[n] = 1;
      });
      var add = extra.split(/\n/).filter(function (line) {
        var n = line.split(",")[0].trim().toLowerCase();
        return n && !saved[n];
      });
      if (!add.length) return v;
      st.contacts = (st.contacts ? String(st.contacts).replace(/\s+$/, "") + "\n" : "") + add.join("\n");
      return JSON.stringify(st);
    } catch (e) { return v; }
  };

  var cache = {};
  function lookup(name) {
    name = String(name || "").trim().toLowerCase();
    if (!name) return null;
    if (cache[name] !== undefined) return cache[name];
    var r = null;
    try { r = JSON.parse(N.lookupContact(name) || "null"); } catch (e) { r = null; }
    if (r && r.needsPermission) return null;
    cache[name] = (r && r.found && (r.phone || r.email)) ? r : null;
    return cache[name];
  }

  // ---------- open links in native apps, resolving missing contacts ----------
  function resolveLink(url) {
    url = String(url || "");
    var m;
    // WhatsApp without a number: https://wa.me/?text=...  or whatsapp://send?text=...
    if ((m = url.match(/^https:\/\/wa\.me\/\?(.*)$/i)) || (m = url.match(/^whatsapp:\/\/send\?(?!.*phone=)(.*)$/i))) {
      var name = pendingName();
      var c = name && lookup(name);
      if (c && c.phone) {
        var q = m[1] || "";
        return "https://wa.me/" + c.phone + (q ? "?" + q : "");
      }
    }
    // mailto without recipient: mailto:?subject=...
    if ((m = url.match(/^mailto:\?(.*)$/i)) || /^mailto:$/i.test(url)) {
      var n2 = pendingName();
      var c2 = n2 && lookup(n2);
      if (c2 && c2.email) return "mailto:" + c2.email + (m && m[1] ? "?" + m[1] : "");
    }
    return url;
  }
  function pendingName() {
    // The confirmation draft shows "To: <name>"; otherwise use the last command text.
    var h = $("heard"); var cmd = $("cmd");
    var d = $("draft");
    var src = ((h && h.textContent) || "") + " " + ((cmd && cmd.value) || "");
    src = src.toLowerCase();
    var x = src.match(/(?:^|\s)([a-z][a-z.]*)\s+(?:ko|ke\s+liye)\b/) || src.match(/\b(?:to|for)\s+([a-z][a-z.]*)/);
    if (x) return x[1];
    // fall back to the draft's "To:" line only if the command text has no name
    var t = d ? (d.textContent || "") : "";
    var mm = t.match(/To:\s*([^\n]+)/i);
    return mm ? mm[1].trim() : null;
  }
  function isExternal(url) {
    if (!url || url === "#" || /^javascript:/i.test(url)) return false;
    if (/^https:\/\/104jd\.github\.io\/jayvish/i.test(url)) return false;
    if (/^(about|data|blob):/i.test(url)) return false;
    return /^[a-z][a-z0-9+.-]*:/i.test(url);
  }
  function openNative(url) {
    url = resolveLink(url);
    try { N.openUrl(url); } catch (e) {}
  }
  var origOpen = window.open;
  window.open = function (url, target, features) {
    if (url && isExternal(String(url))) { openNative(String(url)); return null; }
    return origOpen ? origOpen.call(window, url, target, features) : null;
  };
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    var abs = a.href || href;
    if (a.id === "openLink" || isExternal(abs)) {
      if (!isExternal(abs) && !isExternal(resolveLink(abs))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      openNative(abs);
      var fixed = resolveLink(abs);
      if (fixed !== abs) a.href = fixed;
    }
  }, true);

  // location.href = "whatsapp:..." / "mailto:..." / "intent:..." is caught natively by shouldOverrideUrlLoading,
  // but a missing number cannot be fixed there, so pre-resolve by wrapping the anchor the page sets.
  var link = $("openLink");
  if (link) {
    try {
      var desc = Object.getOwnPropertyDescriptor(HTMLAnchorElement.prototype, "href");
      // not redefined globally; resolve on click above and also rewrite when shown
      new MutationObserver(function () {
        var cur = link.getAttribute("href") || "";
        var fixed = resolveLink(cur);
        if (fixed !== cur) link.setAttribute("href", fixed);
      }).observe(link, { attributes: true, attributeFilter: ["href", "class"] });
    } catch (e) {}
  }

  // If the page navigates itself (location.href = whatsapp://send?text=...), the native side asks the page
  // for the resolved URL first via this hook.
  window.__jayvisResolveLink = resolveLink;

  window.__jayvisAndroidShim = { refresh: function () { enableMic(); cache = {}; } };
  enableMic();
  setTimeout(enableMic, 500);
  try { N.pageReady(); } catch (e) {}
})();
