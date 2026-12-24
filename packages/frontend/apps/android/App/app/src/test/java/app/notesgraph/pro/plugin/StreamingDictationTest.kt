package app.notesgraph.pro.plugin

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StreamingDictationTest {
    /** Each chunk of audio decodes to the next step; null is not enough audio yet. */
    private class FakeStream(private vararg val steps: Step?) : SpeechStream {
        class Step(val text: String, val endpoint: Boolean = false)

        private var at = -1
        var resets = 0
        var finished = false
        val accepted = mutableListOf<Int>()

        private val step get() = steps.take(at + 1).lastOrNull { it != null }

        override fun accept(samples: FloatArray) {
            accepted += samples.size
            if (at < steps.size - 1) at++
        }

        override fun decode() = steps[at] != null
        override fun text() = step?.text ?: ""
        override fun atEndpoint() = step?.endpoint == true
        override fun reset() {
            resets++
        }

        override fun inputFinished() {
            finished = true
        }
    }

    private val events = mutableListOf<String>()

    private fun dictation(stream: SpeechStream) = StreamingDictation(
        stream,
        sampleRate = 16000,
        onPartial = { events += "partial:$it" },
        onSegment = { events += "segment:$it" },
    )

    private fun StreamingDictation.feed(times: Int) = repeat(times) { feed(FloatArray(512)) }

    @Test
    fun wordsAppearAsTheyChangeAndSettleAtAPause() {
        val stream = FakeStream(
            null,
            FakeStream.Step(" Undo"),
            null,
            FakeStream.Step(" Undo"),
            FakeStream.Step(" Undo that last line"),
            FakeStream.Step(" Undo that last line.", endpoint = true),
        )
        dictation(stream).feed(6)
        assertEquals(
            listOf("partial:Undo", "partial:Undo that last line", "partial:", "segment:Undo that last line."),
            events,
        )
        assertEquals(1, stream.resets)
    }

    @Test
    fun aLongSilenceSaysNothing() {
        val stream = FakeStream(FakeStream.Step(""), FakeStream.Step("", endpoint = true))
        dictation(stream).feed(2)
        assertEquals(emptyList<String>(), events)
        assertEquals(1, stream.resets)
    }

    @Test
    fun stoppingMidSentenceKeepsTheLastWord() {
        val stream = FakeStream(FakeStream.Step("Call the plu"), FakeStream.Step("Call the plumber"))
        dictation(stream).run {
            feed(1)
            finish()
        }
        assertEquals(listOf("partial:Call the plu", "partial:", "segment:Call the plumber"), events)
        assertTrue(stream.finished)
        // Under a second of silence, the model cut last words short.
        assertTrue(stream.accepted.last() >= 16000)
    }

    @Test
    fun hotwordsAreJoinedWithoutTheirControlCharacters() {
        assertEquals(
            "undo that last line/NotesGraph/don't stop/either or/boost it",
            StreamingDictation.hotwords(
                listOf("undo that last line", "NotesGraph", "NotesGraph", "don't stop", "either/or", "boost :it", "#@"),
            ),
        )
        assertEquals("", StreamingDictation.hotwords(emptyList()))
    }

    /** One phrase with no spelling would cost every other phrase its boost. */
    @Test
    fun hotwordsTheVocabularyCannotSpellAreLeftOut() {
        assertEquals("NotesGraph", StreamingDictation.hotwords(listOf("Zoë", "NotesGraph", "Pixel 9", "日本")))
    }
}
