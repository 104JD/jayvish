/* Jayvish voice picking (browser + Node): an Indian voice, hi-IN / en-IN first. */
(function (root) {
  "use strict";
  var MALE = /\bmale\b|\bman\b|david|mark|george|daniel|alex|fred|rishi|ravi|hemant|prabhat|madhur|james|guy|thomas|oliver|aaron|arthur|gordon/i;
  var FEMALE = /female|woman|zira|susan|samantha|karen|hazel|heera|kalpana|veena|lekha|swara|neerja|aditi|raveena|priya|catherine|linda|victoria|serena|moira|tessa|fiona/i;

  // mode: "hinglish" | "en-IN" | "hi-IN"; gender: "male" | "female" | ""
  function score(v, mode, gender) {
    var s = 0, vl = String(v.lang || "").replace("_", "-").toLowerCase(), n = v.name || "";
    if (mode === "hinglish") { if (vl === "en-in") s += 45; else if (vl === "hi-in") s += 40; else if (/india|hindi/i.test(n)) s += 30; }
    else if (mode === "hi-IN") { if (vl === "hi-in") s += 45; else if (vl === "en-in") s += 30; }
    else { if (vl === "en-in") s += 45; else if (vl === "hi-in") s += 30; else if (vl.slice(0, 2) === "en") s += 10; }
    var isF = FEMALE.test(n), isM = MALE.test(n) && !isF;
    if (gender === "male") { if (isM) s += 20; if (isF) s -= 10; }
    if (gender === "female") { if (isF) s += 20; if (isM) s -= 10; }
    if (/google/i.test(n)) s += 3;
    if (v.localService) s += 1;
    return s;
  }
  function pickVoice(voices, mode, gender) {
    if (!voices || !voices.length) return null;
    return voices.slice().sort(function (a, b) { return score(b, mode, gender) - score(a, mode, gender); })[0];
  }
  var api = { pickVoice: pickVoice, score: score };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishVoice = api;
})(typeof window !== "undefined" ? window : globalThis);
