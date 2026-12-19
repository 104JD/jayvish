// The hub's brain: one /api/call action list that the Jayvis 4U app uses for everything.
import { buildDirectory, resolve, vocabulary } from "./contacts.js";

export function createHub({ google, linkedin, whatsapp, drafts, stt, understand }) {
  let dirCache = { at: 0, list: [] };

  async function directory(force = false) {
    if (!force && Date.now() - dirCache.at < 60 * 1000) return dirCache.list;
    let g = [];
    try { if (google.hasService("contacts")) g = await google.contacts(); } catch { /* keep going without Google */ }
    dirCache = { at: Date.now(), list: buildDirectory([whatsapp.directoryEntries(), g]) };
    return dirCache.list;
  }

  const runners = {
    wa: (p) => whatsapp.send(p),
    mail: (p) => google.mailSend(p),
    "drive.rename": (p) => google.driveRename(p),
    "drive.share": (p) => google.driveShare(p),
    linkedin: (p) => linkedin.post(p)
  };
  const altRunners = { mail: (p) => google.mailDraft(p) };

  function pickResult(r, need) {
    if (r.match) return { ok: true, contact: r.match };
    return { ok: false, needChoice: r.candidates.length > 0, candidates: r.candidates.map((c) => ({ name: c.name, phone: c.phone, email: c.email, waJid: c.waJid })), need };
  }

  const mask = (phone) => phone ? "+" + phone.slice(0, 2) + " " + phone.slice(2, 4) + "•••• " + phone.slice(-4) : "";

  const actions = {
    ping: async () => ({ pong: true }),

    // ---- contacts (automatic, from connected services) ----
    "contacts.resolve": async ({ name, need }) => pickResult(resolve(await directory(), name, need), need),
    "contacts.vocabulary": async () => vocabulary(await directory()),
    "contacts.count": async () => (await directory(true)).length,

    // ---- WhatsApp ----
    "wa.chats": async ({ max = 8, unreadOnly = false } = {}) => whatsapp.chats({ max, unreadOnly }),
    "wa.read": async ({ contact, jid, max = 5 }) => {
      if (!jid && contact) {
        const r = pickResult(resolve(await directory(), contact, "phone"), "phone");
        if (!r.ok) return r;
        jid = r.contact.waJid || r.contact.phone + "@s.whatsapp.net";
        return { ok: true, name: r.contact.name, messages: whatsapp.messages({ jid, max }) };
      }
      if (jid) return { ok: true, name: whatsapp.nameOf(jid), messages: whatsapp.messages({ jid, max }) };
      return { ok: true, chats: whatsapp.chats({ max }) };
    },
    "wa.prepare": async ({ contact, jid, phone, message }) => {
      if (!String(message || "").trim()) throw new Error("message is empty");
      let to;
      if (jid) {
        const known = (await directory()).find((c) => c.waJid === jid);
        to = { name: known ? known.name : whatsapp.nameOf(jid), waJid: jid, phone: jid.split("@")[0] };
      }
      else {
        const r = pickResult(resolve(await directory(), phone || contact, "phone"), "phone");
        if (!r.ok) return r;
        to = r.contact;
      }
      const target = to.waJid || to.phone + "@s.whatsapp.net";
      const d = drafts.create("wa", { jid: target, text: String(message).trim() },
        { channel: "WhatsApp", to: to.name, detail: target.endsWith("@g.us") ? "group" : mask(to.phone), body: String(message).trim() });
      return { ok: true, ...d };
    },

    // ---- Gmail ----
    "mail.list": (p) => google.mailList(p || {}),
    "mail.read": (p) => google.mailRead(p),
    "mail.prepare": async ({ to, subject, body, threadId }) => {
      if (!String(body || "").trim()) throw new Error("mail body is empty");
      let payload, preview;
      if (threadId) {
        const ctx = await google.replyContext(threadId);
        payload = { ...ctx, body };
        preview = { channel: "Email reply", to: ctx.to, subject: ctx.subject, body };
      } else {
        const r = pickResult(resolve(await directory(), to, "email"), "email");
        if (!r.ok) return r;
        const addr = r.contact.name && r.contact.name !== r.contact.email ? `${r.contact.name} <${r.contact.email}>` : r.contact.email;
        payload = { to: addr, subject: subject || "Update", body };
        preview = { channel: "Email", to: addr, subject: payload.subject, body };
      }
      return { ok: true, ...drafts.create("mail", payload, preview), canSaveDraft: true };
    },

    // ---- Drive ----
    "drive.find": (p) => google.driveFind(p),
    "drive.recent": (p) => google.driveRecent(p || {}),
    "drive.prepareRename": async ({ from, id, to }) => {
      const f = id ? await google.driveFile({ id }) : (await google.driveFind({ query: from, max: 1 }))[0];
      if (!f) return { ok: false, notFound: true };
      return { ok: true, ...drafts.create("drive.rename", { id: f.id, name: to }, { channel: "Drive rename", to: f.name, body: "Naya naam: " + to }) };
    },
    "drive.prepareShare": async ({ file, id, to, role }) => {
      const r = pickResult(resolve(await directory(), to, "email"), "email");
      if (!r.ok) return r;
      const f = id ? await google.driveFile({ id }) : (await google.driveFind({ query: file, max: 1 }))[0];
      if (!f) return { ok: false, notFound: true };
      return { ok: true, ...drafts.create("drive.share", { id: f.id, email: r.contact.email, role },
        { channel: "Drive share", to: r.contact.name + " <" + r.contact.email + ">", body: `"${f.name}" — ${role === "writer" ? "edit" : "view"} access` }) };
    },

    // ---- Photos / YouTube ----
    "photos.pick": () => google.photosPick(),
    "photos.picked": (p) => google.photosPicked(p || {}),
    "youtube.liked": (p) => google.youtubeLiked(p || {}),
    "youtube.subs": (p) => google.youtubeSubs(p || {}),
    "youtube.search": (p) => google.youtubeSearch(p),

    // ---- LinkedIn ----
    "linkedin.prepare": async ({ text }) => ({ ok: true, ...drafts.create("linkedin", { text }, { channel: "LinkedIn post", to: "Public", body: text }) }),

    // ---- the only way anything goes out ----
    "draft.send": ({ draftId, confirm }) => drafts.send(draftId, confirm, runners),
    "draft.saveAsDraft": ({ draftId, confirm }) => drafts.send(draftId, confirm, altRunners),
    "draft.cancel": async ({ draftId }) => { drafts.cancel(draftId); return { cancelled: true }; },

    schedule: async () => { throw Object.assign(new Error("Timetable comes from the Apps Script backend (Settings > Advanced)"), { code: "UNSUPPORTED" }); }
  };

  async function call(action, params) {
    const fn = actions[action];
    if (!fn) throw Object.assign(new Error("unknown action " + action), { code: "UNKNOWN" });
    return fn(params || {});
  }

  async function transcribe(buf, mime, lang) {
    let keyterms = [];
    try { keyterms = vocabulary(await directory()); } catch { /* names are a bonus */ }
    return stt.transcribe(buf, mime, { lang, keyterms: ["Jayvis", ...keyterms].slice(0, 50) });
  }

  async function interpret(text, ctx = {}) {
    const dir = await directory().catch(() => []);
    const names = dir.slice().sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0)).map((c) => c.name);
    return understand.understand(text, { ...ctx, contacts: names });
  }

  return { call, transcribe, interpret, directory, actions };
}
