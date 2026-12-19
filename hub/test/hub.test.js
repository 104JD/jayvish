import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { buildDirectory, resolve, soundKey, vocabulary } from "../src/contacts.js";
import { createDrafts } from "../src/drafts.js";
import { createStore } from "../src/store.js";
import { createApp } from "../src/server.js";
import { createWhatsApp, textOf } from "../src/whatsapp.js";
import { createGoogle } from "../src/google.js";
import { parseJsonLoose, createUnderstand } from "../src/understand.js";
import { createStt } from "../src/stt.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "jhub-"));

const DIR = buildDirectory([
  [{ name: "Ajay Kumar", phone: "9876543210", waJid: "919876543210@s.whatsapp.net", source: "whatsapp", lastTs: 1700000000 },
   { name: "Riya Sharma", phone: "+91 99999 11111", source: "whatsapp" },
   { name: "Shailja Ma'am", phone: "9811122233", source: "whatsapp" },
   { name: "Ajit Singh", phone: "9000000001", source: "whatsapp" }],
  [{ name: "Ajay Kumar", email: "ajay@example.com", source: "google" },
   { name: "Priya Verma", email: "priya@example.com", source: "google" }]
]);

test("directory merges WhatsApp phone and Google email for the same person", () => {
  const ajay = DIR.filter((c) => c.name === "Ajay Kumar");
  assert.equal(ajay.length, 1);
  assert.equal(ajay[0].phone, "919876543210");
  assert.equal(ajay[0].email, "ajay@example.com");
});

test("forgiving Indian-name matching", () => {
  for (const said of ["ajay", "Ajay ji", "ajai", "aajay", "a jay", "AJAY KUMAR"]) {
    const r = resolve(DIR, said, "phone");
    assert.equal(r.match && r.match.name, "Ajay Kumar", said);
  }
  assert.equal(resolve(DIR, "rhea", "phone").match.name, "Riya Sharma");
  assert.equal(resolve(DIR, "shelja", "phone").match.name, "Shailja Ma'am");
  assert.equal(resolve(DIR, "priya", "email").match.email, "priya@example.com");
  assert.equal(resolve(DIR, "priya", "phone").match, null);        // no WhatsApp number for Priya
  assert.equal(resolve(DIR, "zebra", "phone").match, null);
  assert.equal(resolve(DIR, "9876543210", "phone").match.waJid, "919876543210@s.whatsapp.net");
  assert.equal(soundKey("Ajay"), soundKey("Ajai"));
  assert.ok(vocabulary(DIR).includes("Ajay Kumar"));
});

test("drafts: nothing sends without YES, drafts are single use", async () => {
  const sent = [];
  const d = createDrafts();
  const runners = { wa: async (p) => { sent.push(p); return { id: "x" }; } };
  const a = d.create("wa", { jid: "1@s", text: "hi" }, { body: "hi" });
  await assert.rejects(d.send(a.draftId, "yes please", runners), /confirmation/);
  await assert.rejects(d.send("made-up", "YES", runners), /expired/);
  const b = d.create("wa", { jid: "1@s", text: "hi" }, { body: "hi" });
  await d.send(b.draftId, "YES", runners);
  await assert.rejects(d.send(b.draftId, "YES", runners), /expired|used/);
  assert.equal(sent.length, 1);
  let t = 0; const d2 = createDrafts(() => t);
  const c = d2.create("wa", {}, {}); t += 16 * 60 * 1000;
  await assert.rejects(d2.send(c.draftId, "YES", runners), /expired/);
});

test("store encrypts on disk", () => {
  const dir = tmp();
  const s = createStore(dir, "a-very-long-secret-key-for-tests");
  s.set("google", { refresh_token: "SECRET-REFRESH" });
  const raw = fs.readFileSync(path.join(dir, "google.json.enc"));
  assert.ok(!raw.toString("latin1").includes("SECRET-REFRESH"));
  const s2 = createStore(dir, "a-very-long-secret-key-for-tests");
  assert.equal(s2.get("google").refresh_token, "SECRET-REFRESH");
  const s3 = createStore(dir, "a-different-secret-key-xxxxxxxx");
  assert.equal(s3.get("google", null), null);
});

