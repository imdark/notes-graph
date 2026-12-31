# read-aloud: sources

## Code

- `packages/frontend/core/src/modules/read-aloud/services/read-aloud.ts`: `ReadAloudService`: enabled or not, the offer, the download, reading, retry, pause, skip, the speeds (`READ_ALOUD_SPEEDS`), close.
- `packages/frontend/core/src/modules/read-aloud/providers/read-aloud.ts`: the voice contract: status, download, play and the playback controls.
- `packages/frontend/core/src/modules/read-aloud/utils/collect-sentences.ts`: `collectSentences`: which blocks and which parts of a line are read, linked notes by title.
- `packages/frontend/core/src/modules/read-aloud/utils/speakable-text.ts`: `speakableText`: addresses, emoji, arrows and marks taken out.
- `packages/frontend/core/src/modules/read-aloud/utils/spell-out-dates.ts`: `spellOutDates`: ISO dates, month and weekday abbreviations, times on the hour.
- `packages/frontend/core/src/modules/read-aloud/utils/split-sentences.ts`: `splitSentences`: where a sentence ends, the abbreviations, the 220 character limit.
- `packages/frontend/core/src/modules/read-aloud/utils/flow-licence.ts`: reflows the licence text for a narrow screen.
- `packages/frontend/core/src/mobile/components/read-aloud/index.tsx`: `useReadAloud` and `ReadAloudCard`: the start from the menu, the offer, download, problem and player cards and their texts.
- `packages/frontend/core/src/mobile/components/read-aloud/use-sentence-highlight.ts`: `useSentenceHighlight`: the mark on the sentence and the scroll that follows.
- `packages/frontend/core/src/mobile/components/read-aloud/voice-licence.tsx`: `VoiceLicenceDialog`: the "Read-aloud voice" dialog.
- `packages/frontend/core/src/mobile/components/read-aloud/player.css.ts`: styles of the card and of the mark.
- `packages/frontend/core/src/mobile/pages/workspace/detail/page-header-more-button.tsx`: the "Read aloud" item of the mobile note menu.
- `packages/frontend/core/src/mobile/pages/workspace/detail/mobile-detail-page.tsx`: mounts the card on a note in page mode.
- `packages/frontend/core/src/mobile/dialogs/setting/about/index.tsx`: the "Read-aloud voice" row of the About page.
- `packages/frontend/core/src/modules/editor-setting/schema.ts`: the setting `readAloudSpeed` (0.5 to 2, default 1).
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_read_aloud`.
- `packages/frontend/apps/android/src/read-aloud-glue.ts`: `nativeReadAloud`: the plugin as the web layer's voice, events matched by session.
- `packages/frontend/apps/android/src/app.tsx`: registers `nativeReadAloud` as the app's voice, which is what makes reading aloud available on Android.
- `packages/frontend/apps/android/src/plugins/read-aloud/definitions.ts`: the `ReadAloud` plugin's calls and events.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/ReadAloudPlugin.kt`: the plugin: status, download, play and its rejections, the controls, the `state` and `progress` events.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/ReadAloudPlayer.kt`: the player: making speech ahead, the head start, the gap, pause, skip, speed, the idle release.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/ReadAloudService.kt`: the foreground service: notification, media session, audio focus, unplugged headphones, wake lock, the title under app lock.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/SupertonicVoice.kt`: the voice's files with sizes and hashes, how speech is made, the audio output.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/ModelDownload.kt`: file-by-file download with resume, size and SHA-256 checks.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/SpeechToTextPlugin.kt`: pauses reading when Android's own recognizer starts (`ReadAloud.pauseForMicrophone`).
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/LocalSpeechToTextPlugin.kt`: pauses reading when on-device dictation starts.
- `packages/frontend/apps/android/App/app/src/main/res/values/strings.xml`: the notification's texts (`read_aloud`, `read_aloud_by`, the button labels).
- `packages/frontend/apps/android/App/app/src/main/AndroidManifest.xml`: the service and the foreground media-playback and wake-lock permissions.

## Tests

- `packages/frontend/core/src/modules/read-aloud/__tests__/read-aloud.spec.ts`: the flag and the voice, the offer before the download, a hidden download, a failed download, following along, pause and skip, the speeds, retry after a failure, a second note.
- `packages/frontend/core/src/modules/read-aloud/__tests__/collect-sentences.spec.ts`: the title then the blocks in order, code and addresses skipped, a linked note by its title, task state and tags left out, folded content, canvas-only notes, an empty note.
- `packages/frontend/core/src/modules/read-aloud/__tests__/text.spec.ts`: sentence ends, abbreviations, line breaks, long sentences, dates spelled out, speakable text.
- `packages/frontend/core/src/modules/read-aloud/__tests__/flow-licence.spec.ts`: the licence text's line breaks.
- `packages/frontend/apps/android/src/read-aloud-glue.spec.ts`: events of another session ignored, a refused play passed on, download progress passed on.
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/plugin/ReadAloudPlayerTest.kt`: the player: order, start index, pause, skip, the ends, a new speed, how far ahead speech is made, the head start of a slow voice, a failing voice, stop while paused.

## Related specs

- `notes/voice-dictation`: dictation, whose start pauses reading.
- `apps/android-app`: the Android shell the plugin and service live in, and its app lock.
- `platform/feature-flags`: how the flag is defined and switched.
- `notes/journal`: journal pages, titled by their date.
- `inherited/block-editor`: the blocks and inline marks a note is made of.
- `agents/on-device-ai`: the on-device AI's own read-aloud command, which uses the browser's speech and is a separate path.

## Requirements with no test

- Read aloud is offered on Android behind a flag: the menu item and page mode; the flag and the voice are tested.
- A note with nothing to read says so: the two notices.
- The voice is offered before it is downloaded: the card's text, the size on the button and the licence link.
- The download shows its progress and reading follows it: the card's texts, a download already running, a note emptied meanwhile.
- A failed voice download can be tried again: the card's text and buttons. The retry is tested.
- The player shows the sentence and has pause, skip and stop: the card's texts, the disabled next button and the hidden card.
- The speed goes round five steps and is kept: a stored speed that is none of the five.
- One note is read at a time: leaving the page and the switch to the canvas.
- The sentence being read is marked on the page.
- The page follows the sentence being read.
- The voice's licence can be read in the app.
- The ReadAloud plugin plays a list of sentences: the `empty` and `unavailable` rejections.
- A new play takes the place of the reading before it: the plugin's side. The app ignoring another session's events is tested.
- The voice is downloaded in checked files.
- Reading goes on with the screen off.
- The media notification has the controls and the title.
- Reading yields to other sound.
- Pause, skip and speed act on the plugin's player: the release of an idle voice.

## Open questions

- The voice speaks English and reading is offered on every note, whatever language it is written in. Should a note in another language be read, or the offer say more than "speaks English"?
- Nothing in the app deletes the downloaded voice (145 MB); only clearing the app's data does. Should there be a way to remove it?
- The setting `readAloudSpeed` accepts any number from 0.5 to 2, but the button offers 0.75, 1, 1.25, 1.5 and 2. Should the setting accept only the five?
- A note emptied while its voice downloads closes the card with no message when the download ends. Should it show "There is nothing to read aloud in this note."?
- The card's texts and the two notices are English in the code, not translated strings. Should they be translated?
- A date such as 2026-02-31 is said as "February 31, 2026", since only the month and a day of 1 to 31 are checked. Should a day the month does not have be left as written?
- The first `state` event of a reading can reach the app before `play` has returned its session number, and is then dropped. Does anything depend on it?
