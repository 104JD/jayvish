// WhatsApp: linked like WhatsApp Web (Linked devices). Two ways to link:
//   - on the same phone: enter your number, get an 8-letter code, type it in WhatsApp
//   - from another screen (iPad): scan the QR with your phone
// After linking, chats and contacts sync in automatically and stay on the hub's disk.
// Nothing is sent except through drafts.js (full draft shown + explicit YES).
import path from "node:path";
import fs from "node:fs";
import QRCode from "qrcode";

const MAX_PER_CHAT = 200;

function tsOf(x) {
  if (x == null) return 0;
  if (typeof x === "object") return x.toNumber ? x.toNumber() : Number(x.low || 0);
  return Number(x) || 0;
}
export function textOf(message) {
  const m = message || {};
  const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.documentWithCaptionMessage?.message;
  if (inner) return textOf(inner);
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage) return "[photo]" + (m.imageMessage.caption ? " " + m.imageMessage.caption : "");
  if (m.videoMessage) return "[video]" + (m.videoMessage.caption ? " " + m.videoMessage.caption : "");
  if (m.documentMessage) return "[file] " + (m.documentMessage.fileName || m.documentMessage.caption || "");
  if (m.audioMessage) return "[voice note]";
  if (m.stickerMessage) return "[sticker]";
  if (m.contactMessage) return "[contact] " + (m.contactMessage.displayName || "");
  if (m.locationMessage) return "[location]";
  if (m.reactionMessage) return null;            // reactions are not chat lines
  if (m.protocolMessage) return null;
  return null;
}

