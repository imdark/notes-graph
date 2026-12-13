package app.notesgraph.pro

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat
import org.json.JSONObject
import timber.log.Timber
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * Images shared to NotesGraph from another app. The share only lends us its
 * content URIs, so each image is copied into the cache, where the web layer
 * reads it (Capacitor.convertFileSrc) into the new note. Copies are kept a
 * day, as long as the web layer keeps a share it could not place yet.
 */
object SharedImages {
    private const val DIR = "shared-images"
    private const val MAX_AGE_MS = 24 * 60 * 60 * 1000L

    /** A share of one image or several, rather than of text. */
    fun isImageShare(action: String?, type: String?): Boolean =
        (action == Intent.ACTION_SEND || action == Intent.ACTION_SEND_MULTIPLE) &&
            type?.startsWith("image/") == true

    /** The file extension for an image MIME type, e.g. "jpg" for image/jpeg. */
    fun extension(mimeType: String): String {
        val subtype = mimeType.substringAfter('/').substringBefore(';').trim().lowercase()
        return when (subtype) {
            "jpeg", "pjpeg" -> "jpg"
            "svg+xml" -> "svg"
            else -> subtype.filter { it.isLetterOrDigit() }.ifEmpty { "img" }
        }
    }

    fun uris(intent: Intent): List<Uri> =
        if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                ?.filterNotNull()
                .orEmpty()
        } else {
            listOfNotNull(
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            )
        }

    /**
     * Copy the shared images into the cache, as `{ path, type }` for the web
     * layer. One that can't be read is left out. Blocks: run it off the main
     * thread.
     */
    fun copy(context: Context, uris: List<Uri>, shareType: String?): List<JSONObject> {
        val dir = File(context.cacheDir, DIR).apply { mkdirs() }
        prune(dir)
        return uris.mapNotNull { uri ->
            val type = context.contentResolver.getType(uri)
                ?: shareType?.takeUnless { it.endsWith("/*") }
                ?: "image/jpeg"
            if (!type.startsWith("image/")) return@mapNotNull null
            val file = File(dir, "${UUID.randomUUID()}.${extension(type)}")
            try {
                val input = context.contentResolver.openInputStream(uri)
                    ?: return@mapNotNull null
                input.use { source -> file.outputStream().use { source.copyTo(it) } }
                JSONObject().put("path", file.absolutePath).put("type", type)
            } catch (e: IOException) {
                Timber.w(e, "[share] couldn't read a shared image")
                file.delete()
                null
            } catch (e: SecurityException) {
                Timber.w(e, "[share] no access to a shared image")
                file.delete()
                null
            }
        }
    }

    private fun prune(dir: File) {
        val cutoff = System.currentTimeMillis() - MAX_AGE_MS
        dir.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.delete() }
    }
}
