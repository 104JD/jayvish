package com.imou.jayvis4u

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import android.os.SystemClock
import com.imou.jayvis4u.core.SilenceTracker
import com.imou.jayvis4u.core.VoiceCodec
import org.vosk.LibVosk
import org.vosk.LogLevel
import org.vosk.Model
import org.vosk.Recognizer
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Direct raw-microphone offline speech recognizer using Android AudioRecord
 * with MediaRecorder.AudioSource.MIC (the exact mic source used by Android Recorder
 * and WhatsApp voice notes) streaming 16 kHz mono PCM into Vosk's bundled
 * Indian-English model (vosk-model-small-en-in-0.4).
 *
 * Completely bypasses Google's cloud/system speech service by reading raw PCM directly from the hardware mic.
 */
class MicVoiceEngine(
    private val appContext: Context,
    private val listener: Listener
) {
    interface Listener {
        fun onStatus(message: String)
        fun onListeningStarted()
        fun onPartial(text: String)
        fun onResult(text: String)
        fun onError(message: String)
    }

    companion object {
        private const val SAMPLE_RATE = 16000
        private const val ASSET_MODEL_DIR = "model-en-in"
        private const val LOCAL_MODEL_DIR = "vosk-model-en-in-0.4"
        private const val READY_MARKER = ".ready_v1"
        private const val READ_CHUNK_SHORTS = 2048 // ~128 ms at 16 kHz
    }

    private enum class ModelState { IDLE, LOADING, READY, FAILED }

    private val modelExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "jayvis-vosk-model").apply { isDaemon = true }
    }

    @Volatile private var modelState = ModelState.IDLE
    @Volatile private var model: Model? = null
    @Volatile private var modelError: String? = null
    @Volatile private var startWhenReady = false

    private val recording = AtomicBoolean(false)
    @Volatile private var stopRequested = false
    @Volatile private var deliverOnStop = false
    @Volatile private var recordThread: Thread? = null

    /** Pre-unpack and load the bundled Vosk model in the background at app startup. */
    fun prepareModel() {
        synchronized(this) {
            if (modelState == ModelState.LOADING || modelState == ModelState.READY) return
            modelState = ModelState.LOADING
            modelError = null
        }
        modelExecutor.execute {
            try {
                LibVosk.setLogLevel(LogLevel.WARNINGS)
                val targetDir = ensureModelExtracted()
                val loaded = Model(targetDir.absolutePath)
                var shouldStartNow = false
                synchronized(this) {
                    model = loaded
                    modelState = ModelState.READY
                    shouldStartNow = startWhenReady
                    startWhenReady = false
                }
                if (shouldStartNow) beginRecording()
            } catch (e: Exception) {
                val msg = e.message ?: "model load failed"
                var wasWaiting = false
                synchronized(this) {
                    modelState = ModelState.FAILED
                    modelError = msg
                    wasWaiting = startWhenReady
                    startWhenReady = false
                }
                if (wasWaiting) {
                    listener.onError("Voice model load nahi hua. App band karke dobara kholo, ya neeche type karo.")
                }
            }
        }
    }

    /** Start recording from MediaRecorder.AudioSource.MIC and streaming into Vosk. */
    fun startListening() {
        if (recording.get()) return
        when (modelState) {
            ModelState.READY -> beginRecording()
            ModelState.LOADING -> {
                synchronized(this) { startWhenReady = true }
                listener.onStatus("Voice ready ho raha hai…")
            }
            ModelState.IDLE, ModelState.FAILED -> {
                synchronized(this) { startWhenReady = true }
                listener.onStatus("Voice ready ho raha hai…")
                prepareModel()
            }
        }
    }

    /** Stop recording manually and immediately deliver whatever has been spoken so far. */
    fun stopAndFinalize() {
        synchronized(this) { startWhenReady = false }
        if (!recording.get()) {
            listener.onError("Mic dabao aur bolo")
            return
        }
        deliverOnStop = true
        stopRequested = true
    }

    /** Cancel any active recording without delivering a result (e.g. onPause / onDestroy). */
    fun cancel() {
        synchronized(this) { startWhenReady = false }
        deliverOnStop = false
        stopRequested = true
    }

    fun release() {
        cancel()
        val t = recordThread
        if (t != null && t.isAlive) {
            try { t.join(500) } catch (_: InterruptedException) {}
        }
        modelExecutor.execute {
            try { model?.close() } catch (_: Exception) {}
            model = null
            modelState = ModelState.IDLE
        }
        modelExecutor.shutdown()
    }

    private fun ensureModelExtracted(): File {
        val targetDir = File(appContext.filesDir, LOCAL_MODEL_DIR)
        val marker = File(targetDir, READY_MARKER)
        if (marker.exists() && File(targetDir, "am/final.mdl").exists()) {
            return targetDir
        }
        if (targetDir.exists()) targetDir.deleteRecursively()
        targetDir.mkdirs()

        val am = appContext.assets
        val filesList = am.open("$ASSET_MODEL_DIR/files.list").bufferedReader().useLines { seq ->
            seq.map { it.trim() }.filter { it.isNotEmpty() && it != "files.list" }.toList()
        }
        val buf = ByteArray(16 * 1024)
        for (rel in filesList) {
            val outFile = File(targetDir, rel)
            outFile.parentFile?.mkdirs()
            am.open("$ASSET_MODEL_DIR/$rel").use { input ->
                outFile.outputStream().use { output ->
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        output.write(buf, 0, n)
                    }
                }
            }
        }
        marker.writeText("ok")
        return targetDir
    }

    @SuppressLint("MissingPermission")
    private fun beginRecording() {
        val loadedModel = model
        if (loadedModel == null) {
            listener.onError("Voice model ready nahi hai. Dobara mic dabao.")
            return
        }
        if (!recording.compareAndSet(false, true)) return

        stopRequested = false
        deliverOnStop = false

        val t = Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            var audioRecord: AudioRecord? = null
            var recognizer: Recognizer? = null
            try {
                val minBuf = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                )
                if (minBuf <= 0) {
                    listener.onError("Mic buffer shuru nahi hua. Dobara try karo.")
                    return@Thread
                }
                val bufferSize = maxOf(minBuf * 2, 8192)
                val ar = AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
                )
                audioRecord = ar
                if (ar.state != AudioRecord.STATE_INITIALIZED) {
                    listener.onError("Mic khul nahi paya. Koi aur call ya recorder band karke dobara try karo.")
                    return@Thread
                }

                val rec = Recognizer(loadedModel, SAMPLE_RATE.toFloat())
                recognizer = rec

                ar.startRecording()
                listener.onListeningStarted()

                val pcm = ShortArray(READ_CHUNK_SHORTS)
                val finalizedSegments = mutableListOf<String>()
                var lastPartialSent = ""
                val tracker = SilenceTracker(startedAtMs = SystemClock.elapsedRealtime())
                var stopReason = SilenceTracker.Action.CONTINUE

                while (!stopRequested) {
                    val read = ar.read(pcm, 0, pcm.size)
                    if (read < 0) break
                    if (read == 0) continue

                    val rms = VoiceCodec.computeRms(pcm, read)
                    val nonZero = VoiceCodec.countNonZero(pcm, read)

                    val segmentComplete = rec.acceptWaveForm(pcm, read)
                    val currentPartial: String
                    if (segmentComplete) {
                        val seg = VoiceCodec.parseVoskText(rec.result)
                        if (seg.isNotEmpty()) finalizedSegments.add(seg)
                        currentPartial = ""
                    } else {
                        currentPartial = VoiceCodec.parseVoskPartial(rec.partialResult)
                    }

                    val combined = VoiceCodec.joinTranscript(finalizedSegments, currentPartial)
                    if (combined.isNotEmpty() && combined != lastPartialSent) {
                        lastPartialSent = combined
                        listener.onPartial(combined)
                    }

                    val action = tracker.onChunk(
                        nowMs = SystemClock.elapsedRealtime(),
                        rms = rms,
                        transcript = combined,
                        nonZeroCount = nonZero
                    )
                    if (action != SilenceTracker.Action.CONTINUE) {
                        stopReason = action
                        break
                    }
                }

                val cancelledSilently = stopRequested && !deliverOnStop
                if (cancelledSilently) return@Thread

                val tail = VoiceCodec.parseVoskText(rec.finalResult)
                val finalText = VoiceCodec.joinTranscript(finalizedSegments, tail)

                if (finalText.isNotEmpty()) {
                    listener.onResult(finalText)
                } else if (stopRequested && deliverOnStop) {
                    listener.onError("Mic dabao aur bolo")
                } else if (stopReason == SilenceTracker.Action.TIMEOUT_NO_SPEECH && !tracker.hasReceivedAudio()) {
                    listener.onError("Mic se aawaz nahi aayi. Phone ka mic ya Bluetooth check karke dobara bolo.")
                } else {
                    listener.onError("Kuch sunai nahi diya. Mic dabao aur phir bolo.")
                }
            } catch (e: SecurityException) {
                listener.onError("Mic ki permission nahi mili. Settings > Apps > Jayvis 4U > Permissions mein Microphone allow karo.")
            } catch (e: Exception) {
                listener.onError("Mic mein dikkat aayi. Dobara mic dabao, ya neeche type karo.")
            } finally {
                try { audioRecord?.stop() } catch (_: Exception) {}
                try { audioRecord?.release() } catch (_: Exception) {}
                try { recognizer?.close() } catch (_: Exception) {}
                recording.set(false)
                recordThread = null
            }
        }, "jayvis-mic-record")
        recordThread = t
        t.start()
    }
}
