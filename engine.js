/* Jayvish engine (browser + Node): sentence -> intent -> answer / confirm -> action.
 *
 * Safety rule built in here: every outgoing action (email, WhatsApp, Drive change/share,
 * LinkedIn, Groww) first becomes a PENDING item that is read back to her. It only runs
 * after a clear "haan / yes / bhej do" (spoken) or a tap on Confirm. Anything else cancels it.
 *
 * With the hub (hub/ folder) linked, every outgoing item is also a server-side DRAFT: the hub
 * only sends a draft that was shown here in full and then confirmed with "YES".
 *
 * deps = { backend, storage, now, platform, caps, ask, faculty, understand, services }
 *   backend.call(action, params) -> Promise   her hub (and Apps Script for the timetable), or a test mock
 *   understand(text, ctx) -> Promise<{intent, slots}|null>   natural-language reading on the hub
 *   services() -> { whatsapp: {connected}, gmail: {...}, drive, photos, youtube, linkedin }
 *   storage.get(key) / storage.set(key, value)
 */
(function (root) {
  "use strict";
  function req(name) { return root[name] || (typeof require === "function" ? require("./" + FILES[name]) : null); }
  var FILES = { JayvishIntents: "intents.js", JayvishSchedule: "schedule.js", JayvishActions: "actions.js", JayvishBrain: "brain.js", JayvishWake: "wakeword.js" };
  var I = req("JayvishIntents"), S = req("JayvishSchedule"), A = req("JayvishActions"), B = req("JayvishBrain"), W = req("JayvishWake");

  function memoryStorage() { var m = {}; return { get: function (k) { return m[k]; }, set: function (k, v) { m[k] = v; } }; }

  var HELP = "Main ye kar sakti hoon: aaj ki classes aur room, next class, mails padhna aur reply, " +
    "WhatsApp message padhna aur bhejna, Drive file dhoondhna, rename, share, Google Photos, YouTube, LinkedIn post, " +
    "Groww kholna, aur sawaalon ke jawab. Kuch bhi bhejne se pehle poora message dikhaungi aur aapse poochungi.";
  var ORD = { "1": 1, ek: 1, one: 1, pehla: 1, pehli: 1, pehle: 1, first: 1, "1st": 1, "2": 2, do: 2, two: 2, doosra: 2, dusra: 2, doosri: 2, dusri: 2, second: 2, "2nd": 2,
              "3": 3, teen: 3, three: 3, teesra: 3, tisra: 3, teesri: 3, third: 3, "3rd": 3, "4": 4, char: 4, chaar: 4, four: 4, chautha: 4, fourth: 4, "5": 5, paanch: 5, five: 5, fifth: 5 };

  function createEngine(deps) {
    deps = deps || {};
    var storage = deps.storage || memoryStorage();
    var backend = deps.backend || null;
    var faculty = deps.faculty || "ZJD";
    var pending = null;      // { kind, summary, run: () => Promise<reply> }
    var lastSaid = null;     // last answer, for "phir se bolo / repeat"
    var cache = { week: null, at: 0, rooms: {} };
    var mails = [], lastMail = null, files = [], lastPicker = null;
    function svc(name) { var s = deps.services ? deps.services() : null; return !!(s && s[name] && s[name].connected); }
    function notConnected(label) {
      return reply(label + " abhi connected nahi hai. Neeche 'Connect' mein " + label + " par ek tap kijiye, phir dobara boliye.", { connectNeeded: label });
    }
    function hubErr(label) {
      return function (e) {
        if (e && e.code === "NOT_CONNECTED") return notConnected(label);
        return reply("Nahi ho paaya: " + (e && e.message || "error"), { error: true });
      };
    }
    // Show the full draft from the hub and wait for a clear yes.
    function askDraft(d, question, done, extra) {
      var p = d.preview || {};
      var to = p.to + (p.detail ? " (" + p.detail + ")" : "");
      var summary = p.channel + " → " + to + ":\n\"" + p.body + "\"" + (question ? " " + question : "");
      var res = ask(d.kind, summary, function () {
        return backend.call("draft.send", { draftId: d.draftId, confirm: "YES" }).then(function () { return reply(done); });
      }, Object.assign({ draft: { channel: p.channel, to: to, subject: p.subject, body: p.body } }, extra || {}));
      pending.draftId = d.draftId;
      return res;
    }
    // Several people match the name: show them, she taps or says "pehla" / the name.
    function offerChoices(what, candidates, pick) {
      var opts = candidates.slice(0, 5).map(function (c) {
        var tag = c.phone ? " (+" + String(c.phone).slice(0, 2) + " ••• " + String(c.phone).slice(-4) + ")" : c.email ? " (" + c.email + ")" : "";
        return { label: c.name + tag, name: c.name, run: function () { return pick(c); } };
      });
      pending = { kind: "choose", summary: what, options: opts };
      return reply(what + " " + opts.map(function (o, i) { return (i + 1) + ". " + o.label; }).join(". ") + ". Kaunsa? Number ya naam boliye.",
                   { choices: opts.map(function (o) { return o.label; }) });
    }
    function chooseFrom(text) {
      var t = String(text || "").toLowerCase().replace(/[^a-z0-9\u0900-\u097f ]+/g, " ").trim();
      var opts = pending.options, idx = 0;
      t.split(/\s+/).some(function (w) { if (ORD[w]) { idx = ORD[w]; return true; } return false; });
      if (/\b(last|aakhri|akhri)\b/.test(t)) idx = opts.length;
      if (!idx) opts.forEach(function (o, i) { if (!idx && o.name && t && (o.name.toLowerCase().indexOf(t) >= 0 || t.indexOf(o.name.toLowerCase().split(" ")[0]) >= 0)) idx = i + 1; });
      return idx >= 1 && idx <= opts.length ? opts[idx - 1] : null;
    }

    function now() { return S.istNow(deps.now ? deps.now() : new Date()); }
    function get(k, d) { var v = storage.get(k); return v == null ? d : v; }
    function reply(say, extra) { var r = { say: say }; for (var k in extra || {}) r[k] = extra[k]; return r; }
    function needBackend(what) {
      return reply("Iske liye pehle Jayvis hub link karna hoga (Connect tab, ek baar). Tab main " + what + " kar paungi.", { setup: true });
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
      var gmail = backend && svc("gmail");
      if (p.intent === "mail.compose") {
        if (!sl.body) return Promise.resolve(reply("Mail mein kya likhna hai? Poora boliye, jaise: " + (sl.to ? A.title(sl.to) : "Riya") + " ko mail likho ki kal test hai."));
        var subject = sl.subject || A.mailSubject(sl.body);
        if (!gmail) {
          var body0 = A.mailBody(sl.to, sl.body), link = A.mailtoLink(/@/.test(sl.to || "") ? sl.to : "", subject, body0);
          return Promise.resolve(ask("mail.compose", "Mail taiyaar hai: \"" + sl.body + "\". Gmail connect nahi hai, isliye mail app khol doon? Send aap dabaengi.",
            function () { return Promise.resolve(reply("Mail app khul raha hai. Check karke Send dabaiye.", { open: link })); },
            { draft: { to: sl.to, subject: subject, body: body0 } }));
        }
        var prepare = function (to, greetName) {
          return backend.call("mail.prepare", { to: to, subject: subject, body: A.mailBody(greetName, sl.body) }).then(function (d) {
            if (d.ok === false) {
              if (d.needChoice) return offerChoices("Kis " + A.title(sl.to) + " ko mail?", d.candidates, function (c) { return prepare(c.email, c.name.split(" ")[0]); });
              return reply(A.title(sl.to || "") + " ka email aapke Gmail contacts mein nahi mila. Email address boliye ya type kijiye.");
            }
            return askDraft(d, "Bhej doon?", "Mail bhej diya.", { altLabel: "Sirf draft rakho",
              alt: function () { return backend.call("draft.saveAsDraft", { draftId: d.draftId, confirm: "YES" }).then(function () { return reply("Draft Gmail mein save kar diya, bheja nahi."); }); } });
          });
        };
        return prepare(sl.to, sl.to && !/@/.test(sl.to) ? sl.to.split(" ")[0] : null).catch(hubErr("Gmail"));
      }
      if (!backend) return Promise.resolve(needBackend("aapke mails padh"));
      if (!gmail) return Promise.resolve(notConnected("Gmail"));
      if (p.intent === "mail.fetch") {
        return backend.call("mail.list", { unread: sl.unread, today: sl.today, from: sl.from, max: 5 }).then(function (list) {
          mails = list || [];
          if (!mails.length) return reply("Koi " + (sl.unread ? "naya " : "") + "mail nahi mila.");
          lastMail = mails[0];
          return reply(mails.length + " mail: " + mails.slice(0, 5).map(function (m, i) { return (i + 1) + ". " + m.fromName + ": " + m.subject; }).join(". ") +
            ". Koi padhna ho to boliye, jaise pehla mail padho.", { mails: mails });
        }).catch(hubErr("Gmail"));
      }
      if (p.intent === "mail.read") {
        var m = mails[(sl.index || 1) - 1];
        if (!m) return Promise.resolve(reply("Pehle boliye: mere mails dikhao."));
        lastMail = m;
        return backend.call("mail.read", { id: m.id }).then(function (full) {
          lastMail = Object.assign({}, m, full);
          return reply(m.fromName + " ka mail, subject " + m.subject + ". " + String(full.body || "").slice(0, 600) +
            " ... Reply karna ho to boliye: reply likho ki ...", { mail: lastMail });
        }).catch(hubErr("Gmail"));
      }
      if (p.intent === "mail.reply") {
        if (!lastMail) return Promise.resolve(reply("Kis mail ka reply? Pehle boliye: mere mails dikhao, phir pehla mail padho."));
        if (!sl.body) return Promise.resolve(reply("Reply mein kya likhna hai? Boliye: reply likho ki ..."));
        var rb = A.mailBody(lastMail.fromName, sl.body);
        return backend.call("mail.prepare", { threadId: lastMail.threadId, body: rb }).then(function (d) {
          return askDraft(d, "Bhej doon?", "Reply bhej diya.", { altLabel: "Sirf draft rakho",
            alt: function () { return backend.call("draft.saveAsDraft", { draftId: d.draftId, confirm: "YES" }).then(function () { return reply("Draft Gmail mein save kar diya, bheja nahi."); }); } });
        }).catch(hubErr("Gmail"));
      }
      return Promise.resolve(reply("Ye mail wala kaam samajh nahi aaya."));
    }

    // ---- WhatsApp: hub (linked device) when connected, otherwise wa.me links ----
    function speakMessages(name, list) {
      if (!list || !list.length) return reply((name ? name + " ki chat mein " : "") + "koi message nahi mila.");
      return reply((name ? name + ": " : "") + "last " + list.length + " messages. " + list.map(function (m) { return m.from + ": " + m.text; }).join(". "), { messages: list });
    }
    function whatsapp(p) {
      var sl = p.slots;
      var live = backend && svc("whatsapp");
      if (p.intent === "whatsapp.unread") {
        if (!live) return Promise.resolve(notConnected("WhatsApp"));
        return backend.call("wa.chats", { max: 6, unreadOnly: true }).then(function (list) {
          if (!list.length) return reply("Koi unread WhatsApp message nahi hai.");
          return reply(list.length + " chats mein naye messages: " + list.map(function (c, i) { return (i + 1) + ". " + c.name + " (" + c.unread + "): " + c.last; }).join(". "), { chats: list });
        }).catch(hubErr("WhatsApp"));
      }
      if (p.intent === "whatsapp.read") {
        if (live) {
          var read = function (q) {
            return backend.call("wa.read", q).then(function (r) {
              if (r.ok === false) {
                if (r.needChoice) return offerChoices("Kiski chat?", r.candidates, function (c) { return read({ jid: c.waJid || c.phone + "@s.whatsapp.net" }); });
                return reply(A.title(sl.contact) + " naam ki chat nahi mili.");
              }
              if (r.chats) return reply("Recent chats: " + r.chats.slice(0, 5).map(function (c, i) { return (i + 1) + ". " + c.name + ": " + c.last; }).join(". "), { chats: r.chats });
              return speakMessages(r.name, r.messages);
            });
          };
          return read(sl.contact ? { contact: sl.contact, max: 5 } : { max: 5 }).catch(hubErr("WhatsApp"));
        }
        var msgs = A.parseWhatsAppExport(get("lastChat", ""));
        if (!msgs.length) return Promise.resolve(notConnected("WhatsApp"));
        var pick = sl.contact ? msgs.filter(function (m) { return m.from.toLowerCase().indexOf(sl.contact) >= 0; }) : msgs;
        return Promise.resolve(speakMessages("", (pick.length ? pick : msgs).slice(-5)));
      }
      if (sl.openOnly) {
        return Promise.resolve(reply("WhatsApp kholne ke liye neeche 'WhatsApp kholo' dabaiye. Kisi ko message bhejna ho to boliye, jaise: Anjali ko WhatsApp karo ki kal class hai.",
          { showLink: "https://wa.me/", link: "https://wa.me/" }));
      }
      if (!sl.message) {
        pending = { kind: "whatsapp.need_text", summary: "", contact: sl.contact };
        return Promise.resolve(reply((sl.contact ? A.title(sl.contact) + " ko " : "") + "kya message bhejna hai?", { pending: { kind: "whatsapp.need_text" } }));
      }
      if (live && sl.contact) {
        var prepare = function (q) {
          return backend.call("wa.prepare", Object.assign({ message: sl.message }, q)).then(function (d) {
            if (d.ok === false) {
              if (d.needChoice) return offerChoices("Kis " + A.title(sl.contact) + " ko bhejun?", d.candidates, function (c) { return prepare({ jid: c.waJid || c.phone + "@s.whatsapp.net" }); });
              return reply("\"" + A.title(sl.contact) + "\" naam ka contact aapke WhatsApp mein nahi mila. Poora naam ya number boliye.");
            }
            return askDraft(d, "Bhej doon?", "WhatsApp message bhej diya.");
          });
        };
        return prepare({ contact: sl.contact }).catch(hubErr("WhatsApp"));
      }
      // not connected: open WhatsApp with the text filled in; she picks the chat and taps Send
      var link = A.whatsappLink(/\d{10}/.test(sl.contact || "") ? sl.contact : "", sl.message);
      var nm = sl.contact ? A.title(sl.contact) : "jis chat ko aap chunengi";
      return Promise.resolve(ask("whatsapp.send", "WhatsApp " + nm + " ke liye: \"" + sl.message + "\". WhatsApp khol doon? Chat chunkar Send aap dabaengi.", function () {
        return Promise.resolve(reply("WhatsApp khul raha hai, message bhara hua hai. Chat chuniye aur Send dabaiye.", { open: link }));
      }, { draft: { to: nm, body: sl.message }, link: link }));
    }

    // ---- Drive --------------------------------------------------------------
    function listFiles(list, empty) {
      files = list || [];
      if (!files.length) return reply(empty);
      return reply(files.length + " file mili: " + files.slice(0, 5).map(function (f, i) { return (i + 1) + ". " + f.name; }).join(". "),
                   { files: files, showLink: files[0].url || null });
    }
    function drive(p) {
      if (!backend) return Promise.resolve(needBackend("Drive files dhoondh"));
      if (!svc("drive")) return Promise.resolve(notConnected("Google Drive"));
      var sl = p.slots;
      if (p.intent === "drive.recent") return backend.call("drive.recent", { max: 5 }).then(function (l) { return listFiles(l, "Drive khaali lag rahi hai."); }).catch(hubErr("Google Drive"));
      if (p.intent === "drive.find") {
        if (!sl.query) return Promise.resolve(reply("Kaunsi file dhoondhni hai?"));
        return backend.call("drive.find", { query: sl.query, max: 5 }).then(function (l) { return listFiles(l, "\"" + sl.query + "\" naam ki koi file nahi mili."); }).catch(hubErr("Google Drive"));
      }
      if (p.intent === "drive.rename") {
        if (!sl.from || !sl.to) return Promise.resolve(reply("Aise boliye: Genetics notes ka naam Genetics final rakho."));
        return backend.call("drive.prepareRename", { from: sl.from, to: sl.to }).then(function (d) {
          if (d.ok === false) return reply("\"" + sl.from + "\" file nahi mili.");
          return askDraft(d, "Kar doon?", "Naam badal diya: " + sl.to + ".");
        }).catch(hubErr("Google Drive"));
      }
      if (p.intent === "drive.share") {
        if (!sl.file) return Promise.resolve(reply("Kaunsi file share karni hai?"));
        if (!sl.to) return Promise.resolve(reply("Kiske saath share karni hai?"));
        var share = function (to) {
          return backend.call("drive.prepareShare", { file: sl.file, to: to, role: sl.role }).then(function (d) {
            if (d.ok === false) {
              if (d.needChoice) return offerChoices("Kis " + A.title(sl.to) + " ke saath?", d.candidates, function (c) { return share(c.email); });
              if (d.notFound) return reply("\"" + sl.file + "\" file nahi mili.");
              return reply(A.title(sl.to) + " ka email aapke Google contacts mein nahi mila. Email address boliye.");
            }
            return askDraft(d, "Share karun?", "Share kar diya.");
          });
        };
        return share(sl.to).catch(hubErr("Google Drive"));
      }
      if (p.intent === "drive.slides") return Promise.resolve(reply("Lecture se slides banana abhi hub mein nahi hai. Aap 'ppt' boliye to Claude mein bana dungi."));
      return Promise.resolve(reply("Ye Drive wala kaam samajh nahi aaya."));
    }

    // ---- Photos / YouTube ------------------------------------------------------
    function photos(p) {
      if (!backend) return Promise.resolve(needBackend("Google Photos khol"));
      if (!svc("photos")) return Promise.resolve(notConnected("Google Photos"));
      if (p.intent === "photos.picked") {
        return backend.call("photos.picked", {}).then(function (r) {
          if (!r.ready) return reply("Abhi photos chuni nahi gayi. Google Photos mein photos chunkar Done dabaiye, phir boliye: chuni hui photos.");
          return reply(r.items.length + " photos mil gayi: " + r.items.slice(0, 5).map(function (x) { return x.name; }).join(", ") + ".", { photos: r.items });
        }).catch(hubErr("Google Photos"));
      }
      return backend.call("photos.pick", {}).then(function (r) {
        lastPicker = r.sessionId;
        return reply("Google Photos khul raha hai. Photos chuniye aur Done dabaiye, phir boliye: chuni hui photos.", { open: r.pickerUri });
      }).catch(hubErr("Google Photos"));
    }
    function youtube(p) {
      if (!backend) return Promise.resolve(needBackend("YouTube dekh"));
      if (!svc("youtube")) return Promise.resolve(notConnected("YouTube"));
      var sl = p.slots;
      var action = p.intent === "youtube.liked" ? "youtube.liked" : p.intent === "youtube.subs" ? "youtube.subs" : "youtube.search";
      if (action === "youtube.search" && !sl.query) return Promise.resolve(reply("YouTube par kya dhoondhun?"));
      return backend.call(action, { query: sl.query, max: 5 }).then(function (list) {
        if (!list.length) return reply("YouTube par kuch nahi mila.");
        return reply(list.slice(0, 5).map(function (v, i) { return (i + 1) + ". " + v.title + (v.channel ? " (" + v.channel + ")" : ""); }).join(". "),
                     { videos: list, showLink: list[0].url });
      }).catch(hubErr("YouTube"));
    }

    // ---- LinkedIn / Groww -------------------------------------------------------
    function linkedin(p) {
      var text = A.linkedinDraft(p.slots.topic);
      if (backend && svc("linkedin")) {
        return backend.call("linkedin.prepare", { text: text }).then(function (d) {
          return askDraft(d, "Post kar doon?", "LinkedIn par post ho gaya.");
        }).catch(hubErr("LinkedIn"));
      }
      var link = A.linkedinLink(text);
      return Promise.resolve(ask("linkedin.draft", "LinkedIn post ka draft: \"" + text.split("\n")[0] + "\" (poora screen par hai). LinkedIn mein khol doon? Post aap dabaengi.",
        function () { return Promise.resolve(reply("LinkedIn khul raha hai, text bhara hua hai. Check karke Post dabaiye.", { open: link })); },
        { draft: { body: text }, link: link }));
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
    function dropPending() {
      var p = pending; pending = null;
      if (p && p.draftId && backend) Promise.resolve(backend.call("draft.cancel", { draftId: p.draftId })).catch(function () {});
      return p;
    }
    function withTimeout(promise, ms) {
      return new Promise(function (res, rej) {
        var t = setTimeout(function () { rej(new Error("timeout")); }, ms);
        Promise.resolve(promise).then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
      });
    }

    // Rules first for yes / no / stop / repeat (instant, offline, and the only way to say YES).
    // Everything else goes to the hub's model, which knows her contacts and natural phrasing;
    // if it is slow or unsure, the offline rules decide.
    var RULE_ONLY = /^(confirm\.|system\.|voice\.)/;
    function decide(raw) {
      var p = I.parse(raw, { pending: !!(pending && pending.run) });
      if (RULE_ONLY.test(p.intent) || !deps.understand) return Promise.resolve(p);
      var choices = pending && pending.kind === "choose" ? pending.options.map(function (o) { return o.name; }) : [];
      return withTimeout(deps.understand(raw, { pending: !!(pending && pending.run), choices: choices }), 5000).then(function (u) {
        if (!u || !u.intent) return p;
        if (u.intent === "ask.open" && p.intent !== "ask.open") return p;
        var slots = Object.assign({}, u.slots || {});
        if (u.intent === "ask.open" && !slots.question) slots.question = raw;
        if (slots.contact) slots.contact = String(slots.contact).trim();
        return { area: p.area, intent: u.intent, slots: slots, heardAs: u.heardAs || null, via: "model" };
      }).catch(function () { return p; });
    }

    function handle(text, opts) {
      opts = opts || {};
      var raw = String(text || "");
      if (W && opts.wake !== false) { var w = W.match(raw); if (w.wake) raw = w.rest; }
      if (!raw.trim()) return Promise.resolve(reply("Haan, boliye?"));
      if (pending && pending.kind === "whatsapp.need_text") {
        var cn = pending.contact; pending = null;
        if (/^(cancel|nahi|rehne do|chhodo)\b/i.test(raw.trim())) return Promise.resolve(reply("Theek hai, cancel kar diya."));
        return finish(whatsapp({ intent: "whatsapp.send", slots: { contact: cn, message: raw.trim() } }), { intent: "whatsapp.send", area: 4 });
      }
      if (pending && pending.kind === "choose") {
        var opt = chooseFrom(raw);
        if (opt) { pending = null; return finish(opt.run(), { intent: "choose", area: 1 }); }
      }
      return decide(raw).then(function (p) {
        var out;
        if (p.intent === "choose" && pending && pending.kind === "choose") {
          var o = pending.options[(+p.slots.index || 0) - 1];
          if (o) { pending = null; out = o.run(); }
          else out = Promise.resolve(reply("Number ya naam dobara boliye."));
        }
        else if (p.intent === "confirm.yes" && p.via === "model") out = Promise.resolve(reply("Saaf boliye: haan ya nahi."));   // only a clear yes sends
        else if (p.intent === "confirm.yes") out = confirmYes();
        else if (p.intent === "confirm.none") out = Promise.resolve(reply("Abhi confirm karne ke liye kuch nahi hai."));
        else if (p.intent === "confirm.no") { dropPending(); out = Promise.resolve(reply("Theek hai, nahi bheja. Cancel kar diya.")); }
        else {
          var dropped = pending ? "Pehla wala kaam cancel kar diya. " : "";
          dropPending();
          out = Promise.resolve(route(p)).then(function (r) { if (dropped) r.say = dropped + r.say; return r; });
        }
        return finish(out, p);
      });
    }
    function finish(out, p) {
      return Promise.resolve(out).then(function (r) {
        r.intent = p.intent; r.area = p.area;
        if (p.heardAs) r.heardAs = p.heardAs;
        if (p.via) r.via = p.via;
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
      if (k === "mail") return mail(p);
      if (k === "whatsapp") return whatsapp(p);
      if (k === "drive") return drive(p);
      if (k === "photos") return photos(p);
      if (k === "youtube") return youtube(p);
      if (k === "linkedin") return linkedin(p);
      if (k === "groww") return Promise.resolve(groww(p));
      if (k === "ask") return askOpen(p);
      if (p.intent === "choose") return Promise.resolve(reply("Abhi chunne ke liye kuch nahi hai."));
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
      cancel: function () { dropPending(); return reply("Cancel kar diya."); },
      alt: function () { var p = pending; pending = null; return p && p.alt ? p.alt() : Promise.resolve(reply("")); },
      choose: function (i) {                                                // tapping a name in the list
        if (!pending || pending.kind !== "choose" || !pending.options[i]) return Promise.resolve(reply("Abhi chunne ke liye kuch nahi hai."));
        var o = pending.options[i]; pending = null;
        return finish(o.run(), { intent: "choose", area: 1 });
      },
      get pending() { return pending ? { kind: pending.kind, summary: pending.summary } : null; }
    };
  }

  var api = { createEngine: createEngine, memoryStorage: memoryStorage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
