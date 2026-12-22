package app.notesgraph.pro.plugin

import android.Manifest
import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.NoiseSuppressor
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.WindowManager
import app.notesgraph.pro.R
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.k2fsa.sherpa.onnx.EndpointConfig
import com.k2fsa.sherpa.onnx.EndpointRule
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONException
import timber.log.Timber
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Dictation that runs on the phone, for capture: a sharper alternative to the
 * system recognizer (SpeechToTextPlugin). Audio comes from the mic with the
 * platform noise suppressor on, and goes to one of two models (SpeechModel):
 *
 * Whisper, the default: Silero VAD keeps only the stretches that are speech,
 * so background noise never reaches the recognizer; each stretch is
 * transcribed by Whisper (small, English). While someone is still talking, the
 * speech so far is re-transcribed now and then as the partial text.
 *
 * Streaming, behind the enable_streaming_dictation flag: X-ASR, a streaming
 * Zipformer, hears the mic directly and decodes each 480 ms of audio once. It
 * can be told phrases to expect (`hotwords`); Whisper can't. On an S24 Ultra
 * Whisper took 3.6 s to transcribe 10 s of speech, again for every partial; a
 * streaming chunk took 0.1 s at most, on one thread.
 *
 * Whisper small.en replaced Moonshine base: on two real captures, cut the way
 * this plugin cuts them, it got 4 words wrong where Moonshine got 10 (Moonshine
 * heard "undo that last line" as "undo their flashlight").
 *
 * The models (375 MB, and 169 MB for streaming) aren't in the APK: download()
 * fetches one into app storage, each file checked against its hash.
 *
 * start({ record: true }) also keeps everything the mic heard, as a WAV file
 * in the cache; `end` says where, and the web layer reads it and then has it
 * deleted with deleteRecording().
 *
 * Events, each tagged with the `session` that start() resolved with:
 *  - `partial` { text }: the utterance in progress
 *  - `segment` { text }: a finished utterance
 *  - `end` { error?, recording? { path, mimeType } }: listening is over
 *  - `progress` { model, downloaded, total }: model download, in bytes
 *
 * status(), download() and start() take `model`, a SpeechModel's id.
 */
@CapacitorPlugin(
    name = "LocalSpeechToText",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = LocalSpeechToTextPlugin.MICROPHONE),
    ],
)
class LocalSpeechToTextPlugin : Plugin() {

    private val main = Handler(Looper.getMainLooper())

    // Transcription runs here, one stretch of speech at a time, in order. The
    // recognizer is made, used and released on this thread only.
    private val decoder = Executors.newSingleThreadExecutor { Thread(it, "local-stt-decode") }
    private var recognizer: OfflineRecognizer? = null
    private var streamingRecognizer: OnlineRecognizer? = null
    private val releaseIdle = Runnable { queue { releaseRecognizers() } }

    /** Downloads asked for, oldest first, and whether a thread is on them. Guarded by itself. */
    private val waiting = mutableListOf<Pair<SpeechModel, PluginCall>>()
    private var downloading = false

    // Main thread only.
    private var session = 0
    private var recording: Recording? = null

    private val speechDir get() = File(context.filesDir, "speech")
    private val vadFile get() = File(speechDir, VAD_NAME)
    private val recordingsDir get() = File(context.cacheDir, "capture-recordings")

    override fun load() {
        thread(name = "local-stt-cleanup") {
            // Recordings the web layer never got to, from a run that was cut off.
            val stale = System.currentTimeMillis() - STALE_RECORDING_MS
            recordingsDir.listFiles()?.forEach { if (it.lastModified() < stale) it.delete() }
            // A model this version no longer uses (Moonshine, before Whisper).
            val used = SpeechModel.entries.map { it.folder }
            speechDir.listFiles()?.forEach {
                if (it.isDirectory && it.name !in used) it.deleteRecursively()
            }
        }
    }

    private fun SpeechModel.file(name: String) =
        if (name == VAD_NAME) vadFile else File(File(speechDir, folder), name)

    private fun SpeechModel.ready() = files.all { file(it.name).length() == it.size }

    private fun modelOf(call: PluginCall) = SpeechModel.of(call.getString("model"))