test("whatsapp history ingest builds contacts, chats and messages", () => {
  const dir = tmp();
  const wa = createWhatsApp({ store: createStore(dir, "a-very-long-secret-key-for-tests"), dataDir: dir, loadBaileys: async () => { throw new Error("not in tests"); } });
  wa._ingest.upsertContact({ id: "123@lid", lid: "123@lid", phoneNumber: "919876543210@s.whatsapp.net", name: "Ajay Kumar" });
  wa._ingest.upsertChat({ id: "919876543210@s.whatsapp.net", unreadCount: 2, conversationTimestamp: 1700000100 });
  wa._ingest.addMessage({ key: { remoteJid: "123@lid", remoteJidAlt: "919876543210@s.whatsapp.net", id: "m1", fromMe: false }, message: { conversation: "Ma'am kal class hai?" }, messageTimestamp: 1700000100, pushName: "Ajay" });
  wa._ingest.addMessage({ key: { remoteJid: "919876543210@s.whatsapp.net", id: "m2", fromMe: true }, message: { extendedTextMessage: { text: "Haan 9 baje" } }, messageTimestamp: { low: 1700000200, toNumber() { return 1700000200; } } });
  const msgs = wa.messages({ jid: "919876543210@s.whatsapp.net" });
  assert.deepEqual(msgs.map((m) => m.text), ["Ma'am kal class hai?", "Haan 9 baje"]);
  assert.equal(msgs[0].from, "Ajay Kumar");
  assert.equal(wa.chats()[0].unread, 2);
  assert.equal(wa.directoryEntries()[0].name, "Ajay Kumar");
  assert.equal(textOf({ imageMessage: { caption: "notes" } }), "[photo] notes");
  assert.equal(textOf({ reactionMessage: {} }), null);
});

test("gmail MIME encodes Hindi subject and body", () => {
  const g = createGoogle({ config: { publicUrl: "http://x", google: { id: "", secret: "" } }, store: createStore(tmp(), "a-very-long-secret-key-for-tests") });
  const raw = g._mime({ to: "a@b.c", subject: "कल test", body: "Namaste 🙏" });
  const txt = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  assert.match(txt, /Subject: =\?UTF-8\?B\?/);
  const body = txt.split("\r\n\r\n")[1].replace(/\r\n/g, "");
  assert.equal(Buffer.from(body, "base64").toString("utf8"), "Namaste 🙏");
});

test("understand: loose JSON and known intents only", async () => {
  assert.deepEqual(parseJsonLoose('```json\n{"intent":"x"}\n```'), { intent: "x" });
  const fake = async (url, init) => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ intent: "whatsapp.send", slots: { contact: "Ajay Kumar", message: "Hi" }, confidence: 0.9, heard_as: "hi to Ajay" }) }] } }] }) });
  const u = createUnderstand({ config: { geminiKey: "k", geminiModel: "m", ownerName: "Jaya" }, fetchFn: fake });
  const r = await u.understand("higher day", { contacts: ["Ajay Kumar"] });
  assert.equal(r.intent, "whatsapp.send"); assert.equal(r.slots.contact, "Ajay Kumar");
  assert.match(u._systemPrompt({ contacts: ["Ajay Kumar"] }), /CONTACTS: Ajay Kumar/);
  const bad = createUnderstand({ config: { geminiKey: "k", geminiModel: "m" }, fetchFn: async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"intent":"delete.everything"}' }] } }] }) }) });
  assert.equal(await bad.understand("x"), null);
});

test("stt sends Sarvam saaras:v4 translit with contact names as keyterms", async () => {
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ transcript: "Ajay ko bolo kal class hai", language_code: "hi-IN" }) }; };
  const s = createStt({ config: { sarvamKey: "k" }, fetchFn: fake });
  const r = await s.transcribe(Buffer.from([1, 2, 3]), "audio/webm", { lang: "hinglish", keyterms: ["Ajay Kumar"] });
  assert.equal(r.text, "Ajay ko bolo kal class hai");
  assert.equal(seen.url, "https://api.sarvam.ai/speech-to-text");
  assert.equal(seen.init.body.get("model"), "saaras:v4");
  assert.equal(seen.init.body.get("mode"), "translit");
  assert.deepEqual(JSON.parse(seen.init.body.get("keyterms")), ["Ajay Kumar"]);
});

