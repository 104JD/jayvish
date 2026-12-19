// Speech-to-text tuned for Indian English and Hinglish.
// 1st choice: Sarvam (built in India for code-mixed speech; returns Roman-script Hinglish and
// accepts up to 50 "keyterms" — we pass her real contact names, so "Ajay" is heard as Ajay).
// Fallbacks: Groq Whisper (free tier) or OpenAI, with the names passed as a spelling prompt.

function ext(mime) {
  if (/webm/.test(mime)) return "webm";
  if (/ogg/.test(mime)) return "ogg";
  if (/mp4|m4a|aac/.test(mime)) return "m4a";
  if (/wav/.test(mime)) return "wav";
  if (/mpeg|mp3/.test(mime)) return "mp3";
  return "webm";
}

export function createStt({ config, fetchFn = fetch }) {
  const provider = config.sarvamKey ? "sarvam" : config.groqKey ? "groq" : config.openaiKey ? "openai" : null;

  // lang: "hinglish" | "en-IN" | "hi-IN"
  async function sarvam(buf, mime, lang, keyterms) {
    const f = new FormData();
    f.append("file", new Blob([buf], { type: mime }), "speech." + ext(mime));
    f.append("model", "saaras:v4");
    // Hinglish and English: Roman script out (what the command parser reads best).
    // Hindi mode: Devanagari, which the app transliterates.
    f.append("mode", lang === "hi-IN" ? "transcribe" : "translit");
    f.append("language_code", lang === "en-IN" ? "en-IN" : lang === "hi-IN" ? "hi-IN" : "unknown");
    if (keyterms && keyterms.length) f.append("keyterms", JSON.stringify(keyterms.slice(0, 50).map((k) => String(k).slice(0, 64))));
    const r = await fetchFn("https://api.sarvam.ai/speech-to-text", { method: "POST", headers: { "api-subscription-key": config.sarvamKey }, body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("Sarvam: " + ((j.error && j.error.message) || r.status));
    return { text: j.transcript || "", language: j.language_code || null, provider: "sarvam" };
  }

  async function whisperLike(buf, mime, lang, keyterms, base, key, model, name) {
    const f = new FormData();
    f.append("file", new Blob([buf], { type: mime }), "speech." + ext(mime));
    f.append("model", model);
    if (lang === "hi-IN") f.append("language", "hi");
    else if (lang === "en-IN") f.append("language", "en");
    // Whisper follows the style of the prompt: Roman-script Hinglish + the names she uses.
    const names = (keyterms || []).slice(0, 40).join(", ");
    f.append("prompt", (lang === "hi-IN" ? "" : "Hinglish in Roman script, jaise: Ajay ko WhatsApp karo ki kal class hai. ") + (names ? "Names: " + names + "." : ""));
    f.append("temperature", "0");
    const r = await fetchFn(base + "/audio/transcriptions", { method: "POST", headers: { Authorization: "Bearer " + key }, body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(name + ": " + ((j.error && j.error.message) || r.status));
    return { text: j.text || "", language: j.language || null, provider: name };
  }

  async function transcribe(buf, mime, { lang = "hinglish", keyterms = [] } = {}) {
    if (!buf || !buf.length) throw new Error("no audio");
    const tries = [];
    if (config.sarvamKey) tries.push(() => sarvam(buf, mime, lang, keyterms));
    if (config.groqKey) tries.push(() => whisperLike(buf, mime, lang, keyterms, "https://api.groq.com/openai/v1", config.groqKey, "whisper-large-v3-turbo", "groq"));
    if (config.openaiKey) tries.push(() => whisperLike(buf, mime, lang, keyterms, "https://api.openai.com/v1", config.openaiKey, "gpt-4o-transcribe", "openai"));
    if (!tries.length) throw Object.assign(new Error("No speech key set on the hub (SARVAM_API_KEY or GROQ_API_KEY)"), { code: "NO_STT" });
    let last;
    for (const t of tries) { try { return await t(); } catch (e) { last = e; } }
    throw last;
  }

  return { transcribe, provider };
}
