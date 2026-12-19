// Google: one sign-in, many services (Gmail, Drive, Photos, YouTube, Contacts).
// Uses plain REST calls, so there is nothing heavy to install.

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";

export const GOOGLE_SERVICES = {
  gmail:    { label: "Gmail",          scopes: ["https://www.googleapis.com/auth/gmail.modify",
                                                "https://www.googleapis.com/auth/contacts.readonly",
                                                "https://www.googleapis.com/auth/contacts.other.readonly"] },
  drive:    { label: "Google Drive",   scopes: ["https://www.googleapis.com/auth/drive"] },
  photos:   { label: "Google Photos",  scopes: ["https://www.googleapis.com/auth/photospicker.mediaitems.readonly"] },
  youtube:  { label: "YouTube",        scopes: ["https://www.googleapis.com/auth/youtube.readonly"] },
  contacts: { label: "Google Contacts", scopes: ["https://www.googleapis.com/auth/contacts.readonly",
                                                 "https://www.googleapis.com/auth/contacts.other.readonly"] }
};
const BASE_SCOPES = ["openid", "email", "profile"];

export function createGoogle({ config, store, fetchFn = fetch }) {
  const redirectUri = config.publicUrl + "/oauth/google/callback";
  const configured = !!(config.google.id && config.google.secret);

  function tokens() { return store.get("google", null); }
  function granted() { const t = tokens(); return t ? String(t.scope || "").split(/\s+/) : []; }
  function hasService(s) {
    const g = granted();
    return !!GOOGLE_SERVICES[s] && GOOGLE_SERVICES[s].scopes.every((x) => g.includes(x));
  }

  function authUrl(services, state) {
    const scopes = new Set(BASE_SCOPES);
    for (const s of services) for (const x of (GOOGLE_SERVICES[s] || { scopes: [] }).scopes) scopes.add(x);
    const p = new URLSearchParams({
      client_id: config.google.id, redirect_uri: redirectUri, response_type: "code",
      scope: [...scopes].join(" "), access_type: "offline", prompt: "consent",
      include_granted_scopes: "true", state
    });
    return AUTH + "?" + p;
  }

  async function exchange(code) {
    const r = await fetchFn(TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: config.google.id, client_secret: config.google.secret, redirect_uri: redirectUri, grant_type: "authorization_code" }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description || j.error || "Google sign-in failed");
    const old = tokens() || {};
    const t = { access_token: j.access_token, refresh_token: j.refresh_token || old.refresh_token,
                expires_at: Date.now() + (j.expires_in - 60) * 1000, scope: j.scope };
    store.set("google", t);
    try {
      const me = await api("https://openidconnect.googleapis.com/v1/userinfo");
      store.set("google", { ...tokens(), email: me.email, name: me.name });
    } catch { /* not important */ }
    return tokens();
  }

  async function accessToken() {
    const t = tokens();
    if (!t) throw Object.assign(new Error("Google not connected"), { code: "NOT_CONNECTED" });
    if (t.expires_at > Date.now()) return t.access_token;
    if (!t.refresh_token) throw Object.assign(new Error("Google needs to be connected again"), { code: "NOT_CONNECTED" });
    const r = await fetchFn(TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.google.id, client_secret: config.google.secret, refresh_token: t.refresh_token, grant_type: "refresh_token" }) });
    const j = await r.json();
    if (!r.ok) {
      if (j.error === "invalid_grant") store.del("google");
      throw Object.assign(new Error("Google needs to be connected again"), { code: "NOT_CONNECTED" });
    }
    store.set("google", { ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000, scope: j.scope || t.scope });
    return j.access_token;
  }

  async function api(url, init = {}) {
    const tok = await accessToken();
    const r = await fetchFn(url, { ...init, headers: { Authorization: "Bearer " + tok, ...(init.body && !init.rawBody ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) } });
    if (r.status === 204) return {};
    const text = await r.text();
    let j; try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text }; }
    if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || "Google error " + r.status);
    return j;
  }

  async function disconnect() {
    const t = tokens();
    if (t && (t.refresh_token || t.access_token)) {
      try { await fetchFn("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(t.refresh_token || t.access_token), { method: "POST" }); } catch { /* ignore */ }
    }
    store.del("google"); store.del("gcontacts");
  }

  // ---------------- Gmail ----------------
  const GM = "https://gmail.googleapis.com/gmail/v1/users/me";
  const header = (msg, name) => ((msg.payload && msg.payload.headers) || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || "";
  const fromName = (from) => (from.match(/^\s*"?([^"<]+?)"?\s*</) || [null, from.replace(/<.*>/, "")])[1].trim() || from;
  const b64url = (s) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64 = (s) => Buffer.from(String(s || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

  function bodyText(part) {
    if (!part) return "";
    if (part.mimeType === "text/plain" && part.body && part.body.data) return unb64(part.body.data);
    for (const p of part.parts || []) { const t = bodyText(p); if (t) return t; }
    if (part.mimeType === "text/html" && part.body && part.body.data) return unb64(part.body.data).replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
    return "";
  }

  async function mailList({ unread, today, from, q, max = 5 } = {}) {
    const parts = ["in:inbox"];
    if (unread) parts.push("is:unread");
    if (today) parts.push("newer_than:1d");
    if (from) parts.push("from:" + String(from).replace(/[^\w.@+-]/g, ""));
    if (q) parts.push(q);
    const list = await api(GM + "/messages?" + new URLSearchParams({ q: parts.join(" "), maxResults: String(Math.min(max, 20)) }));
    const out = [];
    for (const m of list.messages || []) {
      const full = await api(GM + "/messages/" + m.id + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date");
      const f = header(full, "From");
      out.push({ id: m.id, threadId: m.threadId, from: f, fromName: fromName(f), subject: header(full, "Subject") || "(no subject)", date: header(full, "Date"), snippet: full.snippet || "" });
    }
    return out;
  }

  async function mailRead({ id }) {
    const m = await api(GM + "/messages/" + encodeURIComponent(id) + "?format=full");
    return { id, threadId: m.threadId, from: header(m, "From"), subject: header(m, "Subject"), body: bodyText(m.payload).trim().slice(0, 8000) };
  }

  function mime({ to, subject, body, inReplyTo, references }) {
    const enc = (s) => /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + Buffer.from(s, "utf8").toString("base64") + "?=";
    const lines = ["To: " + to, "Subject: " + enc(subject || ""), "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64"];
    if (inReplyTo) { lines.push("In-Reply-To: " + inReplyTo); lines.push("References: " + (references ? references + " " : "") + inReplyTo); }
    return b64url(lines.join("\r\n") + "\r\n\r\n" + Buffer.from(body || "", "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n"));
  }

  async function replyContext(threadId) {
    const t = await api(GM + "/threads/" + encodeURIComponent(threadId) + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Reply-To");
    const last = t.messages[t.messages.length - 1];
    const subj = header(last, "Subject");
    return { to: header(last, "Reply-To") || header(last, "From"), subject: /^re:/i.test(subj) ? subj : "Re: " + subj,
             inReplyTo: header(last, "Message-ID"), references: header(last, "References"), threadId };
  }

  async function mailSend({ to, subject, body, threadId, inReplyTo, references }) {
    const j = await api(GM + "/messages/send", { method: "POST", body: JSON.stringify({ raw: mime({ to, subject, body, inReplyTo, references }), ...(threadId ? { threadId } : {}) }) });
    return { id: j.id };
  }
  async function mailDraft({ to, subject, body, threadId, inReplyTo, references }) {
    const j = await api(GM + "/drafts", { method: "POST", body: JSON.stringify({ message: { raw: mime({ to, subject, body, inReplyTo, references }), ...(threadId ? { threadId } : {}) } }) });
    return { id: j.id };
  }

  // ---------------- Contacts (People API) ----------------
  async function contacts(force = false) {
    const cached = store.get("gcontacts", null);
    if (!force && cached && cached.at > Date.now() - 6 * 3600 * 1000) return cached.list;
    if (!hasService("contacts")) return cached ? cached.list : [];
    const list = [];
    const pull = async (url, key) => {
      let page = "";
      for (let i = 0; i < 10; i++) {
        const j = await api(url + (page ? "&pageToken=" + page : ""));
        for (const p of j[key] || []) {
          const name = p.names && p.names[0] && p.names[0].displayName;
          const email = p.emailAddresses && p.emailAddresses[0] && p.emailAddresses[0].value;
          const phone = p.phoneNumbers && p.phoneNumbers[0] && (p.phoneNumbers[0].canonicalForm || p.phoneNumbers[0].value);
          if (name || email) list.push({ name: name || email.split("@")[0], email, phone, source: key === "connections" ? "google" : "gmail" });
        }
        if (!j.nextPageToken) break;
        page = j.nextPageToken;
      }
    };
    await pull("https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers&pageSize=1000", "connections");
    try { await pull("https://people.googleapis.com/v1/otherContacts?readMask=names,emailAddresses,phoneNumbers&pageSize=1000", "otherContacts"); } catch { /* optional */ }
    store.set("gcontacts", { at: Date.now(), list });
    return list;
  }

  // ---------------- Drive ----------------
  const DR = "https://www.googleapis.com/drive/v3/files";
  const q1 = (s) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  async function driveFind({ query, max = 5 }) {
    const words = String(query || "").trim();
    const q = words ? `trashed = false and (name contains '${q1(words)}' or fullText contains '${q1(words)}')` : "trashed = false";
    const p = { q, pageSize: String(Math.min(max, 20)), fields: "files(id,name,mimeType,webViewLink,modifiedTime)",
                supportsAllDrives: "true", includeItemsFromAllDrives: "true" };
    if (!words) p.orderBy = "modifiedTime desc";   // Drive does not allow orderBy with fullText search
    const j = await api(DR + "?" + new URLSearchParams(p));
    return (j.files || []).map((f) => ({ id: f.id, name: f.name, url: f.webViewLink, mimeType: f.mimeType, modified: f.modifiedTime }));
  }
  async function driveRecent({ max = 10 } = {}) { return driveFind({ query: "", max }); }
  async function driveRename({ id, name }) {
    return api(DR + "/" + encodeURIComponent(id) + "?supportsAllDrives=true&fields=id,name", { method: "PATCH", body: JSON.stringify({ name }) });
  }
  async function driveShare({ id, email, role }) {
    return api(DR + "/" + encodeURIComponent(id) + "/permissions?sendNotificationEmail=true&supportsAllDrives=true", { method: "POST",
      body: JSON.stringify({ type: "user", role: role === "writer" ? "writer" : "reader", emailAddress: email }) });
  }
  async function driveFile({ id }) {
    return api(DR + "/" + encodeURIComponent(id) + "?supportsAllDrives=true&fields=id,name,webViewLink,mimeType");
  }

  // ---------------- Photos (Picker API: she picks photos, Jayvis can then use them) ----------------
  const PK = "https://photospicker.googleapis.com/v1";
  async function photosPick() {
    const s = await api(PK + "/sessions", { method: "POST", body: "{}" });
    store.set("photos-session", { id: s.id, at: Date.now() });
    return { sessionId: s.id, pickerUri: s.pickerUri };
  }
  async function photosPicked({ sessionId } = {}) {
    const id = sessionId || (store.get("photos-session", {}) || {}).id;
    if (!id) return { ready: false, items: [] };
    const s = await api(PK + "/sessions/" + encodeURIComponent(id));
    if (!s.mediaItemsSet) return { ready: false, items: [] };
    const j = await api(PK + "/mediaItems?" + new URLSearchParams({ sessionId: id, pageSize: "100" }));
    return { ready: true, items: (j.mediaItems || []).map((m) => ({ id: m.id, created: m.createTime, type: m.type, name: m.mediaFile && m.mediaFile.filename, mimeType: m.mediaFile && m.mediaFile.mimeType })) };
  }

  // ---------------- YouTube ----------------
  const YT = "https://www.googleapis.com/youtube/v3";
  async function youtubeLiked({ max = 10 } = {}) {
    const j = await api(YT + "/videos?" + new URLSearchParams({ part: "snippet", myRating: "like", maxResults: String(max) }));
    return (j.items || []).map((v) => ({ title: v.snippet.title, channel: v.snippet.channelTitle, url: "https://youtu.be/" + v.id }));
  }
  async function youtubeSubs({ max = 25 } = {}) {
    const j = await api(YT + "/subscriptions?" + new URLSearchParams({ part: "snippet", mine: "true", maxResults: String(max), order: "relevance" }));
    return (j.items || []).map((s) => ({ title: s.snippet.title, url: "https://www.youtube.com/channel/" + s.snippet.resourceId.channelId }));
  }
  async function youtubeSearch({ query, max = 5 }) {
    const j = await api(YT + "/search?" + new URLSearchParams({ part: "snippet", q: query, type: "video", maxResults: String(max), regionCode: "IN" }));
    return (j.items || []).map((v) => ({ title: v.snippet.title, channel: v.snippet.channelTitle, url: "https://youtu.be/" + v.id.videoId }));
  }

  function status() {
    const t = tokens();
    const out = {};
    for (const s of Object.keys(GOOGLE_SERVICES)) out[s] = { connected: !!t && hasService(s), account: t && t.email };
    return { configured, ...out };
  }

  return { configured, authUrl, exchange, disconnect, status, hasService, api,
           mailList, mailRead, mailSend, mailDraft, replyContext, contacts,
           driveFind, driveRecent, driveRename, driveShare, driveFile,
           photosPick, photosPicked, youtubeLiked, youtubeSubs, youtubeSearch, _mime: mime };
}
