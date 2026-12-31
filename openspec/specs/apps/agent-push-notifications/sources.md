# agent-push-notifications: sources

## Code

- `packages/backend/server/src/plugins/registry/push.ts`: builds each push's data, decides a finished run's outcome and whether it pushes, runs pushes through the policy, sends digests, sends to Firebase and drops dead tokens.
- `packages/backend/server/src/plugins/registry/push-policy.ts`: quiet hours, the daily limit, the repeat rule, when a digest is due, the digest's text.
- `packages/backend/server/src/plugins/registry/controller.ts`: `POST /push-tokens`, `POST /push-tokens/remove`, `GET` and `PUT /push-policy`; passes `wf ai` session changes to the push service.
- `packages/backend/server/src/plugins/registry/jobs.ts`: asks for a push when a question waits, when it is answered, on allow all, and when a run ends.
- `packages/backend/server/src/plugins/registry/job-watch.ts`: asks for the stuck-run push.
- `packages/backend/server/src/plugins/registry/config.ts`: the `registry.fcmServiceAccount` setting.
- `packages/backend/server/src/models/user-push-token.ts`: tokens per user; a token moves to whoever registers it last.
- `packages/backend/server/src/models/user-push-log.ts`: the log of sent, held, dropped and digested pushes.
- `packages/backend/server/src/models/user-settings.ts`: the push policy's shape and limits.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/notifications/phone.tsx`: the phone notification settings.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/notifications/index.tsx`: shows that section only with the flag `enable_push_policy` on.
- `packages/frontend/apps/android/src/agent-push-glue.ts`: registers the phone with every signed-in server.
- `packages/frontend/apps/android/src/app.tsx`: unregisters on sign-out.
- `packages/frontend/apps/android/src/notification-target.ts`: the page a pressed notification opens (`/agents?job=...&ask=...`).
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/AgentPushPlugin.kt`: the `AgentPush` plugin: `register`, `unregister`, the notification permission.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/AgentPushService.kt`: receives pushes, checks the server, re-registers a rotated token.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/AgentQuestion.kt`: a question as pushed.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/AgentNotifications.kt`: the question notification, its buttons and its lock-screen form.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/AgentAnswerReceiver.kt`: answers from a button, and what the notification says after.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/AgentQuestionActivity.kt`: the full question screen.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/ToolPreview.kt`: turns a tool input into a diff or labelled fields.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/ToolPreviewView.kt`: draws that preview.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/AgentApi.kt`: the phone's signed-in calls and the token refresh.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/RunNotifications.kt`: the finished-run notification.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/MonitorNotifications.kt`: the alert notification.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/NotificationTarget.kt`: where a pressed notification opens the app.
- `docs/reference/agent-push.md`: how the feature is described and turned on; out of date on the permission buttons.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/push.spec.ts`: a run's outcome, the finished push's data, which finished runs push.
- `packages/backend/server/src/plugins/registry/__tests__/push-policy.spec.ts`: quiet hours, the limit, repeats, the digest's timing and text.
- `packages/backend/server/src/plugins/registry/__tests__/push-routing.spec.ts`: the policy applied to finished runs, monitor alerts, stuck runs and `wf ai` sessions; digests.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: when a question pushes, the closed push, a failing push, the question push's size and reason.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/notifications/phone.spec.tsx`: the settings section.
- `packages/frontend/apps/android/App/app/src/androidTest/java/app/notesgraph/pro/push/AgentNotificationsTest.kt`: the notification's buttons and where Ask goes (runs on a device).
- `packages/frontend/apps/android/src/notification-target.spec.tsx`: the page opened for a run and for a question to ask about.

## Related specs

- `agents/run-questions-and-approvals`: asking, answering, "Allow all", and the chat about a question that Ask opens.
- `agents/agent-run-lifecycle`: when a run ends and when the watch flags a stuck run.
- `agents/plans`: when a plan run pushes its starter.
- `automations/block-monitors`: when a monitor alerts.
- `automations/machine-health-monitoring`: machine alerts and their severities.
- `runners/remote-terminal`: the `wf ai` sessions whose state is pushed.
- `apps/android-app`: the shell, the app lock, and opening a target from a notification.
- `inherited/accounts-workspaces-sharing`: the native token refresh the phone uses.
- `workflow: runner/agent-run-interaction`: how a run on a device asks the question that is pushed.
- `workflow: sessions/ai-session-launch`: the `wf ai` session that reports the state pushed here.

## Requirements with no test

- A phone registers its push token for the signed-in user.
- A phone unregisters only its own user's token.
- Push is off until the server has Firebase credentials.
- A push is a data message to every phone of the user.
- A question push is cut to fit Firebase: the order after `detail` (options, text, title, reason).
- An answered question is taken off the other phones: the permissions closed by "allow all".
- The push log is kept for seven days.
- A session push is a new story each time the state changes.
- Finished runs and alerts go through the push policy: that a closed push skips the policy and the log.
- Settings offer the push policy: the `enable_push_policy` flag. The rest is tested.
- Nothing is shown without the notification permission.
- Alerts ride on the monitor-alert push: the plan run's push is tested in the plans tests, not here.
- The push policy is read and saved per user.
- The Android app registers with every server it is signed in to.
- The phone ignores pushes from servers it has signed out of.
- A waiting question is a notification with answer buttons: the titles and the lock-screen form. The buttons are tested.
- A button answers the question without opening the app.
- Ask opens a chat about the question: the link on the question's screen. The button and the page are tested.
- Pressing the notification opens the whole question.
- The question screen says when there is nothing left to answer.
- A closed push removes the question's notification.
- A finished run gets a quieter notification.
- An alert gets one notification per source.
- The phone's own calls are signed in without the app open.

## Open questions

- `docs/reference/agent-push.md` says a permission notification has "Allow · Deny · Deny with note". The code and its test have Allow, Deny and Ask; a typed deny note is only on the question's screen. The receiver still accepts a typed reply on a permission, for notifications posted by an older build.
- The doc says a locked phone shows only that an agent is waiting. The lock-screen form keeps the notification's title, which is the run's title and can be the text of the block the run started from.
- When a run ends or is cancelled with a question still open, no closed push is sent. The notification stays until it is pressed, and the phone then learns the run is no longer waiting.
- A `wf ai` session that needs input skips the policy as a question does, but is logged as `sent`, so it uses up the daily limit for later pushes. A question does not. Whether the two should differ is not said anywhere.
- `POST /push-tokens` answers `enabled: true` whenever `registry.fcmServiceAccount` is not empty, also when the key cannot be used and nothing will be sent.
- A push is logged as `sent` before it is handed to Firebase, also on a server with no push credentials and for a user with no phone. Such entries still count toward the daily limit and the repeat rule.
- The phone remembers the servers it was asked to register with, also those where registering failed, and forgets one on sign-out only when the address matches exactly.
- The alert notification sets no lock-screen form of its own, so what a locked phone shows of it is left to Android.
