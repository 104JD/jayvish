/* Jayvish Hinglish helpers (browser + Node): Devanagari -> Roman, text cleanup.
 * "मेरी अगली क्लास कब है" -> "meri agli klas kab hai" (then common English words are fixed:
 * "klas" -> "class"). Hinglish mode listens with en-IN, which usually gives Roman already. */
(function (root) {
  "use strict";
  var V = { "अ":"a","आ":"aa","इ":"i","ई":"ee","उ":"u","ऊ":"oo","ऋ":"ri","ए":"e","ऐ":"ai","ओ":"o","औ":"au","ऑ":"o" };
  var M = { "ा":"a","ि":"i","ी":"ee","ु":"u","ू":"oo","ृ":"ri","े":"e","ै":"ai","ो":"o","ौ":"au","ॉ":"o","ॅ":"e" };
  var C = { "क":"k","ख":"kh","ग":"g","घ":"gh","ङ":"n","च":"ch","छ":"chh","ज":"j","झ":"jh","ञ":"n","ट":"t","ठ":"th",
            "ड":"d","ढ":"dh","ण":"n","त":"t","थ":"th","द":"d","ध":"dh","न":"n","प":"p","फ":"ph","ब":"b","भ":"bh",
            "म":"m","य":"y","र":"r","ल":"l","व":"v","श":"sh","ष":"sh","स":"s","ह":"h","क़":"q","ख़":"kh","ग़":"g",
            "ज़":"z","ड़":"d","ढ़":"dh","फ़":"f","य़":"y" };
  var NUK = { "क":"क़","ख":"ख़","ग":"ग़","ज":"ज़","ड":"ड़","ढ":"ढ़","फ":"फ़" };
  var DIG = "०१२३४५६७८९";
  // Whole words whose sound-by-sound spelling is not how people type them.
  var WORDS = { "क्लास":"class","क्लासेस":"classes","मेल":"mail","ईमेल":"email","व्हाट्सएप":"whatsapp","व्हाट्सऐप":"whatsapp",
    "वॉट्सऐप":"whatsapp","लिंक्डइन":"linkedin","ड्राइव":"drive","फाइल":"file","फ़ाइल":"file","स्लाइड्स":"slides","स्लाइड":"slide",
    "ग्रो":"groww","ग्रोव":"groww","रूम":"room","नेक्स्ट":"next","शेड्यूल":"schedule","टाइमटेबल":"timetable","रिप्लाई":"reply",
    "मैसेज":"message","पोस्ट":"post","शेयर":"share","सेंड":"send","हाँ":"haan","हां":"haan","नहीं":"nahi","है":"hai",
    "क्या":"kya","कब":"kab","में":"mein","मैं":"main","कल":"kal","आज":"aaj","को":"ko","की":"ki","का":"ka","के":"ke",
    "मेरी":"meri","मेरा":"mera","मेरे":"mere","करो":"karo","कर":"kar","दो":"do","भेजो":"bhejo","भेज":"bhej",
    "पीडीएफ":"pdf","नोट्स":"notes","नोट":"note","डाउट":"doubt","डाऊट":"doubt","प्रिया":"priya","अंजलि":"anjali","रिया":"riya","राहुल":"rahul",
    "बोलो":"bolo","बोल":"bol","लिखो":"likho","दिखाओ":"dikhao","खोलो":"kholo","रुको":"ruko","फिर":"phir","कोई":"koi","नया":"naya","नए":"naye",
    "आया":"aaya","कितने":"kitne","बजे":"baje","अगला":"agla","बताओ":"batao","पढ़ो":"padho","सुनो":"suno","चुप":"chup",
    "टेक्स्ट":"text","चैट":"chat","पोर्टफोलियो":"portfolio","छुट्टी":"chhutti","मैसेजेस":"messages" };

  function translitWord(w) {
    if (WORDS[w]) return WORDS[w];
    var out = "", chars = Array.from(w.normalize("NFC"));
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i], next = chars[i + 1];
      if (next === "\u093C" && NUK[ch]) { ch = NUK[ch]; i++; next = chars[i + 1]; }
      if (C[ch]) {
        out += C[ch];
        if (next === "\u094D") { i++; continue; }          // virama: no vowel
        if (M[next]) { out += M[next]; i++; continue; }
        var last = i === chars.length - 1 || !/[\u0900-\u097F]/.test(next || "");
        if (!last && !(next === "\u0902" || next === "\u0901")) out += "a";
        else if (next === "\u0902" || next === "\u0901") out += "a";
      } else if (V[ch]) out += V[ch];
      else if (ch === "\u0902" || ch === "\u0901") out += "n";
      else if (ch === "\u0903") out += "h";
      else if (DIG.indexOf(ch) >= 0) out += String(DIG.indexOf(ch));
      else if (ch === "।") out += ".";
      else if (!/[\u0900-\u097F]/.test(ch)) out += ch;
    }
    return out;
  }

  function transliterate(text) {
    return String(text || "").replace(/[\u0900-\u097F]+/g, translitWord);
  }

  // Everyday shorthand, typos and casual spellings -> one standard word, so the rules
  // in intents.js only need to know the standard forms.
  var SHORT = [
    [/\b(?:whats\s*app|wats\s*app|watsapp|watsap|whastapp|whatsap|whatsaap|whtsapp|whtsap|wtsp|whatsupp|whatapp|wp)\b/g, "whatsapp"],
    [/\b(?:msgs?|mesg|mesage|messge|messag|massage|messege|mesej)\b/g, "message"],
    [/\btxt\b/g, "text"],
    [/\b(?:e-mails?|emial|emali)\b/g, function (m) { return /s$/.test(m) ? "emails" : "email"; }],
    [/\b(?:plz|pls|plis|plzz|plsss)\b/g, "please"],
    [/(^|\s)(?:n|&|\+)(?=\s|$)/g, "$1and"],
    [/(^|\s)u(?=\s|$)/g, "$1you"],
    [/(^|\s)r(?=\s|$)/g, "$1are"],
    [/\bkardo\b/g, "kar do"], [/\bbhejdo\b/g, "bhej do"], [/\bbolde\b/g, "bol de"], [/\bboldo\b/g, "bol do"],
    [/\bbhejde\b/g, "bhej de"], [/\bbata\s*do\b/g, "bata do"],
    [/\b(?:linkdin|linked-in)\b/g, "linkedin"],
    [/\btime\s*table\b/g, "timetable"],
    [/\b(?:shedule|schedual|scedule)\b/g, "schedule"],
    [/\b(?:klas|klass|claas)\b/g, "class"],
    // Devanagari sound-by-sound leftovers
    [/\bpeedeeeph?\b/g, "pdf"], [/\bnots\b/g, "notes"], [/\bdaut\b/g, "doubt"], [/\bkoee\b/g, "koi"],
    [/\bkitane\b/g, "kitne"], [/\bchhuttee\b/g, "chhutti"]
  ];
  function normalize(t) {
    t = String(t || "");
    for (var i = 0; i < SHORT.length; i++) t = t.replace(SHORT[i][0], SHORT[i][1]);
    return t.replace(/\s+/g, " ").trim();
  }

  function clean(text) {
    return normalize(transliterate(text).toLowerCase().replace(/[“”"]/g, '"').replace(/[’]/g, "'")
      .replace(/[!?।]+/g, " ").replace(/\s+/g, " ").trim());
  }

  var api = { transliterate: transliterate, clean: clean, normalize: normalize };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishHinglish = api;
})(typeof window !== "undefined" ? window : globalThis);
