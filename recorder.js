/* Jayvis 4U recorder (browser): records one spoken command and stops by itself when she
 * stops talking, so the audio can go to the hub's Hinglish speech-to-text (much more
 * accurate for Indian names and Hinglish than the browser's built-in recogniser).
 * Works in Chrome on Android and Safari on iPad. */
(function (root) {
  "use strict";

  function supported() {
    return !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && root.MediaRecorder);
  }
  function pickType() {
    var list = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    for (var i = 0; i < list.length; i++) { try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {} }
    return "";
  }

  // opts: { onLevel(0..1), onSpeech(), maxMs, silenceMs }
  // returns { done: Promise<Blob|null>, stop(), cancel() }
  function record(opts) {
    opts = opts || {};
    var maxMs = opts.maxMs || 15000, silenceMs = opts.silenceMs || 1300, waitMs = opts.waitMs || 6000;
    var stopFn = function () {}, cancelled = false;
    var done = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      .then(function (stream) {
        return new Promise(function (resolve, reject) {
          var type = pickType();
          var rec = type ? new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 }) : new MediaRecorder(stream);
          var chunks = [], ctx = null, raf = 0, started = Date.now(), lastVoice = 0, heardVoice = false, timer = 0;
          function cleanup() {
            cancelAnimationFrame(raf); clearTimeout(timer);
            stream.getTracks().forEach(function (t) { t.stop(); });
            if (ctx) { try { ctx.close(); } catch (e) {} }
          }
          rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
          rec.onerror = function (e) { cleanup(); reject(e.error || new Error("recorder error")); };
          rec.onstop = function () {
            cleanup();
            if (cancelled || !heardVoice) return resolve(null);
            resolve(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }));
          };
          stopFn = function () { if (rec.state !== "inactive") rec.stop(); };
          // simple voice activity detection: stop after a pause once she has spoken
          try {
            var AC = root.AudioContext || root.webkitAudioContext;
            ctx = new AC();
            var src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
            an.fftSize = 1024; src.connect(an);
            var buf = new Uint8Array(an.fftSize), floor = 0.01;
            var tick = function () {
              an.getByteTimeDomainData(buf);
              var sum = 0;
              for (var i = 0; i < buf.length; i++) { var v = (buf[i] - 128) / 128; sum += v * v; }
              var rms = Math.sqrt(sum / buf.length), now = Date.now();
              var loud = rms > Math.max(0.035, floor * 2.5);
              if (!loud) floor = floor * 0.95 + rms * 0.05;                       // follow the room's background noise
              if (loud) { lastVoice = now; if (!heardVoice) { heardVoice = true; if (opts.onSpeech) opts.onSpeech(); } }
              if (opts.onLevel) opts.onLevel(Math.min(1, rms * 6));
              if (heardVoice && now - lastVoice > silenceMs) return stopFn();
              if (!heardVoice && now - started > waitMs) return stopFn();
              raf = requestAnimationFrame(tick);
            };
            raf = requestAnimationFrame(tick);
          } catch (e) { heardVoice = true; }  // no analyser: rely on tap-to-stop / max length
          timer = setTimeout(stopFn, maxMs);
          rec.start(250);
        });
      });
    return { done: done, stop: function () { stopFn(); }, cancel: function () { cancelled = true; stopFn(); } };
  }

  root.JayvisRecorder = { supported: supported, record: record };
})(typeof window !== "undefined" ? window : globalThis);
