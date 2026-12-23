package app.notesgraph.pro.plugin

import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** One file of a speech model: where it comes from, and what it must be. */
internal class ModelFile(val name: String, val url: String, val size: Long, val sha256: String)

/**
 * A model's files on their way to app storage: fetched one by one, each checked
 * against its hash before it counts as there. A cut-off download resumes.
 */
internal class ModelDownload(
    private val files: List<ModelFile>,
    private val place: (ModelFile) -> File,
) {
    val total = files.sumOf { it.size }

    /** Bytes here already, those of an unfinished file included. */
    val downloaded: Long get() = files.sumOf { minOf(soFar(place(it)), it.size) }

    fun ready() = files.all { place(it).length() == it.size }

    /** Fetch what is missing. Blocks; `report` hears the bytes so far about every 1%. */
    fun fetch(report: (Long) -> Unit) {
        val client = OkHttpClient.Builder()
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        var done = files.sumOf { if (place(it).length() == it.size) it.size else 0L }
        var lastReported = -1L
        val progress = { bytes: Long ->
            // The bridge to the web layer shouldn't be flooded.
            if (bytes - lastReported >= total / 100 || bytes == total) {
                lastReported = bytes
                report(bytes)
            }
        }
        progress(done)
        for (file in files) {
            val target = place(file)
            if (target.length() == file.size) continue
            target.parentFile?.mkdirs()
            fetch(client, file, target) { progress(done + it) }
            done += file.size
            progress(done)
        }
    }

    private fun fetch(client: OkHttpClient, file: ModelFile, target: File, written: (Long) -> Unit) {
        val part = partOf(target)
        if (part.length() > file.size) part.delete()
        val have = part.length()
        val request = Request.Builder().url(file.url).apply {
            if (have > 0) header("Range", "bytes=$have-")
        }.build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IllegalStateException("HTTP ${response.code} for ${file.name}")
            val append = have > 0 && response.code == 206
            var bytes = if (append) have else 0L
            FileOutputStream(part, append).use { out ->
                val input = response.body.byteStream()
                val buf = ByteArray(1 shl 16)
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                    bytes += n
                    written(bytes)
                }
            }
        }
        if (part.length() != file.size || sha256(part) != file.sha256) {
            part.delete()
            throw IllegalStateException("${file.name} didn't download intact")
        }
        if (!part.renameTo(target)) throw IllegalStateException("Couldn't save ${file.name}")
    }

    private fun partOf(target: File) = File(target.path + ".part")

    private fun soFar(target: File) = if (target.exists()) target.length() else partOf(target).length()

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
}
