package app.notesgraph.pro.plugin

import app.notesgraph.pro.plugin.ReadAloudPlayer.State
import app.notesgraph.pro.plugin.ReadAloudPlayer.Status
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

class ReadAloudPlayerTest {
    private val now = AtomicLong()
    private val states = Collections.synchronizedList(mutableListOf<State>())
    private val made = Collections.synchronizedList(mutableListOf<Pair<String, Float>>())
    private val heard = Collections.synchronizedList(mutableListOf<Pair<Int, Float>>())
    private val released = Collections.synchronizedList(mutableListOf<String>())
    private var player: ReadAloudPlayer? = null

    /** Room in the speaker, in writes; unlimited unless a test holds it back. */
    private val room = Semaphore(1_000_000)

    /** Sentences the voice may make; unlimited unless a test holds it back. */
    private val turns = Semaphore(1_000_000)

    /** Every sentence takes a second to say; its samples are the number it starts with. */
    private inner class FakeVoice(private val pace: Float, private val seconds: Int) : Voice {
        override val sampleRate = 1000
        override fun say(text: String, speed: Float): ShortArray {
            turns.acquire()
            made += text to speed
            now.addAndGet((pace * seconds * 1e9).toLong())
            return ShortArray(sampleRate * seconds) { text.toShort() }
        }
        override fun release() { released += "voice" }
    }

    private inner class FakeSpeaker : Speaker {
        override fun write(samples: ShortArray, from: Int, count: Int, speed: Float) {
            room.acquire()
            val sentence = samples[from].toInt()
            if (sentence != 0 && heard.lastOrNull() != sentence to speed) heard += sentence to speed
        }
        override fun pause() = Unit
        override fun flush() = Unit
        override fun drain() = Unit
        override fun release() { released += "speaker" }
    }

    private fun read(
        count: Int,
        start: Int = 0,
        speed: Float = 1f,
        pace: Float = 0.1f,
        seconds: Int = 1,
        voice: () -> Voice = { FakeVoice(pace, seconds) },
    ) = ReadAloudPlayer(
        (1..count).map { "$it" },
        start,
        speed,
        voice,
        { FakeSpeaker() },
        { states += it },
        now::get,
    ).also {
        player = it
        it.begin()
    }

    private fun until(what: String, met: () -> Boolean) {
        val giveUp = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!met()) {
            assertTrue("never: $what (states $states, heard $heard)", System.nanoTime() < giveUp)
            Thread.sleep(2)
        }
    }

    private fun ended() = until("ended") { states.lastOrNull()?.status == Status.ENDED }

    @After
    fun stop() {
        player?.stop()
        room.release(100_000)
        turns.release(100_000)
    }

    @Test
    fun readsEverySentenceInOrder() {
        read(3)
        ended()
        assertEquals(listOf(1, 2, 3), heard.map { it.first })
        assertEquals(State(0, Status.PREPARING), states.first())
        assertEquals(listOf(0, 1, 2), states.filter { it.status == Status.PLAYING }.map { it.index }.distinct())
        until("released") { released.toSet() == setOf("voice", "speaker") }
    }

    @Test
    fun startsWhereItIsTold() {
        read(3, start = 1)
        ended()
        assertEquals(listOf(2, 3), heard.map { it.first })
    }

    @Test
    fun aPauseHoldsUntilResumed() {
        room.drainPermits()
        val player = read(2)
        until("playing") { player.state.status == Status.PLAYING }
        player.pause()
        room.release(100_000)
        assertEquals(State(0, Status.PAUSED), player.state)
        Thread.sleep(50)
        assertEquals(listOf(1), heard.map { it.first }.distinct())
        player.resume()
        ended()
        assertEquals(listOf(1, 2), heard.map { it.first })
    }

    @Test
    fun aSkipDropsTheSentenceBeingHeard() {
        room.drainPermits()
        val player = read(5)
        room.release(1)
        until("first heard") { heard.isNotEmpty() }
        player.skipTo(3)
        room.release(100_000)
        ended()
        assertEquals(listOf(1, 4, 5), heard.map { it.first })
    }

    @Test
    fun skipsStopAtTheEnds() {
        room.drainPermits()
        val player = read(3)
        player.skipBy(-1)
        assertEquals(0, player.state.index)
        player.skipBy(9)
        assertEquals(2, player.state.index)
    }

    @Test
    fun aNewSpeedAppliesToWhatWasAlreadyMade() {
        room.drainPermits()
        turns.drainPermits()
        turns.release(2)
        val player = read(4)
        until("two made") { made.size == 2 && turns.hasQueuedThreads() }
        player.setSpeed(2f)
        turns.release(2)
        room.release(100_000)
        ended()
        // The third was being made when the speed changed.
        assertEquals(listOf("1" to 1f, "2" to 1f, "3" to 1f, "4" to 2f), made)
        // The first was being heard: its first bit may have gone out at the old speed.
        assertEquals(listOf(1 to 2f, 2 to 2f, 3 to 2f, 4 to 1f), heard.filter { it != 1 to 1f })
    }

    @Test
    fun makesNoMoreAheadThanNeeded() {
        room.drainPermits()
        read(100, seconds = 10)
        until("enough made") { made.size >= 6 }
        Thread.sleep(50)
        assertEquals(6, made.size)
    }

    @Test
    fun aSlowVoiceGetsAHeadStart() {
        // Two seconds of work for each second of speech, and 8 sentences of 5 s.
        turns.drainPermits()
        val player = read(8, pace = 2f, seconds = 5)
        turns.release(3)
        until("three made") { made.size == 3 }
        Thread.sleep(50)
        assertEquals(Status.PREPARING, player.state.status)
        assertEquals(emptyList<Pair<Int, Float>>(), heard)
        turns.release(100)
        ended()
        // Never ran dry after that.
        assertEquals(1, states.count { it.status == Status.PREPARING })
    }

    @Test
    fun leadIsWhatTheVoiceFallsBehindBy() {
        assertEquals(0f, ReadAloudPlayer.leadSeconds(0.5f, 100f), 0f)
        assertEquals(10f, ReadAloudPlayer.leadSeconds(1.5f, 20f), 0.01f)
        assertEquals(ReadAloudPlayer.MAX_LEAD_S, ReadAloudPlayer.leadSeconds(2f, 1000f), 0f)
    }

    @Test
    fun aVoiceThatFailsEndsTheReading() {
        val player = read(2, voice = { throw UnsatisfiedLinkError("no library") })
        until("failed") { states.lastOrNull()?.status == Status.FAILED }
        assertEquals("no library", player.failure?.message)
    }

    @Test
    fun stoppingWhilePausedLetsEverythingGo() {
        room.drainPermits()
        val player = read(2)
        until("playing") { player.state.status == Status.PLAYING }
        player.pause()
        player.stop()
        room.release(100_000)
        until("released") { released.toSet() == setOf("voice", "speaker") }
        assertEquals(Status.ENDED, states.last().status)
    }
}
