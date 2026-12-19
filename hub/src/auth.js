// Linking a phone / iPad to the hub: type the SETUP_PIN once, get a device token.
import crypto from "node:crypto";

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

export function createAuth(store, pin) {
  const fails = new Map();   // ip -> {n, until}
  // Every device link is tied to the current PIN: changing SETUP_PIN logs out all devices.
  const pinTag = sha("pin:" + (pin || "")).slice(0, 16);

  function devices() { return store.get("devices", []) || []; }

  function checkPin(ip, given) {
    const f = fails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return { ok: false, error: "Bahut galat try. 15 minute baad koshish kijiye." };
    const a = Buffer.from(sha(given || "")), b = Buffer.from(sha(pin || "\0"));
    if (!pin || !crypto.timingSafeEqual(a, b)) {
      f.n += 1;
      if (f.n >= 5) { f.until = Date.now() + 15 * 60 * 1000; f.n = 0; }
      fails.set(ip, f);
      return { ok: false, error: "PIN galat hai." };
    }
    fails.delete(ip);
    return { ok: true };
  }

  function issue(label) {
    const token = crypto.randomBytes(32).toString("base64url");
    const list = devices();
    list.push({ id: crypto.randomBytes(6).toString("hex"), hash: sha(token), label: String(label || "device").slice(0, 60), pinTag, created: Date.now() });
    store.set("devices", list.slice(-10));
    return token;
  }

  function verify(token) {
    if (!token) return null;
    const h = sha(token);
    return devices().find((d) => d.hash === h && d.pinTag === pinTag) || null;
  }

  function middleware(req, res, next) {
    const m = /^Bearer\s+(.+)$/i.exec(req.get("authorization") || "");
    const dev = verify(m && m[1]);
    if (!dev) return res.status(401).json({ ok: false, error: "not linked", relink: true });
    req.device = dev;
    next();
  }

  function revokeAll() { store.set("devices", []); }

  return { checkPin, issue, verify, middleware, devices, revokeAll };
}
