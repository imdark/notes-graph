# voice-dictation: sources

## Code

- `packages/frontend/core/src/modules/voice-tasks/services/voice-tasks.ts`: `VoiceTasksService`: which recognizer, the language, the sheet's open request, `listen` and its `unavailable` end.
- `packages/frontend/core/src/modules/voice-tasks/providers/speech-to-text.ts`: the recognizer contract: handlers, errors, options (`lang`, `record`, `hotwords`), the on-device model.
- `packages/frontend/core/src/modules/voice-tasks/providers/web-speech-to-text.ts`: `webSpeechToText`: the browser recognizer, its restart after silence and its error mapping.
- `packages/frontend/core/src/modules/voice-tasks/utils/record-microphone.ts`: `recordMicrophone`: the browser's recording of the microphone beside recognition.
- `packages/frontend/core/src/modules/voice-tasks/utils/compress-recording.ts`: `compressRecording`: WAV to Opus at 32 kbit/s.
- `packages/frontend/core/src/modules/voice-tasks/utils/capture-recording.ts`: `recordingName` and `addCaptureRecording`: the attachment's name, type and place.
- `packages/frontend/core/src/modules/voice-tasks/utils/write-capture.ts`: `writeCapture`: the note as one bullet per line.
- `packages/frontend/core/src/modules/voice-tasks/utils/split-tasks.ts`: `appendDictation` and `splitDictatedTasks`: "next task", the lead-in words, the tidy-up of a task.
- `packages/frontend/core/src/modules/voice-tasks/utils/insert-tasks.ts`: `insertTasks`: to-dos after the anchor line.
- `packages/frontend/core/src/modules/voice-tasks/utils/dictation-hotwords.ts`: `dictationHotwords`: the command phrases, the names taken, the limit of 400.
- `packages/frontend/core/src/modules/voice-tasks/utils/clean-dictation.ts`: `removeFillers`, `buildVocabulary`, `applyVocabulary`: fillers, distinctive names, respelling.
- `packages/frontend/core/src/modules/voice-tasks/utils/spoken-edits.ts`: the spoken removal commands, the words that make them ordinary speech, the floor voice cannot remove past, `restoreRemoved`.
- `packages/frontend/core/src/components/capture/index.tsx`: `CaptureView`: capture mode: the note on the first word, the 400 ms save, recordings, leaving a capture, the messages.
- `packages/frontend/core/src/components/capture/use-spoken-text.ts`: `useSpokenText`: the text of a surface from heard and typed words, the live line, the removed notice.
- `packages/frontend/core/src/components/capture/use-dictation-vocabulary.ts`: `useDictationVocabulary`: names from tags and note titles.
- `packages/frontend/core/src/components/capture/on-device-model.tsx`: `OnDeviceModelOffer`: the model offer, progress and retry.
- `packages/frontend/core/src/components/capture/removed-notice.tsx`: `DictationRemovedNotice`: the "Removed" notice and Restore.
- `packages/frontend/core/src/components/capture/hand-off.tsx`: `CaptureHandOff`: the list of agents and automations, the last picks (`capture:hand-off-agents`), the runs a hand-off starts and its notices.
- `packages/frontend/core/src/modules/journal/services/journal.ts`: `addToTodayJournal`: the link a new capture gets under today's Inbox.
- `packages/frontend/core/src/mobile/components/voice-tasks/index.tsx`: the Dictate tasks sheet.
- `packages/frontend/core/src/blocksuite/view-extensions/mobile/voice-tasks-toolbar.ts`: the "Dictate tasks" keyboard-toolbar item and the anchor line it passes.
- `packages/frontend/core/src/mobile/pages/workspace/detail/page-header-more-button.tsx`: the "Dictate tasks" item of the mobile note menu.
- `packages/frontend/core/src/mobile/pages/workspace/detail/mobile-detail-page.tsx`: mounts the sheet on a note that can be edited.
- `packages/frontend/core/src/mobile/pages/workspace/capture.tsx`: the mobile `/capture` page, listening as it opens.
- `packages/frontend/core/src/desktop/pages/workspace/capture/index.tsx`: the desktop `/capture` page and the Escape key of the capture window.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_streaming_dictation` and `enable_capture_hand_off`.
- `packages/frontend/i18n/src/resources/en.json`: the `com.notesgraph.mobile.voice-tasks.*` strings.
- `packages/frontend/apps/android/src/speech-to-text-glue.ts`: `createNativeSpeechToText`: the Android recognizer for the web layer, the choice between the on-device model and Android's own, reading and deleting a recording.
- `packages/frontend/apps/android/src/app.tsx`: registers the Android recognizer with the flag for the streaming model.
- `packages/frontend/apps/android/src/plugins/speech-to-text/definitions.ts`: the `SpeechToText` plugin's calls and events.
- `packages/frontend/apps/android/src/plugins/local-speech-to-text/definitions.ts`: the `LocalSpeechToText` plugin's calls and events.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/SpeechToTextPlugin.kt`: Android's own recognizer: one utterance at a time, restarts, failures, stop.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/LocalSpeechToTextPlugin.kt`: on-device listening: status, download, remove, sessions, the WAV recording, the timing constants.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/SpeechModel.kt`: the two models and the size and hash of each file.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/StreamingDictation.kt`: the streaming model's partials, segments, last-word tail and hotword list.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/SpokenText.kt`: drops what a model wrote that is not words.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/SpeechPadding.kt`: the audio kept just before and after a stretch of speech.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/ModelDownload.kt`: file-by-file download with resume, size and SHA-256 checks.

## Tests

- `packages/frontend/core/src/modules/voice-tasks/__tests__/spoken-edits.spec.ts`: the removal commands, ordinary speech that stays text, typed text and earlier text kept, restore, other languages.
- `packages/frontend/core/src/modules/voice-tasks/__tests__/clean-dictation.spec.ts`: fillers, the vocabulary from titles, respelling, acronyms.
- `packages/frontend/core/src/modules/voice-tasks/__tests__/dictation-hotwords.spec.ts`: the command phrases, names, what is left out, the limit of 400.
- `packages/frontend/core/src/modules/voice-tasks/__tests__/split-tasks.spec.ts`: "next task" and its variants, pauses, tidy tasks.
- `packages/frontend/core/src/modules/voice-tasks/__tests__/insert-tasks.spec.ts`: to-dos after the anchor, the empty line replaced, no anchor, no tasks.
- `packages/frontend/core/src/modules/voice-tasks/__tests__/write-capture.spec.ts`: one bullet per line, edits in place, attachments kept, the recording's name and place.
- `packages/frontend/core/src/mobile/components/voice-tasks/index.spec.tsx`: the sheet: the hint, "scratch that" on tasks, Restore, Add after a command, the refused microphone.
- `packages/frontend/core/src/components/capture/index.spec.tsx`: capture mode: the hint, "scratch that", Restore, the live line, typing, what is saved on stop and on leaving.
- `packages/frontend/core/src/components/capture/hand-off.spec.tsx`: the hand-off list: an agent's run on the note, an agent and an automation together, the list with the automation flag off, automations alone, the picks kept.
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/plugin/SpokenTextTest.kt`: the sounds dropped from a model's text.
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/plugin/StreamingDictationTest.kt`: streaming partials and segments, a long silence, stopping mid-sentence, the hotword list.
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/plugin/SpeechPaddingTest.kt`: the lead-in and padding around a stretch of speech.

