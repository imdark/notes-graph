package app.notesgraph.pro.push

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import app.notesgraph.pro.AppLock
import app.notesgraph.pro.R
import app.notesgraph.pro.theme.NotesGraphTheme
import app.notesgraph.pro.theme.ThemeMode
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * One agent question, in full, answered from the phone: the whole tool
 * input before Allow / Allow all / Deny, with an optional note; or the
 * question with its choices and a reply box.
 *
 * Opened from the notification. The push carries a clipped copy, so the
 * question is read back from the server first - which also tells us if it
 * was answered elsewhere in the meantime. Once it is answered, the next
 * question still waiting in the notifications opens in its place, and each
 * answered one leaves the shade at once.
 */
class AgentQuestionActivity : FragmentActivity() {

    // The app's own colour mode, which can differ from the system's; the web
    // layer reports it and AppLock keeps it.
    private var dark = false

    /**
     * Runs the whole activity in the app's mode, not just the Compose content:
     * the DayNight window behind it - all that shows while the app lock asks
     * to unlock, and before the first frame - would otherwise follow the system.
     */
    override fun attachBaseContext(newBase: Context) {
        val systemDark = (newBase.resources.configuration.uiMode and
            Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        dark = AppLock.isDark(newBase, systemDark)
        super.attachBaseContext(newBase)
        applyOverrideConfiguration(Configuration().apply {
            uiMode = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val bars = if (dark) {
            SystemBarStyle.dark(Color.TRANSPARENT)
        } else {
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        }
        enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
        super.onCreate(savedInstanceState)
        window.setBackgroundDrawableResource(
            if (dark) R.color.layer_background_primary_dark else R.color.layer_background_primary
        )
        val pushed = AgentQuestion.fromBundle(intent.extras)
        if (pushed == null) {
            finish()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(!AppLock.isEnabled(this))
        }
        // This screen can allow a tool on someone's machine, so the app lock
        // guards it as it does the notes. Nothing shows until unlocked.
        if (AppLock.needsUnlock(this)) {
            AppLock.authenticate(this) { ok ->
                if (ok) show(pushed) else finish()
            }
        } else {
            show(pushed)
        }
    }

    private fun show(pushed: AgentQuestion) {
        setContent {
            NotesGraphTheme(mode = if (dark) ThemeMode.Dark else ThemeMode.Light) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    QuestionScreen(
                        pushed = pushed,
                        onDone = { finish() },
                        onOpenApp = {
                            // On the note the run is working on, at its block.
                            startActivity(
                                NotificationTarget.intent(
                                    this, pushed.workspaceId, pushed.docId, pushed.blockId
                                )
                            )
                            finish()
                        },
                        onAsk = { question ->
                            startActivity(NotificationTarget.ask(this, question))
                            finish()
                        },
                    )
                }
            }
        }
    }
}

private sealed interface LoadState {
    data object Loading : LoadState
    data class Open(val question: AgentQuestion) : LoadState
    data class Closed(val message: String) : LoadState
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuestionScreen(
    pushed: AgentQuestion,
    onDone: () -> Unit,
    onOpenApp: () -> Unit,
    /** Talk the question over with a fork of the run, which goes on waiting. */
    onAsk: (AgentQuestion) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // The question on screen. Once it is settled, the next one still waiting
    // in the shade takes its place, so a run of approvals is worked through
    // here without going back to the notifications for each.
    var current by remember { mutableStateOf(pushed) }
    // Settled while this screen was open; their notifications may take a
    // moment to leave the shade.
    val settled = remember { mutableSetOf<String>() }
    var state by remember { mutableStateOf<LoadState>(LoadState.Loading) }
    var note by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // What happened to the previous question, shown above the next one.
    var notice by remember { mutableStateOf<String?>(null) }

    fun nextPending() =
        AgentNotifications.pending(context).firstOrNull { it.questionId !in settled }

    /** Move on to the next waiting question, or end on [message] if none is left. */
    suspend fun advance(message: String) {
        val next = nextPending()
        if (next != null) {
            notice = message
            note = ""
            error = null
            state = LoadState.Loading
            current = next
        } else {
            state = LoadState.Closed(message)
            delay(900)
            onDone()
        }
    }

    LaunchedEffect(current.questionId) {
        val asked = current
        val loaded = try {
            val reply = AgentApi.question(asked.server, asked.workspaceId, asked.jobId, asked.questionId)
            val q = reply.getJSONObject("question")
            val jobStatus = reply.optString("jobStatus")
            when {
                !q.isNull("answeredAt") -> LoadState.Closed("Already answered.")
                jobStatus != "running" -> LoadState.Closed("This run is $jobStatus; it's no longer waiting.")
                else -> {
                    val options = q.optJSONArray("options")
                    LoadState.Open(
                        asked.copy(
                            text = q.optString("text", asked.text),
                            detail = if (q.isNull("detail")) "" else q.optString("detail"),
                            options = options?.let { a -> List(a.length()) { a.getString(it) } }
                                ?: asked.options,
                        )
                    )
                }
            }
        } catch (e: AgentApi.HttpError) {
            if (e.status == 404) LoadState.Closed("This run is gone.")
            // Can't reach it: work from what the push carried.
            else LoadState.Open(asked).also { error = e.message }
        } catch (e: Exception) {
            error = "Offline - showing what the notification carried."
            LoadState.Open(asked)
        }
        if (loaded is LoadState.Closed) {
            AgentNotifications.cancel(context, asked.questionId)
            settled += asked.questionId
            // Nothing to decide on this one; go straight to one that is waiting.
            if (nextPending() != null) {
                advance("${asked.agentName}: ${loaded.message}")
                return@LaunchedEffect
            }
        }
        state = loaded
    }

    fun send(body: JSONObject, summary: String) {
        val question = (state as? LoadState.Open)?.question ?: return
        sending = true
        error = null
        scope.launch {
            val failed = AgentAnswerReceiver.answer(
                context.applicationContext, question, body, summary, quiet = true,
            )
            sending = false
            when {
                failed == null -> {
                    settled += question.questionId
                    advance("$summary. It carries on from here.")
                }
                !failed.stillWaiting -> {
                    settled += question.questionId
                    advance(failed.message)
                }
                else -> error = failed.message
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        notice?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        // The task asking, then the agent working on it.
        Text(current.heading, style = MaterialTheme.typography.titleLarge)
        if (current.title.isNotEmpty()) {
            Text(
                current.agentName,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        when (val s = state) {
            LoadState.Loading -> Text("Loading…")
            is LoadState.Closed -> {
                Text(s.message)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = onOpenApp) { Text("Open NotesGraph") }
                    TextButton(onClick = onDone) { Text("Close") }
                }
            }
            is LoadState.Open -> {
                val q = s.question
                Text(
                    if (q.isPermission) "Wants permission" else "Asks you",
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                )
                Text(q.text, style = MaterialTheme.typography.bodyLarge)
                // File edits get a diff; Bash and other tools their command
                // and fields - as on the web card - instead of raw JSON.
                val preview = remember(q.text, q.detail) {
                    if (q.isPermission) ToolPreview.parse(q.text, q.detail) else null
                }
                if (preview != null) {
                    ToolPreviewView(preview)
                } else if (q.detail.isNotEmpty()) {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = MaterialTheme.shapes.small,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            prettyJson(q.detail),
                            fontFamily = FontFamily.Monospace,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(12.dp),
                        )
                    }
                }
                TextButton(enabled = !sending, onClick = { onAsk(q) }) {
                    Text("Not sure? Ask about this first")
                }
                if (!q.isPermission && q.options.isNotEmpty()) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        q.options.forEach { option ->
                            OutlinedButton(
                                enabled = !sending,
                                onClick = { send(JSONObject().put("answer", option), "Answered: $option") },
                            ) { Text(option) }
                        }
                    }
                }
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    enabled = !sending,
                    modifier = Modifier.fillMaxWidth(),
                    label = {
                        Text(
                            when {
                                q.isPermission -> "Add a note (optional)"
                                q.options.isNotEmpty() -> "Or type your own answer"
                                else -> "Your answer"
                            }
                        )
                    },
                    minLines = if (q.isPermission) 1 else 2,
                )
                val trimmed = note.trim()
                fun withNote(body: JSONObject) =
                    if (trimmed.isEmpty()) body else body.put("answer", trimmed)
                if (q.isPermission) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            enabled = !sending,
                            onClick = { send(withNote(JSONObject().put("allowed", true)), "Allowed") },
                        ) { Text("Allow") }
                        OutlinedButton(
                            enabled = !sending,
                            onClick = {
                                send(
                                    withNote(JSONObject().put("allowed", true).put("allowAll", true)),
                                    "Allowed for the rest of this run",
                                )
                            },
                        ) { Text("Allow all") }
                        OutlinedButton(
                            enabled = !sending,
                            onClick = { send(withNote(JSONObject().put("allowed", false)), "Denied") },
                        ) { Text("Deny") }
                    }
                } else {
                    Button(
                        enabled = !sending && trimmed.isNotEmpty(),
                        onClick = { send(JSONObject().put("answer", trimmed), "Answered") },
                    ) { Text("Send") }
                    Text(
                        "The agent saves what you tell it to your notes, so it won't ask again.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

/** Detail that didn't parse into a preview, indented if it is JSON at all. */
private fun prettyJson(detail: String): String =
    runCatching { JSONObject(detail).toString(2).replace("\\/", "/") }.getOrDefault(detail)
