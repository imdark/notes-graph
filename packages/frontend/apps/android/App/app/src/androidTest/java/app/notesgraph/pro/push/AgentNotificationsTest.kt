package app.notesgraph.pro.push

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import app.notesgraph.pro.MainActivity
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The buttons on a waiting run's notification, and where Ask goes.
 *
 * `-e keep true` leaves the notifications up, to press them by hand.
 */
@RunWith(AndroidJUnit4::class)
class AgentNotificationsTest {

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    private fun question(kind: String, options: List<String> = emptyList()) = AgentQuestion(
        server = "https://example.com",
        // Pressed by hand, Ask opens whatever workspace the app has open.
        workspaceId = if (keep) "" else "ws-1",
        jobId = "job-1",
        docId = "doc-1",
        blockId = "block-1",
        questionId = "test-$kind",
        kind = kind,
        agentName = "Claude Code",
        title = "Fix the toolbar",
        text = if (kind == "permission") "Allow Bash?" else "Which branch?",
        reason = "",
        detail = "{\"command\":\"rm -rf dist\"}",
        options = options,
    )

    private val keep
        get() = InstrumentationRegistry.getArguments().getString("keep") == "true"

    private fun show(question: AgentQuestion): Notification {
        AgentNotifications.show(context, question)
        val manager = context.getSystemService(NotificationManager::class.java)
        repeat(20) {
            manager.activeNotifications.firstOrNull { it.tag == question.questionId }
                ?.let { return it.notification }
            Thread.sleep(100)
        }
        throw AssertionError("the notification was not posted")
    }

    @Before
    fun allowNotifications() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            instrumentation.uiAutomation.grantRuntimePermission(
                context.packageName, Manifest.permission.POST_NOTIFICATIONS
            )
        }
    }

    @After
    fun clear() {
        if (keep) return
        AgentNotifications.cancel(context, "test-permission")
        AgentNotifications.cancel(context, "test-question")
    }

    @Test
    fun aPermissionCanBeAskedAbout() {
        val actions = show(question("permission")).actions
        assertEquals(listOf("Allow", "Deny", "Ask"), actions.map { it.title.toString() })
        // Ask opens the app; the answers are sent without it.
        assertEquals(listOf(false, false, true), actions.map { it.actionIntent.isActivity })
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            assertTrue(actions.all { it.isAuthenticationRequired })
        }
    }

    @Test
    fun aQuestionKeepsItsChoicesAndReply() {
        val actions = show(question("question", listOf("main", "dev"))).actions
        assertEquals(listOf("main", "dev", "Reply"), actions.map { it.title.toString() })
    }

    /** The button's own intent, sent as a press sends it. */
    @Test
    fun pressingAskOpensTheAppOnTheQuestion() {
        val ask = show(question("permission")).actions.last()
        val monitor = instrumentation.addMonitor(MainActivity::class.java.name, null, false)
        // The shade may open an app; a test in the background may not.
        instrumentation.uiAutomation.adoptShellPermissionIdentity(
            "android.permission.START_ACTIVITIES_FROM_BACKGROUND"
        )
        val activity = try {
            ask.actionIntent.send()
            monitor.waitForActivityWithTimeout(10_000)
        } finally {
            instrumentation.uiAutomation.dropShellPermissionIdentity()
        }
        assertNotNull("Ask did not open the app", activity)
        val extras = activity.intent.extras!!
        activity.finish()
        assertEquals(
            "test-permission",
            JSONObject(extras.getString("ng_open_target")!!).getString("askQuestionId"),
        )
    }

    @Test
    fun askNamesTheRunAndItsQuestion() {
        val asked = question("permission").copy(workspaceId = "ws-1")
        val target = JSONObject(NotificationTarget.take(NotificationTarget.ask(context, asked))!!)
        assertEquals("ws-1", target.getString("workspaceId"))
        assertEquals("job-1", target.getString("jobId"))
        assertEquals("test-permission", target.getString("askQuestionId"))
    }
}