## Related specs

- `agents/ai-chat`: dictating into the chat box, which uses this recognizer and the spoken removal rules.
- `agents/on-device-ai`: the browser-speech dictation command of the on-device AI, a separate path.
- `automations/automations`: the automations in capture mode's hand-off list, which of them are listed and the input each run gets.
- `agents/agent-definitions`: the agents the hand-off list offers and what each works on.
- `agents/agent-run-lifecycle`: the runs a hand-off starts.
- `notes/journal`: the link a captured note gets under the Inbox of today's journal page.
- `notes/read-aloud`: reading aloud, which is paused when dictation starts.
- `notes/task-lines`: the to-do lines that dictated tasks become.
- `apps/android-app`: the Android shell, its launcher entry for capture and its plugins.
- `apps/desktop-app`: the desktop capture window.
- `platform/feature-flags`: how the flags are defined and switched.
- `inherited/doc-organization`: the Inbox a capture lands in, special tags and the trash.

## Requirements with no test

- One recognizer per platform.
- The browser recognizer listens until stopped.
- A session reports live words, finished words and its end: only the refused-microphone message is tested.
- The Dictate tasks sheet opens from the mobile note: the toolbar item, the menu item and listening on open.
- Add writes the tasks as to-dos after the caret's line: the "Added" notice.
- Capture mode is a page with a microphone and a text box: the route, listening on open and the focus.
- Capture mode says why listening ended: the `unavailable` and `failed` messages. The refused microphone is tested.
- A capture becomes a note on its first word: the `capturedAt` property, the journal link and the 400 ms wait.
- Each listening session's audio is kept in the note: the Opus encoding and the note made by a recording alone.
- A capture that ends empty leaves no note: the move to the trash.
- Open note and New capture.
- Hand to agent lists the agents a capture can go to: the button and its flag, the picks checked from last time, "Set up agents". The list with the automation flag off is tested.
- Handing a capture off starts a run for each agent picked: a run per block, the status line and the failure notice. The run on the note is tested.
- The hand-off list says when no agent is set up: the message and "Set up agents". Automations alone are tested.
- Capture mode offers the on-device speech model.
- The model download shows its progress.
- On Android the on-device model listens once it is downloaded.
- Android's recognizer is restarted between utterances.
- The on-device models are downloaded and checked file by file.
- Removing the on-device models.
- On-device listening sends words as they are heard: the Whisper path (silence cut, 20 s cut, live words).
- On-device start errors, recording and release.
- An on-device session can record its audio.

## Open questions

- The plugin's `remove` call is the only way to delete a downloaded speech model, and nothing in the app calls it. Should Settings offer it?
- Android's own recognizer does not record, so on a phone without the on-device model, or in a language other than English, a capture has no voice recording. Intended?
- In the browser the recording opens the microphone a second time, beside the recognizer. When it is refused or missing the capture has no recording and nothing says so. Should the page say it?
- Capture mode's texts ("Listening. Tap to stop.", "Saving to your Inbox as you go.", the model offer, the hand-off list) are English in the code, not translated strings; the Dictate tasks sheet is translated. Should capture mode be translated too?
- The status line says a capture is saved "to your Inbox". A code comment means the sidebar's Inbox of notes with no parent, yet the note is linked under the Inbox of today's journal page, which gives it a parent. Which Inbox is meant?
- The mobile capture page starts listening on any mobile build, not only from the Android launcher entry. Intended?
- An agent that works only on blocks gets one run for each block of the capture note, and the voice recordings are blocks of that note too, so a run also starts on each recording. Should recordings be left out?
- The Dictate tasks sheet reports a missing recognizer as "Speech recognition isn't available on this device." and capture mode as "Speech recognition isn't available here. Type instead.". Should the two agree?
