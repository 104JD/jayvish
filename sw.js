/* Jayvis 4U service worker: works offline after the first visit, and receives
 * WhatsApp "Export chat" (.txt) or shared text from Android's share sheet. Never sends anything. */
var SHELL = "jayvish-shell-v7";
var FILES = ["./", "index.html", "wakeword.js", "hinglish.js", "schedule.js", "intents.js", "actions.js", "brain.js", "voice.js", "recorder.js", "engine.js", "app.js", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) { e.waitUntil(caches.keys().then(function (keys) { return Promise.all(keys.filter(function (k) { return k.indexOf("jayvish-shell-") === 0 && k !== SHELL; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); })); });

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (e.request.method === "POST" && url.pathname.endsWith("/share-target")) {
    e.respondWith((async function () {
      var form = await e.request.formData();
      var file = form.get("chat");
      var text = file && file.text ? await file.text() : [form.get("title"), form.get("text"), form.get("url")].filter(Boolean).join("\n");
      var c = await caches.open("jayvish-share");
      await c.put("shared-chat", new Response(text || ""));
      return Response.redirect("./?shared=file", 303);
    })());
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // network first (fresh code), cache when offline
  e.respondWith(fetch(e.request).then(function (res) {
    var copy = res.clone();
    caches.open(SHELL).then(function (c) { c.put(e.request, copy); });
    return res;
  }).catch(function () { return caches.match(e.request).then(function (r) { return r || caches.match("./"); }); }));
});