    @PluginMethod
    fun status(call: PluginCall) {
        val model = modelOf(call)
        val state = when {
            synchronized(waiting) { waiting.any { it.first == model } } -> "downloading"
            model.ready() -> "ready"
            else -> "missing"
        }
        call.resolve(
            JSObject()
                .put("state", state)
                .put("downloaded", model.files.sumOf { minOf(partialLength(model.file(it.name)), it.size) })
                .put("total", model.totalBytes),
        )
    }

    private fun partialLength(done: File): Long {
        return if (done.exists()) done.length() else File(done.path + ".part").length()
    }

    /** Fetch a model. Resolves once all of it is in place; a cut-off download resumes. */
    @PluginMethod
    fun download(call: PluginCall) {
        synchronized(waiting) {
            // A second caller for the same model waits for the download already going.
            waiting += modelOf(call) to call
            if (downloading) return
            downloading = true
        }
        thread(name = "local-stt-download") {
            while (true) {
                val model = synchronized(waiting) {
                    waiting.firstOrNull()?.first.also { if (it == null) downloading = false }
                } ?: break
                var error: Exception? = null
                try {
                    fetch(model)
                } catch (e: Exception) {
                    Timber.w(e, "LocalSpeechToText: download failed")
                    error = e
                }
                val calls = synchronized(waiting) {
                    waiting.filter { it.first == model }.also { waiting.removeAll(it) }
                }
                calls.forEach { (_, waiter) ->
                    if (error == null) waiter.resolve() else waiter.reject(error.message ?: "Download failed", "failed")
                }
            }
        }
    }

    /** Delete the downloaded models. */
    @PluginMethod
    fun remove(call: PluginCall) {
        main.post {
            if (recording != null || synchronized(waiting) { downloading }) {
                call.reject("In use", "busy")
                return@post
            }
            queue {
                releaseRecognizers()
                speechDir.deleteRecursively()
                call.resolve()
            }
        }
    }

    /** Resolves `{ session }` once the mic is open. */
    @PluginMethod
    fun start(call: PluginCall) {
        if (getPermissionState(MICROPHONE) != PermissionState.GRANTED) {
            requestPermissionForAlias(MICROPHONE, call, "onMicrophonePermission")
            return
        }
        startNow(call)
    }

