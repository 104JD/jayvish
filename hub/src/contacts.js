// One address book built automatically from connected services (WhatsApp + Google Contacts
// + Gmail senders), and a forgiving name matcher for Indian names heard by speech-to-text:
// "ajay ji", "ajai", "a jay", "aajay" all find Ajay Kumar.

const HONORIFICS = /\b(ji|jee|sir|sirji|maam|mam|madam|mem|didi|di|bhaiya|bhaiyya|bhai|bhabhi|aunty|auntie|uncle|dr|doctor|mr|mrs|ms|miss|beta|teacher)\b/g;

export function plain(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u0900-\u097f ]+/g, " ").replace(/\s+/g, " ").trim();
}

// Sound-alike key tuned for Indian names written in Roman script.
export function soundKey(word) {
  let w = plain(word).replace(/\s+/g, "");
  if (!w) return "";
  w = w.replace(/ph/g, "f").replace(/([kgcjtdpb])h/g, "$1").replace(/sh|ss/g, "s")
       .replace(/w/g, "v").replace(/z/g, "j").replace(/q/g, "k").replace(/ck/g, "k").replace(/x/g, "ks")
       .replace(/ee|ii|ie|ey$/g, "i").replace(/oo|ou|uu/g, "u").replace(/aa/g, "a")
       .replace(/ai$/g, "ay").replace(/y$/g, "i").replace(/(.)\1+/g, "$1");
  // drop vowels after the first letter except a final one (Ajay ~ Ajai ~ Ajey)
  // vowels and the soft letters h / y after the first letter carry little (Riya ~ Rhea, Ajay ~ Ajai)
  return w[0] + w.slice(1).replace(/[aeiouhy]/g, "");
}

function jaroWinkler(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const md = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false), bm = new Array(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - md); j < Math.min(b.length, i + md + 1); j++) {
      if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; m++; break; }
    }
  }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < a.length; i++) if (am[i]) { while (!bm[k]) k++; if (a[i] !== b[k]) t++; k++; }
  const j = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let p = 0; while (p < 4 && a[p] === b[p]) p++;
  return j + p * 0.1 * (1 - j);
}

function nameScore(spoken, name) {
  const s = plain(spoken).replace(HONORIFICS, " ").replace(/\s+/g, " ").trim();
  const n = plain(name).replace(HONORIFICS, " ").replace(/\s+/g, " ").trim();
  if (!s || !n) return 0;
  if (s === n) return 1;
  const sw = s.split(" "), nw = n.split(" ");
  // every spoken word must match some word of the name
  let total = 0;
  for (const a of sw) {
    let best = 0;
    for (const b of nw) {
      // spelling similarity alone never makes a "sure" match (Priya vs Riya are different people);
      // only the same word, the same sound, or a clear prefix can
      let sc = a === b ? 1 : Math.min(0.86, jaroWinkler(a, b));
      if (soundKey(a) && soundKey(a) === soundKey(b)) sc = Math.max(sc, 0.93);
      if (b.startsWith(a) && a.length >= 3) sc = Math.max(sc, 0.9);
      best = Math.max(best, sc);
    }
    total += best;
  }
  let score = total / sw.length;
  // "ajay" vs "Ajay Kumar": first-name hit is great; also the whole name squashed together ("a jay")
  const sq = s.replace(/ /g, "");
  score = Math.max(score, sq === n.replace(/ /g, "") ? 1 : Math.min(0.86, jaroWinkler(sq, n.replace(/ /g, ""))));
  // words split by the recogniser ("a jay") still sound like one name word
  if (sw.length > 1 && nw.some((b) => soundKey(b) && soundKey(b) === soundKey(sq))) score = Math.max(score, 0.93);
  if (sw.length === 1 && nw[0] && soundKey(sw[0]) === soundKey(nw[0])) score = Math.max(score, 0.95);
  return Math.min(1, score);
}

export function digitsOf(phone) {
  let d = String(phone || "").replace(/\D/g, "");
  if (d.length === 10) d = "91" + d;
  if (d.length === 11 && d[0] === "0") d = "91" + d.slice(1);
  return d;
}

// entries: [{ name, phone, email, waJid, source, lastTs }]
export function buildDirectory(sources) {
  const byKey = new Map();
  for (const e of sources.flat()) {
    if (!e || !e.name || /^\+?[\d\s-]+$/.test(e.name)) continue;
    const phone = e.phone ? digitsOf(e.phone) : (e.waJid ? e.waJid.split("@")[0] : "");
    const key = phone || (e.email || "").toLowerCase() || plain(e.name);
    const cur = byKey.get(key) || { name: e.name, aliases: [], sources: [] };
    if (e.name && e.name !== cur.name && !cur.aliases.includes(e.name)) cur.aliases.push(e.name);
    if (phone) cur.phone = phone;
    if (e.waJid) cur.waJid = e.waJid;
    if (e.email && !cur.email) cur.email = e.email.toLowerCase();
    if (e.source && !cur.sources.includes(e.source)) cur.sources.push(e.source);
    cur.lastTs = Math.max(cur.lastTs || 0, e.lastTs || 0);
    byKey.set(key, cur);
  }
  // merge a Google contact (email) and a WhatsApp contact (phone) with the very same name
  const list = [...byKey.values()];
  const byName = new Map();
  for (const c of list) {
    const k = plain(c.name);
    const other = byName.get(k);
    if (other && (!other.email || !c.email) && (!other.phone || !c.phone)) {
      other.email = other.email || c.email; other.phone = other.phone || c.phone; other.waJid = other.waJid || c.waJid;
      other.sources = [...new Set([...other.sources, ...c.sources])]; other.lastTs = Math.max(other.lastTs || 0, c.lastTs || 0);
      c._merged = true;
    } else byName.set(k, c);
  }
  return list.filter((c) => !c._merged).map((c, i) => ({ id: "c" + i, ...c }));
}

// need: "phone" (WhatsApp) | "email" | undefined
export function resolve(directory, spoken, need) {
  const q = String(spoken || "").trim();
  if (!q) return { match: null, candidates: [] };
  if (/@/.test(q)) return { match: { name: q, email: q.toLowerCase() }, candidates: [] };
  const d = q.replace(/\D/g, "");
  if (d.length >= 10) return { match: { name: q, phone: digitsOf(d), waJid: digitsOf(d) + "@s.whatsapp.net" }, candidates: [] };
  const pool = directory.filter((c) => (need === "phone" ? c.phone || c.waJid : need === "email" ? c.email : true));
  const scored = pool.map((c) => {
    const s = Math.max(nameScore(q, c.name), ...c.aliases.map((a) => nameScore(q, a)));
    const recency = c.lastTs ? Math.min(0.03, (c.lastTs / 1e13)) : 0;   // tiny tie-break for people she talks to
    return { c, s: s + recency };
  }).filter((x) => x.s >= 0.78).sort((a, b) => b.s - a.s);
  const candidates = scored.slice(0, 5).map((x) => ({ ...x.c, score: Math.round(x.s * 100) / 100 }));
  const top = scored[0], second = scored[1];
  const sure = top && top.s >= 0.9 && (!second || top.s - second.s >= 0.06 || plain(top.c.name) === plain(q));
  return { match: sure ? candidates[0] : null, candidates };
}

// Names to help speech-to-text spell people correctly (Sarvam allows 50 keyterms).
export function vocabulary(directory, extra = [], limit = 50) {
  const names = directory.slice().sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0)).map((c) => c.name.slice(0, 64));
  return [...new Set([...extra, ...names])].slice(0, limit);
}
