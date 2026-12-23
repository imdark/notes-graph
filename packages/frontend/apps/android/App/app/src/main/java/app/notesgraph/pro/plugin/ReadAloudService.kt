package app.notesgraph.pro.plugin

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import app.notesgraph.pro.AppLock
import app.notesgraph.pro.MainActivity
import app.notesgraph.pro.R
import app.notesgraph.pro.plugin.ReadAloudPlayer.State
import app.notesgraph.pro.plugin.ReadAloudPlayer.Status
import timber.log.Timber

/** The note being read aloud, if any. One at a time. Main thread only. */
internal object ReadAloud {
    private val main = Handler(Looper.getMainLooper())
    private var session = 0
    private var service: ReadAloudService? = null

    var player: ReadAloudPlayer? = null
        private set
    var title = ""
        private set

    /** Hears every change, with the session it belongs to. */
    var listener: ((Int, State) -> Unit)? = null

    /** Read `sentences`, instead of anything being read now. Returns the session. */
    fun start(
        context: Context,
        title: String,
        sentences: List<String>,
        start: Int,
        speed: Float,
        openVoice: () -> Voice,
    ): Int {
        stop()
        session += 1
        val mine = session
        this.title = title
        lateinit var next: ReadAloudPlayer
        next = ReadAloudPlayer(sentences, start, speed, openVoice, { TrackSpeaker(it) }, { state ->
            main.post { changed(mine, next, state) }
        })
        player = next
        next.begin()
        try {
            ContextCompat.startForegroundService(context, Intent(context, ReadAloudService::class.java))
        } catch (e: Exception) {
            // It still reads while the app is open, only without the media controls.
            Timber.w(e, "ReadAloud: no media controls")
        }
        return mine
    }

    fun stop() {
        player?.stop()
    }

    /** Someone is about to dictate, and the mic shouldn't hear the voice. */
    fun pauseForMicrophone() {
        player?.pause()
    }

    fun attach(service: ReadAloudService?) {
        this.service = service
    }

    private fun changed(session: Int, from: ReadAloudPlayer, state: State) {
        Log.i(SupertonicVoice.TAG, "${state.status} at ${state.index}")
        if (state.status == Status.FAILED) Timber.w(from.failure, "ReadAloud: failed")
        val over = state.status == Status.ENDED || state.status == Status.FAILED
        if (from === player) {
            if (over) player = null
            service?.update(state)
        }
        listener?.invoke(session, state)
    }
}

/**
 * Keeps reading going with the screen off or another app in front, and puts its
 * controls in the notification shade, on the lock screen and on headphones.
 */
internal class ReadAloudService : Service() {
    private val audio by lazy { getSystemService(Context.AUDIO_SERVICE) as AudioManager }
    private val wakeLock by lazy {
        (getSystemService(Context.POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NotesGraph:readAloud")
            .apply { setReferenceCounted(false) }
    }
    private lateinit var media: MediaSession

    private var focused = false

    /** Another app's sound paused it, and will hand back. */
    private var pausedByFocus = false

    private val onFocus = AudioManager.OnAudioFocusChangeListener { change ->
        val player = ReadAloud.player ?: return@OnAudioFocusChangeListener
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> if (pausedByFocus) player.resume()
            AudioManager.AUDIOFOCUS_LOSS -> {
                focused = false
                player.pause()
            }
            // Speech can't be followed at a lower volume, so ducking pauses it too.
            else -> if (player.state.status != Status.PAUSED) {
                player.pause()
                pausedByFocus = true
            }
        }
    }

    private val focusRequest by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(TrackSpeaker.ATTRIBUTES)
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener(onFocus)
            .build()
    }

