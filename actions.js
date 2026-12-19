/* Jayvish outgoing-action helpers (browser + Node).
 * Nothing here sends anything. These build links that OPEN an app with text filled in
 * (she presses Send/Post herself) and talk to her own Apps Script backend. */
(function (root) {
  "use strict";
  function enc(s) { return encodeURIComponent(String(s || "")); }
  function digits(phone) {
    var d = String(phone || "").replace(/\D/g, "");
    if (d.length === 10) d = "91" + d;          // Indian mobile without country code
    if (d.length === 11 && d[0] === "0") d = "91" + d.slice(1);
    return d;
  }
  // https://wa.me/<number>?text=... ; without a number WhatsApp asks her to pick the chat.
  function whatsappLink(phone, text) {
    var d = digits(phone);
    return "https://wa.me/" + (d ? d : "") + "?text=" + enc(text);
  }
  function whatsappAppLink(phone, text) {
    var d = digits(phone);
    return "whatsapp://send?" + (d ? "phone=" + d + "&" : "") + "text=" + enc(text);
  }
  // LinkedIn opens the "Start a post" box with this text; she taps Post.
  function linkedinLink(text) { return "https://www.linkedin.com/feed/?shareActive=true&text=" + enc(text); }
  // Groww: open the app (Android intent with web fallback) or the website. Never pays.
  function growwLink(platform, query) {
    var web = query ? "https://groww.in/search?q=" + enc(query) : "https://groww.in/";
    if (platform === "android") {
      return "intent://groww.in/#Intent;scheme=https;package=com.nextbillion.groww;S.browser_fallback_url=" + enc(web) + ";end";
    }
    return web;
  }
  function mailtoLink(to, subject, body) {
    return "mailto:" + enc(to || "").replace(/%40/g, "@") + "?subject=" + enc(subject) + "&body=" + enc(body);
  }
  function searchLink(q) { return "https://www.google.com/search?q=" + enc(q); }

  function cap(s) { s = String(s || "").trim(); return s ? s[0].toUpperCase() + s.slice(1) : s; }
  function sentence(s) { s = cap(s); return s && !/[.!?]$/.test(s) ? s + "." : s; }
  function title(name) { return String(name || "").split(/\s+/).map(cap).join(" "); }

  var SIGN = "Regards,\nJaya Dubey\nNEET Zoology, PW Vidyapeeth Noida";
  function mailBody(name, text) {
    return (name ? "Hi " + title(name) + ",\n\n" : "Hi,\n\n") + sentence(text) + "\n\n" + SIGN;
  }
  function mailSubject(text) {
    var w = String(text || "").trim().split(/\s+/).slice(0, 6).join(" ");
    return cap(w) || "Update";
  }
  function linkedinDraft(topic) {
    var t = title(topic || "my classroom");
    return "Aaj ek baat share karni hai: " + t + ".\n\n" +
      "Teaching NEET Zoology at PW Vidyapeeth Noida, I see every day how small, steady effort adds up. " +
      "Proud of my students and grateful for this journey.\n\n#NEET #Zoology #PWVidyapeeth #Teaching";
  }

  // WhatsApp "Export chat" text -> [{date, time, from, text}]
  function parseWhatsAppExport(text) {
    var out = [], re = /^\[?(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)\]?\s*(?:-\s*)?([^:]{1,60}):\s([\s\S]*)$/i;
    String(text || "").split(/\r?\n/).forEach(function (line) {
      line = line.replace(/[\u200e\u200f]/g, "");
      var m = line.match(re);
      if (m) out.push({ date: m[1], time: m[2].trim(), from: m[3].trim(), text: m[4].trim() });
      else if (out.length && line.trim()) out[out.length - 1].text += "\n" + line.trim();
    });
    return out;
  }

  // Her own Apps Script web app. Text/plain POST avoids a CORS preflight.
  function makeBackend(url, token, fetchFn) {
    fetchFn = fetchFn || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    return {
      configured: !!(url && token),
      call: function (action, params) {
        if (!url || !token) return Promise.reject(new Error("backend not set up"));
        return fetchFn(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
                               body: JSON.stringify({ token: token, action: action, params: params || {} }) })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (!j.ok) throw new Error(j.error || "backend error"); return j.data; });
      }
    };
  }

  // Her Jayvis hub (hub/ folder): one-tap Connect, contacts, Hinglish speech-to-text, drafts.
  // call() returns data or throws an Error with .code ("NOT_CONNECTED", "UNSUPPORTED", ...).
  function makeHub(url, token, fetchFn) {
    fetchFn = fetchFn || (typeof fetch !== "undefined" ? fetch.bind(root) : null);
    url = String(url || "").replace(/\/+$/, "");
    function req(path, init) {
      if (!url || !token) return Promise.reject(Object.assign(new Error("hub not linked"), { code: "NO_HUB" }));
      init = init || {};
      init.headers = Object.assign({ Authorization: "Bearer " + token }, init.headers || {});
      return fetchFn(url + path, init).then(function (r) {
        return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status }; }).then(function (j) {
          if (r.status === 401) throw Object.assign(new Error("hub link expired"), { code: "RELINK" });
          if (!j.ok) throw Object.assign(new Error(j.error || "hub error"), { code: j.code || null });
          return j.data;
        });
      });
    }
    function post(path, body) { return req(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }); }
    return {
      configured: !!(url && token), url: url,
      call: function (action, params) { return post("/api/call", { action: action, params: params || {} }); },
      status: function () { return req("/api/status"); },
      connect: function (service, body) { return post("/api/connect/" + service, body); },
      disconnect: function (service) { return post("/api/disconnect/" + service); },
      waStatus: function () { return req("/api/whatsapp/status"); },
      understand: function (text, ctx) { return post("/api/understand", Object.assign({ text: text }, ctx || {})); },
      stt: function (blob, lang) {
        return req("/api/stt?lang=" + encodeURIComponent(lang || "hinglish"), { method: "POST", headers: { "Content-Type": blob.type || "audio/webm" }, body: blob });
      }
    };
  }

  var api = { makeHub: makeHub, whatsappLink: whatsappLink, whatsappAppLink: whatsappAppLink, linkedinLink: linkedinLink, growwLink: growwLink,
              mailtoLink: mailtoLink, searchLink: searchLink, mailBody: mailBody, mailSubject: mailSubject,
              linkedinDraft: linkedinDraft, parseWhatsAppExport: parseWhatsAppExport, makeBackend: makeBackend,
              digits: digits, title: title };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishActions = api;
})(typeof window !== "undefined" ? window : globalThis);