export function createWhatsApp({ store, dataDir, loadBaileys = () => import("baileys"), logger }) {
  const authDir = path.join(dataDir, "wa-auth");
  let sock = null, B = null;
  let state = fs.existsSync(path.join(authDir, "creds.json")) ? "connecting" : "disconnected";
  let qr = null, qrDataUrl = null, pairingCode = null, wantPhone = null, me = null, lastError = null;
  let retry = 0, retryTimer = null, saveTimer = null, starting = false;

  // data: { contacts: {jid: {name, notify, phone}}, chats: {jid: {name, lastTs, unread}}, messages: {jid: [...]}, lid: {lidJid: pnJid} }
  const data = store.get("wa-data", null) || { contacts: {}, chats: {}, messages: {}, lid: {} };
  data.lid = data.lid || {};

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => store.set("wa-data", data), 5000);
  }
  function norm(jid) {
    if (!jid) return jid;
    jid = String(jid).replace(/:\d+@/, "@");
    if (jid.endsWith("@lid") && data.lid[jid]) return data.lid[jid];
    return jid;
  }
  function upsertContact(c) {
    if (c.lid && c.phoneNumber) data.lid[c.lid] = norm(c.phoneNumber);
    const id = norm(c.phoneNumber || c.id);
    if (!id || id.endsWith("@g.us") || id === "status@broadcast") return;
    const cur = data.contacts[id] || {};
    if (c.name) cur.name = c.name;
    if (c.notify) cur.notify = c.notify;
    if (c.verifiedName && !cur.name) cur.notify = cur.notify || c.verifiedName;
    if (id.endsWith("@s.whatsapp.net")) cur.phone = id.split("@")[0];
    data.contacts[id] = cur;
  }
  // prefer the phone-number form of an id (…@s.whatsapp.net) over the hidden @lid form
  function pickPn(a, b) {
    if (a && String(a).endsWith("@s.whatsapp.net")) return a;
    if (b && String(b).endsWith("@s.whatsapp.net")) return b;
    return a || b;
  }
  function addMessage(msg) {
    const jid = norm(pickPn(msg.key?.remoteJid, msg.key?.remoteJidAlt));
    if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter")) return;
    const text = textOf(msg.message);
    if (text == null) return;
    const list = data.messages[jid] || (data.messages[jid] = []);
    const id = msg.key.id;
    if (list.some((m) => m.id === id)) return;
    const ts = tsOf(msg.messageTimestamp);
    const sender = msg.key.fromMe ? "me" : norm(pickPn(msg.key.participant, msg.key.participantAlt) || jid);
    if (!msg.key.fromMe && msg.pushName && sender && !sender.endsWith("@g.us")) {
      const c = data.contacts[sender] || {};
      if (!c.notify) { c.notify = msg.pushName; if (sender.endsWith("@s.whatsapp.net")) c.phone = sender.split("@")[0]; data.contacts[sender] = c; }
    }
    list.push({ id, fromMe: !!msg.key.fromMe, sender, text, ts });
    list.sort((a, b) => a.ts - b.ts);
    if (list.length > MAX_PER_CHAT) list.splice(0, list.length - MAX_PER_CHAT);
    const chat = data.chats[jid] || (data.chats[jid] = {});
    chat.lastTs = Math.max(chat.lastTs || 0, ts);
  }
  function upsertChat(c) {
    const jid = norm(c.id);
    if (!jid || jid === "status@broadcast") return;
    const cur = data.chats[jid] || {};
    if (c.name) cur.name = c.name;
    if (c.unreadCount != null) cur.unread = c.unreadCount;
    const t = tsOf(c.conversationTimestamp) || c.lastMessageRecvTimestamp;
    if (t) cur.lastTs = Math.max(cur.lastTs || 0, t);
    data.chats[jid] = cur;
  }

  async function start({ phone } = {}) {
    if (starting) { if (phone) wantPhone = String(phone).replace(/\D/g, ""); return status(); }
    starting = true;
    try {
      if (phone) { wantPhone = String(phone).replace(/\D/g, ""); if (wantPhone.length === 10) wantPhone = "91" + wantPhone; }
      B = B || await loadBaileys();
      const makeWASocket = B.default || B.makeWASocket;
      const { state: auth, saveCreds } = await B.useMultiFileAuthState(authDir);
      if (sock) { try { sock.end(undefined); } catch { /* old socket */ } }
      pairingCode = null; qr = null; qrDataUrl = null;
      state = "connecting";
      let version;
      try { version = (await B.fetchLatestBaileysVersion()).version; } catch { /* use built-in */ }
      sock = makeWASocket({
        auth, version, logger, printQRInTerminal: false,
        browser: B.Browsers.ubuntu("Chrome"),
        markOnlineOnConnect: false,          // her phone keeps getting notifications
        syncFullHistory: true
      });
      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", async (u) => {
        if (u.qr) {
          qr = u.qr; state = "waiting";
          try { qrDataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 320 }); } catch { qrDataUrl = null; }
          if (wantPhone && !auth.creds.registered && !pairingCode) {
            try { pairingCode = await sock.requestPairingCode(wantPhone); } catch (e) { lastError = "Code nahi bana: " + e.message; }
          }
        }
        if (u.connection === "open") {
          state = "connected"; retry = 0; qr = qrDataUrl = pairingCode = null; wantPhone = null; lastError = null;
          me = sock.user ? { id: norm(sock.user.id), name: sock.user.name } : null;
        }
        if (u.connection === "close") {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          if (code === B.DisconnectReason.loggedOut) {
            state = "disconnected"; me = null;
            fs.rmSync(authDir, { recursive: true, force: true });
            lastError = "WhatsApp se logout ho gaya. Dobara Connect kijiye.";
            return;
          }
          state = "connecting";
          clearTimeout(retryTimer);
          retry = Math.min(retry + 1, 8);
          retryTimer = setTimeout(() => start().catch((e) => { lastError = e.message; }), Math.min(60000, 1500 * 2 ** retry));
        }
      });
      sock.ev.on("messaging-history.set", ({ chats, contacts, messages, lidPnMappings }) => {
        for (const m of lidPnMappings || []) data.lid[m.lid] = norm(m.pn);
        (contacts || []).forEach(upsertContact); (chats || []).forEach(upsertChat); (messages || []).forEach(addMessage);
        saveSoon();
      });
      sock.ev.on("lid-mapping.update", (m) => { if (m && m.lid && m.pn) { data.lid[m.lid] = norm(m.pn); saveSoon(); } });
      sock.ev.on("contacts.upsert", (cs) => { cs.forEach(upsertContact); saveSoon(); });
      sock.ev.on("contacts.update", (cs) => { cs.forEach(upsertContact); saveSoon(); });
      sock.ev.on("chats.upsert", (cs) => { cs.forEach(upsertChat); saveSoon(); });
      sock.ev.on("chats.update", (cs) => { cs.forEach(upsertChat); saveSoon(); });
      sock.ev.on("messages.upsert", ({ messages }) => { (messages || []).forEach(addMessage); saveSoon(); });
    } finally { starting = false; }
    return status();
  }

  function nameOf(jid) {
    const c = data.contacts[jid] || {};
    const chat = data.chats[jid] || {};
    return c.name || chat.name || c.notify || (jid.endsWith("@s.whatsapp.net") ? "+" + jid.split("@")[0] : jid);
  }

  // For the shared address book
  function directoryEntries() {
    const out = [];
    for (const [jid, c] of Object.entries(data.contacts)) {
      if (!jid.endsWith("@s.whatsapp.net")) continue;
      const name = c.name || c.notify;
      if (name) out.push({ name, phone: c.phone, waJid: jid, source: "whatsapp", lastTs: (data.chats[jid] || {}).lastTs || 0 });
    }
    for (const [jid, ch] of Object.entries(data.chats)) {
      if (ch.name && jid.endsWith("@g.us")) out.push({ name: ch.name, waJid: jid, source: "whatsapp-group", lastTs: ch.lastTs || 0 });
    }
    return out;
  }

  function chats({ max = 10, unreadOnly = false } = {}) {
    return Object.entries(data.chats).filter(([, c]) => !unreadOnly || c.unread > 0)
      .sort((a, b) => (b[1].lastTs || 0) - (a[1].lastTs || 0)).slice(0, max)
      .map(([jid, c]) => {
        const last = (data.messages[jid] || []).slice(-1)[0];
        return { jid, name: nameOf(jid), unread: c.unread || 0, lastTs: c.lastTs || 0, last: last ? (last.fromMe ? "Aap: " : "") + last.text : "" };
      });
  }
  function messages({ jid, max = 10 }) {
    return (data.messages[norm(jid)] || []).slice(-max).map((m) => ({ ...m, from: m.fromMe ? "Aap" : nameOf(m.sender) }));
  }
  async function send({ jid, text }) {
    if (state !== "connected" || !sock) throw Object.assign(new Error("WhatsApp connected nahi hai"), { code: "NOT_CONNECTED" });
    const r = await sock.sendMessage(jid, { text });
    if (r) addMessage(r);
    saveSoon();
    return { id: r && r.key && r.key.id };
  }
  async function logout() {
    try { if (sock) await sock.logout(); } catch { /* already gone */ }
    sock = null; state = "disconnected"; me = null;
    fs.rmSync(authDir, { recursive: true, force: true });
    store.del("wa-data");
    data.contacts = {}; data.chats = {}; data.messages = {}; data.lid = {};
  }
  function status() {
    return { state, connected: state === "connected", qr: qrDataUrl, pairingCode, account: me && (me.name || me.id),
             contacts: Object.keys(data.contacts).length, chats: Object.keys(data.chats).length, error: lastError };
  }
  // resume an existing session after a restart
  function resume() { if (fs.existsSync(path.join(authDir, "creds.json"))) start().catch((e) => { lastError = e.message; }); }

  return { start, resume, status, chats, messages, send, logout, directoryEntries, nameOf,
           _data: data, _ingest: { upsertContact, upsertChat, addMessage } };
}
