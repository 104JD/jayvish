/* Jayvish engine (browser + Node): sentence -> intent -> answer / confirm -> action.
 *
 * Safety rule built in here: every outgoing action (email, WhatsApp, Drive change/share,
 * LinkedIn, Groww) first becomes a PENDING item that is read back to her. It only runs
 * after a clear "haan / yes / bhej do" (spoken) or a tap on Confirm. Anything else cancels it.
 *
 * deps = { backend, storage, now, platform, caps, ask, faculty }
 *   backend.call(action, params) -> Promise   her Apps Script web app (or a test mock)
 *   storage.get(key) / storage.set(key, value)
 */
(function (root) {
  "use strict";
  function req(name) { return root[name] || (typeof require === "function" ? require("./" + FILES[name]) : null); }
  var FILES = { JayvishIntents: "intents.js", JayvishSchedule: "schedule.js", JayvishActions: "actions.js", JayvishBrain: "brain.js", JayvishWake: "wakeword.js" };
  var I = req("JayvishIntents"), S = req("JayvishSchedule"), A = req("JayvishActions"), B = req("JayvishBrain"), W = req("JayvishWake");

  function memoryStorage() { var m = {}; return { get: function (k) { return m[k]; }, set: function (k, v) { m[k] = v; } }; }

  var HELP = "Main ye kar sakti hoon: aaj ki classes aur room, next class, mails padhna aur reply draft, " +
    "WhatsApp message taiyaar karna, Drive file dhoondhna, rename, share, slides banana, LinkedIn post draft, " +
    "Groww kholna, aur sawaalon ke jawab. Kuch bhi bhejne se pehle main aapse poochungi.";

  function createEngine(deps) {
    deps = deps || {};
    var storage = deps.storage || memoryStorage();
    var backend = deps.backend || null;
    var faculty = deps.faculty || "ZJD";
    var pending = null;      // { kind, summary, run: () => Promise<reply> }
    var lastSaid = null;     // last answer, for "phir se bolo / repeat"
    var cache = { week: null, at: 0, rooms: {} };
    var mails = [], lastMail = null, files = [];

    function now() { return S.istNow(deps.now ? deps.now() : new Date()); }
    function get(k, d) { var v = storage.get(k); return v == null ? d : v; }
    function contacts() { return get("contacts", {}) || {}; }
    function contact(name) {
      if (!name) return null;
      if (/@/.test(name)) return { name: name, email: name };
      var c = contacts()[String(name).toLowerCase()];
      return c ? { name: name, email: c.email, phone: c.phone } : null;
    }
    function reply(say, extra) { var r = { say: say }; for (var k in extra || {}) r[k] = extra[k]; return r; }
    function needBackend(what) {
      return reply("Iske liye Google wala setup ek baar karna hoga (SETUP.md step 2). Tab main " + what + " kar paungi.", { setup: true });
    }
    function ask(kind, summary, run, extra) {
      extra = Object.assign({}, extra || {});
      var alt = extra.alt; delete extra.alt;
      pending = { kind: kind, summary: summary, run: run, alt: alt };
      var q = /\?\s*$/.test(summary) || /Kholun\?|doon\?/.test(summary) ? "" : " Bhej doon?";
      return reply(summary + q + " Haan ya nahi boliye.", Object.assign({ pending: { kind: kind, summary: summary, alt: extra.altLabel || null } }, extra));
    }

    // ---- schedule (only from her Drive sheets via the backend, or a sheet she loaded) ----
    function loadWeek() {
      var fresh = cache.week && (Date.now() - cache.at) < 10 * 60 * 1000;
      if (fresh) return Promise.resolve(cache.week);
      var src = deps.scheduleSource ? deps.scheduleSource() : backend ? backend.call("schedule", {}) : Promise.reject(new Error("no backend"));
      return Promise.resolve(src).then(function (d) {
        cache.week = S.parseWeek(d.week);
        cache.week.tab = d.tab || cache.week.title;
        cache.rooms = d.batchInfo ? S.roomsFromBatchInfo(d.batchInfo) : {};
        cache.at = Date.now();
        return cache.week;
      });
    }
    function rooms() { return { batchInfo: cache.rooms, saved: get("rooms", {}) }; }
    function resolveDate(when) {
      var n = now();
      if (!when || when.kind === "today") return n.date;
      if (when.kind === "tomorrow") return S.addDays(n.date, 1);
      if (when.kind === "dayafter") return S.addDays(n.date, 2);
      if (when.kind === "weekday") return S.dateForWeekday(when.value, n.date);
      if (when.kind === "date") {
        var y = +n.date.slice(0, 4), m = when.month || +n.date.slice(5, 7);
        return y + "-" + (m < 10 ? "0" : "") + m + "-" + (when.day < 10 ? "0" : "") + when.day;
      }
      return n.date;
    }
    function dayName(iso) {
      var n = now();
      if (iso === n.date) return "Aaj";
      if (iso === S.addDays(n.date, 1)) return "Kal";
      return ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][new Date(iso + "T00:00:00Z").getUTCDay()] + " (" + iso.slice(8) + "/" + iso.slice(5, 7) + ")";
    }
    function schedule(p) {
      if (!backend && !deps.scheduleSource) return Promise.resolve(needBackend("aapki Drive timetable sheet padh"));
      return loadWeek().then(function (week) {
        var n = now(), sl = p.slots, src = { source: "sheet:" + (week.tab || "week") };
        if (p.intent === "schedule.next") {
          var c = S.nextClass(week, n, faculty, rooms());
          if (!c) return reply("Is week ki sheet mein aapki aur koi class nahi hai.", src);
          var when = c.date === n.date ? (c.ongoing ? "Abhi chal rahi hai: " : "Agli class: ") : dayName(c.date) + " ki pehli class: ";
          return reply(when + S.describeClass(c) + ".", Object.assign({ classes: [c] }, src));
        }
        if (p.intent === "schedule.batch") {
          var hits = [];
          week.days.forEach(function (d) {
            (S.classesOn(week, d.date, faculty, rooms()) || []).forEach(function (c) { if (c.batches.indexOf(sl.batch) >= 0 && (d.date > n.date || (d.date === n.date && c.end > n.time))) hits.push(c); });
          });
          if (!hits.length) return reply(sl.batch + " ki aapki koi class is week ki sheet mein aage nahi hai.", src);
          return reply(sl.batch + ": " + hits.slice(0, 3).map(function (c) { return dayName(c.date) + " " + S.describeClass(c); }).join("; ") + ".", Object.assign({ classes: hits }, src));
        }
        var iso = resolveDate(sl.when);
        var list = S.classesOn(week, iso, faculty, rooms());
        if (list === null) return reply(dayName(iso) + " ki date sheet ke current tab (" + (week.tab || "") + ") mein nahi hai.", src);
        if (p.intent === "schedule.free") {
          return reply(list.length ? dayName(iso) + " aapki classes " + list.map(function (c) { return S.say12(c.start) + "-" + S.say12(c.end); }).join(", ") + " hain; baaki time free hai." : dayName(iso) + " aap poora din free hain.", src);
        }
        if (!list.length) return reply(dayName(iso) + " aapki koi class nahi hai.", src);
        return reply(dayName(iso) + " aapki " + list.length + " class" + (list.length > 1 ? "es" : "") + " hain. " +
          list.map(function (c, i) { return (i + 1) + ". " + S.describeClass(c); }).join(". ") + ".", Object.assign({ classes: list }, src));
      }).catch(function (e) { return reply("Timetable sheet nahi padh paayi: " + e.message, { error: true }); });
    }

    // ---- email ------------------------------------------------------------
    function mail(p) {
      var sl = p.slots;
      if (p.intent === "mail.compose") {
        var c = contact(sl.to);
        if (!sl.body) return reply("Mail mein kya likhna hai? Poora boliye, jaise: " + (sl.to || "Riya") + " ko mail likho ki kal test hai.");
        var body = A.mailBody(c ? c.name : sl.to, sl.body), subject = sl.subject || A.mailSubject(sl.body);
        if (!backend || !c || !c.email) {
          var link = A.mailtoLink(c && c.email, subject, body);
          return ask("mail.compose", "Mail taiyaar hai" + (c && c.email ? " " + c.email + " ke liye" : "") + ": \"" + sl.body + "\". Gmail mein khol doon? Send aap dabaengi.",
            function () { return Promise.resolve(reply("Gmail khul raha hai. Check karke Send dabaiye.", { open: link })); },
            { draft: { to: c && c.email, subject: subject, body: body } });
        }
        return ask("mail.compose", c.email + " ko mail: \"" + sl.body + "\".", function () {
          return backend.call("mail.send", { to: c.email, subject: subject, body: body, confirm: "YES" })
            .then(function () { return reply("Mail bhej diya " + c.email + " ko."); });
        }, { draft: { to: c.email, subject: subject, body: body } });
      }
      if (!backend) return Promise.resolve(needBackend("aapke mails padh"));
      if (p.intent === "mail.fetch") {
        return backend.call("mail.list", { unread: sl.unread, today: sl.today, from: sl.from, max: 5 }).then(function (list) {
          mails = list || [];
          if (!mails.length) return reply("Koi " + (sl.unread ? "naya " : "") + "mail nahi mila.");
          lastMail = mails[0];
          return reply(mails.length + " mail: " + mails.slice(0, 3).map(function (m, i) { return (i + 1) + ". " + m.fromName + ": " + m.subject; }).join(". ") +
            ". Koi padhna ho to boliye, jaise pehla mail padho.", { mails: mails });
        });
      }
      if (p.intent === "mail.read") {
        var m = mails[(sl.index || 1) - 1];
        if (!m) return Promise.resolve(reply("Pehle boliye: mere mails dikhao."));
        lastMail = m;
        return backend.call("mail.read", { id: m.id }).then(function (full) {
          lastMail = Object.assign({}, m, full);
          return reply(m.fromName + " ka mail, subject " + m.subject + ". " + String(full.body || "").slice(0, 600) +
            " ... Reply karna ho to boliye: reply likho ki ...", { mail: lastMail });
        });
      }
      if (p.intent === "mail.reply") {
        if (!lastMail) return Promise.resolve(reply("Kis mail ka reply? Pehle boliye: mere mails dikhao, phir pehla mail padho."));
        if (!sl.body) return Promise.resolve(reply("Reply mein kya likhna hai? Boliye: reply likho ki ..."));
        var rb = A.mailBody(lastMail.fromName, sl.body), target = lastMail;
        return Promise.resolve(ask("mail.reply", target.fromName + " ko reply: \"" + sl.body + "\".", function () {
          return backend.call("mail.reply", { threadId: target.threadId, body: rb, confirm: "YES" })
            .then(function () { return reply("Reply bhej diya."); });
        }, { draft: { to: target.from, subject: "Re: " + target.subject, body: rb }, altLabel: "Sirf draft rakho",
             alt: function () { return backend.call("mail.draft", { threadId: target.threadId, body: rb }).then(function () { return reply("Draft Gmail mein save kar diya, bheja nahi."); }); } }));
      }
      return Promise.resolve(reply("Ye mail wala kaam samajh nahi aaya."));
    }

    // ---- WhatsApp (deep links only; never linked/paired) ---------------------
    function whatsapp(p) {
      var sl = p.slots;
      if (p.intent === "whatsapp.read") {
        var msgs = A.parseWhatsAppExport(get("lastChat", ""));
        if (!msgs.length) return reply("WhatsApp chat padhne ke liye: chat kholo, ⋮, More, Export chat, Without media, phir Jayvis 4U chuniye. Ya messages copy karke Jayvis 4U mein 'Chat paste' karein.");
        var pick = sl.contact ? msgs.filter(function (m) { return m.from.toLowerCase().indexOf(sl.contact) >= 0; }) : msgs;
        if (!pick.length) pick = msgs;
        var last = pick.slice(-5);
        return reply("Last " + last.length + " messages: " + last.map(function (m) { return m.from + " ne kaha: " + m.text; }).join(". "), { messages: last });
      }
      if (sl.openOnly) {
        return reply("WhatsApp kholne ke liye neeche 'WhatsApp kholo' dabaiye. Kisi ko message bhejna ho to boliye, jaise: Anjali ko WhatsApp karo ki kal class hai.",
          { showLink: "https://wa.me/", link: "https://wa.me/" });
      }
      if (!sl.message) {
        pending = { kind: "whatsapp.need_text", summary: "", contact: sl.contact };
        return reply((sl.contact ? A.title(sl.contact) + " ko " : "") + "kya message bhejna hai?", { pending: { kind: "whatsapp.need_text" } });
      }
      var c = contact(sl.contact);
      var link = A.whatsappLink(c && c.phone, sl.message);
      var who = sl.contact ? A.title(sl.contact) : "jis chat ko aap chunengi";
      if (sl.contact && !(c && c.phone)) {
        // not saved in Settings: still prepare wa.me/?text=... so she can pick the chat in WhatsApp right away
        var nm = A.title(sl.contact);
        return ask("whatsapp.send", "WhatsApp " + nm + " ke liye: \"" + sl.message + "\". " + nm + " ka number Settings mein saved nahi hai, isliye WhatsApp khulne par " + nm + " ki chat aap chun lijiye. WhatsApp khol doon? Send aap dabaengi.", function () {
          return Promise.resolve(reply("WhatsApp khul raha hai, message bhara hua hai. " + nm + " ki chat chuniye aur Send dabaiye.", { open: link }));
        }, { draft: { to: who, body: sl.message }, link: link, showLink: link, unsavedContact: sl.contact });
      }
      return ask("whatsapp.send", "WhatsApp " + who + " ke liye: \"" + sl.message + "\". WhatsApp khol doon? Send aap dabaengi.", function () {
        return Promise.resolve(reply("WhatsApp khul raha hai, message bhara hua hai. Send button aap dabaiye.", { open: link }));
      }, { draft: { to: who, body: sl.message }, link: link });
    }

    // ---- Drive --------------------------------------------------------------
    function findOne(q) {
      return backend.call("drive.find", { query: q, max: 5 }).then(function (list) { files = list || []; return files[0] || null; });
    }
    function drive(p) {
      if (!backend) return Promise.resolve(needBackend("Drive files dhoondh"));
      var sl = p.slots;
      if (p.intent === "drive.find") {
        if (!sl.query) return Promise.resolve(reply("Kaunsi file dhoondhni hai?"));
        return backend.call("drive.find", { query: sl.query, max: 5 }).then(function (list) {
          files = list || [];
          if (!files.length) return reply("\"" + sl.query + "\" naam ki koi file nahi mili.");
          return reply(files.length + " file mili: " + files.slice(0, 3).map(function (f, i) { return (i + 1) + ". " + f.name; }).join(". "), { files: files, open: null });
        });
      }
      if (p.intent === "drive.rename") {
        if (!sl.from || !sl.to) return Promise.resolve(reply("Aise boliye: Genetics notes ka naam Genetics final rakho."));
        return findOne(sl.from).then(function (f) {
          if (!f) return reply("\"" + sl.from + "\" file nahi mili.");
          return ask("drive.rename", "\"" + f.name + "\" ka naam \"" + sl.to + "\" kar doon?", function () {
            return backend.call("drive.rename", { id: f.id, name: sl.to, confirm: "YES" }).then(function () { return reply("Naam badal diya: " + sl.to + "."); });
          });
        });
      }
      if (p.intent === "drive.share") {
        var c = contact(sl.to);
        if (!sl.file) return Promise.resolve(reply("Kaunsi file share karni hai?"));
        if (!c || !c.email) return Promise.resolve(reply((sl.to ? A.title(sl.to) + " ka" : "Jinke saath share karna hai unka") + " email Settings > Contacts mein add kijiye, phir dobara boliye."));
        return findOne(sl.file).then(function (f) {
          if (!f) return reply("\"" + sl.file + "\" file nahi mili.");
          return ask("drive.share", "\"" + f.name + "\" " + c.email + " ke saath " + (sl.role === "writer" ? "edit" : "view") + " access mein share karun?", function () {
            return backend.call("drive.share", { id: f.id, email: c.email, role: sl.role, confirm: "YES" }).then(function () { return reply("Share kar diya " + c.email + " ke saath."); });
          });
        });
      }
      if (p.intent === "drive.slides") {
        if (!sl.source) return Promise.resolve(reply("Kis lecture se slides banani hain? Jaise: Genetics lecture se slides banao."));
        return findOne(sl.source).then(function (f) {
          if (!f) return reply("\"" + sl.source + "\" lecture file nahi mili.");
          return ask("drive.slides", "\"" + f.name + "\" se nayi Google Slides banaun? Purani file nahi badlegi.", function () {
            return backend.call("drive.slides", { id: f.id, confirm: "YES" }).then(function (r) { return reply("Slides ban gayi: " + r.name + ". Khol rahi hoon.", { open: r.url }); });
          });
        });
      }
      return Promise.resolve(reply("Ye Drive wala kaam samajh nahi aaya."));
    }

    // ---- LinkedIn / Groww -------------------------------------------------------
    function linkedin(p) {
      var text = A.linkedinDraft(p.slots.topic);
      var link = A.linkedinLink(text);
      return ask("linkedin.draft", "LinkedIn post ka draft: \"" + text.split("\n")[0] + "\" (poora screen par hai). LinkedIn mein khol doon? Post aap dabaengi.",
        function () { return Promise.resolve(reply("LinkedIn khul raha hai, text bhara hua hai. Check karke Post dabaiye.", { open: link })); },
        { draft: { body: text }, link: link });
    }
    function groww(p) {
      var sl = p.slots, plat = deps.platform || "other";
      if (p.intent === "groww.money_blocked") {
        return reply("Paise add ya withdraw karna main nahi karti. Ye aap khud Groww app mein kijiye.", { blocked: true });
      }
      if (p.intent === "groww.open") return reply("Groww khol rahi hoon.", { open: A.growwLink(plat) });
      var amt = sl.amount ? "₹" + sl.amount.toLocaleString("en-IN") : "amount aap app mein bharengi";
      var what = sl.fund ? A.title(sl.fund) : "fund aap app mein chunengi";
      var link = A.growwLink(plat, sl.fund);
      return ask("groww.invest", (sl.sip ? "SIP" : "Investment") + ": " + amt + ", " + what + ". Main sirf Groww kholungi; payment aur final confirm aap khud karengi. Groww kholun?",
        function () { return Promise.resolve(reply("Groww khul raha hai. Amount check karke aap khud invest kijiye.", { open: link })); }, { link: link });
    }

    // ---- open questions: model router --------------------------------------------
    function askOpen(p) {
      var q = p.slots.question;
      var caps = deps.caps || { onDevice: false, local: false, cloud: false };
      var tier = B.route(q, caps);
      if (tier === "web" || !deps.ask) return Promise.resolve(reply("Iska jawab dhoondhne ke liye Google khol rahi hoon.", { open: A.searchLink(q), tier: "web" }));
      return Promise.resolve(deps.ask(tier, q)).then(function (ans) {
        return reply(ans || "Jawab nahi mila.", { tier: tier });
      }).catch(function () {
        return reply("Model se jawab nahi aaya, Google khol rahi hoon.", { open: A.searchLink(q), tier: "web" });
      });
    }

    function confirmYes() {
      var p = pending; pending = null;
      if (!p || !p.run) return Promise.resolve(reply("Abhi confirm karne ke liye kuch nahi hai."));
      return Promise.resolve(p.run()).catch(function (e) { return reply("Nahi ho paaya: " + e.message, { error: true }); });
    }

    function handle(text, opts) {
      opts = opts || {};
      var raw = String(text || "");
      if (W && opts.wake !== false) { var w = W.match(raw); if (w.wake) raw = w.rest; }
      if (!raw.trim()) return Promise.resolve(reply("Haan, boliye?"));
      if (pending && pending.kind === "whatsapp.need_text") {
        var cn = pending.contact; pending = null;
        if (/^(cancel|nahi|rehne do|chhodo)\b/i.test(raw.trim())) return Promise.resolve(reply("Theek hai, cancel kar diya."));
        return Promise.resolve(whatsapp({ intent: "whatsapp.send", slots: { contact: cn, message: raw.trim() } }));
      }
      var p = I.parse(raw, { pending: !!pending });
      var out;
      if (p.intent === "confirm.yes") out = confirmYes();
      else if (p.intent === "confirm.none") out = Promise.resolve(reply("Abhi confirm karne ke liye kuch nahi hai."));
      else if (p.intent === "confirm.no") { pending = null; out = Promise.resolve(reply("Theek hai, nahi bheja. Cancel kar diya.")); }
      else {
        var dropped = pending ? "Pehla wala kaam cancel kar diya. " : "";
        pending = null;
        out = route(p).then(function (r) { if (dropped) r.say = dropped + r.say; return r; });
      }
      return Promise.resolve(out).then(function (r) {
        r.intent = p.intent; r.area = p.area;
        if (p.intent !== "system.repeat" && p.intent !== "system.stop" && r.say) {
          var extra = {};
          if (r.showLink) extra.showLink = r.showLink;
          lastSaid = { say: r.say, extra: extra };
        }
        return r;
      });
    }

    function route(p) {
      var k = p.intent.split(".")[0];
      if (k === "schedule") {
        if (p.intent === "schedule.set_room") {
          var r = get("rooms", {}) || {}; r[p.slots.batch] = p.slots.room; storage.set("rooms", r);
          return Promise.resolve(reply(p.slots.batch + " ka room " + p.slots.room + " yaad rakh liya.", { saved: true }));
        }
        return schedule(p);
      }
      if (k === "mail") return Promise.resolve(mail(p));
      if (k === "whatsapp") return Promise.resolve(whatsapp(p));
      if (k === "drive") return drive(p);
      if (k === "linkedin") return Promise.resolve(linkedin(p));
      if (k === "groww") return Promise.resolve(groww(p));
      if (k === "ask") return askOpen(p);
      if (p.intent === "voice.set") { storage.set("voiceGender", p.slots.gender === "next" ? (get("voiceGender", "male") === "male" ? "female" : "male") : p.slots.gender); return Promise.resolve(reply("Theek hai, awaaz badal di.", { voiceChanged: true })); }
      if (p.intent === "voice.lang") { storage.set("lang", p.slots.lang); return Promise.resolve(reply("Theek hai.", { langChanged: p.slots.lang })); }
      if (p.intent === "system.stop") return Promise.resolve(reply("", { stop: true }));
      if (p.intent === "system.repeat") {
        if (!lastSaid) return Promise.resolve(reply("Abhi dobara sunane ke liye kuch nahi hai."));
        return Promise.resolve(reply(lastSaid.say, Object.assign({}, lastSaid.extra, { repeat: true })));
      }
      if (p.intent === "system.help") return Promise.resolve(reply(HELP));
      return Promise.resolve(reply("Samajh nahi aaya, dobara boliye."));
    }

    return {
      handle: handle,
      confirm: function () { return confirmYes(); },                         // the Confirm button
      cancel: function () { pending = null; return reply("Cancel kar diya."); },
      alt: function () { var p = pending; pending = null; return p && p.alt ? p.alt() : Promise.resolve(reply("")); },
      get pending() { return pending ? { kind: pending.kind, summary: pending.summary } : null; }
    };
  }

  var api = { createEngine: createEngine, memoryStorage: memoryStorage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
