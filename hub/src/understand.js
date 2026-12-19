// Natural sentences -> one action, using a language model that knows her real contact names.
// "hi to ajay bhej do", "Ajay ko bolo kal 9 baje class hai", "higher day" (misheard "hi to Ajay")
// all become { intent: "whatsapp.send", slots: { contact: "Ajay Kumar", message: "Hi" } }.
// If no model key is set, the app falls back to its built-in offline rules.

const INTENTS = `
whatsapp.send {contact, message}        send a WhatsApp/text message. Default channel for "X ko bolo / tell X / message X / hi to X".
whatsapp.read {contact|null}            read recent WhatsApp messages (from one person or overall)
whatsapp.unread {}                      which chats have unread WhatsApp messages
mail.compose {to, subject|null, body}   write a new email (only when mail/email/gmail is said)
mail.fetch {unread:bool, today:bool, from|null}   list emails
mail.read {index:1..5}                  read the Nth email from the last list
mail.reply {body}                       reply to the email that was just read
drive.find {query}                      find a Drive file
drive.recent {}                         recent Drive files
drive.rename {from, to}                 rename a Drive file
drive.share {file, to, role:"reader"|"writer"}   share a Drive file with a person
photos.pick {}                          choose photos from Google Photos
youtube.search {query}                  find a YouTube video
youtube.liked {}                        my liked YouTube videos
youtube.subs {}                         my YouTube subscriptions
linkedin.draft {topic|null}             write a LinkedIn post
schedule.day {when}                     my classes on a day. when = {kind:"today"|"tomorrow"|"dayafter"} or {kind:"weekday", value:"monday".."sunday"} or {kind:"date", day, month|null}
schedule.next {}                        my next class
schedule.free {when}                    when am I free
schedule.batch {batch}                  next class of a batch code like YN401MA
groww.open {}                           open Groww app
groww.invest {amount|null, fund|null, sip:bool}   (never moves money; only opens Groww)
groww.money_blocked {}                  add/withdraw money requests
voice.set {gender:"male"|"female"|"next"}
voice.lang {lang:"hinglish"|"en-IN"|"hi-IN"}
system.help {} | system.stop {} | system.repeat {}
confirm.yes {} | confirm.no {}          ONLY when a draft is waiting (pending=true)
choose {index:1..5}                     ONLY when choices are waiting: "pehla", "second wala", or a name from the choices
ask.open {question}                     anything else (general knowledge, NEET biology, chit-chat)`;

function systemPrompt(ctx) {
  return `You turn ONE spoken sentence from ${ctx.owner || "the user"} (a NEET Zoology teacher in India) into ONE action for her assistant "Jayvis 4U".
She speaks Indian English, Hindi or Hinglish. The text comes from speech recognition and may be MISHEARD:
join or split words by sound and match names against her contacts list. Example: "higher day" with contact "Ajay" means "hi to Ajay";
"rhea ko" means "Riya ko"; "what's up" may be "WhatsApp".

Actions (intent {slots}):${INTENTS}

Rules:
- Reply with JSON only: {"intent": "...", "slots": {...}, "confidence": 0..1, "heard_as": "<the sentence as she most likely said it>"}
- contact / to: use the closest name from CONTACTS exactly as written there; if nobody is close, copy the name she said.
- message / body: HER words for the other person, in the language she used (Hinglish stays Hinglish, Roman script). Fix only clear
  recognition mistakes and turn "bolo ki"/"tell him that" into the message itself ("Ajay ko bolo ki main late hoon" -> "Main late hoon").
  Do not add greetings, signatures or new facts. "hi to X" -> message "Hi".
- Never invent a recipient. If the sentence has no clear action, use ask.open.
- pending=${ctx.pending ? "true" : "false"}; choices=${ctx.choices && ctx.choices.length ? JSON.stringify(ctx.choices) : "none"}.

CONTACTS: ${(ctx.contacts || []).slice(0, 150).join(", ") || "(none connected yet)"}
${ctx.batches && ctx.batches.length ? "BATCHES: " + ctx.batches.join(", ") : ""}`;
}

export function parseJsonLoose(text) {
  const s = String(text || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

const KNOWN = new Set(INTENTS.split("\n").map((l) => l.trim().split(/\s/)[0]).filter(Boolean)
  .concat(["system.help", "system.stop", "system.repeat", "confirm.yes", "confirm.no"]));

export function createUnderstand({ config, fetchFn = fetch }) {
  const provider = config.geminiKey ? "gemini" : config.anthropicKey ? "anthropic" : config.groqKey ? "groq" : null;

  async function callModel(system, user) {
    if (provider === "gemini") {
      const r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": config.geminiKey },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" } }) });
      const j = await r.json();
      if (!r.ok) throw new Error("gemini " + r.status);
      return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    }
    if (provider === "anthropic") {
      const r = await fetchFn("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "Content-Type": "application/json", "x-api-key": config.anthropicKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: config.anthropicModel, max_tokens: 400, temperature: 0, system, messages: [{ role: "user", content: user }] }) });
      const j = await r.json();
      if (!r.ok) throw new Error("anthropic " + r.status);
      return (j.content || []).map((c) => c.text || "").join("");
    }
    if (provider === "groq") {
      const r = await fetchFn("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.groqKey },
        body: JSON.stringify({ model: config.groqModel, temperature: 0, response_format: { type: "json_object" },
          messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
      const j = await r.json();
      if (!r.ok) throw new Error("groq " + r.status);
      return j.choices?.[0]?.message?.content || "";
    }
    throw Object.assign(new Error("no model key"), { code: "NO_MODEL" });
  }

  // ctx: { contacts: [names], pending: bool, choices: [names], batches: [codes] }
  async function understand(text, ctx = {}) {
    if (!provider) return null;
    const raw = await callModel(systemPrompt({ owner: config.ownerName, ...ctx }), "Sentence: " + String(text).slice(0, 600));
    const j = parseJsonLoose(raw);
    if (!j || !KNOWN.has(j.intent)) return null;
    return { intent: j.intent, slots: j.slots || {}, confidence: Number(j.confidence) || 0.5, heardAs: j.heard_as || null, provider };
  }

  return { understand, provider, _systemPrompt: systemPrompt };
}
