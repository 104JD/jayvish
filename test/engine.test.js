// Run: node --test test/
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../engine.js");

function fakeHub(people) {
  const calls = [], sent = [];
  const drafts = {};
  let n = 0;
  const backend = {
    calls, sent,
    call(action, params) {
      calls.push([action, params]);
      if (action === "wa.prepare") {
        const q = (params.contact || "").toLowerCase();
        const hits = params.jid ? people.filter((p) => p.waJid === params.jid) : people.filter((p) => p.name.toLowerCase().startsWith(q));
        if (hits.length !== 1) return Promise.resolve({ ok: false, needChoice: hits.length > 1, candidates: hits });
        const id = "d" + (++n);
        drafts[id] = { jid: hits[0].waJid, text: params.message };
        return Promise.resolve({ ok: true, draftId: id, kind: "wa", preview: { channel: "WhatsApp", to: hits[0].name, detail: "+91 98•••• 3210", body: params.message } });
      }
      if (action === "draft.send") {
        if (params.confirm !== "YES" || !drafts[params.draftId]) return Promise.reject(new Error("no"));
        sent.push(drafts[params.draftId]); delete drafts[params.draftId];
        return Promise.resolve({ id: "x" });
      }
      if (action === "draft.cancel") { delete drafts[params.draftId]; return Promise.resolve({}); }
      if (action === "wa.chats") return Promise.resolve([{ name: "Ajay Kumar", unread: 2, last: "Ma'am notes?" }]);
      return Promise.reject(Object.assign(new Error("NOT_CONNECTED"), { code: "NOT_CONNECTED" }));
    }
  };
  return backend;
}
const PEOPLE = [{ name: "Ajay Kumar", waJid: "919876543210@s.whatsapp.net", phone: "919876543210" },
                { name: "Ajay Sir", waJid: "919111111111@s.whatsapp.net", phone: "919111111111" },
                { name: "Riya Sharma", waJid: "919999911111@s.whatsapp.net", phone: "919999911111" }];
const services = () => ({ whatsapp: { connected: true }, gmail: { connected: false } });

test("misheard sentence fixed by the hub model, full draft shown, sent only after haan", async () => {
  const backend = fakeHub(PEOPLE);
  const understand = async (text) => text === "higher day" ? { intent: "whatsapp.send", slots: { contact: "Riya Sharma", message: "Hi" }, heardAs: "hi to Riya" } : null;
  const e = E.createEngine({ backend, services, understand });
  let r = await e.handle("higher day", { wake: false });
  assert.equal(r.heardAs, "hi to Riya");
  assert.ok(r.pending, "waits for confirmation");
  assert.equal(r.draft.to, "Riya Sharma (+91 98•••• 3210)");
  assert.equal(r.draft.body, "Hi");
  assert.equal(backend.sent.length, 0);
  r = await e.handle("haan bhej do", { wake: false });
  assert.equal(r.say, "WhatsApp message bhej diya.");
  assert.deepEqual(backend.sent, [{ jid: "919999911111@s.whatsapp.net", text: "Hi" }]);
});

test("two people called Ajay: choose by saying 'doosra', then confirm", async () => {
  const backend = fakeHub(PEOPLE);
  const e = E.createEngine({ backend, services });
  let r = await e.handle("Ajay ko WhatsApp karo ki kal class 9 baje hai", { wake: false });
  assert.deepEqual(r.choices, ["Ajay Kumar (+91 ••• 3210)", "Ajay Sir (+91 ••• 1111)"]);
  r = await e.handle("doosra", { wake: false });
  assert.equal(r.draft.to.startsWith("Ajay Sir"), true);
  assert.equal(r.draft.body, "kal class 9 baje hai");
  r = await e.handle("nahi", { wake: false });
  assert.equal(backend.sent.length, 0);
  assert.ok(backend.calls.some((c) => c[0] === "draft.cancel"));
});

test("the model can never say yes on her behalf", async () => {
  const backend = fakeHub(PEOPLE);
  const understand = async (t) => t === "hi to riya" ? { intent: "whatsapp.send", slots: { contact: "riya", message: "Hi" } } : { intent: "confirm.yes", slots: {} };
  const e = E.createEngine({ backend, services, understand });
  await e.handle("hi to riya", { wake: false });
  const r = await e.handle("chalo theek hai yaar dekh lo", { wake: false });
  assert.equal(backend.sent.length, 0);
  assert.match(r.say, /haan ya nahi|cancel/i);
});

test("tap a name, then tap Confirm", async () => {
  const backend = fakeHub(PEOPLE);
  const e = E.createEngine({ backend, services });
  await e.handle("hi to ajay", { wake: false });
  const r = await e.choose(0);
  assert.equal(r.draft.body, "Hi");
  await e.confirm();
  assert.deepEqual(backend.sent, [{ jid: "919876543210@s.whatsapp.net", text: "Hi" }]);
});

test("without the hub, WhatsApp still opens with the text filled in (no saved contacts needed)", async () => {
  const e = E.createEngine({});
  let r = await e.handle("Riya ko bolo kal test hai", { wake: false });
  assert.ok(r.pending);
  r = await e.confirm();
  assert.match(r.open, /^https:\/\/wa\.me\/\?text=kal%20test%20hai$/);
});

test("Gmail not connected -> one-tap connect hint", async () => {
  const e = E.createEngine({ backend: fakeHub(PEOPLE), services });
  const r = await e.handle("mere naye mails dikhao", { wake: false });
  assert.equal(r.connectNeeded, "Gmail");
});

test("unread WhatsApp chats", async () => {
  const understand = async () => ({ intent: "whatsapp.unread", slots: {} });
  const e = E.createEngine({ backend: fakeHub(PEOPLE), services, understand });
  const r = await e.handle("kiske naye whatsapp aaye hain", { wake: false });
  assert.match(r.say, /Ajay Kumar \(2\)/);
});