    /** Headphones came out: don't go on through the phone's speaker. */
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            ReadAloud.player?.pause()
        }
    }

    override fun onCreate() {
        super.onCreate()
        media = MediaSession(this, "NotesGraph read aloud").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() { ReadAloud.player?.resume() }
                override fun onPause() { ReadAloud.player?.pause() }
                override fun onSkipToNext() { ReadAloud.player?.skipBy(1) }
                override fun onSkipToPrevious() { ReadAloud.player?.skipBy(-1) }
                override fun onStop() { ReadAloud.stop() }
            })
            isActive = true
        }
        ContextCompat.registerReceiver(
            this,
            unplugged,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        ReadAloud.attach(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val player = ReadAloud.player
        // Once started as a foreground service it has to show itself, even if
        // reading has ended in the meantime.
        foreground(player?.state ?: State(0, Status.ENDED))
        when {
            player == null -> stopSelf()
            intent?.action == ACTION_TOGGLE ->
                if (player.state.status == Status.PAUSED) player.resume() else player.pause()
            intent?.action == ACTION_NEXT -> player.skipBy(1)
            intent?.action == ACTION_PREVIOUS -> player.skipBy(-1)
            else -> update(player.state)
        }
        return START_NOT_STICKY
    }

    fun update(state: State) {
        when (state.status) {
            Status.ENDED, Status.FAILED -> {
                stopSelf()
                return
            }
            Status.PAUSED -> if (wakeLock.isHeld) wakeLock.release()
            else -> {
                pausedByFocus = false
                if (!focused && !takeFocus()) {
                    // A phone call has the sound.
                    ReadAloud.player?.pause()
                    return
                }
                wakeLock.acquire(WAKE_LOCK_MS)
            }
        }
        foreground(state)
    }

    private fun foreground(state: State) {
        media.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title())
                .putString(MediaMetadata.METADATA_KEY_ARTIST, getString(R.string.read_aloud_by))
                .build(),
        )
        media.setPlaybackState(
            PlaybackState.Builder()
                .setActions(
                    PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                        PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackState.ACTION_STOP,
                )
                .setState(
                    when (state.status) {
                        Status.PLAYING -> PlaybackState.STATE_PLAYING
                        Status.PREPARING -> PlaybackState.STATE_BUFFERING
                        else -> PlaybackState.STATE_PAUSED
                    },
                    PlaybackState.PLAYBACK_POSITION_UNKNOWN,
                    1f,
                )
                .build(),
        )
        try {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification(state),
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                } else {
                    0
                },
            )
        } catch (e: Exception) {
            Timber.w(e, "ReadAloud: couldn't show the media controls")
        }
    }

    /** The note's title, unless the app is one that asks for a fingerprint to be read. */
    private fun title() =
        if (AppLock.isEnabled(this) || ReadAloud.title.isBlank()) getString(R.string.read_aloud) else ReadAloud.title

    private fun notification(state: State): Notification = builder()
        .setSmallIcon(R.drawable.ic_read_aloud)
        .setContentTitle(title())
        .setContentText(getString(R.string.read_aloud_by))
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
        .setOngoing(true)
        .setCategory(Notification.CATEGORY_TRANSPORT)
        .setContentIntent(
            PendingIntent.getActivity(
                this,
                0,
                Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ),
        )
        .addAction(action(android.R.drawable.ic_media_previous, R.string.read_aloud_previous, ACTION_PREVIOUS))
        .addAction(
            if (state.status == Status.PAUSED) {
                action(android.R.drawable.ic_media_play, R.string.read_aloud_play, ACTION_TOGGLE)
            } else {
                action(android.R.drawable.ic_media_pause, R.string.read_aloud_pause, ACTION_TOGGLE)
            },
        )
        .addAction(action(android.R.drawable.ic_media_next, R.string.read_aloud_next, ACTION_NEXT))
        .setStyle(
            Notification.MediaStyle()
                .setMediaSession(media.sessionToken)
                .setShowActionsInCompactView(0, 1, 2),
        )
        .build()

    private fun action(icon: Int, label: Int, action: String) = Notification.Action.Builder(
        Icon.createWithResource(this, icon),
        getString(label),
        PendingIntent.getService(
            this,
            0,
            Intent(this, ReadAloudService::class.java).setAction(action),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        ),
    ).build()

    private fun builder(): Notification.Builder {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            @Suppress("DEPRECATION")
            return Notification.Builder(this)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL_ID, getString(R.string.read_aloud), NotificationManager.IMPORTANCE_LOW),
        )
        return Notification.Builder(this, CHANNEL_ID)
    }

    private fun takeFocus(): Boolean {
        val answer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audio.requestAudioFocus(focusRequest)
        } else {
            @Suppress("DEPRECATION")
            audio.requestAudioFocus(onFocus, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
        focused = answer == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        return focused
    }

    /** Swiping the app away ends the reading with it. */
    override fun onTaskRemoved(rootIntent: Intent?) = ReadAloud.stop()

    override fun onDestroy() {
        ReadAloud.attach(null)
        unregisterReceiver(unplugged)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audio.abandonAudioFocusRequest(focusRequest)
        } else {
            @Suppress("DEPRECATION")
            audio.abandonAudioFocus(onFocus)
        }
        if (wakeLock.isHeld) wakeLock.release()
        media.release()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private companion object {
        const val CHANNEL_ID = "read-aloud"
        const val NOTIFICATION_ID = 0x5EAD
        const val ACTION_TOGGLE = "app.notesgraph.pro.readaloud.TOGGLE"
        const val ACTION_NEXT = "app.notesgraph.pro.readaloud.NEXT"
        const val ACTION_PREVIOUS = "app.notesgraph.pro.readaloud.PREVIOUS"

        /** Taken again with every sentence, so this only bounds a reader that hangs. */
        const val WAKE_LOCK_MS = 10 * 60 * 1000L
    }
}
