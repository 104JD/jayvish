/* Jayvis 4U app screen: Talk / Connect / More.
 * Talk: tap the mic -> audio goes to her hub's Hinglish speech-to-text (falls back to the
 * browser recogniser) -> engine -> answer, choices, or a full draft to confirm.
 * Connect: one tap per service; the hub does sign-in and keeps the connection alive. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var mic = $("mic"), statusEl = $("status"), heard = $("heard"), understood = $("understood"), cmd = $("cmd"),
      result = $("result"), historyEl = $("history"), speakBox = $("speak"), levelEl = $("level");

  // ---------------- language + UI text ----------------
  var MODES = { "hinglish": { rec: "en-IN", html: "en-IN" }, "en-IN": { rec: "en-IN", html: "en-IN" }, "hi-IN": { rec: "hi-IN", html: "hi" } };
  var lang = MODES[localStorage.getItem("jayvish.lang")] ? localStorage.getItem("jayvish.lang") : "hinglish";
  var UI = {
    "hinglish": { idle: "Mic dabao aur bolo", starting: "Mic chalu ho raha hai…", listening: "Sun rahi hoon… boliye", thinking: "Samajh rahi hoon…",
      working: "Ho raha hai…", done: "Ho gaya. Phir bolne ke liye mic dabao.", doneHf: "Ho gaya. Phir se \"Jayvish\" boliye.",
      nospeech: "Kuch sunai nahi diya. Mic dabao aur phir bolo.", startfail: "Mic shuru nahi hua. Dobara dabao, ya neeche type karo.",
      hfWaiting: "Sun rahi hoon — \"Jayvish\" boliye", hfAwake: "Haan ji? Boliye…", hfTap: "Hands-free shuru karne ke liye mic dabao",
      unsupported: "Is browser mein mic nahi chalta. Neeche type karo.", insecure: "Mic sirf HTTPS par chalta hai.",
      permission: "Mic ki permission nahi mili. Browser settings mein mic allow karo." },
    "en-IN": { idle: "Tap the mic and speak", starting: "Starting mic…", listening: "Listening… speak now", thinking: "Understanding…",
      working: "Working…", done: "Done. Tap the mic to speak again.", doneHf: "Done. Say \"Jayvish\" again.",
      nospeech: "I didn't hear anything. Tap the mic and try again.", startfail: "The mic didn't start. Tap again, or type below.",
      hfWaiting: "Listening for \"Jayvish\"", hfAwake: "Yes? Say your command…", hfTap: "Tap the mic once to start hands-free",
      unsupported: "No mic in this browser. Type below.", insecure: "The mic only works on HTTPS.",
      permission: "Mic permission denied. Allow the mic in browser settings." }
  };
  UI["hi-IN"] = { idle: "माइक दबाइए और बोलिए", starting: "माइक चालू हो रहा है…", listening: "सुन रही हूँ… बोलिए", thinking: "समझ रही हूँ…",
    working: "हो रहा है…", done: "हो गया। फिर बोलने के लिए माइक दबाइए।", doneHf: "हो गया। फिर से \"जयविश\" बोलिए।",
    nospeech: "कुछ सुनाई नहीं दिया। माइक दबाइए और फिर बोलिए।", startfail: "माइक शुरू नहीं हुआ। फिर दबाइए, या नीचे टाइप कीजिए।",
    hfWaiting: "सुन रही हूँ — \"जयविश\" बोलिए", hfAwake: "हाँ जी? बोलिए…", hfTap: "Hands-free शुरू करने के लिए माइक दबाइए",
    unsupported: "इस ब्राउज़र में माइक नहीं चलता। नीचे टाइप कीजिए।", insecure: "माइक सिर्फ़ HTTPS पर चलता है।",
    permission: "माइक की permission नहीं मिली।" };
  function t(k) { return UI[lang][k] || UI.hinglish[k] || ""; }
  var lastStatus = "idle";
  function setStatus(k) { lastStatus = k; statusEl.textContent = t(k); }
  function setLang(l) {
    lang = MODES[l] ? l : "hinglish"; localStorage.setItem("jayvish.lang", lang);
    document.documentElement.lang = MODES[lang].html;
    document.querySelectorAll(".lang button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.lang === lang)); });
    if (rec) rec.lang = MODES[lang].rec;
    if (["idle", "done", "doneHf", "nospeech"].indexOf(lastStatus) >= 0) setStatus(lastStatus);
  }
  document.querySelectorAll(".lang button").forEach(function (b) { b.addEventListener("click", function () { setLang(b.dataset.lang); }); });

  function toast(msg, ms) { var el = $("toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toast._t); toast._t = setTimeout(function () { el.classList.remove("show"); }, ms || 3500); }

  // ---------------- views ----------------
  function showView(name) {
    document.querySelectorAll(".view").forEach(function (v) { v.classList.toggle("active", v.id === "v-" + name); });
    document.querySelectorAll("nav button").forEach(function (b) { if (b.dataset.view === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    if (name === "connect") refreshStatus();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll("nav button").forEach(function (b) { b.addEventListener("click", function () { showView(b.dataset.view); }); });

  // ---------------- settings ----------------
  function settings() { try { return JSON.parse(localStorage.getItem("jayvish.settings") || "{}"); } catch (e) { return {}; } }
  function saveSettings(st) { localStorage.setItem("jayvish.settings", JSON.stringify(st)); }
  var store = {
    get: function (k) {
      if (k === "voiceGender") return settings().voice;
      try { return JSON.parse(localStorage.getItem("jayvish." + k)); } catch (e) { return localStorage.getItem("jayvish." + k); }
    },
    set: function (k, v) {
      if (k === "voiceGender") { var st = settings(); st.voice = v; saveSettings(st); $("sVoice").value = v; return; }
      localStorage.setItem("jayvish." + k, JSON.stringify(v));
    }
  };
  var platform = /android/i.test(navigator.userAgent) ? "android" : /iphone|ipad|macintosh/i.test(navigator.userAgent) && "ontouchend" in document ? "ios" : "other";

  // ---------------- hub link ----------------
  function hubCfg() { try { return JSON.parse(localStorage.getItem("jayvish.hub") || "null"); } catch (e) { return null; } }
  var hub = null, services = null, speechOnHub = false;
  function makeHubClient() {
    var c = hubCfg();
    hub = c && c.url && c.token ? JayvishActions.makeHub(c.url, c.token) : null;
  }
  // Arriving back from the hub (#hub=...&token=...) or from a Google/LinkedIn sign-in (#connected=gmail)
  (function readHash() {
    if (!location.hash || location.hash.length < 3) return;
    var h = new URLSearchParams(location.hash.slice(1));
    if (h.get("hub") && h.get("token")) {
      localStorage.setItem("jayvish.hub", JSON.stringify({ url: h.get("hub"), token: h.get("token") }));
      setTimeout(function () { toast("Hub link ho gaya ✓ Ab services connect kijiye."); showView("connect"); }, 300);
    }
    if (h.get("connected")) setTimeout(function () { toast(label(h.get("connected")) + " connect ho gaya ✓"); showView("connect"); }, 300);
    if (h.get("connect_error")) setTimeout(function () { toast("Connect nahi hua: " + h.get("connect_error"), 6000); showView("connect"); }, 300);
    history.replaceState(null, "", location.pathname + location.search);   // never leave the token in the address bar
  })();
  makeHubClient();

  function refreshStatus() {
    renderConnect();
    if (!hub) { $("hubDot").className = ""; return Promise.resolve(); }
    return hub.status().then(function (d) {
      services = d.services; speechOnHub = !!d.speech;
      $("hubDot").className = "on";
      renderConnect();
    }).catch(function (e) {
      $("hubDot").className = "warn";
      if (e.code === "RELINK") { localStorage.removeItem("jayvish.hub"); makeHubClient(); makeEngine(); toast("Hub ka link expire ho gaya. Connect mein dobara link kijiye.", 6000); }
      renderConnect(e.message);
    });
  }

  // ---------------- Connect screen ----------------
  var TILES = [
    { id: "whatsapp", ic: "💬", name: "WhatsApp", what: "Saare chats aur contacts" },
    { id: "gmail", ic: "✉️", name: "Gmail", what: "Mails + email contacts" },
    { id: "drive", ic: "📁", name: "Google Drive", what: "Saari files" },
    { id: "photos", ic: "🖼", name: "Google Photos", what: "Jo photos aap chunein" },
    { id: "youtube", ic: "▶️", name: "YouTube", what: "Liked videos, subscriptions" },
    { id: "linkedin", ic: "💼", name: "LinkedIn", what: "Post karna" },
    { id: "soon1", ic: "📅", name: "Google Calendar", what: "Jald aa raha hai", soon: true },
    { id: "soon2", ic: "📸", name: "Instagram", what: "Jald aa raha hai", soon: true }
  ];
  function label(id) { var x = TILES.filter(function (t) { return t.id === id; })[0]; return x ? x.name : id === "google" ? "Google" : id; }
  function renderConnect(err) {
    var hc = $("hubCard"), c = hubCfg();
    hc.textContent = "";
    if (!c) {
      hc.innerHTML = '<h2>Step 1: Apna Jayvis hub link karo</h2><p class="muted">Hub ek chhota server hai jo aapke accounts se connected rehta hai (setup guide: HUB-SETUP.md). ' +
        'Uska link yahan daaliye — wahan apna Setup PIN daalte hi Jayvis apne aap link ho jayegi.</p>' +
        '<input id="hubUrl" class="field" type="url" inputmode="url" placeholder="https://jayvis-hub.onrender.com"><button class="big" id="hubGo" type="button">Hub kholo aur link karo</button>';
      $("hubGo").addEventListener("click", function () {
        var u = String($("hubUrl").value || "").trim().replace(/\/+$/, "");
        if (!/^https?:\/\/[^\s]+$/.test(u)) { toast("Poora link daaliye, https:// se shuru"); return; }
        if (!/^https:/.test(u) && !/localhost|127\.0\.0\.1/.test(u)) u = u.replace(/^http:/, "https:");
        location.href = u + "/";
      });
    } else {
      var p = document.createElement("div");
      p.innerHTML = '<h2>Hub linked ✓</h2>';
      var m = document.createElement("p"); m.className = "muted";
      m.textContent = (err ? "Abhi hub se baat nahi ho rahi (" + err + "). Free hosting par pehli baar 1 minute lag sakta hai. " : "") + c.url;
      var b = document.createElement("button"); b.className = "small"; b.type = "button"; b.textContent = "Unlink";
      b.addEventListener("click", function () { if (confirm("Is device se hub unlink karein?")) { localStorage.removeItem("jayvish.hub"); makeHubClient(); makeEngine(); services = null; refreshStatus(); } });
      hc.appendChild(p); hc.appendChild(m); hc.appendChild(b);
    }
    var tiles = $("tiles"); tiles.textContent = "";
    TILES.forEach(function (tl) {
      var s = services && services[tl.id] || {};
      var el = document.createElement("div");
      el.className = "tile" + (s.connected ? " on" : "") + (tl.soon ? " soon" : "");
      var st = tl.soon ? tl.what : !c ? "Pehle hub link kijiye" : s.connected ? "Connected" + (s.account ? " · " + s.account : "") + (tl.id === "whatsapp" && s.contacts ? " · " + s.contacts + " contacts" : "")
        : s.configured === false ? "Hub par keys baaki (guide dekhiye)" : tl.what;
      el.innerHTML = '<div class="ic"></div><div class="nm"></div><div class="st"></div>';
      el.querySelector(".ic").textContent = tl.ic; el.querySelector(".nm").textContent = tl.name;
      var stEl = el.querySelector(".st"); stEl.textContent = st; if (s.connected) stEl.classList.add("on");
      if (!tl.soon) {
        var btn = document.createElement("button"); btn.type = "button";
        btn.textContent = s.connected ? "Disconnect" : "Connect";
        btn.disabled = !c;
        btn.addEventListener("click", function () { s.connected ? disconnect(tl.id) : connect(tl.id); });
        el.appendChild(btn);
      }
      tiles.appendChild(el);
    });
    var anyGoogleOff = services && ["gmail", "drive", "photos", "youtube"].some(function (k) { return services[k] && !services[k].connected; });
    $("googleAll").hidden = !(c && anyGoogleOff && services.gmail && services.gmail.configured !== false);
  }
  $("googleAll").addEventListener("click", function () { connect("google"); });

  function connect(id) {
    if (!hub) { toast("Pehle hub link kijiye"); return; }
    if (id === "whatsapp") { openWa(); return; }
    hub.connect(id).then(function (d) { location.href = d.url; })          // Google / LinkedIn sign-in page
      .catch(function (e) { toast(e.message, 6000); });
  }
  function disconnect(id) {
    var googleNote = /gmail|drive|photos|youtube|contacts/.test(id) ? " (Google ek hi sign-in hai: Gmail, Drive, Photos, YouTube sab disconnect honge)" : "";
    if (!confirm(label(id) + " disconnect karein?" + googleNote)) return;
    hub.disconnect(id).then(function () { toast(label(id) + " disconnect ho gaya"); refreshStatus(); }).catch(function (e) { toast(e.message); });
  }

  // WhatsApp link sheet: same phone -> pairing code; iPad -> QR
  var waPoll = null, waMode = "code";
  function openWa() {
    $("waSheet").classList.add("show"); $("waState").textContent = ""; $("waCodeBox").hidden = true; $("waQr").hidden = true;
    setWaMode(platform === "other" || /ipad|macintosh/i.test(navigator.userAgent) ? "qr" : "code");
  }
  function closeWa() { $("waSheet").classList.remove("show"); clearInterval(waPoll); waPoll = null; refreshStatus(); }
  function setWaMode(m) {
    waMode = m;
    $("waTabCode").setAttribute("aria-pressed", String(m === "code")); $("waTabQr").setAttribute("aria-pressed", String(m === "qr"));
    $("waCodePane").hidden = m !== "code"; $("waQrPane").hidden = m !== "qr";
    if (m === "qr") startWa({});
  }
  function startWa(body) {
    $("waState").textContent = "Jud raha hai…";
    hub.connect("whatsapp", body).then(pollWa).catch(function (e) { $("waState").textContent = e.message; });
  }
  function pollWa() {
    clearInterval(waPoll);
    var tick = function () {
      hub.waStatus().then(function (s) {
        if (s.connected) { $("waState").textContent = "WhatsApp connect ho gaya ✓ Chats sync ho rahe hain…"; clearInterval(waPoll); setTimeout(closeWa, 1500); toast("WhatsApp connect ho gaya ✓"); return; }
        if (waMode === "code" && s.pairingCode) { $("waCodeBox").hidden = false; $("waCode").textContent = s.pairingCode.replace(/(.{4})/, "$1-"); $("waState").textContent = "Code WhatsApp mein daaliye. Main intezaar kar rahi hoon…"; }
        if (waMode === "qr" && s.qr) { $("waQr").src = s.qr; $("waQr").hidden = false; $("waState").textContent = "Phone se scan kijiye. QR har kuch second mein badalta hai."; }
        if (s.error) $("waState").textContent = s.error;
      }).catch(function (e) { $("waState").textContent = e.message; });
    };
    tick(); waPoll = setInterval(tick, 2000);
  }
  $("waTabCode").addEventListener("click", function () { setWaMode("code"); });
  $("waTabQr").addEventListener("click", function () { setWaMode("qr"); });
  $("waGetCode").addEventListener("click", function () {
    var d = String($("waPhone").value || "").replace(/\D/g, "");
    if (d.length < 10) { toast("Poora WhatsApp number daaliye"); return; }
    startWa({ phone: d });
  });
  $("waClose").addEventListener("click", closeWa);

  // ---------------- engine ----------------
  var engine = null;
  function makeEngine() {
    var st = settings();
    var cfg = { cloudProvider: st.provider, cloudKey: st.key, cloudModel: st.model, localUrl: st.local };
    var legacy = st.backend && st.token ? JayvishActions.makeBackend(st.backend, st.token) : null;
    var backend = hub || legacy ? {
      call: function (action, params) {
        if (action === "schedule") return legacy ? legacy.call(action, params) : Promise.reject(new Error("timetable sheet ka link More > Advanced mein daaliye"));
        if (hub) return hub.call(action, params);
        return legacy.call(action, params);
      }
    } : null;
    engine = JayvishEngine.createEngine({
      backend: backend, storage: store, platform: platform, faculty: "ZJD",
      services: function () { return services; },
      understand: hub ? function (text, ctx) { return hub.understand(text, ctx); } : null,
      caps: JayvishBrain.capabilities(cfg),
      ask: function (tier, q) { return JayvishBrain.ask(tier, q, cfg); }
    });
  }
  makeEngine();

  // ---------------- speaking answers ----------------
  var synth = window.speechSynthesis || null, voices = [], lastSpoken = "";
  function loadVoices() { if (synth) voices = synth.getVoices() || []; }
  if (synth) { loadVoices(); if (synth.addEventListener) synth.addEventListener("voiceschanged", loadVoices); else synth.onvoiceschanged = loadVoices; }
  function speak(text) {
    if (!synth || !text) return;
    lastSpoken = text; synth.cancel();
    var u = new SpeechSynthesisUtterance(text);
    loadVoices();
    var v = window.JayvishVoice ? window.JayvishVoice.pickVoice(voices, lang, settings().voice || "male") : null;
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = MODES[lang].rec;
    u.rate = 1; u.pitch = 0.9;
    synth.speak(u);
  }
  function stopSpeaking() { if (synth) synth.cancel(); }
  $("replay").addEventListener("click", function () { speak(lastSpoken); });
  $("stopSpeak").addEventListener("click", stopSpeaking);
  speakBox.checked = localStorage.getItem("jayvish.speak") !== "0";
  speakBox.addEventListener("change", function () { localStorage.setItem("jayvish.speak", speakBox.checked ? "1" : "0"); if (!speakBox.checked) stopSpeaking(); });

  // ---------------- results ----------------
  var confirmBox = $("confirm"), openLink = $("openLink"), altBtn = $("alt"), choicesEl = $("choices");
  function show(text, cls) { result.className = cls || ""; result.textContent = text; }
  function showConfirm(r) {
    if (!r || !r.pending || r.pending.kind === "whatsapp.need_text") { confirmBox.classList.remove("show"); return; }
    var d = r.draft || {};
    var meta = $("draftMeta"); meta.textContent = "";
    [["", d.channel], ["To: ", d.to], ["Subject: ", d.subject]].forEach(function (x) {
      if (!x[1]) return;
      var line = document.createElement("div"); if (x[0]) line.appendChild(document.createTextNode(x[0]));
      var b = document.createElement("b"); b.textContent = x[1]; line.appendChild(b); meta.appendChild(line);
    });
    $("draftBody").textContent = d.body || r.pending.summary;
    altBtn.hidden = !r.pending.alt;
    confirmBox.classList.add("show");
    confirmBox.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function showChoices(list) {
    choicesEl.textContent = "";
    if (!list || !list.length) { choicesEl.classList.remove("show"); return; }
    list.forEach(function (labelText, i) {
      var b = document.createElement("button"); b.type = "button"; b.textContent = (i + 1) + ". " + labelText;
      b.addEventListener("click", function () { choicesEl.classList.remove("show"); pauseForAnswer(); engine.choose(i).then(function (r) { finish("", r); }); });
      choicesEl.appendChild(b);
    });
    choicesEl.classList.add("show");
  }
  function linkLabel(url) {
    return /wa\.me|whatsapp/.test(url) ? "WhatsApp kholo" : /linkedin/.test(url) ? "LinkedIn kholo" : /groww/.test(url) ? "Groww kholo" :
      /^mailto/.test(url) ? "Mail kholo" : /photos/.test(url) ? "Google Photos kholo" : /youtu/.test(url) ? "YouTube par dekho" : /drive|docs\.google/.test(url) ? "File kholo" : "Kholo";
  }
  function openUrl(url) {
    if (!url) { openLink.classList.remove("show"); return; }
    openLink.href = url; openLink.textContent = linkLabel(url); openLink.classList.add("show");
    try { if (/^(intent|whatsapp|mailto):/.test(url)) window.location.href = url; else window.open(url, "_blank", "noopener"); } catch (e) { /* button stays */ }
  }
  function addHistory(c) {
    var h = (store.get("history") || []).filter(function (x) { return x !== c; });
    h.unshift(c); h = h.slice(0, 5); store.set("history", h);
    renderHistory();
  }
  function renderHistory() {
    historyEl.textContent = "";
    (store.get("history") || []).forEach(function (h) {
      var li = document.createElement("li"); li.textContent = "↻ " + h;
      li.addEventListener("click", function () { run(h); });
      historyEl.appendChild(li);
    });
  }
  function finish(command, r) {
    var text = r.say || "";
    // a draft is shown in full in the card below; the answer box stays short
    show(r.pending && r.draft ? "👇 Poora message neeche check kijiye, phir Haan ya Nahi." : (text || "…"), r.error ? "error" : "ok");
    understood.textContent = r.heardAs && command && r.heardAs.toLowerCase() !== command.toLowerCase() ? "Samjha: " + r.heardAs : "";
    showConfirm(r);
    showChoices(r.choices);
    openUrl(r.open);
    if (!r.open && r.showLink) { openLink.href = r.showLink; openLink.textContent = linkLabel(r.showLink); openLink.classList.add("show"); }
    if (r.connectNeeded) { var b = document.createElement("button"); b.className = "big"; b.type = "button"; b.style.marginTop = "10px"; b.textContent = "Connect kholo"; b.addEventListener("click", function () { showView("connect"); }); result.appendChild(document.createElement("br")); result.appendChild(b); }
    if (r.langChanged) setLang(r.langChanged);
    if (r.stop) stopSpeaking();
    if (command) addHistory(command);
    setStatus(handsfree ? "doneHf" : "done");
    if (speakBox.checked && text) speak(text);
    resumeAfterAnswer(!!(r.pending || (r.choices && r.choices.length)));
  }
  function run(command) {
    command = (command || "").trim();
    if (!command) return Promise.resolve();
    pauseForAnswer(); setStatus("working");
    openLink.classList.remove("show");
    return engine.handle(command, { wake: false }).then(function (r) { finish(command, r); })
      .catch(function (e) { finish(command, { say: "Kuch gadbad hui: " + e.message, error: true }); });
  }
  $("yes").addEventListener("click", function () { confirmBox.classList.remove("show"); setStatus("working"); engine.confirm().then(function (r) { finish("", r); }); });
  $("no").addEventListener("click", function () { confirmBox.classList.remove("show"); finish("", engine.cancel()); });
  altBtn.addEventListener("click", function () { confirmBox.classList.remove("show"); engine.alt().then(function (r) { finish("", r); }); });
  $("form").addEventListener("submit", function (e) { e.preventDefault(); var c = cmd.value; cmd.value = ""; heard.textContent = ""; run(c); });
  document.querySelectorAll(".chip").forEach(function (b) { b.addEventListener("click", function () { run(b.dataset.q); }); });

  // ---------------- settings form (More) ----------------
  (function () {
    var st = settings();
    $("sBackend").value = st.backend || ""; $("sToken").value = st.token || ""; $("sProvider").value = st.provider || "";
    $("sKey").value = st.key || ""; $("sModel").value = st.model || ""; $("sLocal").value = st.local || ""; $("sVoice").value = st.voice || "male";
    $("sVoice").addEventListener("change", function () { var s = settings(); s.voice = $("sVoice").value; saveSettings(s); });
    $("sSave").addEventListener("click", function () {
      var s = settings();
      s.backend = $("sBackend").value.trim(); s.token = $("sToken").value.trim(); s.provider = $("sProvider").value;
      s.key = $("sKey").value.trim(); s.model = $("sModel").value.trim(); s.local = $("sLocal").value.trim();
      delete s.contacts;                                   // contacts now come from connected accounts
      saveSettings(s);
      if ($("chatText").value.trim()) store.set("lastChat", $("chatText").value);
      makeEngine(); $("sMsg").textContent = "Saved.";
    });
    var q = new URLSearchParams(location.search);
    var shared = [q.get("title"), q.get("text"), q.get("url")].filter(Boolean).join("\n");
    if (shared) store.set("lastChat", shared);
    if (q.get("shared") === "file" && window.caches) {
      caches.open("jayvish-share").then(function (c) { return c.match("shared-chat"); }).then(function (res) { return res && res.text(); })
        .then(function (tx) { if (tx) { store.set("lastChat", tx); finish("", { say: "WhatsApp chat mil gaya. Boliye: chat padh ke sunao." }); } });
    }
    if (q.get("q")) setTimeout(function () { run(q.get("q")); }, 400);
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      var hadController = !!navigator.serviceWorker.controller, reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", function () { if (!hadController || reloaded) return; reloaded = true; location.reload(); });
      navigator.serviceWorker.register("sw.js").then(function (reg) { try { reg.update(); } catch (e) {} }).catch(function () {});
    }
  })();

  // ================= listening =================
  // Tap-to-talk with the hub: record -> hub speech-to-text (Sarvam / Whisper with her contact names).
  // Without the hub (or for hands-free wake word): the browser's SpeechRecognition.
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var rec = null, listening = false, busy = false;
  var handsfreeBox = $("handsfree"), hfState = $("hfState");
  var handsfree = localStorage.getItem("jayvish.handsfree") === "1";
  handsfreeBox.checked = handsfree;
  var awake = false, awakeTimer = null, wantListening = false, restartTimer = null, restarts = 0, pausedByUser = false;
  var recording = null;   // hub recording in progress

  function canUseHubSpeech() { return !!(hub && speechOnHub && window.JayvisRecorder && JayvisRecorder.supported() && window.isSecureContext); }

  function talkViaHub() {
    stopSpeaking();
    if (recording) { recording.stop(); return; }          // second tap = done talking
    heard.textContent = ""; understood.textContent = "";
    mic.classList.add("listening"); setStatus("listening");
    recording = JayvisRecorder.record({
      onLevel: function (v) { levelEl.style.opacity = v > 0.05 ? "1" : "0"; levelEl.style.transform = "scale(" + (1 + v * 0.25) + ")"; }
    });
    recording.done.then(function (blob) {
      recording = null; mic.classList.remove("listening"); levelEl.style.opacity = "0";
      if (!blob) { setStatus("nospeech"); return; }
      mic.classList.add("thinking"); setStatus("thinking");
      return hub.stt(blob, lang).then(function (r) {
        mic.classList.remove("thinking");
        var text = (r && r.text || "").trim();
        if (!text) { setStatus("nospeech"); return; }
        heard.textContent = "“" + text + "”";
        run(text);
      });
    }).catch(function (e) {
      recording = null; mic.classList.remove("listening", "thinking"); levelEl.style.opacity = "0";
      if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) { setStatus("permission"); return; }
      if (e && e.code === "NO_STT") speechOnHub = false;
      statusEl.textContent = "Hub speech nahi chala (" + (e && e.message || "error") + "). Phir mic dabaiye.";
      if (SR && !speechOnHub) toast("Ab browser wala speech use hoga.");
    });
  }

  function updateHfState() {
    if (!handsfree) { hfState.textContent = ""; mic.classList.remove("armed", "hf", "awake"); return; }
    hfState.textContent = awake ? t("hfAwake") : listening && wantListening ? t("hfWaiting") : pausedByUser ? "" : t("hfTap");
    mic.classList.toggle("hf", handsfree);
    mic.classList.toggle("armed", handsfree && listening && !awake);
    mic.classList.toggle("awake", awake);
  }
  function pauseForAnswer() { busy = true; if (rec && listening) { try { rec.abort(); } catch (e) {} } }
  function resumeAfterAnswer(expectReply) {
    var check = function () {
      if (synth && synth.speaking) { setTimeout(check, 300); return; }
      busy = false;
      if (expectReply && handsfree) setAwake(true);
      if (handsfree && wantListening) scheduleRestart(400);
      updateHfState();
    };
    setTimeout(check, 300);
  }
  var audioCtx = null;
  function chime() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      audioCtx = audioCtx || new AC(); if (audioCtx.state === "suspended") audioCtx.resume();
      [880, 1318.5].forEach(function (f, i) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain(), t0 = audioCtx.currentTime + i * 0.13;
        o.type = "sine"; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
        o.connect(g); g.connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.27);
      });
    } catch (e) { /* no audio */ }
  }

  var starting = false, startTimer = null, session = 0;
  function newRec() {
    var id = ++session, old = rec;
    if (old) { old.onstart = old.onresult = old.onerror = old.onend = null; if (listening || starting) { try { old.abort(); } catch (e) {} } }
    var r = new SR();
    r.interimResults = platform !== "android"; r.maxAlternatives = 1; r._handled = false;
    r.onstart = function () { if (id === session) onRecStart(); };
    r.onresult = function (e) { if (id === session) onRecResult(e); };
    r.onerror = function (e) { if (id === session) onRecError(e); };
    r.onend = function () { if (id === session) onRecEnd(); };
    rec = r; return r;
  }
  function onRecStart() {
    listening = true; starting = false; restarts = 0; clearTimeout(startTimer);
    mic.classList.remove("starting"); mic.classList.add("listening");
    if (handsfree) { if (!awake) { statusEl.textContent = t("hfWaiting"); lastStatus = "hfWaiting"; } } else { setStatus("listening"); heard.textContent = ""; }
    updateHfState();
  }
  function onRecResult(e) {
    var interim = "";
    for (var i = e.resultIndex; i < e.results.length; i++) {
      var txt = e.results[i][0].transcript;
      if (e.results[i].isFinal) { if (handsfree && busy) continue; handleUtterance(txt); } else interim += txt;
    }
    if (interim) heard.textContent = "“" + interim + "”";
    if (!handsfree && e.results[e.results.length - 1].isFinal) rec._handled = true;
  }
  function onRecError(e) {
    starting = false; clearTimeout(startTimer); mic.classList.remove("starting");
    if (e.error === "not-allowed" || e.error === "service-not-allowed") { wantListening = false; setStatus("permission"); return; }
    if (handsfree && (e.error === "no-speech" || e.error === "aborted")) return;
    if (e.error === "no-speech") setStatus("nospeech"); else statusEl.textContent = "Speech error: " + e.error;
  }
  function onRecEnd() {
    listening = false; starting = false; clearTimeout(startTimer); mic.classList.remove("listening", "starting");
    if (handsfree && wantListening && !busy && !pausedByUser) { restarts++; scheduleRestart(Math.min(300 * restarts, 3000)); }
    else if (!handsfree && !rec._handled && lastStatus === "listening") setStatus("nospeech");
    rec._handled = false; updateHfState();
  }
  function startRec(retry) {
    if (!SR || listening) return;
    if (starting && !retry) return;
    if (!handsfree || retry || !rec) newRec();
    rec.lang = MODES[lang].rec; rec.continuous = handsfree; rec._handled = false; starting = true;
    if (!handsfree) { lastStatus = "starting"; statusEl.textContent = t("starting"); mic.classList.add("starting"); }
    try { rec.start(); } catch (err) {
      if (err && err.name === "InvalidStateError" && !retry) { starting = false; setTimeout(function () { if (!listening) startRec(true); }, 150); return; }
      starting = false; mic.classList.remove("starting"); setStatus("startfail"); return;
    }
    clearTimeout(startTimer);
    startTimer = setTimeout(function () {
      if (starting && !listening) { var want = handsfree && wantListening; newRec(); starting = false; if (want && !document.hidden) scheduleRestart(500); else { mic.classList.remove("starting"); setStatus("startfail"); } }
    }, 6000);
  }
  function scheduleRestart(delay) { clearTimeout(restartTimer); restartTimer = setTimeout(function () { if (handsfree && wantListening && !busy && !document.hidden) startRec(); }, delay || 300); }
  function setAwake(on) {
    awake = on; clearTimeout(awakeTimer);
    if (on) { chime(); statusEl.textContent = t("hfAwake"); lastStatus = "awake";
      awakeTimer = setTimeout(function () { awake = false; updateHfState(); if (handsfree) statusEl.textContent = t("hfWaiting"); }, 12000); }
    updateHfState();
  }
  function handleUtterance(text) {
    text = (text || "").trim(); if (!text) return;
    heard.textContent = "“" + text + "”";
    if (handsfree && !awake) {
      var m = window.JayvishWake ? JayvishWake.match(text) : { wake: false, rest: text };
      if (!m.wake) return;
      if (m.rest) run(m.rest); else setAwake(true);
      return;
    }
    if (awake) {
      var m2 = window.JayvishWake ? JayvishWake.match(text) : { wake: false, rest: text };
      if (m2.wake && !m2.rest) { setAwake(true); return; }
      setAwake(false); run(m2.wake ? m2.rest : text); return;
    }
    run(text);
  }
  handsfreeBox.addEventListener("change", function () {
    handsfree = handsfreeBox.checked; localStorage.setItem("jayvish.handsfree", handsfree ? "1" : "0");
    setAwake(false);
    if (SR) { wantListening = handsfree; pausedByUser = false; if (rec) { try { rec.abort(); } catch (e) {} } if (handsfree) { showView("talk"); scheduleRestart(400); } }
    updateHfState();
  });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && handsfree && wantListening && !busy) scheduleRestart(300); });

  if (!window.isSecureContext) { mic.disabled = true; statusEl.textContent = t("insecure"); }
  else if (!SR && !(window.JayvisRecorder && JayvisRecorder.supported())) { mic.disabled = true; statusEl.textContent = t("unsupported"); }
  else {
    if (SR) newRec();
    mic.addEventListener("click", function () {
      stopSpeaking();
      if (handsfree && SR) {
        if (wantListening && listening) { wantListening = false; pausedByUser = true; setAwake(false); try { rec.stop(); } catch (e) {} setStatus("idle"); }
        else { wantListening = true; pausedByUser = false; busy = false; startRec(); }
        updateHfState(); return;
      }
      if (canUseHubSpeech()) { talkViaHub(); return; }
      if (!SR) { if (window.JayvisRecorder && hub) talkViaHub(); return; }
      if (listening || starting) { try { rec.stop(); } catch (e) { try { rec.abort(); } catch (e2) {} } return; }
      heard.textContent = ""; startRec();
    });
    window.addEventListener("pagehide", function () { try { if (rec) rec.abort(); } catch (e) {} if (recording) recording.cancel(); });
    if (handsfree && SR) {
      wantListening = true;
      var tryStart = function () { if (handsfree && wantListening) startRec(); };
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: "microphone" }).then(function (st) { if (st.state === "granted") tryStart(); else { updateHfState(); st.onchange = function () { if (st.state === "granted") tryStart(); }; } }).catch(tryStart);
      } else tryStart();
    }
  }

  setLang(lang);
  renderHistory();
  refreshStatus();
  setInterval(function () { if (!document.hidden && hub) refreshStatus(); }, 90000);
})();
