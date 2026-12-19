// Small encrypted key -> JSON store on disk (AES-256-GCM). Tokens never sit in plain text.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function createStore(dir, secret) {
  fs.mkdirSync(dir, { recursive: true });
  const key = crypto.createHash("sha256").update("jayvis-hub:" + secret).digest();
  const file = (name) => path.join(dir, name.replace(/[^a-z0-9_-]/gi, "_") + ".json.enc");
  const cache = new Map();

  function encrypt(obj) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), data]);
  }
  function decrypt(buf) {
    const d = crypto.createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
  }

  return {
    get(name, fallback = null) {
      if (cache.has(name)) return cache.get(name);
      let v = fallback;
      try { v = decrypt(fs.readFileSync(file(name))); } catch { /* missing or unreadable */ }
      cache.set(name, v);
      return v;
    },
    set(name, value) {
      cache.set(name, value);
      const f = file(name), tmp = f + ".tmp";
      fs.writeFileSync(tmp, encrypt(value), { mode: 0o600 });
      fs.renameSync(tmp, f);
    },
    del(name) {
      cache.delete(name);
      try { fs.unlinkSync(file(name)); } catch { /* already gone */ }
    },
    dir
  };
}
