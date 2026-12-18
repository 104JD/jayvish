/* Jayvish schedule reader (no dependencies; browser + Node).
 *
 * Reads Imou's weekly NEET timetable tab (e.g. "WEEK - 51") as rows of cells,
 * either a CSV string or a 2-D array from the Apps Script backend, and finds
 * the classes for one faculty code (default ZJD) by date.
 *
 * Sheet layout it understands (from the real WEEK - 51 tab):
 *   row  " Week-51"
 *   row  header: ,TIME,Slot No.,AN101MA 2026,...,TIME,YN501MP 2026,...,Timing (Weekend),...
 *   row  "ROOM" (room per batch column; may be empty)
 *   row  ",,,,,,,,Merged"  -> marker row: batch column merged with the next one
 *   row  "16-December-2026,9:00 -10:30,S1,CMB,PPK,..."  -> new day + slot S1
 *   rows ",10:45-12:15,S2,..." / "Wednesday,2:30-04:00,S4,..."
 * Each batch column takes its time from the nearest TIME/Timing column on its left.
 * Rooms come from the ROOM row, then the Batch Info "Room No." column, then her own
 * saved rooms ("YN301MA ka room 401 hai").
 */
(function (root) {
  "use strict";

  var MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  var DAYS_EN = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];

  function parseCSV(text) {
    var rows = [], row = [], cell = "", q = false, s = String(text || "");
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (q) {
        if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && s[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function toRows(input) { return typeof input === "string" ? parseCSV(input) : (input || []); }
  function txt(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim(); }

  // "AN201EP 2026" -> "AN201EP", "26-FN201MA 2026" -> "FN201MA", "26-LNR01WA 2026" -> "LNR01WA"
  function batchCode(header) {
    var h = txt(header).replace(/^26-/, "").replace(/\s+20\d\d$/, "").trim();
    return h;
  }
  function isTimeHeader(h) { return /^tim(e|ing)/i.test(txt(h)); }

  // "9:00 -10:30" -> {start:"09:00", end:"10:30"}; afternoon hours (1-8) become PM.
  function parseTimeRange(s) {
    var m = txt(s).match(/(\d{1,2})[:.](\d{2})\s*(?:am|pm)?\s*[-–to]+\s*(\d{1,2})[:.](\d{2})/i);
    if (!m) return null;
    var h1 = +m[1], m1 = +m[2], h2 = +m[3], m2 = +m[4];
    if (h1 < 8) h1 += 12;
    if (h2 < 8 || h2 * 60 + m2 <= h1 * 60 + m1) h2 = h2 < 12 ? h2 + 12 : h2;
    function f(h, mm) { return (h < 10 ? "0" : "") + h + ":" + (mm < 10 ? "0" : "") + mm; }
    return { start: f(h1, m1), end: f(h2, m2) };
  }

  // "16-December-2026" -> "2026-12-16"
  function parseSheetDate(s) {
    var m = txt(s).match(/^(\d{1,2})[-\s]([A-Za-z]+)[-\s,]*(\d{4})$/);
    if (!m) return null;
    var mi = MONTHS.indexOf(m[2].toLowerCase());
    if (mi < 0) mi = MONTHS.findIndex(function (x) { return x.slice(0, 3) === m[2].slice(0, 3).toLowerCase(); });
    if (mi < 0) return null;
    return m[3] + "-" + (mi < 9 ? "0" : "") + (mi + 1) + "-" + (+m[1] < 10 ? "0" : "") + (+m[1]);
  }

  function parseWeek(input) {
    var rows = toRows(input);
    var week = { title: "", headers: [], rooms: {}, days: [] };
    var headerIdx = -1;
    for (var i = 0; i < Math.min(rows.length, 8); i++) {
      var r = rows[i] || [];
      if (!week.title && /week/i.test(txt(r[0])) && r.slice(1).every(function (c) { return !txt(c); })) week.title = txt(r[0]);
      if (r.some(function (c) { return /^slot/i.test(txt(c)); })) { headerIdx = i; break; }
    }
    if (headerIdx < 0) throw new Error("Timetable header row (with 'Slot No.') not found");
    var header = rows[headerIdx];
    week.headers = header.map(batchCode);
    var slotCol = header.findIndex(function (c) { return /^slot/i.test(txt(c)); });
    var timeColFor = header.map(function (_, j) {
      for (var k = j; k >= 0; k--) if (isTimeHeader(header[k])) return k;
      return 1;
    });
    var isBatchCol = header.map(function (h, j) { return j > slotCol && txt(h) && !isTimeHeader(h); });

    var day = null, pendingMerged = {};
    for (var r2 = headerIdx + 1; r2 < rows.length; r2++) {
      var row = rows[r2] || [];
      var a = txt(row[0]);
      if (/^room/i.test(a)) {
        row.forEach(function (c, j) { if (isBatchCol[j] && txt(c)) week.rooms[week.headers[j]] = txt(c); });
        continue;
      }
      var slot = txt(row[slotCol]);
      if (!/^S\d+$/i.test(slot)) {
        // marker row before a day: "Merged" under a batch column
        row.forEach(function (c, j) { if (/merged/i.test(txt(c)) && isBatchCol[j]) pendingMerged[j] = true; });
        continue;
      }
      var iso = parseSheetDate(a);
      if (iso) {
        day = { date: iso, weekday: DAYS_EN[new Date(iso + "T00:00:00Z").getUTCDay()], merged: pendingMerged, slots: [] };
        pendingMerged = {};
        week.days.push(day);
      }
      if (!day) continue;
      for (var j = slotCol + 1; j < row.length; j++) {
        if (!isBatchCol[j]) continue;
        var who = txt(row[j]);
        if (!who) continue;
        var timeText = txt(row[timeColFor[j]]) || txt(row[1]);
        var batches = [week.headers[j]];
        if (day.merged[j] && isBatchCol[j + 1] && !txt(row[j + 1])) batches.push(week.headers[j + 1]);
        var tr = parseTimeRange(timeText);
        day.slots.push({ slot: slot.toUpperCase(), col: j, batches: batches, entry: who,
                         time: timeText, start: tr ? tr.start : null, end: tr ? tr.end : null });
      }
    }
    return week;
  }

  function hasFaculty(entry, code) {
    return new RegExp("(^|[^A-Z])" + code.toUpperCase() + "([^A-Z]|$)").test(String(entry).toUpperCase());
  }

  // Batch Info sheet -> { "YN301MA": "401" } from its "Room No." column.
  function roomsFromBatchInfo(input) {
    var rows = toRows(input), out = {};
    if (!rows.length) return out;
    var h = rows[0].map(txt);
    var bc = h.findIndex(function (x) { return /batch\s*code/i.test(x); });
    var rc = h.findIndex(function (x) { return /^room/i.test(x); });
    if (bc < 0 || rc < 0) return out;
    rows.slice(1).forEach(function (r) {
      var b = batchCode(r[bc]), room = txt(r[rc]);
      if (b && room) out[b] = room.replace(/^room\s*/i, "");
    });
    return out;
  }

  function roomFor(batches, week, extraRooms) {
    var sources = [week && week.rooms, extraRooms && extraRooms.batchInfo, extraRooms && extraRooms.saved];
    for (var b = 0; b < batches.length; b++) {
      for (var s = sources.length - 1; s >= 0; s--) {   // her saved room wins, then Batch Info, then ROOM row
        var src = sources[s];
        if (src && src[batches[b]]) return src[batches[b]];
      }
    }
    return null;
  }

  function classesOn(week, isoDate, faculty, rooms) {
    faculty = faculty || "ZJD";
    var day = week.days.find(function (d) { return d.date === isoDate; });
    if (!day) return null;   // date not in this tab
    return day.slots
      .filter(function (s) { return hasFaculty(s.entry, faculty); })
      .map(function (s) {
        return { date: day.date, weekday: day.weekday, slot: s.slot, batches: s.batches,
                 start: s.start, end: s.end, time: s.time, room: roomFor(s.batches, week, rooms) };
      })
      .sort(function (x, y) { return String(x.start).localeCompare(String(y.start)); });
  }

  // now: {date:"2026-12-16", time:"09:40"} in IST
  function nextClass(week, now, faculty, rooms) {
    var days = week.days.filter(function (d) { return d.date >= now.date; });
    for (var i = 0; i < days.length; i++) {
      var list = classesOn(week, days[i].date, faculty, rooms) || [];
      for (var k = 0; k < list.length; k++) {
        var c = list[k];
        if (days[i].date > now.date || (c.end && c.end > now.time)) {
          c.ongoing = days[i].date === now.date && c.start <= now.time;
          return c;
        }
      }
    }
    return null;
  }

  // Current date/time in India (IST), independent of the device zone.
  function istNow(d) {
    var t = new Date((d ? d.getTime() : Date.now()) + 330 * 60000);
    var iso = t.toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16), weekday: DAYS_EN[t.getUTCDay()] };
  }
  function addDays(iso, n) {
    var t = new Date(iso + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  }
  // "friday" -> the next date (today included) with that weekday
  function dateForWeekday(name, today) {
    var idx = DAYS_EN.findIndex(function (d) { return d.toLowerCase().slice(0, 3) === String(name).toLowerCase().slice(0, 3); });
    if (idx < 0) return null;
    for (var n = 0; n < 7; n++) {
      var iso = addDays(today, n);
      if (new Date(iso + "T00:00:00Z").getUTCDay() === idx) return iso;
    }
    return null;
  }

  // "16:10" -> "4:10 PM"
  function say12(hhmm) {
    if (!hhmm) return "";
    var h = +hhmm.slice(0, 2), m = hhmm.slice(3);
    var ap = h >= 12 ? "PM" : "AM"; var h12 = h % 12 || 12;
    return h12 + ":" + m + " " + ap;
  }
  function describeClass(c) {
    var who = c.batches.join(" + ");
    var room = c.room ? "Room " + c.room : "room sheet mein nahi likha";
    return say12(c.start) + " se " + say12(c.end) + ", " + who + ", " + room;
  }

  var api = { parseCSV: parseCSV, parseWeek: parseWeek, parseTimeRange: parseTimeRange, parseSheetDate: parseSheetDate,
              batchCode: batchCode, classesOn: classesOn, nextClass: nextClass, roomsFromBatchInfo: roomsFromBatchInfo,
              istNow: istNow, addDays: addDays, dateForWeekday: dateForWeekday, say12: say12,
              describeClass: describeClass, hasFaculty: hasFaculty };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.JayvishSchedule = api;
})(typeof window !== "undefined" ? window : globalThis);
