package app.notesgraph.pro.plugin

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.thread
import kotlin.concurrent.withLock

/** Turns text into speech. Used by one thread at a time. */
internal interface Voice {
    val sampleRate: Int

    /** 16-bit mono speech at `speed` times the usual pace. */
    fun say(text: String, speed: Float): ShortArray
    fun release()
}

/** Where the speech is heard. Used by one thread at a time. */
internal interface Speaker {
    /** Blocks until there is room. `speed` stretches or squeezes the samples in time. */
    fun write(samples: ShortArray, from: Int, count: Int, speed: Float)

    /** Go quiet at once; the next write goes on from there. */
    fun pause()

    /** Drop what was written but not yet heard. */
    fun flush()

    /** Wait until everything written has been heard. */
    fun drain()
    fun release()
}

/**
 * Reads a list of sentences aloud. One thread has the voice make sentences
 * ahead of the one being heard; another plays them.
 *
 * The voice makes a sentence faster than it takes to say on an S24 Ultra, but
 * a slower phone, or this one with the app in the background, may not keep up.
 * Then the player waits until enough is ready to go on for a while without a
 * break, and says so (PREPARING), rather than stopping after each sentence.
 */
internal class ReadAloudPlayer(
    private val sentences: List<String>,
    start: Int,
    speed: Float,
    private val openVoice: () -> Voice,
    private val openSpeaker: (Int) -> Speaker,
    /** Called with the lock held: hand it on, don't work in it. */
    private val onState: (State) -> Unit,
    private val clock: () -> Long = System::nanoTime,
) {
    enum class Status { PREPARING, PLAYING, PAUSED, ENDED, FAILED }

    data class State(val index: Int, val status: Status)

    /** A sentence as speech, made at `speed`. */
    private class Clip(val samples: ShortArray, val speed: Float, val seconds: Float, val tookSeconds: Float)

    private val lock = ReentrantLock()
    private val changed = lock.newCondition()

    // Guarded by the lock.
    private var index = start.coerceIn(0, maxOf(0, sentences.size - 1))
    private var speed = speed
    private var paused = false
    private var over: Status? = null

    /** Nothing is being heard until enough is ready. */
    private var waiting = true

    /** Goes up with every skip, so what was being played knows to stop. */
    private var turn = 0
    private val clips = HashMap<Int, Clip>()
    private var sampleRate = 0
    private var last: State? = null

    fun begin() {
        lock.withLock { publish() }
        thread(name = "read-aloud-voice") { orFail { make() } }
        thread(name = "read-aloud-speaker") { orFail { play() } }
    }

    fun pause() = change { paused = true }

    fun resume() = change { paused = false }

    fun setSpeed(value: Float) = change { speed = value }

    fun skipTo(to: Int) = change {
        index = to.coerceIn(0, maxOf(0, sentences.size - 1))
        turn += 1
        waiting = true
        forget()
    }

    fun skipBy(by: Int) = lock.withLock { skipTo(index + by) }

    fun stop() = change { over = Status.ENDED }

    val state: State get() = lock.withLock { State(index, status()) }

    private fun change(action: () -> Unit) = lock.withLock {
        if (over == null) {
            action()
            publish()
            changed.signalAll()
        }
    }

    private fun status() = over ?: when {
        paused -> Status.PAUSED
        waiting -> Status.PREPARING
        else -> Status.PLAYING
    }

    private fun publish() {
        val now = State(index, status())
        if (now != last) {
            last = now
            onState(now)
        }
    }

    private inline fun orFail(work: () -> Unit) {
        try {
            work()
        } catch (e: Throwable) {
            // Out of memory and a missing native library are Errors, and end the reading too.
            failure = e
            change { over = Status.FAILED }
        }
    }

    /** Why it FAILED. */
    @Volatile
    var failure: Throwable? = null
        private set

    // Made ahead. All with the lock held.

    /** What follows the current sentence without a hole, the current one included. */
    private fun ready() = generateSequence(index) { it + 1 }.map { clips[it] }.takeWhile { it != null }.filterNotNull()

    /** How long a clip takes to hear at the speed now wanted, the gap after it included. */
    private fun heard(clip: Clip) = clip.seconds * clip.speed / speed + GAP_S

    /** Keep the sentence before this one, for a skip back. */
    private fun forget() {
        clips.keys.removeAll { it < index - 1 }
    }

    /** The sentence the voice should make next, if there is any need yet. */
    private fun nextToMake(): Int? {
        val ahead = ready().toList()
        val next = index + ahead.size
        val enough = ahead.isNotEmpty() && ahead.fold(0f) { sum, clip -> sum + heard(clip) } >= AHEAD_S
        return next.takeIf { it < sentences.size && !enough }
    }

    /** Whether to start (or go on after a break) with what is ready. */
    private fun enoughToStart(): Boolean {
        val ahead = ready().toList()
        if (ahead.isEmpty()) return false
        val next = index + ahead.size
        if (next >= sentences.size) return true
        val recent = clips.keys.sortedDescending().take(RECENT)
        val seconds = recent.map { heard(clips.getValue(it)) }.sum()
        val pace = recent.map { clips.getValue(it).tookSeconds }.sum() / seconds
        val secondsPerLetter = seconds / recent.sumOf { sentences[it].length }.coerceAtLeast(1)
        val left = (next until sentences.size).sumOf { sentences[it].length } * secondsPerLetter
        return ahead.map { heard(it) }.sum() >= leadSeconds(pace, left)
    }

    // The voice's thread.

    private fun make() {
        var voice: Voice? = null
        try {
            while (true) {
                val wanted = lock.withLock {
                    var next = nextToMake()
                    while (over == null && next == null) {
                        // The voice takes hundreds of MB of memory: let it go
                        // when it hasn't been needed for a while (a long pause).
                        if (voice == null) {
                            changed.await()
                        } else if (!changed.await(IDLE_S, TimeUnit.SECONDS)) {
                            voice?.release()
                            voice = null
                        }
                        next = nextToMake()
                    }
                    if (over != null) null else next!! to speed
                } ?: return
                val (at, atSpeed) = wanted
                val speaking = voice ?: openVoice().also { voice = it }
                val began = clock()
                val samples = speaking.say(sentences[at], atSpeed)
                val took = (clock() - began) / 1e9f
                lock.withLock {
                    sampleRate = speaking.sampleRate
                    clips[at] = Clip(samples, atSpeed, samples.size.toFloat() / sampleRate, took)
                    changed.signalAll()
                }
            }
        } finally {
            voice?.release()
        }
    }

    // The speaker's thread.

    private fun play() {
        var speaker: Speaker? = null
        try {
            while (true) {
                val (clip, mine) = lock.withLock {
                    while (over == null && (paused || !canPlay())) changed.await()
                    if (over != null) return
                    waiting = false
                    publish()
                    clips.getValue(index) to turn
                }
                val out = speaker ?: openSpeaker(sampleRate).also { speaker = it }
                if (!hear(out, clip, mine)) continue
                val finished = lock.withLock {
                    if (turn != mine || over != null) return@withLock false
                    if (index == sentences.size - 1) return@withLock true
                    index += 1
                    forget()
                    if (clips[index] == null) waiting = true
                    publish()
                    changed.signalAll()
                    false
                }
                if (finished) {
                    out.drain()
                    lock.withLock { if (turn == mine) change { over = Status.ENDED } }
                }
            }
        } finally {
            speaker?.release()
        }
    }

    private fun canPlay() = clips[index] != null && (!waiting || enoughToStart())

    /** Play one sentence and the gap after it. False if it was cut short. */
    private fun hear(out: Speaker, clip: Clip, mine: Int): Boolean {
        val gap = (GAP_S * sampleRate).toInt()
        val chunk = maxOf(1, sampleRate / CHUNKS_PER_S)
        var at = 0
        while (at < clip.samples.size + gap) {
            val stretch = lock.withLock {
                if (paused && over == null && turn == mine) {
                    out.pause()
                    while (paused && over == null && turn == mine) changed.await()
                }
                if (over != null || turn != mine) null else speed / clip.speed
            }
            if (stretch == null) {
                out.flush()
                return false
            }
            if (at < clip.samples.size) {
                val n = minOf(chunk, clip.samples.size - at)
                out.write(clip.samples, at, n, stretch)
                at += n
            } else {
                val n = minOf(chunk, clip.samples.size + gap - at)
                out.write(ShortArray(n), 0, n, 1f)
                at += n
            }
        }
        return true
    }

    companion object {
        /** The pause between sentences. */
        internal const val GAP_S = 0.3f

        /** How much speech is kept ready. */
        internal const val AHEAD_S = 60f

        /** The longest wait for speech to be ready, in seconds of speech. */
        internal const val MAX_LEAD_S = 30f

        /** Sentences the voice's pace is judged by. */
        private const val RECENT = 4
        private const val IDLE_S = 120L
        private const val CHUNKS_PER_S = 20

        /**
         * How many seconds of speech must be ready to play the rest without a
         * break: `left` more seconds are to be made, each taking `pace` seconds.
         */
        internal fun leadSeconds(pace: Float, left: Float): Float =
            if (pace <= 1f) 0f else minOf((pace - 1f) * left, MAX_LEAD_S)
    }
}
