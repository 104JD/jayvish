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
    "मेरी":"meri","मेरा":"mera","मेरे":"mere","करो":"karo","कर":"kar","दो":"do","भेजो":"bhejo","भेज":"bhej" };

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

  function clean(text) {
    return transliterate(text).toLowerCase().replace(/[“”"]/g, '"').replace(/[’]/g, "'")
      .replace(/[!?।]+/g, " ").replace(/\s+/g, " ").trim();
  }

  var api = { transliterate: transliterate, clean: clean };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishHinglish = api;
})(typeof window !== "undefined" ? window : globalThis);
