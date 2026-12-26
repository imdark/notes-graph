package app.notesgraph.pro

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import org.json.JSONObject
import timber.log.Timber
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * Files shared to NotesGraph rather than text: a .txt or a .zip, such as
 * WhatsApp's "Export chat". Like SharedImages, each is copied into the cache
 * for the web layer to read, here keeping the file's own name, which says
 * which chat it is ("WhatsApp Chat with Mom.zip").
 */
object SharedFiles {
    private const val DIR = "shared-files"
    private const val MAX_AGE_MS = 24 * 60 * 60 * 1000L

    private val TYPES = setOf(
        "text/plain",
        "application/zip",
        "application/x-zip",
        "application/x-zip-compressed",
    )

    /**
     * A share that hands over a .txt or .zip file (EXTRA_STREAM), not just
     * text in EXTRA_TEXT, which stays with the text share.
     */
    fun isFileShare(action: String?, type: String?, hasStream: Boolean): Boolean =
        (action == Intent.ACTION_SEND || action == Intent.ACTION_SEND_MULTIPLE) &&
            hasStream &&
            type?.substringBefore(';')?.trim()?.lowercase() in TYPES

    /** The extension to keep on the copy, e.g. "zip"; "bin" when it has none. */
    fun extension(name: String): String =
        name.substringAfterLast('.', "")
            .lowercase()
            .filter { it.isLetterOrDigit() }
            .take(8)
            .ifEmpty { "bin" }

    /**
     * The name for a file whose provider gives none: the share's subject,
     * which WhatsApp sets to "WhatsApp Chat with Mom", with the type's
     * extension.
     */
    fun fallbackName(subject: String?, type: String): String =
        "${subject ?: "shared"}.${if (type.contains("zip")) "zip" else "txt"}"

    /**
     * Copy the shared files into the cache, as `{ path, type, name }` for the
     * web layer. One that can't be read is left out. Blocks: run it off the
     * main thread.
     */
    fun copy(
        context: Context,
        uris: List<Uri>,
        shareType: String?,
        subject: String?
    ): List<JSONObject> {
        val dir = File(context.cacheDir, DIR).apply { mkdirs() }
        prune(dir)
        return uris.mapNotNull { uri ->
            val type = context.contentResolver.getType(uri)
                ?: shareType?.takeUnless { it.endsWith("/*") }
                ?: "application/octet-stream"
            val name = displayName(context, uri) ?: fallbackName(subject, type)
            val file = File(dir, "${UUID.randomUUID()}.${extension(name)}")
            try {
                val input = context.contentResolver.openInputStream(uri)
                    ?: return@mapNotNull null
                input.use { source -> file.outputStream().use { source.copyTo(it) } }
                JSONObject()
                    .put("path", file.absolutePath)
                    .put("type", type)
                    .put("name", name)
            } catch (e: IOException) {
                Timber.w(e, "[share] couldn't read a shared file")
                file.delete()
                null
            } catch (e: SecurityException) {
                Timber.w(e, "[share] no access to a shared file")
                file.delete()
                null
            }
        }
    }

    private fun displayName(context: Context, uri: Uri): String? =
        try {
            context.contentResolver
                .query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0)?.ifBlank { null } else null
                }
        } catch (e: RuntimeException) {
            // some providers throw rather than answer for a column they lack
            Timber.w(e, "[share] couldn't read a shared file's name")
            null
        }

    private fun prune(dir: File) {
        val cutoff = System.currentTimeMillis() - MAX_AGE_MS
        dir.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.delete() }
    }
}
