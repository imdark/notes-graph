package app.notesgraph.pro.plugin

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.PlaybackParams
import android.os.SystemClock
import android.util.Log
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig
import java.io.File

/**
 * The read-aloud voice's files: Supertonic 3 by Supertone, as sherpa-onnx packs
 * it for phones. The model's licence (BigScience Open RAIL-M) is in the app, at
 * core's modules/read-aloud/licenses. sherpa-onnx publishes the files as one
 * archive; these are the same files (same hashes), singly.
 */
internal val VOICE_FILES = listOf(
    ModelFile(
        "tts.json",
        "$SUPERTONIC_HF/tts.json",
        8_253,
        "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09",
    ),
    ModelFile(
        "unicode_indexer.bin",
        "$SUPERTONIC_HF/unicode_indexer.bin",
        262_144,
        "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30",
    ),
    ModelFile(
        "voice.bin",
        "$SUPERTONIC_HF/voice.bin",
        517_168,
        "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8",
    ),
    ModelFile(
        "duration_predictor.int8.onnx",
        "$SUPERTONIC_HF/duration_predictor.int8.onnx",
        3_700_147,
        "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db",
    ),
    ModelFile(
        "vocoder.int8.onnx",
        "$SUPERTONIC_HF/vocoder.int8.onnx",
        25_991_073,
        "e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152",
    ),
    ModelFile(
        "text_encoder.int8.onnx",
        "$SUPERTONIC_HF/text_encoder.int8.onnx",
        36_416_150,
        "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff",
    ),
    ModelFile(
        "vector_estimator.int8.onnx",
        "$SUPERTONIC_HF/vector_estimator.int8.onnx",
        78_400_833,
        "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd",
    ),
)

private const val SUPERTONIC_HF =
    "https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11" +
        "/resolve/cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4"

/** Loads the voice from `dir`, where VOICE_FILES are. */
internal class SupertonicVoice(
    dir: File,
    private val steps: Int = STEPS,
    threads: Int = THREADS,
) : Voice {
    private val tts: OfflineTts

    init {
        val began = SystemClock.elapsedRealtime()
        fun path(name: String) = File(dir, name).absolutePath
        tts = OfflineTts(
            config = OfflineTtsConfig(
                model = OfflineTtsModelConfig(
                    supertonic = OfflineTtsSupertonicModelConfig(
                        durationPredictor = path("duration_predictor.int8.onnx"),
                        textEncoder = path("text_encoder.int8.onnx"),
                        vectorEstimator = path("vector_estimator.int8.onnx"),
                        vocoder = path("vocoder.int8.onnx"),
                        ttsJson = path("tts.json"),
                        unicodeIndexer = path("unicode_indexer.bin"),
                        voiceStyle = path("voice.bin"),
                    ),
                    numThreads = threads,
                ),
            ),
        )
        Log.i(TAG, "loaded the voice in ${SystemClock.elapsedRealtime() - began} ms")
    }

    override val sampleRate = tts.sampleRate()

    override fun say(text: String, speed: Float): ShortArray {
        val began = SystemClock.elapsedRealtime()
        val samples = tts.generateWithConfig(
            text,
            GenerationConfig(speed = speed, sid = SPEAKER, numSteps = steps, extra = mapOf("lang" to "en")),
        ).samples
        // How long a sentence takes on this phone, release builds too:
        // `adb logcat -s ReadAloud`.
        val audioMs = samples.size * 1000L / sampleRate
        Log.i(TAG, "made $audioMs ms of speech in ${SystemClock.elapsedRealtime() - began} ms")
        return ShortArray(samples.size) { (samples[it].coerceIn(-1f, 1f) * Short.MAX_VALUE).toInt().toShort() }
    }

    override fun release() = tts.release()

    companion object {
        const val TAG = "ReadAloud"

        /** F1, a woman's voice. */
        private const val SPEAKER = 0
        private const val STEPS = 8
        private const val THREADS = 4
    }
}

/** The phone's media output. */
internal class TrackSpeaker(sampleRate: Int) : Speaker {
    private val track: AudioTrack
    private var stretch = 1f
    private var written = 0L

    init {
        val format = AudioFormat.Builder()
            .setSampleRate(sampleRate)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        val least = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        track = AudioTrack(
            ATTRIBUTES,
            format,
            // Short, so a pause and the highlight keep up with what is heard;
            // a stretch needs a few times the least the phone allows.
            maxOf(least * 3, sampleRate * 2 / 4),
            AudioTrack.MODE_STREAM,
            0,
        )
        check(track.state == AudioTrack.STATE_INITIALIZED) { "No audio output" }
    }

    override fun write(samples: ShortArray, from: Int, count: Int, speed: Float) {
        if (speed != stretch) {
            stretch = speed
            try {
                track.playbackParams = PlaybackParams().setSpeed(speed).setPitch(1f)
            } catch (e: Exception) {
                // Heard at the speed it was made at, until the next sentence.
                Log.w(SupertonicVoice.TAG, "speed $speed refused", e)
            }
        }
        if (track.playState != AudioTrack.PLAYSTATE_PLAYING) track.play()
        var at = 0
        while (at < count) {
            val n = track.write(samples, from + at, count - at)
            check(n >= 0) { "AudioTrack.write returned $n" }
            at += n
        }
        written += count
    }

    override fun pause() = track.pause()

    override fun flush() {
        track.pause()
        track.flush()
        written = 0
    }

    override fun drain() {
        track.stop()
        // The position stands still once all of it has been heard.
        var before = -1
        while (true) {
            val at = track.playbackHeadPosition
            if (at == before || at >= written) return
            before = at
            Thread.sleep(DRAIN_CHECK_MS)
        }
    }

    override fun release() = track.release()

    companion object {
        val ATTRIBUTES: AudioAttributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        private const val DRAIN_CHECK_MS = 100L
    }
}