// ---------------- HTTP end to end with fake services ----------------
async function startHub() {
  const dir = tmp();
  const cfg = { dataDir: dir, secretKey: "a-very-long-secret-key-for-tests", setupPin: "246810", publicUrl: "http://hub.test",
    appUrl: "https://104jd.github.io/jayvish/", google: { id: "", secret: "" }, linkedin: { id: "", secret: "" } };
  const sent = [];
  const whatsapp = {
    status: () => ({ state: "connected", connected: true, contacts: 2, chats: 1 }), start: async () => ({ state: "waiting", pairingCode: "ABCD1234" }),
    directoryEntries: () => [{ name: "Ajay Kumar", phone: "919876543210", waJid: "919876543210@s.whatsapp.net", source: "whatsapp" },
                             { name: "Ajay Sir", phone: "919111111111", waJid: "919111111111@s.whatsapp.net", source: "whatsapp" }],
    send: async (p) => { sent.push(p); return { id: "w1" }; }, chats: () => [], messages: () => [], nameOf: (j) => j, logout: async () => {}
  };
  const google = { status: () => ({ configured: false }), hasService: () => false, contacts: async () => [] };
  const linkedin = { status: () => ({ configured: false, connected: false }), configured: false };
  const stt = { provider: "sarvam", transcribe: async (buf, mime, o) => ({ text: "hi to ajay", keyterms: o.keyterms, bytes: buf.length, mime }) };
  const understand = { provider: null, understand: async () => null };
  const { app } = createApp({ config: cfg, google, linkedin, whatsapp, stt, understand, origins: ["https://104jd.github.io"] });
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + server.address().port;
  return { base, server, sent };
}

test("link with PIN, then only linked devices can use the API", async () => {
  const { base, server } = await startHub();
  try {
    let r = await fetch(base + "/api/status");
    assert.equal(r.status, 401);
    r = await fetch(base + "/link", { method: "POST", body: new URLSearchParams({ pin: "000000" }), redirect: "manual" });
    assert.equal(r.status, 401);
    r = await fetch(base + "/link", { method: "POST", body: new URLSearchParams({ pin: "246810", label: "iPad" }), redirect: "manual" });
    assert.equal(r.status, 303);
    const loc = r.headers.get("location");
    assert.match(loc, /^https:\/\/104jd\.github\.io\/jayvish\/#hub=/);
    const token = new URLSearchParams(loc.split("#")[1]).get("token");
    r = await fetch(base + "/api/status", { headers: { Authorization: "Bearer " + token, Origin: "https://104jd.github.io" } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), "https://104jd.github.io");
    const j = await r.json();
    assert.equal(j.data.services.whatsapp.connected, true);
    r = await fetch(base + "/api/status", { headers: { Authorization: "Bearer " + token, Origin: "https://evil.example" } });
    assert.equal(r.headers.get("access-control-allow-origin"), null);
  } finally { server.close(); }
});

test("WhatsApp: ambiguous name asks to choose; send only after draft + YES", async () => {
  const { base, server, sent } = await startHub();
  try {
    const link = await fetch(base + "/link", { method: "POST", body: new URLSearchParams({ pin: "246810" }), redirect: "manual" });
    const token = new URLSearchParams(link.headers.get("location").split("#")[1]).get("token");
    const call = async (action, params) => (await fetch(base + "/api/call", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ action, params }) })).json();

    let r = await call("wa.prepare", { contact: "ajay", message: "Hi" });
    assert.equal(r.data.ok, false);
    assert.equal(r.data.needChoice, true);
    assert.deepEqual(r.data.candidates.map((c) => c.name).sort(), ["Ajay Kumar", "Ajay Sir"]);

    r = await call("wa.prepare", { contact: "ajay kumar", message: "Hi" });
    assert.equal(r.data.ok, true);
    assert.equal(r.data.preview.to, "Ajay Kumar");
    assert.equal(r.data.preview.body, "Hi");
    assert.equal(sent.length, 0);

    const bad = await call("draft.send", { draftId: r.data.draftId });
    assert.equal(bad.ok, false);
    assert.equal(sent.length, 0);

    r = await call("wa.prepare", { jid: "919876543210@s.whatsapp.net", message: "Kal class 9 baje" });
    const ok = await call("draft.send", { draftId: r.data.draftId, confirm: "YES" });
    assert.equal(ok.ok, true);
    assert.deepEqual(sent, [{ jid: "919876543210@s.whatsapp.net", text: "Kal class 9 baje" }]);

    const stt = await (await fetch(base + "/api/stt?lang=hinglish", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "audio/webm;codecs=opus" }, body: Buffer.alloc(100) })).json();
    assert.equal(stt.data.text, "hi to ajay");
    assert.equal(stt.data.mime, "audio/webm");
    assert.ok(stt.data.keyterms.includes("Ajay Kumar"));
  } finally { server.close(); }
});

test("changing SETUP_PIN logs out every linked device", async () => {
  const { createAuth } = await import("../src/auth.js");
  const store = createStore(tmp(), "a-very-long-secret-key-for-tests");
  const a1 = createAuth(store, "111111");
  const tok = a1.issue("phone");
  assert.ok(a1.verify(tok));
  const a2 = createAuth(store, "222222");
  assert.equal(a2.verify(tok), null);
});
