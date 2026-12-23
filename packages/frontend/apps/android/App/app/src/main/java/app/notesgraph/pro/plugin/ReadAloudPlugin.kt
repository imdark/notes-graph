package app.notesgraph.pro.plugin

import android.os.Handler
import android.os.Looper
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONException
import timber.log.Timber
import java.io.File
import kotlin.concurrent.thread

/**
 * Reads a note aloud with a voice that runs on the phone. The web layer hands
 * over the note as sentences and shows where it is; making and playing them
 * happens here (ReadAloudPlayer), so it goes on with the screen off.
 *
 * The voice (145 MB) isn't in the APK: download() fetches it into app storage.
 *
 * Events:
 *  - `state` { session, index, status }: the sentence being read and how it is
 *    going, tagged with the `session` that play() resolved with
 *  - `progress` { downloaded, total }: voice download, in bytes
 */
@CapacitorPlugin(name = "ReadAloud")
class ReadAloudPlugin : Plugin() {
    private val main = Handler(Looper.getMainLooper())

    // Apart from the dictation models, whose plugin clears out its own folder.
    private val voiceDir get() = File(File(context.filesDir, "voices"), "supertonic-3")
    private val voice = ModelDownload(VOICE_FILES) { File(voiceDir, it.name) }

    /** Calls waiting for the download, if one is going. Guarded by itself. */
    private val waiting = mutableListOf<PluginCall>()

    override fun load() {
        ReadAloud.listener = { session, state ->
            notifyListeners(
                "state",
                JSObject()
                    .put("session", session)
                    .put("index", state.index)
                    .put("status", state.status.name.lowercase()),
            )
        }
    }

    @PluginMethod
    fun voiceStatus(call: PluginCall) {
        val state = when {
            synchronized(waiting) { waiting.isNotEmpty() } -> "downloading"
            voice.ready() -> "ready"
            else -> "missing"
        }
        call.resolve(
            JSObject().put("state", state).put("downloaded", voice.downloaded).put("total", voice.total),
        )
    }

    /** Fetch the voice. Resolves once all of it is in place; a cut-off download resumes. */
    @PluginMethod
    fun downloadVoice(call: PluginCall) {
        synchronized(waiting) {
            waiting += call
            // A second caller waits for the download already going.
            if (waiting.size > 1) return
        }
        thread(name = "read-aloud-download") {
            var error: Exception? = null
            try {
                voice.fetch { bytes ->
                    main.post {
                        notifyListeners("progress", JSObject().put("downloaded", bytes).put("total", voice.total))
                    }
                }
            } catch (e: Exception) {
                Timber.w(e, "ReadAloud: download failed")
                error = e
            }
            val calls = synchronized(waiting) { waiting.toList().also { waiting.clear() } }
            calls.forEach { waiter ->
                if (error == null) waiter.resolve() else waiter.reject(error.message ?: "Download failed", "failed")
            }
        }
    }

    /** `{ title, sentences, start?, speed? }`. Resolves `{ session }`. */
    @PluginMethod
    fun play(call: PluginCall) {
        val sentences = try {
            call.getArray("sentences")?.toList<String>().orEmpty()
        } catch (e: JSONException) {
            Timber.w(e, "ReadAloud: unreadable sentences")
            emptyList()
        }
        if (sentences.isEmpty()) {
            call.reject("Nothing to read", "empty")
            return
        }
        if (!voice.ready()) {
            call.reject("The voice isn't downloaded", "unavailable")
            return
        }
        val dir = voiceDir
        main.post {
            val session = ReadAloud.start(
                context.applicationContext,
                call.getString("title").orEmpty(),
                sentences,
                call.getInt("start") ?: 0,
                call.getFloat("speed") ?: 1f,
            ) { SupertonicVoice(dir) }
            call.resolve(JSObject().put("session", session))
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) = control(call) { pause() }

    @PluginMethod
    fun resume(call: PluginCall) = control(call) { resume() }

    /** `{ index }` */
    @PluginMethod
    fun skipTo(call: PluginCall) = control(call) { call.getInt("index")?.let { skipTo(it) } }

    /** `{ speed }` */
    @PluginMethod
    fun setSpeed(call: PluginCall) = control(call) { call.getFloat("speed")?.let { setSpeed(it) } }

    @PluginMethod
    fun stop(call: PluginCall) = control(call) { stop() }

    private fun control(call: PluginCall, action: ReadAloudPlayer.() -> Unit) {
        main.post {
            ReadAloud.player?.action()
            call.resolve()
        }
    }

    override fun handleOnDestroy() {
        // The page that follows along is gone, and with it the way to stop.
        main.post {
            ReadAloud.listener = null
            ReadAloud.stop()
        }
    }
}
