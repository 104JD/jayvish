/* Jayvish intents (browser + Node): one spoken sentence (Hinglish first) -> one intent.
 *
 *   parse("Riya ko WhatsApp karo ki kal class 9 baje hai")
 *     -> { area: 4, intent: "whatsapp.send", slots: { contact: "riya", message: "kal class 9 baje hai" }, outgoing: true }
 *
 * Areas follow Imou's list: 1 any sentence -> action, 2 schedule, 3 email, 4 WhatsApp,
 * 5 Drive, 6 LinkedIn, 7 Groww, 8 open questions (model router), 9 wake word, 10 voice.
 * Rules only: free, offline, instant. Anything not matched becomes "ask.open" for the model router.
 */
(function (root) {
  "use strict";
  var H = root.JayvishHinglish || (typeof require === "function" ? require("./hinglish.js") : null);

  var WEEKDAYS = { monday: ["monday","somvar","somvaar","mon"], tuesday: ["tuesday","mangalvar","mangalvaar","tue"],
    wednesday: ["wednesday","budhvar","budhvaar","wed"], thursday: ["thursday","guruvar","guruvaar","brihaspativar","thu"],
    friday: ["friday","shukravar","shukravaar","fri"], saturday: ["saturday","shanivar","shanivaar","sat"],
    sunday: ["sunday","ravivar","ravivaar","itvaar","sun"] };
  var MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  var NOT_NAMES = /^(mujhe|mujhko|isko|usko|unko|sabko|sab|ye|yeh|is|us|aaj|kal|whatsapp|mail|email|message|msg|file|drive|groww|linkedin|class|batch|main|mein|me|aap|tum|students|bachcho|bachchon)$/;
  var BATCH = /\b(?:26-)?([a-z]{2,3}\d{3}[a-z]{2})\b/i;

  function has(t, re) { return re.test(t); }
  function words(t) { return t.split(/\s+/).filter(Boolean); }
  function tidy(s) { return String(s || "").replace(/^[\s,:;-]+|[\s,.;:-]+$/g, "").replace(/\s+/g, " "); }

  // "riya ko ..." / "to riya" / "riya ke saath" / "with riya" -> "riya"
  function findContact(t) {
    var m = t.match(/(?:^|\s)([a-z][a-z.@0-9_+-]*)\s+(?:ko|ke\s+liye|ke\s+saath|ke\s+sath)\b/);
    if (m && !NOT_NAMES.test(m[1])) return m[1];
    m = t.match(/\b(?:to|with|for)\s+([a-z][a-z.@0-9_+-]*)/);
    if (m && !NOT_NAMES.test(m[1]) && !/^(whatsapp|mail|email|linkedin|drive|groww|the|my|me|this|that|today|tomorrow)$/.test(m[1])) return m[1];
    return null;
  }
  // the message after "ki" / "that" / "saying" / ":" — keeps her words as said
  function messageAfter(original, t, startAt) {
    var rest = t.slice(startAt || 0);
    var m = rest.match(/(?:^|\s)(?:ki|that|saying|kehna|bolo\s+ki|likho\s+ki|bolo|likho)\s+(.+)$/) || rest.match(/:\s*(.+)$/);
    return m ? tidy(m[1]) : "";
  }
  // ---- casual phrasing helpers (natural Hindi / English / Hinglish) ----------
  var FILLER = /^(?:(?:please|can you|could you|will you|would you|kindly|zara|jara|thoda|yaar|yar|hey|hello|hi jayvis|ok|okay|now|abhi|ek kaam karo|suno|listen|arre|arey)\s+)+/;
  var NAME = "([a-z][a-z.'-]*)";
  var NOT_NAME_AFTER_VERB = /^(whatsapp|message|text|mail|email|the|my|a|an|this|that|to|ko|karo|kar|do|him|her|them|me|us|all|sabko|chat|chats|it|please|and|ki|ka|ke|send|bhejo|kholo|open|padho|read|check|unread|new|naye|naya|last|today|aaj|kal|for|about|saying|linkedin|drive|groww|class|classes|schedule|notes|pdf|file|files|portfolio|is|isko|usko|from|se|inbox)$/;
  var SEND_V = "(?:karo|kar do|karo do|kardo|kar dena|kar dijiye|kariye|kar|bhejo|bhej do|bhej dena|bhej dijiye|bhejiye|bhej|send karo|send kar do|send kar|send|likho|likh do|daalo|dal do|daal do|do|dena|dijiye)";
  var TELL_V = "(?:bolo|bol do|bol dena|bol dijiye|bol de|bol dena ki|keh do|keh dena|keh dijiye|kehna|bata do|bata dena|tell|say|inform karo|inform kar do)";

  function stripFillers(t) { return t.replace(FILLER, "").trim(); }
  function okName(n) { return !!n && !NOT_NAMES.test(n) && !NOT_NAME_AFTER_VERB.test(n); }
  function cleanMsg(m) {
    m = tidy(m || "");
    m = m.replace(/^(?:ki|ke|that|saying|and say|and tell|bolo ki|bol ki|:)\s+/i, "");
    m = m.replace(/\s+(?:on|via|through|pe|par|mein|me)\s+(?:whatsapp|message|text)$/i, "");
    m = m.replace(/\s+(?:please|plz)$/i, "");
    return tidy(m);
  }

  // WhatsApp: pull BOTH the contact and the message out of casual sentences.
  function whatsappSlots(t) {
    var contact = null, message = "", m;
    var body = t.replace(/\s+(?:on|via|through|pe|par|mein|me)\s+(?:whatsapp|message|text)\s*$/, "");
    // A. "send <message> to <name>" / "<message> <name> ko bhejo"
    m = body.match(new RegExp("^(?:please\\s+)?(?:send|forward|bhejo|bhej do|bhej)\\s+(.+?)\\s+(?:to|ko)\\s+" + NAME + "(?:\\s+(?:ko|please))?$"));
    if (m && okName(m[2])) { contact = m[2]; message = m[1]; }
    if (!contact) {
      // B. "<name> ko ..."
      m = body.match(new RegExp("(?:^|\\s)" + NAME + "\\s+(?:ko|ke liye)\\s+(.*)$"));
      if (m && okName(m[1])) {
        contact = m[1];
        var rest = m[2];
        var k = rest.match(/^(.*?)\b(?:ki|that|saying)\s+(.+)$/);
        if (k && /\b(?:bolo|bol|keh|bata|likho|likh|message|whatsapp|text|karo|kar|bhejo|bhej|send|do)\b/.test(k[1])) message = k[2];
        else {
          var v = rest.match(new RegExp("^(?:(?:whatsapp|message|text)\\s*(?:pe|par|mein|me)?\\s*)?" + SEND_V + "\\b\\s*(.*)$")) ||
                  rest.match(new RegExp("^" + TELL_V + "\\b\\s*(.*)$")) ||
                  rest.match(/^(?:whatsapp|message|text)\s+(.*)$/);
          if (v) message = v[1];
          else {
            var tv = rest.match(new RegExp("^(.+?)\\s+(?:(?:whatsapp|message|text)\\s+)?" + SEND_V + "$"));
            if (tv && !/^(?:whatsapp|message|text)$/.test(tv[1])) message = tv[1];
          }
        }
      }
    }
    if (!contact) {
      m = body.match(new RegExp("^tell\\s+" + NAME + "\\b(.*)$"));
      if (m && okName(m[1])) { contact = m[1]; message = m[2].replace(/^\s*(?:to|that|ki)\s+/, ""); }
    }
    if (!contact) {
      // C. "open whatsapp find <name> and text <message>" / "message <name> <message>" / "whatsapp <name> ..."
      m = body.match(new RegExp("\\b(?:find|search|dhoondo|dhundo|khojo|look for|select|choose)\\s+" + NAME + "\\b(.*)$"));
      if (m && okName(m[1])) {
        contact = m[1];
        var after = m[2].replace(/^\s*(?:and|aur|then|phir)?\s*(?:text|message|send|bolo|likho|bhejo|karo|type)?\s*(?:karo|kar do|do)?\s*/, "");
        message = after;
      }
    }
    if (!contact) {
      m = body.match(new RegExp("^(?:(?:open|kholo|go to)\\s+)?(?:whatsapp|message|text)\\s+(?:karo\\s+|karke\\s+)?(?:to\\s+)?" + NAME + "\\b(.*)$")) ||
          body.match(new RegExp("^(?:send\\s+)?(?:a\\s+)?(?:whatsapp|message|text)\\s+(?:to\\s+)" + NAME + "\\b(.*)$"));
      if (m && okName(m[1])) {
        contact = m[1];
        message = m[2].replace(/^\s*(?:ko)?\s*(?:and|aur)?\s*/, "").replace(new RegExp("^(?:(?:whatsapp|message|text)\\s*)?(?:" + SEND_V.slice(3, -1) + "|" + TELL_V.slice(3, -1) + ")\\b\\s*"), "");
      }
    }
    if (!contact) {
      m = body.match(new RegExp("\\b(?:to|with)\\s+" + NAME + "\\b"));
      if (m && okName(m[1])) contact = m[1];
    }
    if (!contact) contact = findContact(body);
    if (!message) message = messageAfter(null, body, 0);
    message = cleanMsg(message);
    if (/^(?:karo|kar do|bhejo|bhej do|send|please|whatsapp|message|text|kholo|open)$/.test(message)) message = "";
    return { contact: contact, message: message };
  }

  function amountIn(t) {
    var best = null, re = /(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|hazaar|hazar|hajar|thousand|lakh|lac)?\b/g, m;
    while ((m = re.exec(t))) {
      var n = parseFloat(m[1].replace(/,/g, ""));
      var u = (m[2] || "").toLowerCase();
      if (/^(k|hazaar|hazar|hajar|thousand)$/.test(u)) n *= 1000;
      if (/^(lakh|lac)$/.test(u)) n *= 100000;
      if (best === null || n > best) best = n;
    }
    return best;
  }

  // date words -> {kind:"today"|"tomorrow"|"dayafter"|"weekday"|"date", value}
  function whenIn(t) {
    if (/\b(aaj|today|abhi)\b/.test(t)) return { kind: "today" };
    if (/\b(parso|parson|day after tomorrow)\b/.test(t)) return { kind: "dayafter" };
    if (/\b(kal|tomorrow|kl)\b/.test(t)) return { kind: "tomorrow" };
    for (var d in WEEKDAYS) {
      if (WEEKDAYS[d].some(function (w) { return new RegExp("\\b" + w + "\\b").test(t); })) return { kind: "weekday", value: d };
    }
    var m = t.match(/\b(\d{1,2})\s*(?:tarikh\s*)?(?:ko\s*)?(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)?\b/);
    if (m && (m[2] || /tarikh/.test(t))) {
      var mi = m[2] ? MONTHS.findIndex(function (x) { return x.slice(0, 3) === m[2].slice(0, 3); }) : -1;
      return { kind: "date", day: +m[1], month: mi >= 0 ? mi + 1 : null };
    }
    return null;
  }

  function result(area, intent, slots, extra) {
    var r = { area: area, intent: intent, slots: slots || {}, outgoing: false };
    for (var k in extra || {}) r[k] = extra[k];
    return r;
  }

  var YES = /^(?:haan|haa|ha|han|yes|yeah|yep|ok|okay|okk|theek hai|thik hai|thik h|sahi hai|confirm|confirmed|done|ji|ji haan|haan ji|sure|bilkul|chalo|kar do|karo|bhej do|bhejo|send|send it|send karo|post karo|haan bhejo|haan bhej do|haan kar do|go ahead)(?:\s+(?:ji|do|karo|bhejo|bhej do|kar do|please|it|now|abhi))*$/;
  var NO = /^(?:nahi|nahin|nhi|na|no|nope|cancel|cancel karo|mat bhejo|mat karo|ruko|ruk jao|rehne do|chhodo|chodo|don'?t|stop)(?:\s+\w+){0,3}$/;

  function parse(input, ctx) {
    ctx = ctx || {};
    var original = String(input || "").trim();
    var t = H ? H.clean(original) : original.toLowerCase();
    if (!t) return result(1, "none", {});
    if (!ctx.pending) t = stripFillers(t) || t;

    if (ctx.pending) {
      if (NO.test(t) || /\b(mat bhejo|mat karo|cancel)\b/.test(t)) return result(1, "confirm.no", {});
      if (YES.test(t)) return result(1, "confirm.yes", {});
      var edit = t.match(/^(?:change|badlo|badal do|edit)\s+(?:karo\s+)?(?:ki|to|:)?\s*(.+)$/);
      if (edit) return result(1, "confirm.edit", { text: tidy(edit[1]) });
    }
    else if (YES.test(t) && t.split(" ").length <= 3) return result(1, "confirm.none", {});
    if (/^(stop|chup|chup ho jao|chup raho|chup karo|bas|bas karo|shh|quiet|ruk jao|ruko|ruk|ruk ja|ruk jao zara|stop speaking|awaaz roko|awaaz band karo|band karo|stop it|stop talking|ruko zara|zara ruko|ek minute ruko|ruko ek minute)$/.test(t)) return result(10, "system.stop", {});
    if (/^(repeat|repeat karo|repeat that|phir se bolo|phir se|phir bolo|phir se sunao|phir sunao|dobara bolo|dobara sunao|dobara|dubara bolo|again|say again|say that again|ek baar aur|ek baar aur bolo|ek baar phir|once more|replay)$/.test(t)) return result(10, "system.repeat", {});
    if (/^(help|madad|kya kya kar sakt[ie] ho|what can you do|tum kya kar sakt[ie] ho)/.test(t)) return result(1, "system.help", {});

    // ---- 10 voice -------------------------------------------------------
    if (/\b(awaaz|awaz|voice|aawaz)\b/.test(t) && /\b(badlo|badal|change|ladki|ladke|female|male|aurat|mard|aadmi)\b/.test(t)) {
      var g = /\b(female|ladki|aurat|lady|woman)\b/.test(t) ? "female" : /\b(male|ladka|ladke|mard|aadmi|man)\b/.test(t) ? "male" : "next";
      return result(10, "voice.set", { gender: g });
    }
    if (/\b(hindi|english|hinglish)\s+(mein|me|main|in)\s+(bolo|baat karo|jawab do|reply|speak|talk)\b/.test(t)) {
      return result(10, "voice.lang", { lang: /hindi/.test(t) && !/hinglish/.test(t) ? "hi-IN" : /english/.test(t) ? "en-IN" : "hinglish" });
    }

    // ---- 7 Groww -------------------------------------------------------
    if (/\b(groww|grow|gro|sip|mutual funds?|nivesh|invest|investment|share market|stocks?|portfolio)\b/.test(t)) {
      if (/\b(withdraw|withdrawal|nikal|nikalo|nikaal|nikaalo|redeem|wapas|add money|add funds?|deposit|jama|bank (?:se|mein|me)|wallet|balance (?:add|mein|me))\b/.test(t)
          || /\b(paise|paisa|money|rupaye|rupees)\s+(add|daalo|dalo|daal do|jama)\b/.test(t)) {
        return result(7, "groww.money_blocked", {});
      }
      if (/\b(invest|sip|lagao|laga do|lagado|kharido|kharid lo|buy|nivesh|daalo|dalo|daal do)\b/.test(t)) {
        var tg = t.replace(/\b(nifty)\s*(next\s*)?(\d+)\b/g, function (_, a, b, n) { return a + "_" + (b ? "next_" : "") + n; });
        var amt = amountIn(tg.replace(/\bnifty_\w+/g, " "));
        var fund = tidy(tg.replace(/\b(groww|grow|gro|app)\b/g, " ")
          .replace(/(?:₹|rs\.?|inr)?(?<![_\w])\d[\d,]*(?:\.\d+)?\s*(k|hazaar|hazar|hajar|thousand|lakh|lac)?\s*(rupaye|rupees|rupay|rs|ka|ke|ki)?\b/g, " ")
          .replace(/\b(mein|me|main|pe|par|in|into|ka|ke|ki|ek|a|sip|monthly|mahine|har|mahina|invest|investment|karo|kar do|lagao|laga do|lagado|kharido|kharid lo|buy|nivesh|daalo|dalo|daal do|please|mera|meri|mere|my|of|worth|rupaye|rupees|rupay|rs)\b/g, " "));
        fund = fund.replace(/_/g, " ");
        return result(7, "groww.invest", { amount: amt, fund: fund || null, sip: /\b(sip|monthly|har mahine)\b/.test(t) }, { outgoing: true });
      }
      return result(7, "groww.open", {});
    }

    // ---- 6 LinkedIn ----------------------------------------------------
    if (/\b(linkedin|linked in|linkdin)\b/.test(t)) {
      var tp = tidy(t.replace(/\b(linkedin|linked in|linkdin|post|posts|ek|likho|likh do|likhna|draft|karo|kar do|banao|bana do|write|a|ke baare mein|ke bare mein|ke baare me|ke bare me|baare|bare|about|par|pe|on|ke|liye|mere|meri|mera|my|please|ka|ki)\b/g, " "));
      return result(6, "linkedin.draft", { topic: tp || null }, { outgoing: true });
    }

    // ---- 4 WhatsApp ----------------------------------------------------
    // "hi to ajay", "good morning to riya bhej do", "namaste ko priya" -> a short greeting message
    var greet = t.match(/^(hi|hii|hello|hey|namaste|namaskar|good morning|good night|good evening|good afternoon|thank you|thanks|happy birthday|congratulations|congrats|sorry)\s+(?:to|ko)\s+([a-z][a-z.'-]*)(?:\s+(?:ko|on whatsapp|whatsapp pe|whatsapp par))?(?:\s+(?:bhejo|bhej do|send|send karo|bolo|bol do|karo|kar do))?$/);
    if (greet && okName(greet[2])) {
      var gm = greet[1].replace(/\b\w/g, function (c) { return c.toUpperCase(); });
      return result(4, "whatsapp.send", { contact: greet[2], message: gm }, { outgoing: true });
    }
    var waWord = /\bwhatsapp\b/.test(t);
    var msgWord = /\b(message|text)\b/.test(t) && !/\b(mail|email|gmail|inbox)\b/.test(t);
    var tellKo = /\bko\s+(?:(?:whatsapp|message|text)\s+)?(?:bolo|bol do|bol dena|bol dijiye|bol de|keh do|keh dena|keh dijiye|kehna|bata do|bata dena|tell|likh do)\b/.test(t);
    var tellEn = /^tell\s+(?!me\b|us\b|him\b|them\b)[a-z]/.test(t) && !/\b(mail|email)\b/.test(t);
    var sendToEn = /^(?:send|forward)\s+.+\s+to\s+[a-z]/.test(t) && !/\b(mail|email|gmail|drive|share|linkedin|file|files|doc|docs|slides?|folder)\b/.test(t) &&
      (/\b(whatsapp|message|text)\b/.test(t) || !/\b(notes?|pdf|ppt|pptx|sheet|presentation|assignment|dpp|homework)\b/.test(t));
    var readish = /\b(padh|padho|padhke|padh ke|read|sunao|suna do|dikhao|show|check|kya likha|kya bola|kya bheja|last|latest|naye|new|unread|chats?|aaye|aaya)\b/.test(t);
    if (waWord || msgWord || tellKo || tellEn || sendToEn || (/\bchats?\b/.test(t) && readish && !/\b(mail|email)\b/.test(t))) {
      var sendish = /\b(bhejo|bhej do|bhej|send|bolo|bol do|bol de|keh do|likho|likh do|karo ki|kar do ki|keh do|batao ki|text|find)\b/.test(t) ||
        / ki /.test(" " + t.replace(/\b\w+ ki (?:chat|chats|messages?)\b/g, "") + " ") && /\bko\b/.test(t) ||
        /^(?:message|text|whatsapp)\s+(?!(?:ke|ki|ka|pe|par|mein|me|chat|chats|messages?|naye|new|last|latest)\b)[a-z]/.test(t) || tellKo || tellEn || sendToEn;
      var openOnly = /^(?:open|kholo|start|launch)?\s*whatsapp\s*(?:kholo|open|khol do|chalu karo|start karo)?$/.test(t);
      if (openOnly) return result(4, "whatsapp.send", { contact: null, message: null, openOnly: true }, { outgoing: true });
      if (readish && !sendish) {
        var rc = t.match(/\b([a-z][a-z.]*)\s+(?:ki|ka|ke)\s+(?:whatsapp|chat|chats|messages?)\b/) || t.match(/\b(?:chat|messages?)\s+(?:of|from|with)\s+([a-z][a-z.]*)/);
        var rname = rc && !NOT_NAMES.test(rc[1]) ? rc[1] : null;
        return result(4, "whatsapp.read", { contact: rname });
      }
      var ws = whatsappSlots(t);
      return result(4, "whatsapp.send", { contact: ws.contact, message: ws.message || null }, { outgoing: true });
    }

    // ---- 3 Email -------------------------------------------------------
    if (/\b(mail|mails|email|emails|e-mail|gmail|inbox|reply|jawab)\b/.test(t)) {
      if (/\b(reply|jawab|jawaab)\b/.test(t)) {
        return result(3, "mail.reply", { body: messageAfter(original, t) || null }, { outgoing: true });
      }
      var reading = /\b(check|dikhao|show|padho|padh|read|sunao|batao|aaya|aaye|aayi|aai|mila|mile|fetch|open|kholo|unread|inbox|list|kitne|koi|any|new|naye|naya|nayi|dekh|dekho|dekhe)\b/.test(t);
      var to = findContact(t), body2 = "", msubj = null;
      if (!reading) {
        var mm;
        if (!to && (mm = t.match(new RegExp("\\b(?:mail|email)\\s+(?:karo\\s+|kar do\\s+)?(?:to\\s+)?" + NAME + "\\b(.*)$"))) && okName(mm[1])) {
          to = mm[1];
          body2 = mm[2];
        }
        if (!to && (mm = t.match(new RegExp("^(?:send\\s+)?(?:a\\s+)?(?:mail|email)\\s+" + NAME + "\\b(.*)$"))) && okName(mm[1])) { to = mm[1]; body2 = mm[2]; }
        if (to && !body2) {
          var k2 = t.match(/\b(?:ki|that|saying|about|regarding|ke baare mein|ke bare mein)\s+(.+)$/);
          if (k2) body2 = k2[1];
        }
        body2 = cleanMsg(body2.replace(/^\s*(?:ko|ke liye)?\s*(?:mail|email)?\s*(?:karo|kar do|kar dena|bhejo|bhej do|send karo|send kar do|send|likho|likh do|karo ki)?\s*/, "").replace(/^\s*(?:about|regarding)\s+/, ""));
        if (/^(?:karo|kar do|bhejo|send|please)$/.test(body2)) body2 = "";
      }
      if (to && (!reading || body2)) {
        var body = messageAfter(original, t) || body2;
        var subj = t.match(/\b(?:subject|vishay)\s+(.+?)(?:\s+(?:aur|and|ki|body)\b|$)/);
        return result(3, "mail.compose", { to: to, subject: subj ? tidy(subj[1]) : msubj, body: body || null }, { outgoing: true });
      }
      var idx = t.match(/\b(pehla|pehli|first|1st|doosra|dusra|second|2nd|teesra|tisra|third|3rd|last|aakhri)\b/);
      var map = { pehla: 1, pehli: 1, first: 1, "1st": 1, doosra: 2, dusra: 2, second: 2, "2nd": 2, teesra: 3, tisra: 3, third: 3, "3rd": 3 };
      if (idx && /\b(padh|padho|read|sunao|kholo|open|dikhao)\b/.test(t) && map[idx[1]]) return result(3, "mail.read", { index: map[idx[1]] });
      var from = t.match(/\b([a-z][a-z.]*)\s+(?:ka|ki|ke)\s+(?:mail|mails|email|emails)\b/) || t.match(/\b(?:mail|mails|email|emails)\s+(?:from|se)\s+([a-z][a-z.@]*)/) || t.match(/\bfrom\s+([a-z][a-z.@]*)/);
      return result(3, "mail.fetch", { unread: /\b(unread|naye|nayi|naya|new|bina padhe)\b/.test(t), today: /\b(aaj|today)\b/.test(t),
                                        from: from && !NOT_NAMES.test(from[1]) ? from[1] : null });
    }

    // ---- 5 Drive ---------------------------------------------------------
    var driveWord = /\b(drive|file|files|folder|doc|docs|document|pdf|ppt|pptx|slides?|presentation|notes)\b/.test(t);
    if (driveWord) {
      if (/\b(slides?|ppt|presentation)\b/.test(t) && /\b(banao|bana do|banado|bnao|make|create|bana)\b/.test(t)) {
        var src = t.match(/^(.+?)\s+(?:se|say|from|ke|ki)\s+(?:slides?|ppt|presentation)/) || t.match(/\bfrom\s+(.+?)(?:\s+(?:banao|bana do|make|create)|$)/) || t.match(/\b(?:of|on)\s+(.+)$/);
        var source = src ? tidy(src[1].replace(/\b(drive|mein|me|ki|ka|ke|wali|wala|file|doc|make|create|slides?|ppt)\b/g, " ")) : null;
        return result(5, "drive.slides", { source: source || null }, { outgoing: true });
      }
      if (/\brename\b/.test(t) || /\b(naam|name)\b.*\b(rakho|rakh do|badlo|badal do|kar do|change karo|change)\b/.test(t)) {
        var rn = t.match(/rename\s+(.+?)\s+(?:to|se|as)\s+(.+)$/) ||
                 t.match(/^(.+?)\s+(?:ka|ki|ke)\s+(?:naam|name)\s+(?:badal\s*(?:kar|ke)?\s*)?(.+?)\s+(?:rakho|rakh do|kar do|karo|badlo|change karo|se badlo)$/) ||
                 t.match(/^(.+?)\s+(?:ka|ki|ke)\s+(?:naam|name)\s+(.+?)\s+(?:mein|me)\s+(?:badlo|badal do|change karo)$/);
        var clean = function (s) { return s ? tidy(s.replace(/\b(file|drive|wali|wala|ki|ka|mein|me|the)\b/g, " ")) : null; };
        return result(5, "drive.rename", { from: rn ? clean(rn[1]) : null, to: rn ? tidy(rn[2]) : null }, { outgoing: true });
      }
      if (/\b(share|bhejo|bhej do|send)\b/.test(t)) {
        var who = findContact(t);
        var fm = t.match(/^(.+?)\s+(?:file\s+)?(?:[a-z.@0-9_+-]+)\s+(?:ko|ke saath|ke sath)\b/) || t.match(/\bshare\s+(.+?)\s+(?:with|to)\s+/);
        var file = fm ? tidy(fm[1].replace(/\b(drive|mein|me|se|ki|ka|wali|wala|file|share|karo|the)\b/g, " ")) : null;
        var role = /\b(edit|editor|badal sake|change kar sake)\b/.test(t) ? "writer" : "reader";
        return result(5, "drive.share", { file: file || null, to: who, role: role }, { outgoing: true });
      }
      var q = tidy(t.replace(/\b(drive|google drive|mein|me|main|se|ki|ka|ke|file|files|wali|wala|dhundo|dhundho|dhoondo|khojo|find|search|kholo|open|dikhao|show|kahan|kaha|hai|my|meri|mera|please|karo|for|in|on|the|and|lao|nikalo|dikha do)\b/g, " "));
      return result(5, "drive.find", { query: q || null });
    }

    // ---- 2 Schedule ----------------------------------------------------
    var bm = t.match(BATCH);
    var roomSet = t.match(/\b(?:26-)?([a-z]{2,3}\d{3}[a-z]{2})\s+(?:ka|ki|ke|wali class ka)?\s*room\s*(?:number|no\.?|nambar)?\s*(?:is\s+)?([a-z]?-?\d{2,4}[a-z]?)\b/);
    if (roomSet && !/\b(kya|kaunsa|konsa|kahan|batao|which|what)\b/.test(t)) {
      return result(2, "schedule.set_room", { batch: roomSet[1].toUpperCase(), room: roomSet[2].toUpperCase() });
    }
    if (bm || /\b(class|classes|klas|schedule|timetable|time table|lecture|lectures|period|room|batch|slot|padhana|free)\b/.test(t)) {
      var when = whenIn(t);
      if (bm && !when) return result(2, "schedule.batch", { batch: bm[1].toUpperCase() });
      if (/\b(next|agli|agla|agle|agalee|agali|upcoming|abhi kaun|ab kaun|baad wali|ab kya)\b/.test(t) && (!when || when.kind === "today")) {
        return result(2, "schedule.next", { room: /\b(room|kamra|kahan)\b/.test(t) });
      }
      if (/\b(free|khali)\b/.test(t)) return result(2, "schedule.free", { when: when || { kind: "today" } });
      return result(2, "schedule.day", { when: when || { kind: "today" }, batch: bm ? bm[1].toUpperCase() : null });
    }

    // ---- 8 open question ------------------------------------------------
    return result(8, "ask.open", { question: original });
  }

  var api = { parse: parse, findContact: findContact, amountIn: amountIn, whenIn: whenIn };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishIntents = api;
})(typeof window !== "undefined" ? window : globalThis);
