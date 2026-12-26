package app.notesgraph.pro.push

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import app.notesgraph.pro.R

/**
 * The notification for an agent run that is waiting on the phone's owner.
 *
 * Small things are answered right from the shade: Allow / Deny for a tool,
 * a choice or a typed reply for a question. Ask, on a tool, opens the app on
 * a chat with a fork of the run, which goes on waiting. Tapping it opens
 * [AgentQuestionActivity], which shows the whole tool input first - a
 * command should be read before it is allowed, and a push carries only the
 * start of it.
 *
 * One notification per question, tagged with its id, so answering or
 * closing one never touches another run's.
 */
object AgentNotifications {
    const val CHANNEL_ID = "agent-questions"
    private const val NOTIFICATION_ID = 1
    private const val EXTRA_QUESTION = "app.notesgraph.pro.agent.QUESTION"
    /** How long "Sent" stays up before it clears itself. */
    private const val SENT_TIMEOUT_MS = 4_000L

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ID,
                "Agents waiting on you",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "An agent run needs a permission or an answer from you."
            }
        )
    }

    fun show(context: Context, question: AgentQuestion, error: String? = null) {
        ensureChannel(context)
        // The task leads, so a run says what it is on; the agent and what it
        // wants follow, as before when there is no task title.
        val asks = if (question.isPermission) "wants permission" else "asks you"
        val title = question.title.ifEmpty { "${question.agentName} $asks" }
        val asker = if (question.title.isEmpty()) null else "${question.agentName} $asks"

        // A permission says what the agent wants it for ("Allow Bash? Run the
        // widget tests"), so it can be answered without opening the run.
        val summary = listOf(question.text, question.reason)
            .filter { it.isNotEmpty() }
            .joinToString(" ")
        val body = buildString {
            append(question.text)
            if (question.reason.isNotEmpty()) append("\n").append(question.reason)
            if (question.isPermission && question.detail.isNotEmpty()) {
                append("\n\n").append(question.detail)
            }
        }
        val builder = base(context, question)
            .setContentTitle(title)
            .setContentText(summary)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOnlyAlertOnce(error != null)
            .setContentIntent(openIntent(context, question))
            // The lock screen says only that something is waiting: a command
            // or an answer about someone's family is not for a passer-by.
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(
                base(context, question)
                    .setContentTitle(title)
                    .setContentText("Unlock to see it and answer.")
                    .build()
            )
        val sub = listOfNotNull(asker, error?.let { "Not sent: $it" }).joinToString(" · ")
        if (sub.isNotEmpty()) builder.setSubText(sub)
        // Lets [pending] find what is still waiting; "Sent" replaces this
        // notification without it.
        builder.addExtras(Bundle().apply { putBundle(EXTRA_QUESTION, question.toBundle()) })

        if (question.isPermission) {
            builder.addAction(button(context, question, "Allow", AgentAnswerReceiver.ALLOW))
            builder.addAction(button(context, question, "Deny", AgentAnswerReceiver.DENY))
            // Android shows three actions, so a deny with a note is written on
            // the question's own screen, or below the chat this opens.
            builder.addAction(askAction(context, question))
        } else {
            // Android shows three actions; the reply keeps one, and offers
            // every choice as a chip besides.
            question.options.take(2).forEach { option ->
                builder.addAction(
                    button(context, question, option, AgentAnswerReceiver.OPTION, option)
                )
            }
            builder.addAction(replyAction(context, question))
        }
        post(context, question.questionId, builder)
    }

    /** The answer landed: say so briefly, then get out of the way. */
    fun sent(context: Context, question: AgentQuestion, summary: String) {
        val builder = base(context, question)
            .setContentTitle(question.heading)
            .setContentText(summary)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOnlyAlertOnce(true)
            .setTimeoutAfter(SENT_TIMEOUT_MS)
        post(context, question.questionId, builder)
    }

    fun cancel(context: Context, questionId: String) {
        NotificationManagerCompat.from(context).cancel(questionId, NOTIFICATION_ID)
    }

    /** Questions still up in the shade waiting on an answer, oldest first. */
    fun pending(context: Context): List<AgentQuestion> =
        context.getSystemService(NotificationManager::class.java).activeNotifications
            .filter { it.id == NOTIFICATION_ID && it.tag != null }
            .sortedBy { it.postTime }
            .mapNotNull { AgentQuestion.fromBundle(it.notification.extras.getBundle(EXTRA_QUESTION)) }

    private fun base(context: Context, question: AgentQuestion) =
        NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_ai)
            .setAutoCancel(true)
            .setGroup("agent-job-${question.jobId}")

    @SuppressLint("MissingPermission")
    private fun post(context: Context, tag: String, builder: NotificationCompat.Builder) {
        // Without the Android 13 notification permission there is nothing to
        // show; the question still waits in the app.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        NotificationManagerCompat.from(context).notify(tag, NOTIFICATION_ID, builder.build())
    }

    private fun requestCode(question: AgentQuestion, action: String, extra: String = "") =
        "${question.questionId}:$action:$extra".hashCode()

    private fun openIntent(context: Context, question: AgentQuestion): PendingIntent {
        val intent = Intent(context, AgentQuestionActivity::class.java)
            .putExtras(question.toBundle())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        return PendingIntent.getActivity(
            context, requestCode(question, "open"), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /**
     * "Ask": the question stays in the shade, to be answered from there or
     * from the chat. Behind the lock like the answers, since the chat shows
     * what the run is doing.
     */
    private fun askAction(context: Context, question: AgentQuestion): NotificationCompat.Action {
        val pending = PendingIntent.getActivity(
            context, requestCode(question, "ask"), NotificationTarget.ask(context, question),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Action.Builder(0, "Ask", pending)
            .setAuthenticationRequired(true)
            .build()
    }

    private fun answerIntent(
        context: Context,
        question: AgentQuestion,
        action: String,
        option: String = "",
    ): PendingIntent {
        val intent = Intent(context, AgentAnswerReceiver::class.java)
            .setAction(action)
            .putExtras(question.toBundle())
            .putExtra(AgentAnswerReceiver.EXTRA_OPTION, option)
        return PendingIntent.getBroadcast(
            context, requestCode(question, action, option), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun replyAction(context: Context, question: AgentQuestion): NotificationCompat.Action {
        val choices = question.options
        val input = RemoteInput.Builder(AgentAnswerReceiver.KEY_REPLY)
            .setLabel("Your answer")
            .apply { if (choices.isNotEmpty()) setChoices(choices.toTypedArray()) }
            .build()
        val intent = Intent(context, AgentAnswerReceiver::class.java)
            .setAction(AgentAnswerReceiver.REPLY)
            .putExtras(question.toBundle())
        // Mutable: the system writes the typed reply into this intent.
        val pending = PendingIntent.getBroadcast(
            context, requestCode(question, AgentAnswerReceiver.REPLY), intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
        return NotificationCompat.Action.Builder(0, "Reply", pending)
            .addRemoteInput(input)
            .setAllowGeneratedReplies(false)
            .setAuthenticationRequired(true)
            .build()
    }

    /**
     * An answer button. It needs the phone unlocked first (Android 12+), so
     * anyone picking up a locked phone can't allow a tool from the lock screen.
     */
    private fun button(
        context: Context,
        question: AgentQuestion,
        label: String,
        action: String,
        option: String = "",
    ) = NotificationCompat.Action.Builder(0, label, answerIntent(context, question, action, option))
        .setAuthenticationRequired(true)
        .build()
}
