// Jayvis 4U hub — the small always-on server behind the one-tap Connect buttons.
import express from "express";
import crypto from "node:crypto";
import pino from "pino";
import { config, allowedOrigins, problems } from "./config.js";
import { createStore } from "./store.js";
import { createAuth } from "./auth.js";
import { createDrafts } from "./drafts.js";
import { createGoogle, GOOGLE_SERVICES } from "./google.js";
import { createLinkedIn } from "./linkedin.js";
import { createWhatsApp } from "./whatsapp.js";
import { createStt } from "./stt.js";
import { createUnderstand } from "./understand.js";
import { createHub } from "./hub.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function createApp(deps = {}) {
  const cfg = deps.config || config;
  const store = deps.store || createStore(cfg.dataDir, cfg.secretKey);
  const auth = createAuth(store, cfg.setupPin);
  const drafts = deps.drafts || createDrafts();
  const google = deps.google || createGoogle({ config: cfg, store });
  const linkedin = deps.linkedin || createLinkedIn({ config: cfg, store });
  const whatsapp = deps.whatsapp || createWhatsApp({ store, dataDir: cfg.dataDir, logger: pino({ level: "warn" }) });
  const stt = deps.stt || createStt({ config: cfg });
  const understand = deps.understand || createUnderstand({ config: cfg });
  const hub = createHub({ google, linkedin, whatsapp, drafts, stt, understand });
  const origins = deps.origins || allowedOrigins();
  const oauthStates = new Map();   // state -> {service, expires}

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // CORS: only the Jayvis 4U app may call the API
  app.use("/api", (req, res, next) => {
    const o = req.get("origin");
    if (o && origins.includes(o)) {
      res.set("Access-Control-Allow-Origin", o);
      res.set("Vary", "Origin");
      res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.set("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  const page = (title, body) => `<!doctype html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#f1f5f9;margin:0;padding:24px;display:flex;justify-content:center}
main{max-width:420px;width:100%}h1{font-size:1.5rem}input,button{font-size:1.2rem;padding:14px;border-radius:12px;width:100%;box-sizing:border-box;margin:8px 0}
input{border:1px solid #334155;background:#1e293b;color:#f1f5f9}button{border:0;background:#38bdf8;color:#082f49;font-weight:700}.err{color:#f87171}.muted{color:#94a3b8}</style></head>
<body><main>${body}</main></body></html>`;

  // ---------- linking a phone / iPad ----------
  app.get("/", (req, res) => {
    const issues = problems();
    if (issues.length && !deps.config) return res.send(page("Jayvis hub", `<h1>Jayvis hub needs setup</h1><ul>${issues.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`));
    res.send(page("Link Jayvis 4U", `<h1>Jayvis 4U hub</h1><p class="muted">Is phone/iPad ko link karne ke liye apna Setup PIN daaliye.</p>
<form method="post" action="/link"><input name="pin" type="password" inputmode="numeric" autocomplete="one-time-code" placeholder="Setup PIN" required autofocus>
<input type="hidden" name="label" id="label"><button>Link karo</button></form>
<script>document.getElementById('label').value=(navigator.userAgent.match(/iPad|iPhone|Android[^;)]*/)||['device'])[0]</script>`));
  });
  app.post("/link", express.urlencoded({ extended: false, limit: "4kb" }), (req, res) => {
    const r = auth.checkPin(req.ip, req.body.pin);
    if (!r.ok) return res.status(401).send(page("Link Jayvis 4U", `<h1>Jayvis 4U hub</h1><p class="err">${esc(r.error)}</p><a href="/" style="color:#38bdf8">Dobara try kijiye</a>`));
    const token = auth.issue(req.body.label);
    // token travels in the #fragment, which browsers never send to any server
    res.redirect(303, cfg.appUrl + "#hub=" + encodeURIComponent(cfg.publicUrl) + "&token=" + encodeURIComponent(token));
  });
  app.get("/health", (req, res) => res.json({ ok: true }));

  // ---------- OAuth callbacks (top-level browser redirects) ----------
  function back(res, frag) { res.redirect(303, cfg.appUrl + "#" + frag); }
  function takeState(state) {
    const s = oauthStates.get(state);
    oauthStates.delete(state);
    return s && s.expires > Date.now() ? s : null;
  }
  app.get("/oauth/google/callback", async (req, res) => {
    const s = takeState(req.query.state);
    if (!s) return back(res, "connect_error=" + encodeURIComponent("Link purana ho gaya, dobara Connect dabaiye"));
    if (req.query.error) return back(res, "connect_error=" + encodeURIComponent("Google: " + req.query.error));
    try { await google.exchange(String(req.query.code)); back(res, "connected=" + encodeURIComponent(s.service)); }
    catch (e) { back(res, "connect_error=" + encodeURIComponent(e.message)); }
  });
  app.get("/oauth/linkedin/callback", async (req, res) => {
    const s = takeState(req.query.state);
    if (!s) return back(res, "connect_error=" + encodeURIComponent("Link purana ho gaya, dobara Connect dabaiye"));
    if (req.query.error) return back(res, "connect_error=" + encodeURIComponent("LinkedIn: " + req.query.error));
    try { await linkedin.exchange(String(req.query.code)); back(res, "connected=linkedin"); }
    catch (e) { back(res, "connect_error=" + encodeURIComponent(e.message)); }
  });

  // ---------- API (needs the device token) ----------
  const api = express.Router();
  api.use(auth.middleware);

  api.get("/status", async (req, res) => {
    const g = google.status(), w = whatsapp.status(), l = linkedin.status();
    res.json({ ok: true, data: {
      services: {
        whatsapp: { connected: w.connected, state: w.state, account: w.account, contacts: w.contacts, chats: w.chats },
        gmail: { ...g.gmail, configured: g.configured }, drive: { ...g.drive, configured: g.configured },
        photos: { ...g.photos, configured: g.configured }, youtube: { ...g.youtube, configured: g.configured },
        contacts: { ...g.contacts, configured: g.configured }, linkedin: l
      },
      speech: stt.provider, model: understand.provider
    } });
  });

  api.post("/connect/:service", express.json({ limit: "8kb" }), async (req, res) => {
    const svc = req.params.service;
    try {
      if (svc === "whatsapp") return res.json({ ok: true, data: await whatsapp.start({ phone: req.body && req.body.phone }) });
      const state = crypto.randomBytes(18).toString("base64url");
      oauthStates.set(state, { service: svc, expires: Date.now() + 10 * 60 * 1000 });
      if (svc === "linkedin") {
        if (!linkedin.configured) throw new Error("LinkedIn keys are not set on the hub yet (HUB-SETUP.md step 5)");
        return res.json({ ok: true, data: { url: linkedin.authUrl(state) } });
      }
      const services = svc === "google" ? Object.keys(GOOGLE_SERVICES) : [svc];
      if (!services.every((s) => GOOGLE_SERVICES[s])) throw new Error("unknown service " + svc);
      if (!google.configured) throw new Error("Google keys are not set on the hub yet (HUB-SETUP.md step 4)");
      res.json({ ok: true, data: { url: google.authUrl(services, state) } });
    } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
  });
  api.get("/whatsapp/status", (req, res) => res.json({ ok: true, data: whatsapp.status() }));
  api.post("/disconnect/:service", async (req, res) => {
    const svc = req.params.service;
    try {
      if (svc === "whatsapp") await whatsapp.logout();
      else if (svc === "linkedin") linkedin.disconnect();
      else await google.disconnect();   // Google is one sign-in for Gmail, Drive, Photos, YouTube
      res.json({ ok: true, data: { disconnected: svc } });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  api.post("/stt", express.raw({ type: () => true, limit: "8mb" }), async (req, res) => {
    try {
      const mime = String(req.get("content-type") || "audio/webm").split(";")[0];
      const r = await hub.transcribe(req.body, mime, String(req.query.lang || "hinglish"));
      res.json({ ok: true, data: r });
    } catch (e) { res.status(e.code === "NO_STT" ? 501 : 502).json({ ok: false, error: e.message, code: e.code }); }
  });

  api.post("/understand", express.json({ limit: "16kb" }), async (req, res) => {
    try {
      const b = req.body || {};
      res.json({ ok: true, data: await hub.interpret(String(b.text || ""), { pending: !!b.pending, choices: b.choices || [], batches: b.batches || [] }) });
    } catch (e) { res.json({ ok: true, data: null, warning: e.message }); }   // the app falls back to its own rules
  });

  api.post("/call", express.json({ limit: "64kb" }), async (req, res) => {
    const { action, params } = req.body || {};
    try { res.json({ ok: true, data: await hub.call(String(action), params) }); }
    catch (e) { res.status(e.code === "NOT_CONNECTED" ? 409 : 400).json({ ok: false, error: e.message, code: e.code || null }); }
  });

  app.use("/api", api);
  return { app, whatsapp, hub, auth, drafts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const issues = problems();
  if (issues.length) console.warn("Setup needed:\n - " + issues.join("\n - "));
  const { app, whatsapp } = createApp();
  whatsapp.resume();
  app.listen(config.port, () => console.log(`Jayvis hub on :${config.port}  public=${config.publicUrl}  app=${config.appUrl}`));
}