    @PermissionCallback
    private fun onMicrophonePermission(call: PluginCall) {
        if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) {
            startNow(call)
        } else {
            call.reject("Microphone permission denied", "permission-denied")
        }
    }

    private fun startNow(call: PluginCall) {
        main.post {
            val model = modelOf(call)
            if (!model.ready()) {
                call.reject("The speech model isn't downloaded", "unavailable")
                return@post
            }
            recording?.finish(null)
            session += 1
            main.removeCallbacks(releaseIdle)
            val next = Recording(
                session,
                call.getBoolean("record", false) == true,
                model,
                StreamingDictation.hotwords(hotwordsOf(call)),
            )
            if (!next.open()) {
                call.reject("Couldn't open the microphone", "failed")
                return@post
            }
            recording = next
            keepScreenOn(true)
            call.resolve(JSObject().put("session", session))
        }
    }

    private fun hotwordsOf(call: PluginCall): List<String> = try {
        call.getArray("hotwords")?.toList<String>() ?: emptyList()
    } catch (e: JSONException) {
        Timber.w(e, "LocalSpeechToText: unreadable hotwords")
        emptyList()
    }

    /** Stop listening. What was being said still arrives as a segment. */
    @PluginMethod
    fun stop(call: PluginCall) {
        main.post {
            recording?.stop()
            call.resolve()
        }
    }

    /** `{ path }`: a recording from `end`, once the web layer has read it. */
    @PluginMethod
    fun deleteRecording(call: PluginCall) {
        val file = call.getString("path")?.let { File(it) }
        if (file == null || file.parentFile?.canonicalFile != recordingsDir.canonicalFile) {
            call.reject("Not a recording", "failed")
            return
        }
        file.delete()
        call.resolve()
    }

    override fun handleOnPause() {
        // Leaving the app ends dictation rather than listening in the background.
        main.post { recording?.stop() }
    }

    override fun handleOnDestroy() {
        main.post { recording?.finish(null) }
        queue { releaseRecognizers() }
        decoder.shutdown()
    }

    /** One listening session: the mic, the VAD (for Whisper) and the speech heard so far. */
    private inner class Recording(
        val id: Int,
        private val keepAudio: Boolean,
        private val model: SpeechModel,
        private val hotwords: String,
    ) {
        private var audio: AudioRecord? = null
        private var suppressor: NoiseSuppressor? = null
        private var vad: Vad? = null
        /** Where the mic's audio is going, for `keepAudio`; the read loop's once started. */
        private var wav: WavWriter? = null
        /** The finished recording, set before the read loop asks for `end`. */
        @Volatile private var recorded: File? = null
        @Volatile private var running = false
        /** The read loop is going, and owns the mic and the VAD. */
        private var started = false
        private var ended = false
        private val decodingPartial = AtomicBoolean(false)
        /**
         * Counts finished utterances. A partial still queued when its utterance
         * ends is skipped: a Whisper decode takes as long for a partial as for
         * the finished stretch, which would wait behind it.
         */
        @Volatile private var utterances = 0
        /** Record thread only: the mic's recent audio, to cut speech with its surroundings. */
        private val padding by lazy {
            SpeechPadding(
                sampleRate = SAMPLE_RATE,
                historySeconds = MAX_SPEECH_S + HISTORY_MARGIN_S,
                maxSpeechSeconds = MAX_SPEECH_S,
            )
        }
        /** Decode thread only: this session on the streaming model, from its first audio. */
        private var streaming: SherpaStream? = null
        private var dictation: StreamingDictation? = null
        private var streamingFailed = false

        @SuppressLint("MissingPermission") // checked in start()
        fun open(): Boolean {
            return try {
                val minBuffer = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                )
                val record = AudioRecord(
                    // Tuned for speech, with the device's own noise handling.
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    maxOf(minBuffer, WINDOW * 2 * 8),
                )
                if (record.state != AudioRecord.STATE_INITIALIZED) {
                    record.release()
                    return false
                }
                audio = record
                if (NoiseSuppressor.isAvailable()) {
                    suppressor = NoiseSuppressor.create(record.audioSessionId)?.apply { enabled = true }
                }
                if (model == SpeechModel.WHISPER) vad = openVad()
                if (keepAudio) wav = openWav()
                // Loading the recognizer takes a moment; the mic is already
                // recording, and what it hears waits in the decode queue.
                queue { if (model == SpeechModel.STREAMING) openStream() else loadRecognizer() }
                record.startRecording()
                running = true
                started = true
                thread(name = "local-stt-record") { readLoop() }
                true
            } catch (e: Exception) {
                Timber.w(e, "LocalSpeechToText: couldn't start")
                closeAudio()
                safely { vad?.release() }
                safely { wav?.discard() }
                wav = null
                false
            }
        }

        private fun openVad() = Vad(
            config = VadModelConfig(
                sileroVadModelConfig = SileroVadModelConfig(
                    model = vadFile.absolutePath,
                    threshold = VAD_THRESHOLD,
                    minSilenceDuration = MIN_SILENCE_S,
                    minSpeechDuration = MIN_SPEECH_S,
                    windowSize = WINDOW,
                    maxSpeechDuration = MAX_SPEECH_S,
                ),
                sampleRate = SAMPLE_RATE,
                numThreads = 1,
            ),
        )

        /** A file for this session's audio; without one, dictation goes on unrecorded. */
        private fun openWav(): WavWriter? = try {
            recordingsDir.mkdirs()
            WavWriter(File(recordingsDir, "capture-${System.currentTimeMillis()}-$id.wav"), SAMPLE_RATE)
        } catch (e: Exception) {
            Timber.w(e, "LocalSpeechToText: couldn't record")
            null
        }

        /** Record thread only. */
        private fun writeWav(pcm: ShortArray, n: Int) {
            val writer = wav ?: return
            try {
                writer.write(pcm, n)
            } catch (e: Exception) {
                // A full disk, say: keep listening, just stop recording.
                Timber.w(e, "LocalSpeechToText: recording stopped")
                wav = null
                safely { writer.discard() }
            }
        }

        /** Record thread only. */
        private fun closeWav() {
            val writer = wav ?: return
            wav = null
            recorded = try {
                writer.close()
            } catch (e: Exception) {
                Timber.w(e, "LocalSpeechToText: couldn't save the recording")
                safely { writer.discard() }
                null
            }
        }

        private fun readLoop() {
            val record = audio ?: return
            try {
                val vad = vad
                if (vad == null) streamSpeech(record) else cutSpeech(record, vad)
                closeWav()
                queue { main.post { finish(null) } }
            } catch (e: Exception) {
                Timber.w(e, "LocalSpeechToText: recording failed")
                // What was heard before the failure is still worth keeping.
                closeWav()
                main.post { finish("failed") }
            } finally {
                // This thread is the only one that touches the mic, the VAD
                // and the recording once started, so it alone lets them go.
                closeAudio()
                safely { vad?.release() }
                closeWav()
                queue { closeStream() }
            }
        }

        /** Hand on what the mic hears, a window at a time, until told to stop. */
        private inline fun listen(record: AudioRecord, heard: (FloatArray) -> Unit) {
            val pcm = ShortArray(WINDOW)
            while (running) {
                val n = record.read(pcm, 0, pcm.size)
                if (n <= 0) {
                    if (n < 0) throw IllegalStateException("AudioRecord.read returned $n")
                    continue
                }
                writeWav(pcm, n)
                heard(FloatArray(n) { pcm[it] / 32768f })
            }
        }

        /** The streaming model hears everything, and finds the pauses itself. */
        private fun streamSpeech(record: AudioRecord) {
            listen(record) { samples -> queue { stream { feed(samples) } } }
            queue { stream { finish() } }
        }

        /** Whisper hears the stretches of speech the VAD cuts out. */
        private fun cutSpeech(record: AudioRecord, vad: Vad) {
            // The current utterance, for partial text.
            var live = FloatArray(0)
            var sinceLastPartial = 0
            listen(record) { samples ->
                padding.add(samples)
                vad.acceptWaveform(samples)
                if (vad.isSpeechDetected()) {
                    // Speech has just begun: start from a little before
                    // it, where the phrase's first sound is.
                    live = if (live.isEmpty()) padding.leadIn() else live + samples
                    sinceLastPartial += samples.size
                    if (sinceLastPartial >= PARTIAL_EVERY_SAMPLES && decodingPartial.compareAndSet(false, true)) {
                        sinceLastPartial = 0
                        val snapshot = live
                        val utterance = utterances
                        queue {
                            try {
                                if (utterance == utterances) {
                                    transcribe(snapshot)?.let { emit(id, "partial", it) }
                                }
                            } finally {
                                decodingPartial.set(false)
                            }
                        }
                    }
                }
                if (drain(vad)) {
                    live = FloatArray(0)
                    sinceLastPartial = 0
                }
            }
            vad.flush()
            drain(vad)
        }

        // Decode thread only, from here to closeStream().

        private fun openStream() {
            if (dictation != null || streamingFailed) return
            val recognizer = loadStreamingRecognizer()
            if (recognizer == null) {
                streamingFailed = true
                return
            }
            val opened = SherpaStream(recognizer, recognizer.createStream(hotwords))
            streaming = opened
            dictation = StreamingDictation(
                opened,
                SAMPLE_RATE,
                onPartial = { emit(id, "partial", it) },
                onSegment = {
                    emit(id, "segment", it)
                    opened.logTiming()
                },
            )
        }

        /** Do something with this session's dictation, if the model is there for it. */
        private fun stream(action: StreamingDictation.() -> Unit) {
            openStream()
            // The recognizer goes when the plugin does; its streams are no use after.
            if (streaming?.recognizer !== streamingRecognizer) return
            try {
                dictation?.action()
            } catch (e: Exception) {
                Timber.w(e, "LocalSpeechToText: streaming failed")
                closeStream()
                main.post { finish("failed") }
            }
        }

        private fun closeStream() {
            streamingFailed = true
            dictation = null
            safely { streaming?.release() }
            streaming = null
        }

        /** Queue each finished stretch of speech for transcription. */
        private fun drain(vad: Vad): Boolean {
            var any = false
            while (!vad.empty()) {
                // The VAD's segment with the audio just before and after it,
                // which holds the sounds it was too late or too early for.
                val speech = vad.front()
                val segment = padding.padded(speech.start, speech.samples.size)
                vad.pop()
                any = true
                utterances += 1
                queue {
                    val text = transcribe(segment)
                    // Clear the partial even when the stretch was only noise.
                    emit(id, "partial", "")
                    if (text != null) emit(id, "segment", text)
                }
            }
            return any
        }

        /** Stop listening; queued speech is still transcribed before `end`. */
        fun stop() {
            running = false
        }

        fun finish(error: String?) {
            if (ended) return
            ended = true
            running = false
            if (recording === this) {
                recording = null
                keepScreenOn(false)
                main.postDelayed(releaseIdle, RELEASE_IDLE_MS)
            }
            // The read loop sees `running` drop and closes the mic itself.
            if (!started) closeAudio()
            emitNow(
                id,
                "end",
                JSObject().apply {
                    if (error != null) put("error", error)
                    // Ended any other way than by the read loop (a new session,
                    // the app closing), the file is left to the cleanup in load().
                    recorded?.let {
                        put("recording", JSObject().put("path", it.absolutePath).put("mimeType", "audio/wav"))
                    }
                },
            )
        }

        @Synchronized
        private fun closeAudio() {
            val record = audio
            audio = null
            safely { suppressor?.release() }
            suppressor = null
            safely { record?.stop() }
            safely { record?.release() }
        }
    }

    // Decode thread only, from here to releaseRecognizers().

    private fun loadStreamingRecognizer(): OnlineRecognizer? {
        streamingRecognizer?.let { return it }
        val model = SpeechModel.STREAMING
        return try {
            // How the model's words are spelled in pieces, which hotwords need:
            // the English part of its bpe.model, as text. The library reads
            // it from a file.
            val vocabulary = model.file("bpe.vocab")
            context.resources.openRawResource(R.raw.x_asr_bpe_vocab).use { from ->
                vocabulary.outputStream().use { from.copyTo(it) }
            }
            OnlineRecognizer(
                config = OnlineRecognizerConfig(
                    modelConfig = OnlineModelConfig(
                        transducer = OnlineTransducerModelConfig(
                            encoder = model.file("encoder.int8.onnx").absolutePath,
                            decoder = model.file("decoder.onnx").absolutePath,
                            joiner = model.file("joiner.int8.onnx").absolutePath,
                        ),
                        tokens = model.file("tokens.txt").absolutePath,
                        numThreads = STREAMING_THREADS,
                        modelingUnit = "bpe",
                        bpeVocab = vocabulary.absolutePath,
                    ),
                    endpointConfig = EndpointConfig(
                        rule1 = EndpointRule(false, STREAMING_RESET_S, 0f),
                        rule2 = EndpointRule(true, MIN_SILENCE_S, 0f),
                        rule3 = EndpointRule(false, 0f, MAX_SPEECH_S),
                    ),
                    enableEndpoint = true,
                    // Hotwords work in beam search only.
                    decodingMethod = "modified_beam_search",
                    hotwordsScore = HOTWORDS_SCORE,
                ),
            ).also { streamingRecognizer = it }
        } catch (e: Exception) {
            Timber.w(e, "LocalSpeechToText: couldn't load the streaming model")
            main.post { recording?.finish("failed") }
            null
        }
    }

    private fun loadRecognizer(): OfflineRecognizer? {
        recognizer?.let { return it }
        val model = SpeechModel.WHISPER
        return try {
            OfflineRecognizer(
                config = OfflineRecognizerConfig(
                    modelConfig = OfflineModelConfig(
                        whisper = OfflineWhisperModelConfig(
                            encoder = model.file("small.en-encoder.int8.onnx").absolutePath,
                            decoder = model.file("small.en-decoder.int8.onnx").absolutePath,
                            language = "en",
                            task = "transcribe",
                        ),
                        tokens = model.file("small.en-tokens.txt").absolutePath,
                        numThreads = DECODE_THREADS,
                        modelType = "whisper",
                    ),
                ),
            ).also { recognizer = it }
        } catch (e: Exception) {
            Timber.w(e, "LocalSpeechToText: couldn't load the model")
            main.post { recording?.finish("failed") }
            null
        }
    }

    /** The words in a stretch of audio, or null if there were none. */
    private fun transcribe(samples: FloatArray): String? {
        if (samples.size < MIN_DECODE_SAMPLES) return null
        val r = loadRecognizer() ?: return null
        return try {
            val stream = r.createStream()
            try {
                val began = System.nanoTime()
                stream.acceptWaveform(samples, SAMPLE_RATE)
                r.decode(stream)
                // How long a stretch takes on this phone: the number to watch
                // when choosing a model. Straight to logcat, release builds
                // too: `adb logcat -s LocalSpeechToText`.
                val audioMs = samples.size * 1000L / SAMPLE_RATE
                val tookMs = (System.nanoTime() - began) / 1_000_000
                Log.i("LocalSpeechToText", "decoded $audioMs ms of audio in $tookMs ms")
                spokenText(r.getResult(stream).text)
            } finally {
                stream.release()
            }
        } catch (e: Exception) {
            Timber.w(e, "LocalSpeechToText: decode failed")
            null
        }
    }

    private fun releaseRecognizers() {
        safely { recognizer?.release() }
        recognizer = null
        safely { streamingRecognizer?.release() }
        streamingRecognizer = null
    }

    private fun fetch(model: SpeechModel) {
        val client = OkHttpClient.Builder()
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        val total = model.totalBytes
        var done = model.files.sumOf { if (model.file(it.name).length() == it.size) it.size else 0L }
        var lastReported = -1L
        val report = { bytes: Long ->
            // About every 1%, so the bridge isn't flooded.
            if (bytes - lastReported >= total / 100 || bytes == total) {
                lastReported = bytes
                emitNow(
                    session,
                    "progress",
                    JSObject().put("model", model.id).put("downloaded", bytes).put("total", total),
                )
            }
        }
        report(done)
        for (file in model.files) {
            val target = model.file(file.name)
            if (target.length() == file.size) continue
            target.parentFile?.mkdirs()
            val part = File(target.path + ".part")
            if (part.length() > file.size) part.delete()
            val have = part.length()
            val request = Request.Builder().url(file.url).apply {
                if (have > 0) header("Range", "bytes=$have-")
            }.build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IllegalStateException("HTTP ${response.code} for ${file.name}")
                val append = have > 0 && response.code == 206
                var written = if (append) have else 0L
                FileOutputStream(part, append).use { out ->
                    val input = response.body.byteStream()
                    val buf = ByteArray(1 shl 16)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        written += n
                        report(done + written)
                    }
                }
            }
            if (part.length() != file.size || sha256(part) != file.sha256) {
                part.delete()
                throw IllegalStateException("${file.name} didn't download intact")
            }
            if (!part.renameTo(target)) throw IllegalStateException("Couldn't save ${file.name}")
            done += file.size
            report(done)
        }
    }

    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(1 shl 16)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    /** Run on the decode thread, unless the plugin is already gone. */
    private fun queue(task: () -> Unit) {
        try {
            decoder.execute(task)
        } catch (e: RejectedExecutionException) {
            Timber.d("LocalSpeechToText: dropped work after shutdown")
        }
    }

    private fun emit(id: Int, event: String, text: String) {
        emitNow(id, event, JSObject().put("text", text))
    }

    private fun emitNow(id: Int, event: String, data: JSObject) {
        main.post { safely { notifyListeners(event, data.put("session", id)) } }
    }

    private fun keepScreenOn(on: Boolean) {
        safely {
            val window = activity?.window ?: return@safely
            if (on) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    private inline fun safely(block: () -> Unit) {
        try {
            block()
        } catch (e: Exception) {
            Timber.w(e, "LocalSpeechToText")
        }
    }

    companion object {
        const val MICROPHONE = "microphone"

        internal const val SAMPLE_RATE = 16000
        /** Silero's window: 32 ms of audio. */
        private const val WINDOW = 512
        /**
         * Below Silero's default 0.5: with noise as loud as the speech, 0.5
         * dropped about half the words, 0.3 almost none; noise alone still
         * produced no segments at 0.2.
         */
        private const val VAD_THRESHOLD = 0.3f
        /** A pause this long ends an utterance. */
        private const val MIN_SILENCE_S = 0.6f
        /** Shorter blips (a cough, a click) are dropped as noise. */
        private const val MIN_SPEECH_S = 0.3f
        /** Longer speech is cut here so text keeps appearing. */
        private const val MAX_SPEECH_S = 20f
        /**
         * Audio kept beyond the longest segment: its padding, and the pause
         * the VAD waits out before it hands the segment over.
         */
        private const val HISTORY_MARGIN_S = 5f
        private const val MIN_DECODE_SAMPLES = SAMPLE_RATE / 4
        /** Re-transcribe the utterance in progress after this much more speech. */
        private const val PARTIAL_EVERY_SAMPLES = SAMPLE_RATE * 7 / 10
        private const val DECODE_THREADS = 4
        /**
         * On an S24 Ultra one thread decodes a 480 ms chunk in 46-102 ms, for
         * 17% of a core; two take 41-81 ms and twice the CPU.
         */
        private const val STREAMING_THREADS = 1
        /** This much silence with nothing said starts the streaming model afresh. */
        private const val STREAMING_RESET_S = 2.4f
        /**
         * How hard hotwords pull. At 2 a list of 437 changed nothing in speech
         * without them; at 3 words around them went missing.
         */
        private const val HOTWORDS_SCORE = 2f
        /** A model takes hundreds of MB of memory; let it go when dictation stops for a while. */
        private const val RELEASE_IDLE_MS = 120_000L
        /** A recording still in the cache after this long was never collected. */
        private const val STALE_RECORDING_MS = 24 * 60 * 60 * 1000L
    }
}

/** sherpa-onnx's streaming recognizer, for StreamingDictation. Decode thread only. */
private class SherpaStream(val recognizer: OnlineRecognizer, private val stream: OnlineStream) : SpeechStream {
    private var samples = 0L
    private var tookMs = 0L
    private var slowestMs = 0L

    override fun accept(samples: FloatArray) {
        this.samples += samples.size
        stream.acceptWaveform(samples, LocalSpeechToTextPlugin.SAMPLE_RATE)
    }

    override fun decode(): Boolean {
        var any = false
        while (recognizer.isReady(stream)) {
            val began = System.nanoTime()
            recognizer.decode(stream)
            val ms = (System.nanoTime() - began) / 1_000_000
            tookMs += ms
            slowestMs = maxOf(slowestMs, ms)
            any = true
        }
        return any
    }

    override fun text(): String = recognizer.getResult(stream).text
    override fun atEndpoint() = recognizer.isEndpoint(stream)
    override fun reset() = recognizer.reset(stream)
    override fun inputFinished() = stream.inputFinished()

    fun release() = stream.release()

    /** The counterpart of transcribe()'s line in logcat. */
    fun logTiming() {
        val audioMs = samples * 1000 / LocalSpeechToTextPlugin.SAMPLE_RATE
        Log.i("LocalSpeechToText", "streamed $audioMs ms of audio in $tookMs ms, slowest chunk $slowestMs ms")
    }
}

/** Mono 16-bit PCM into a WAV file; the header's sizes are filled in by close(). */
private class WavWriter(private val file: File, private val sampleRate: Int) {
    private val out = RandomAccessFile(file, "rw").apply {
        setLength(0)
        write(ByteArray(HEADER_BYTES))
    }
    private var dataBytes = 0L

    fun write(pcm: ShortArray, count: Int) {
        val bytes = ByteBuffer.allocate(count * 2).order(ByteOrder.LITTLE_ENDIAN)
        bytes.asShortBuffer().put(pcm, 0, count)
        out.write(bytes.array())
        dataBytes += count * 2
    }

    /** The finished file, or null (and no file) if nothing was recorded. */
    fun close(): File? {
        if (dataBytes == 0L) {
            discard()
            return null
        }
        val header = ByteBuffer.allocate(HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray())
            putInt((36 + dataBytes).toInt())
            put("WAVE".toByteArray())
            put("fmt ".toByteArray())
            putInt(16) // PCM format chunk size
            putShort(1) // PCM
            putShort(1) // mono
            putInt(sampleRate)
            putInt(sampleRate * 2) // bytes per second
            putShort(2) // bytes per sample frame
            putShort(16) // bits per sample
            put("data".toByteArray())
            putInt(dataBytes.toInt())
        }
        out.seek(0)
        out.write(header.array())
        out.close()
        return file
    }

    fun discard() {
        try {
            out.close()
        } finally {
            file.delete()
        }
    }

    private companion object {
        const val HEADER_BYTES = 44
    }
}
