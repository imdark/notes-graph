package app.notesgraph.pro.plugin

/** What StreamingDictation needs from a streaming recognizer. */
internal interface SpeechStream {
    fun accept(samples: FloatArray)
    /** Decode the audio that has arrived; false if it wasn't enough for a chunk. */
    fun decode(): Boolean
    /** The utterance so far. */
    fun text(): String
    /** The speaker has paused, or gone on for the longest an utterance may be. */
    fun atEndpoint(): Boolean
    /** Start the next utterance. */
    fun reset()
    /** No more audio is coming. */
    fun inputFinished()
}

/**
 * Turns a streaming recognizer's running text into dictation: a partial each
 * time the words change, and a segment when the speaker pauses.
 */
internal class StreamingDictation(
    private val stream: SpeechStream,
    private val sampleRate: Int,
    private val onPartial: (String) -> Unit,
    private val onSegment: (String) -> Unit,
) {
    private var partial = ""

    fun feed(samples: FloatArray) {
        stream.accept(samples)
        if (!stream.decode()) return
        if (stream.atEndpoint()) {
            endUtterance()
            stream.reset()
            return
        }
        val text = spokenText(stream.text()) ?: ""
        if (text != partial) {
            partial = text
            onPartial(text)
        }
    }

    /** The mic is off: write out what was still being said. */
    fun finish() {
        stream.accept(FloatArray((TAIL_S * sampleRate).toInt()))
        stream.inputFinished()
        stream.decode()
        endUtterance()
    }

    private fun endUtterance() {
        val text = spokenText(stream.text())
        if (partial.isNotEmpty()) {
            partial = ""
            onPartial("")
        }
        if (text != null) onSegment(text)
    }

    companion object {
        /**
         * Silence added after the last sample, to push the last word through
         * the model's chunks. With the mic stopped right on a word, 0.66 s
         * kept that word whole in 22 of 36 tries, 0.8 s in 30, 1 s in all 36.
         */
        const val TAIL_S = 1.2f

        private val NOT_SPOKEN = Regex("""[^\p{L}\p{N}']+""")

        /** What the hotword vocabulary (x_asr_bpe_vocab) has pieces for. */
        private val SPELLABLE = Regex("""[A-Za-z' ]+""")

        /**
         * Phrases to listen out for, the way sherpa-onnx takes them: one
         * string, `/` between phrases. `:`, `#` and `@` would set scores and
         * thresholds, so they are taken out. A phrase the vocabulary can't
         * spell is left out whole: since 2.0.4 one such phrase makes
         * sherpa-onnx drop the entire list.
         */
        fun hotwords(phrases: List<String>): String =
            phrases.map { it.replace(NOT_SPOKEN, " ").trim() }
                .filter { SPELLABLE.matches(it) }
                .distinct()
                .joinToString("/")
    }
}
