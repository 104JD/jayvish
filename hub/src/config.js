// All settings come from environment variables (set once on Render / Railway / your server).
import path from "node:path";

const env = process.env;
const trimSlash = (s) => String(s || "").replace(/\/+$/, "");

export const config = {
  port: Number(env.PORT || 8787),
  // Public https address of this hub, e.g. https://jayvis-hub.onrender.com (used for OAuth redirects)
  publicUrl: trimSlash(env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || "http://localhost:8787"),
  // Where the Jayvis 4U app lives (GitHub Pages)
  appUrl: env.APP_URL || "https://104jd.github.io/jayvish/",
  dataDir: path.resolve(env.DATA_DIR || "./data"),
  // Long random string; encrypts tokens saved on disk. Never share it.
  secretKey: env.SECRET_KEY || "",
  // PIN the owner types once to link a phone / iPad to this hub
  setupPin: env.SETUP_PIN || "",

  google: { id: env.GOOGLE_CLIENT_ID || "", secret: env.GOOGLE_CLIENT_SECRET || "" },
  linkedin: { id: env.LINKEDIN_CLIENT_ID || "", secret: env.LINKEDIN_CLIENT_SECRET || "" },

  // Speech-to-text (first one with a key is used)
  sarvamKey: env.SARVAM_API_KEY || "",
  groqKey: env.GROQ_API_KEY || "",
  openaiKey: env.OPENAI_API_KEY || "",

  // Understanding natural sentences (first one with a key is used)
  geminiKey: env.GEMINI_API_KEY || "",
  anthropicKey: env.ANTHROPIC_API_KEY || "",
  geminiModel: env.GEMINI_MODEL || "gemini-flash-latest",
  anthropicModel: env.ANTHROPIC_MODEL || "claude-haiku-4-5",
  groqModel: env.GROQ_MODEL || "llama-3.3-70b-versatile",

  ownerName: env.OWNER_NAME || "Jaya Dubey",
  signature: env.MAIL_SIGNATURE || "Regards,\nJaya Dubey\nNEET Zoology, PW Vidyapeeth Noida"
};

export function allowedOrigins() {
  const app = new URL(config.appUrl);
  const list = [app.origin, config.publicUrl];
  if (process.env.EXTRA_ORIGINS) list.push(...process.env.EXTRA_ORIGINS.split(",").map((s) => s.trim()));
  return list;
}

export function problems() {
  const p = [];
  if (!config.secretKey || config.secretKey.length < 24) p.push("SECRET_KEY must be at least 24 characters");
  if (!config.setupPin || config.setupPin.length < 6) p.push("SETUP_PIN must be at least 6 characters");
  return p;
}
