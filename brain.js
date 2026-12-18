/* Jayvish model router (browser + Node).
 * Order: 1 rules (intents.js, free, offline) -> 2 on-device model (Chrome built-in AI, free)
 * -> 3 her own local model (Ollama on a PC/Termux, free) -> 4 a free-tier cloud key she adds
 * (Gemini or Groq) for harder questions -> 5 otherwise open a Google search. ₹0 by default. */
(function (root) {
  "use strict";
  var SYSTEM = "You are Jayvis 4U, the voice assistant of Jaya Dubey, a NEET Zoology teacher at PW Vidyapeeth Noida. " +
    "Reply in short, friendly Hinglish written in Roman script (2-4 sentences) unless asked for more. Be accurate for NEET biology.";

  function isHard(q) {
    var t = String(q || "").toLowerCase();
    var n = t.split(/\s+/).filter(Boolean).length;
    return n > 18 || /\b(explain|detail|detailed|vistaar|compare|comparison|difference|antar|analy[sz]e|analysis|plan|strategy|essay|paragraph|summari[sz]e|summary|kyun|why|how does|derive|step by step|mcq|questions banao|notes banao|lesson plan)\b/.test(t);
  }

  // caps: {onDevice, local, cloud}
  function route(q, caps) {
    caps = caps || {};
    var hard = isHard(q);
    if (!hard) {
      if (caps.onDevice) return "device";
      if (caps.local) return "local";
      if (caps.cloud) return "cloud";
      return "web";
    }
    if (caps.cloud) return "cloud";
    if (caps.local) return "local";
    if (caps.onDevice) return "device";
    return "web";
  }

  function capabilities(settings, g) {
    g = g || root;
    settings = settings || {};
    return {
      onDevice: !!(g.LanguageModel || (g.ai && g.ai.languageModel)),
      local: !!settings.localUrl,
      cloud: !!(settings.cloudKey && settings.cloudProvider)
    };
  }

  function buildCloudRequest(settings, q) {
    var p = settings.cloudProvider;
    if (p === "gemini") {
      var model = settings.cloudModel || "gemini-flash-latest";
      return { url: "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
               init: { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": settings.cloudKey },
                       body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: q }] }] }) },
               pick: function (j) { return j.candidates[0].content.parts.map(function (x) { return x.text || ""; }).join(""); } };
    }
    var base = p === "groq" ? "https://api.groq.com/openai/v1" : String(settings.cloudBase || "").replace(/\/$/, "");
    return { url: base + "/chat/completions",
             init: { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + settings.cloudKey },
                     body: JSON.stringify({ model: settings.cloudModel || "llama-3.1-8b-instant", temperature: 0.3,
                                            messages: [{ role: "system", content: SYSTEM }, { role: "user", content: q }] }) },
             pick: function (j) { return j.choices[0].message.content; } };
  }

  function ask(tier, q, settings, deps) {
    deps = deps || {};
    var f = deps.fetch || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    var g = deps.global || root;
    settings = settings || {};
    if (tier === "device") {
      var LM = g.LanguageModel || (g.ai && g.ai.languageModel);
      return LM.create({ initialPrompts: [{ role: "system", content: SYSTEM }] }).then(function (s) { return s.prompt(q); });
    }
    if (tier === "local") {
      var base = String(settings.localUrl).replace(/\/$/, "");
      return f(base + "/api/generate", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: settings.localModel || "llama3.2", system: SYSTEM, prompt: q, stream: false }) })
        .then(function (r) { return r.json(); }).then(function (j) { return j.response; });
    }
    if (tier === "cloud") {
      var req = buildCloudRequest(settings, q);
      return f(req.url, req.init).then(function (r) {
        if (!r.ok) throw new Error("model HTTP " + r.status);
        return r.json();
      }).then(req.pick);
    }
    return Promise.resolve(null);   // "web": caller opens a search instead
  }

  var api = { route: route, isHard: isHard, capabilities: capabilities, ask: ask, buildCloudRequest: buildCloudRequest, SYSTEM: SYSTEM };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishBrain = api;
})(typeof window !== "undefined" ? window : globalThis);
