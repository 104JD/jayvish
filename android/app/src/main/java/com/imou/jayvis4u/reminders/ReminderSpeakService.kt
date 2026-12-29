package com.imou.jayvis4u.reminders

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.imou.jayvis4u.R
import com.imou.jayvis4u.core.ReminderLectureUrl
import com.imou.jayvis4u.core.SpeechChunker
import java.util.Locale
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.math.PI
import kotlin.math.sin

class ReminderSpeakService : Service(), TextToSpeech.OnInitListener {

    companion object {
        const val ACTION_SPEAK = "com.imou.jayvis4u.reminders.ACTION_SPEAK"
        const val ACTION_TEST_VOICE = "com.imou.jayvis4u.reminders.ACTION_TEST_VOICE"
        const val ACTION_STOP = "com.imou.jayvis4u.reminders.ACTION_STOP"
        const val EXTRA_TEXT = "extra_text"
        const val EXTRA_TIME = "extra_time"
        const val EXTRA_USE_ALARM_STREAM = "extra_use_alarm_stream"
        const val EXTRA_URL = "extra_url"
        const val SAMPLE_LINE = "Hi, this is Jayvis. Your reminders are on."
        const val LOCK_SCREEN_TEST_LINE = "Hi, this is Jayvis. Your phone woke up and spoken reminders are working."

        private const val CHANNEL_ID = "jayvis_spoken_reminders"
        private const val NOTIF_ID = 4201
        private const val REQ_STOP = 4202
        private const val REQ_OPEN = 4203
        private const val INIT_WATCHDOG_MS = 15_000L
        private const val INIT_RETRY_DELAY_MS = 1_500L
        private const val MAX_INIT_RETRIES = 1

        fun startSpeak(
            context: Context,
            text: String,
            timeLabel: String = "",
            useAlarmStream: Boolean = false,
            url: String? = null
        ) {
            val intent = Intent(context, ReminderSpeakService::class.java).apply {
                action = ACTION_SPEAK
                putExtra(EXTRA_TEXT, text)
                putExtra(EXTRA_TIME, timeLabel)
                putExtra(EXTRA_USE_ALARM_STREAM, useAlarmStream)
                ReminderLectureUrl.extract(text, url)?.let { putExtra(EXTRA_URL, it) }
            }
            startCompat(context, intent)
        }

        fun startTestVoice(context: Context, useAlarmStream: Boolean = false) {
            val intent = Intent(context, ReminderSpeakService::class.java).apply {
                action = ACTION_TEST_VOICE
                putExtra(EXTRA_USE_ALARM_STREAM, useAlarmStream)
            }
            startCompat(context, intent)
        }

        private fun startCompat(context: Context, intent: Intent) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                ReminderWakeLock.releaseHandoff()
            }
        }
    }

    private class SpeakJob(
        val text: String,
        val timeLabel: String,
        val useAlarmStream: Boolean,
        val url: String? = null
    )

    private val main = Handler(Looper.getMainLooper())
    private val queue = ConcurrentLinkedQueue<SpeakJob>()
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speakingNow = false
    private var stopped = false
    private var initRetries = 0
    private var activeFinalUtteranceId: String? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var audioFocusRequest: AudioFocusRequest? = null
    private var activeChimeTrack: AudioTrack? = null
    private var utteranceCounter = 0
    private var currentJob: SpeakJob? = null
    private val pendingLectures = mutableListOf<SpeakJob>()

    private val watchdog = Runnable { finishService() }
    private val initWatchdog = Runnable {
        if (!stopped && !ttsReady) {
            handleInitFailure()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        restoreReminderVolume()
        ensureChannel()
        acquireServiceWakeLock(90_000L)
        initTtsEngine()
    }

    private fun acquireServiceWakeLock(durationMs: Long) {
        try {
            val pm = getSystemService(PowerManager::class.java) ?: return
            val wl = wakeLock ?: pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Jayvis4U:ReminderSpeak"
            ).apply {
                setReferenceCounted(false)
                wakeLock = this
            }
            wl.acquire(durationMs)
        } catch (_: Exception) { }
    }

    private fun initTtsEngine() {
        try {
            initializeTtsEngine()
        } catch (_: Exception) {
            handleInitFailure()
        }
    }

    private fun initializeTtsEngine() {
        ttsReady = false
        main.removeCallbacks(initWatchdog)
        main.postDelayed(initWatchdog, INIT_WATCHDOG_MS)
        try {
            tts?.shutdown()
        } catch (_: Exception) { }
        tts = TextToSpeech(this, this)
    }

    private fun handleInitFailure() {
        if (stopped) return
        if (initRetries < MAX_INIT_RETRIES) {
            initRetries++
            main.removeCallbacks(initWatchdog)
            try {
                tts?.shutdown()
            } catch (_: Exception) { }
            tts = null
            main.postDelayed({
                if (!stopped) initTtsEngine()
            }, INIT_RETRY_DELAY_MS)
        } else {
            finishService()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == ACTION_STOP) {
            finishService()
            return START_NOT_STICKY
        }

        val text = when (action) {
            ACTION_TEST_VOICE -> SAMPLE_LINE
            else -> intent?.getStringExtra(EXTRA_TEXT)?.trim().orEmpty()
        }
        val timeLabel = intent?.getStringExtra(EXTRA_TIME)?.trim().orEmpty()
        val useAlarmStream = intent?.getBooleanExtra(EXTRA_USE_ALARM_STREAM, false) ?: false
        val lectureUrl = try {
            ReminderLectureUrl.extract(text, intent?.getStringExtra(EXTRA_URL))
        } catch (_: Exception) { null }

        acquireServiceWakeLock(90_000L)
        ReminderWakeLock.releaseHandoff()

        if (text.isEmpty()) {
            startForegroundCompat(buildNotification("Jayvis Reminder", ""))
            finishService()
            return START_NOT_STICKY
        }

        stopped = false
        val incomingJob = SpeakJob(text, timeLabel, useAlarmStream, lectureUrl)
        startForegroundCompat(buildNotification(text, timeLabel, lectureUrl))
        if (lectureUrl != null) pendingLectures.add(incomingJob)
        queue.add(incomingJob)

        if (tts == null) {
            initRetries = 0
            initTtsEngine()
        } else if (ttsReady && !speakingNow) {
            processNext()
        }
        return START_NOT_STICKY
    }

    override fun onInit(status: Int) {
        try {
            handleTtsInit(status)
        } catch (_: Exception) {
            finishService()
        }
    }

    private fun handleTtsInit(status: Int) {
        main.removeCallbacks(initWatchdog)
        if (stopped) return
        if (status != TextToSpeech.SUCCESS) {
            handleInitFailure()
            return
        }
        val engine = tts ?: return handleInitFailure()
        val enIn = Locale.forLanguageTag("en-IN")
        val langRes = engine.setLanguage(enIn)
        if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
            engine.setLanguage(Locale.ENGLISH)
        } else {
            try {
                val preferred = engine.voices?.firstOrNull { v ->
                    v.locale.language == "en" &&
                        v.locale.country.equals("IN", ignoreCase = true) &&
                        !v.isNetworkConnectionRequired
                }
                if (preferred != null) engine.voice = preferred
            } catch (_: Exception) { }
        }
        engine.setPitch(1.0f)
        engine.setSpeechRate(0.92f)
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
                main.post {
                    val expected = activeFinalUtteranceId
                    if (expected == null || utteranceId == expected) {
                        onUtteranceFinished()
                    }
                }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                main.post {
                    val expected = activeFinalUtteranceId
                    if (expected == null || utteranceId == expected) {
                        onUtteranceFinished()
                    }
                }
            }
            override fun onError(utteranceId: String?, errorCode: Int) {
                main.post {
                    val expected = activeFinalUtteranceId
                    if (expected == null || utteranceId == expected) {
                        onUtteranceFinished()
                    }
                }
            }
        })
        ttsReady = true
        if (!speakingNow) {
            processNext()
        }
    }

    private fun processNext() {
        try {
            playNext()
        } catch (_: Exception) {
            finishService()
        }
    }

    private fun playNext() {
        if (stopped) return
        val job = queue.poll()
        if (job == null) {
            finishService()
            return
        }
        currentJob = job
        val chunks = SpeechChunker.splitForTts(
            if (job.url != null && ReminderLectureUrl.extract(job.text) != null)
                ReminderLectureUrl.spokenText(job.text)
            else job.text
        )
        if (chunks.isEmpty()) {
            onUtteranceFinished()
            return
        }

        speakingNow = true
        val watchdogMs = SpeechChunker.estimateTimeoutMs(chunks)
        acquireServiceWakeLock(watchdogMs + 15_000L)
        main.removeCallbacks(watchdog)
        main.postDelayed(watchdog, watchdogMs)
        startForegroundCompat(buildNotification(job.text, job.timeLabel, job.url))

        val usage = if (job.useAlarmStream) {
            AudioAttributes.USAGE_ALARM
        } else {
            AudioAttributes.USAGE_ASSISTANT
        }
        val legacyStream = if (job.useAlarmStream) {
            AudioManager.STREAM_ALARM
        } else {
            AudioManager.STREAM_MUSIC
        }

        try {
            ReminderVolume.get(this)?.boost(this, legacyStream)
        } catch (_: Exception) { }
        requestAudioFocus(usage, legacyStream)

        Thread {
            playSoftChime(usage)
            main.post {
                try {
                    speakJob(usage, legacyStream, chunks)
                } catch (_: Exception) {
                    finishService()
                }
            }
        }.start()
    }

    private fun speakJob(usage: Int, legacyStream: Int, chunks: List<String>) {
                if (stopped) return
                val engine = tts
                if (engine == null) {
                    finishService()
                    return
                }
                engine.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(usage)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )

                val params = Bundle().apply {
                    putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
                    putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, legacyStream)
                }

                var queuedAny = false
                var lastId: String? = null
                chunks.forEachIndexed { idx, chunk ->
                    val id = "jayvis_rem_${++utteranceCounter}"
                    val mode = if (idx == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
                    val rc = engine.speak(chunk, mode, params, id)
                    if (rc == TextToSpeech.SUCCESS) {
                        queuedAny = true
                        lastId = id
                    }
                }
                activeFinalUtteranceId = lastId
                if (!queuedAny) {
                    onUtteranceFinished()
                }
    }

    private fun onUtteranceFinished() {
        if (stopped) return
        currentJob?.let { retainLectureNotification(it) }
        currentJob = null
        speakingNow = false
        activeFinalUtteranceId = null
        if (queue.isNotEmpty()) {
            processNext()
        } else {
            finishService()
        }
    }

    private fun playSoftChime(usage: Int) {
        if (stopped) return
        try {
            val sampleRate = 24000
            val notes = listOf(523.25 to 0.16, 659.25 to 0.24) // soft C5 -> E5 chime (~400ms)
            val totalSamples = notes.sumOf { (sampleRate * it.second).toInt() }
            val pcm = ShortArray(totalSamples)
            var offset = 0
            for ((freq, sec) in notes) {
                val count = (sampleRate * sec).toInt()
                val fadeIn = (sampleRate * 0.025).toInt().coerceAtLeast(1)
                val fadeOut = (sampleRate * 0.09).toInt().coerceAtLeast(1)
                for (i in 0 until count) {
                    val envIn = if (i < fadeIn) i.toDouble() / fadeIn else 1.0
                    val rem = count - 1 - i
                    val envOut = if (rem < fadeOut) rem.toDouble() / fadeOut else 1.0
                    val env = minOf(envIn, envOut)
                    val sample = sin(2.0 * PI * freq * i / sampleRate) * 0.28 * env
                    pcm[offset + i] = (sample * Short.MAX_VALUE).toInt().toShort()
                }
                offset += count
            }
            val attrs = AudioAttributes.Builder()
                .setUsage(usage)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            val format = AudioFormat.Builder()
                .setSampleRate(sampleRate)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build()
            val byteLen = pcm.size * 2
            val track = AudioTrack(attrs, format, byteLen, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE)
            activeChimeTrack = track
            track.write(pcm, 0, pcm.size)
            track.play()
            Thread.sleep(440L)
            try {
                track.stop()
                track.release()
            } catch (_: Exception) { }
            activeChimeTrack = null
        } catch (_: Exception) {
            activeChimeTrack = null
        }
    }

    private fun requestAudioFocus(usage: Int, legacyStream: Int) {
        val am = getSystemService(AudioManager::class.java) ?: return
        try {
            abandonAudioFocus()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(usage)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setOnAudioFocusChangeListener { }
                    .build()
                audioFocusRequest = req
                am.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(null, legacyStream, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            }
        } catch (_: Exception) { }
    }

    private fun abandonAudioFocus() {
        val am = getSystemService(AudioManager::class.java) ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest?.let { am.abandonAudioFocusRequest(it) }
                audioFocusRequest = null
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(null)
            }
        } catch (_: Exception) { }
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_ID, notification)
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "Spoken Reminders",
                    NotificationManager.IMPORTANCE_HIGH
                ).apply {
                    description = "Shows the reminder text and a Stop button while Jayvis speaks."
                    setSound(null, null)
                    enableVibration(false)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    private fun buildNotification(text: String, timeLabel: String, lectureUrl: String? = null): Notification {
        val stopIntent = Intent(this, ReminderSpeakService::class.java).apply { action = ACTION_STOP }
        val stopPi = PendingIntent.getService(
            this,
            REQ_STOP,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val openIntent = Intent(this, RemindersActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val openPi = PendingIntent.getActivity(
            this,
            REQ_OPEN,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = if (timeLabel.isNotEmpty()) "Jayvis Reminder • $timeLabel" else "Jayvis Reminder"
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        var displayText = text
        if (lectureUrl != null) {
            try {
                val play = lecturePendingIntent(lectureUrl)
                builder.addAction(Notification.Action.Builder(null, "Play lecture", play).build())
                if (ReminderLectureUrl.extract(text) != null) {
                    displayText = ReminderLectureUrl.spokenText(text)
                }
            } catch (_: Exception) { }
        }
        return builder
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(displayText)
            .setStyle(Notification.BigTextStyle().bigText(displayText))
            .setContentIntent(openPi)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stopPi).build())
            .build()
    }

    private fun lecturePendingIntent(url: String): PendingIntent {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return PendingIntent.getActivity(
            this,
            4204,
            view,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    /** The foreground notification disappears after speech; keep lecture links available. */
    private fun retainLectureNotification(job: SpeakJob) {
        val url = job.url ?: return
        val index = pendingLectures.indexOfFirst { it === job }
        if (index < 0) return
        pendingLectures.removeAt(index)
        try {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val play = lecturePendingIntent(url)
            val title = if (job.timeLabel.isNotEmpty()) "Jayvis Reminder • ${job.timeLabel}" else "Jayvis Reminder"
            val displayText = ReminderLectureUrl.spokenText(job.text)
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(this, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(this)
            }
            val notification = builder
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(displayText)
                .setStyle(Notification.BigTextStyle().bigText(displayText))
                .setContentIntent(play)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .addAction(Notification.Action.Builder(null, "Play lecture", play).build())
                .build()
            nm.notify("jayvis_lecture", (job.timeLabel + "|" + url).hashCode(), notification)
        } catch (_: Exception) { }
    }

    private fun restoreReminderVolume() {
        try {
            ReminderVolume.get(this)?.release(this)
        } catch (_: Exception) { }
    }

    private fun finishService() {
        if (stopped) {
            restoreReminderVolume()
            return
        }
        try {
            stopReminderService()
        } finally {
            restoreReminderVolume()
            for (job in pendingLectures.toList()) retainLectureNotification(job)
            currentJob = null
        }
    }

    private fun stopReminderService() {
        stopped = true
        ttsReady = false
        speakingNow = false
        activeFinalUtteranceId = null
        main.removeCallbacks(watchdog)
        main.removeCallbacks(initWatchdog)
        queue.clear()
        try {
            activeChimeTrack?.stop()
            activeChimeTrack?.release()
        } catch (_: Exception) { }
        activeChimeTrack = null
        try {
            tts?.stop()
            tts?.shutdown()
        } catch (_: Exception) { }
        tts = null
        abandonAudioFocus()
        ReminderWakeLock.releaseHandoff()
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) { }
        wakeLock = null
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) { }
        stopSelf()
    }

    override fun onDestroy() {
        try {
            finishService()
        } finally {
            restoreReminderVolume()
            super.onDestroy()
        }
    }
}
