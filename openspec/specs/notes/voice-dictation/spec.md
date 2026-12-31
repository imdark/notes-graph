# voice-dictation Specification

## Purpose
Turns speech into text in the app. It covers the choice of speech recognizer (the browser's, Android's, or a model that runs on the phone), the rules applied to what was heard (filler words, the workspace's own spellings, "scratch that"), the "Dictate tasks" sheet that adds spoken to-dos to a note, and capture mode, which saves spoken or typed ideas with a recording of the voice. Dictating into the AI chat box uses the same recognizer and rules and is specified in `agents/ai-chat`.

## Requirements

### Requirement: One recognizer per platform

Dictation SHALL use the recognizer the platform registers (the Android app registers one), else the browser's speech recognition (`SpeechRecognition` or `webkitSpeechRecognition`), and listen in the browser's language (`navigator.language`). With neither, the "Dictate tasks" actions MUST NOT be shown, and a session started anyway, as from capture mode's microphone, SHALL end at once with the error `unavailable`, as does one started when the recognizer reports it is not available.

#### Scenario: a browser with no speech recognition

- **WHEN** the app runs in a browser that has neither `SpeechRecognition` nor `webkitSpeechRecognition`
- **THEN** the mobile note menu has no "Dictate tasks" item, and tapping capture mode's microphone shows "Speech recognition isn't available here. Type instead."

### Requirement: A session reports live words, finished words and its end

A listening session SHALL report the words of the sentence being said as they change, each finished stretch of speech once, and its end. The end carries no error after a stop, or one of `permission-denied` (the microphone was refused), `unavailable` (no recognizer or model) and `failed` (anything else). Words that arrive after a newer session has started MUST NOT be written by the older one.

#### Scenario: the microphone is refused

- **WHEN** a session ends with `permission-denied` in the Dictate tasks sheet
- **THEN** the sheet reads "Allow microphone access to dictate tasks." and shows no hint about commands

### Requirement: The browser recognizer listens until stopped

In the browser a session SHALL ask for continuous recognition with interim results and, when the browser ends recognition by itself after a silence, start it again until the session is stopped. The browser errors `no-speech` and `aborted` are ignored, `not-allowed` and `service-not-allowed` end the session with `permission-denied`, and any other error ends it with `failed`.

#### Scenario: a long pause

- **WHEN** the speaker is silent long enough for the browser to end recognition and then speaks again
- **THEN** the session is still listening and the new words are reported

### Requirement: Commands and workspace names are given to the recognizer as hotwords

Each session SHALL hand the recognizer a list of phrases to listen for: "next task", "cancel that", "scratch that" and "undo that last line", each also with a capital first letter, then the workspace's distinctive names that are written only in the letters a to z, apostrophes and hyphens and have at least 4 letters. The list MUST NOT be longer than 400 phrases.

#### Scenario: names from note titles

- **WHEN** the notes are titled "NotesGraph ideas" and "LifeOS review"
- **THEN** the list holds "NotesGraph" and "LifeOS" as well as "undo that last line" and "Undo that last line"

#### Scenario: short acronyms and other scripts

- **WHEN** the only names are "PR", "TTS" and a name in Cyrillic letters
- **THEN** the list holds the command phrases only

### Requirement: Heard words are respelled as the workspace writes them

Capture mode and the Dictate tasks sheet SHALL respell heard words as the workspace's distinctive names: words with a capital inside or all in capitals, of 2 letters or more and without digits, taken from tag names and then the titles of notes outside the trash, at most 2,000. A name is matched when up to 3 heard words run together into it, or miss a long name by one or two letters; a short acronym only when spelled out letter by letter. Ordinary words MUST be left as heard.

#### Scenario: a name heard as separate words

- **WHEN** the names are "NotesGraph", "FleetView", "TTS" and "IT", and the recognizer hears "open the notes graph app"
- **THEN** the text reads "open the NotesGraph app"

#### Scenario: an acronym spelled out

- **WHEN** the names are the same and the recognizer hears "make it read aloud with t t s"
- **THEN** the text reads "make it read aloud with TTS", and "it works" stays "it works"

### Requirement: A near miss is respelled only for a long name

Heard words that do not spell a name exactly SHALL be respelled as it only when they have 6 letters or more, start with the name's first letter, and differ from it by at most 2 letters for a name of 10 letters or more, or by 1 letter for a name of 8 or 9 letters, or of 6 or 7 letters when heard as several words. Two neighbouring letters swapped count as one. A name of 4 capitals or fewer MUST be matched only when each letter is heard as a word of its own.

#### Scenario: near misses of long names

- **WHEN** the names are "NotesGraph" and "FleetView", and the recognizer hears "in notes graf today" and "the flete view"
- **THEN** the texts read "in NotesGraph today" and "the FleetView"

#### Scenario: words broken by punctuation

- **WHEN** the recognizer hears "notes. Graph"
- **THEN** the text stays "notes. Graph"

### Requirement: Hesitation sounds are dropped

Capture mode and the Dictate tasks sheet SHALL drop hesitation sounds such as "um", "uh", "erm" and "hmm" from heard words, with the comma that goes with them, drop "you know" and "I mean" only when set off by commas, and collapse a word said twice in a row except words that repeat on purpose such as "that", "had", "no", "very" and "really". The first letter is made a capital again only when the recognizer wrote one.

#### Scenario: fillers in a sentence

- **WHEN** the recognizer hears "Um, so I think, uh, we ship it."
- **THEN** the text reads "So I think, we ship it."

### Requirement: Saying "scratch that" removes the phrase just said

While the recognizer language is English, the phrases "scratch that", "cancel that", "delete that" and "undo that", each optionally followed by "last line", SHALL remove the last dictated phrase instead of being written. A phrase runs back to the latest pause, sentence end, line start, start of the session or typed edit. Text from before the session and typed text MUST NOT be removed by voice. In any other language the phrases are written as said.

#### Scenario: two phrases, then the command

- **WHEN** the speaker says "buy milk", then "call mom", then "scratch that" in capture mode
- **THEN** the text reads "buy milk" and a notice reads "Removed “call mom”"

#### Scenario: carrying on after the command

- **WHEN** the recognizer hears "buy milk scratch that buy eggs" as one stretch
- **THEN** the text reads "buy eggs"

#### Scenario: after typing

- **WHEN** the speaker says "buy milk", edits the text to "buy milk now" by hand, then says "scratch that"
- **THEN** the text still reads "buy milk now" and no notice is shown

#### Scenario: a French recognizer

- **WHEN** the language is `fr-FR` and the recognizer hears "buy milk scratch that"
- **THEN** the text reads "buy milk scratch that"

### Requirement: Ordinary speech about scratching is not a command

"Scratch that" MUST NOT act as a command right after a word that makes it part of a sentence, such as "to", "not", "don't", "I", "you" or "let's", or right before "itch", "off", "out", "from", "away", "up", "down", "on", "onto", "in", "into" or "of". "Cancel that", "delete that" and "undo that" SHALL act only as a sentence of their own.

#### Scenario: an itch

- **WHEN** the recognizer hears "scratch that itch", "I need to scratch that" or "cancel that meeting with Dan"
- **THEN** the words are written as said and nothing is removed

### Requirement: Commands said together remove one phrase

Removal commands said in one stretch of speech with only punctuation or hesitation sounds between them SHALL remove one phrase between them. A command said again after a pause SHALL remove one more phrase. A command with nothing left that voice may remove MUST do nothing and MUST NOT be written.

#### Scenario: two commands in one breath

- **WHEN** the speaker says "call mom", then "buy milk", then "scratch that, um, scratch that" as one stretch
- **THEN** the text reads "call mom"

#### Scenario: more commands than phrases

- **WHEN** the text box holds the typed word "Typed" and the speaker says "buy milk", then "scratch that" three times with pauses between
- **THEN** the text reads "Typed" and the notice still reads "Removed “buy milk”"

### Requirement: A command still being said waits until the words are final

A command that ends the words still being said SHALL be shown as said in the live words and MUST NOT change the text yet. It takes effect once the recognizer finishes the words, or at once when the person presses Add or leaves the surface.

#### Scenario: the command in the live words

- **WHEN** capture mode's live words read "uh buy milk scratch that"
- **THEN** the live line shows "buy milk scratch that" and the text box is still empty

#### Scenario: leaving with the command still being said

- **WHEN** capture mode has saved "buy milk", the live words read "scratch that" and the person leaves
- **THEN** the saved note text is empty

### Requirement: Removed words can be put back

After a spoken removal the surface SHALL show the removed words, as "Removed “<words>”", with a "Restore" button, until the next removal replaces them. Restore SHALL put the words back where they were, or at the end when the text in front of that place has changed since, and hide the notice.

#### Scenario: restore after carrying on

- **WHEN** the speaker says "buy milk", "scratch that", "buy eggs" in capture mode and presses Restore
- **THEN** the text reads "buy milk buy eggs" and the notice is gone

#### Scenario: a second removal

- **WHEN** the speaker says "buy milk", "call mom", "scratch that", "scratch that"
- **THEN** the text is empty and one notice reads "Removed “buy milk”"

### Requirement: The Dictate tasks sheet opens from the mobile note

On the mobile note page, where dictation is supported and the note can be edited, a "Dictate tasks" action SHALL be offered in the keyboard toolbar and, for a note in page mode, in the note menu. It opens a sheet that starts listening at once and stops listening when closed. The sheet has a transcript the person can edit, the words being said under it, a microphone button that stops and starts listening, and an "Add <n> task(s)" button, disabled while there are no tasks.

#### Scenario: opening the sheet

- **WHEN** the person taps "Dictate tasks" with the caret on a line of the note
- **THEN** the sheet opens listening and its hint ends "Say “scratch that” to remove what you just said." for an English recognizer

### Requirement: "Next task" starts a new task and a pause does not

In the Dictate tasks sheet the words "next", "new" or "another" followed by "task", "item", "to-do", "todo" or "to do" SHALL end the current task and start a new line; they are not written, even when a pause falls between the two words. A pause alone MUST NOT start a new task: words after a pause join the current line. A full stop or comma that ends a stretch of speech is dropped.

#### Scenario: four tasks in one breath

- **WHEN** the speaker says "buy milk next task call the dentist new item water plants Another to-do pay rent"
- **THEN** the sheet offers "Add 4 tasks"

#### Scenario: the word next inside a task

- **WHEN** the speaker says "plan next week"
- **THEN** it stays one task

### Requirement: Each transcript line becomes one tidy task

The tasks SHALL be the lines of the transcript, the live words included, each without a leading "and then", "and", "then", "also", "okay" or "ok", without trailing punctuation or spaces, and with a capital first letter. Empty lines are no tasks. A spoken removal SHALL leave the removed task's line in place, empty; said when the last line is already empty, it removes that line and the task before it.

#### Scenario: the last task is scratched

- **WHEN** the speaker says "buy milk next task call mom", then "scratch that"
- **THEN** the transcript reads "buy milk" with an empty line after it and the button reads "Add 1 task"

#### Scenario: scratching on an empty line

- **WHEN** the speaker says "buy milk next task", then "scratch that"
- **THEN** the transcript is empty and the Add button is disabled

#### Scenario: lead-in words

- **WHEN** the transcript lines read "and then email Sam", "also book flights" and "Andrew review"
- **THEN** the tasks are "Email Sam", "Book flights" and "Andrew review"

### Requirement: Add writes the tasks as to-dos after the caret's line

Add SHALL stop listening, write each task as an unchecked to-do item directly after the line the caret was on when the sheet opened, in order and at that line's level, close the sheet and show "Added <n> tasks" ("task" for one). When that line is empty and has nothing under it, the to-dos take its place. With no such line they go at the end of the note's last content block. With no tasks the note is not changed and no notice is shown.

#### Scenario: after a heading line

- **WHEN** the note reads "Groceries" then "After", the caret is on "Groceries" and the tasks are "Milk" and "Eggs"
- **THEN** the note reads "Groceries", "Milk", "Eggs", "After", the two new lines being unchecked to-dos

#### Scenario: on an empty line

- **WHEN** the note reads "Before" then an empty line with the caret on it, and the task is "Milk"
- **THEN** the note reads "Before", "Milk"

#### Scenario: no caret line

- **WHEN** the note reads "Existing", the sheet was opened with no caret in the note, and the task is "Milk"
- **THEN** the note reads "Existing", then the unchecked to-do "Milk"

### Requirement: Capture mode is a page with a microphone and a text box

The workbench path `/capture` SHALL show capture mode: a microphone button, a text box with the placeholder "What's the idea?", and a status line. The mobile page starts listening as it opens when dictation is supported; otherwise, and on the desktop, the text box takes the focus. Heard words are added to the text box, which can also be typed in.

#### Scenario: listening with an English recognizer

- **WHEN** capture mode is listening and the language is English
- **THEN** the hint reads "Listening. Tap to stop. Say “scratch that” to remove what you just said."

#### Scenario: listening in French

- **WHEN** capture mode is listening and the language is `fr-FR`
- **THEN** the hint reads "Listening. Tap to stop."

#### Scenario: not listening

- **WHEN** capture mode is open, the microphone is off and the language is English
- **THEN** the hint reads "Tap to talk, or type below. Say “scratch that” to remove what you just said."

### Requirement: Capture mode says why listening ended

A session that ends with an error SHALL show, in place of the hint, "Allow microphone access to capture by voice." for `permission-denied`, "Speech recognition isn't available here. Type instead." for `unavailable`, or "Listening stopped. Tap the mic to try again." for `failed`. Starting to listen again SHALL clear the message.

#### Scenario: the microphone is refused in capture mode

- **WHEN** a capture session ends with `permission-denied`
- **THEN** the page reads "Allow microphone access to capture by voice." and shows no hint and nothing about "scratch that"

### Requirement: A capture becomes a note on its first word

The first save of a capture SHALL create an untitled note that carries the property `capturedAt`, the time as an ISO string, and ask for it to be linked under the Inbox of today's journal page. Until then no note exists and the status reads "A note is saved to your Inbox once you start."; after, "Saving to your Inbox as you go.". Text that is not blank SHALL be saved 400 ms after it last changed, the words still being said included, and once more when the capture is left.

#### Scenario: nothing said or typed

- **WHEN** capture mode is opened and closed with an empty text box and no recording
- **THEN** no note is created

#### Scenario: the first word

- **WHEN** the person types "milk" into an empty capture and 400 ms pass
- **THEN** a note with `capturedAt` exists, holding the bullet "milk", and the status reads "Saving to your Inbox as you go."

### Requirement: Captured text is saved as one bullet per line

Saving SHALL make the note's page content read as the text box does: one bulleted list item per line that is not blank, each trimmed. A line that changed is edited in its own block, new lines are added at the end, lines that are gone are removed, and any block that is neither a bullet nor an attachment is removed.

#### Scenario: blank lines and spaces

- **WHEN** the text is "Call the plumber", a blank line, then "  buy milk  "
- **THEN** the note holds two bullets, "Call the plumber" and "buy milk"

#### Scenario: an edit

- **WHEN** a capture saved as "one" and "two" becomes "one", "two more", "three"
- **THEN** the first two blocks are kept, the second now reading "two more", and a third is added

### Requirement: Each listening session's audio is kept in the note

Capture mode SHALL ask for a recording of each session and, when one ends with audio, add it to the capture's note as a playable attachment named "Voice capture <YYYY-MM-DD> <HH.MM>.<ext>" for the local time the session started, above the text and after earlier recordings. The extension is `webm`, `ogg`, `m4a`, `mp3` or `wav` by audio type, else `audio`. A WAV recording is first encoded to Opus at 32 kbit/s as `audio/mp4`, or kept as WAV if that fails. A recording alone makes the note.

#### Scenario: a recording made at 09:05

- **WHEN** a session that started on 2026-11-25 at 09:05 ends with `audio/webm;codecs=opus` audio and the note holds the bullet "one"
- **THEN** the note holds an attachment "Voice capture 2026-11-25 09.05.webm" of type `audio/webm`, then "one"

#### Scenario: no recorder

- **WHEN** the browser has no media recorder or refuses the microphone to it
- **THEN** the capture goes on without a recording

### Requirement: A capture that ends empty leaves no note

When a capture is left, by "New capture" or by leaving the page, listening SHALL stop and the text be saved. A recording still on its way is added to that capture's note when it arrives, not to a newer one. If the note then has no text and no recording, it SHALL be moved to the trash.

#### Scenario: everything scratched

- **WHEN** the speaker says "buy milk", the note is saved, the speaker says "scratch that" and leaves, and the session gave no recording
- **THEN** the note is in the trash

### Requirement: Open note and New capture

Capture mode SHALL show "Open note" and "New capture", both disabled until the capture has a note. "Open note" stops listening, saves and opens the note, in a new tab when pressed in the desktop capture window. "New capture" ends this capture and clears the text box for the next. In the desktop capture window the Escape key hides the window, unless a dialog is open.

#### Scenario: a second idea

- **WHEN** the person captures "one", presses "New capture" and types "two"
- **THEN** there are two notes, one reading "one" and one reading "two"

### Requirement: Hand to agent lists the agents a capture can go to

While the feature flag `enable_capture_hand_off` is on (its default), capture mode SHALL show "Hand to agent", disabled until the capture has a note. It opens a list with a checkbox for every enabled agent that works on a block or on a whole note, then the automations `automations/automations` adds, with "New agent…", "Cancel" and "Hand off". The picks of the last hand-off, kept on the device under `capture:hand-off-agents`, start checked.

#### Scenario: no automations offered

- **WHEN** the list opens with one agent and the flag `enable_automation_hand_off` off
- **THEN** it asks "Which agents take this on?" and lists the agent alone

#### Scenario: nothing picked

- **WHEN** no checkbox is checked
- **THEN** "Hand off" is disabled

### Requirement: The hand-off list says when no agent is set up

With no agent and no automation to list, the hand-off list SHALL read "No agent is set up yet. Set one up to hand captures to it." and offer "Cancel" and "Set up agents", which opens `/agents`.

#### Scenario: automations alone

- **WHEN** the workspace has no agent and one automation that can be run by hand
- **THEN** the automation is listed and the "No agent is set up yet" message is not shown

### Requirement: Handing a capture off starts a run for each agent picked

"Hand off" SHALL stop listening, save the text, and start for each picked agent one run on the note when the agent works on whole notes or the note has no blocks, else one run on each block of the note. On the desktop the side panel opens on the `agents` tab. The status line then reads "Handed to <names>. Follow it in Agents." ("Automations", or "Agents and Automations", by what was picked). A run that cannot start SHALL show "Couldn't start the agent" with the reason.

#### Scenario: an agent that works on whole notes

- **WHEN** the agent "Researcher", which works on whole notes, is picked for the capture note `doc1` and "Hand off" is pressed
- **THEN** one run of Researcher starts on `doc1` and the status reads "Handed to Researcher. Follow it in Agents."

#### Scenario: an agent and an automation

- **WHEN** an agent and an automation are both checked
- **THEN** the button reads "Hand off to 2" and pressing it starts the agent's run and the automation's run

### Requirement: Capture mode offers the on-device speech model

Where the platform has a downloadable speech model that knows the recognizer language, and it is not downloaded, capture mode SHALL offer it with its size in MB (bytes divided by 1,000,000, rounded) and a "Download model" button. Once the model is ready the offer is gone. The mobile page hides the offer while the on-screen keyboard is up.

#### Scenario: a phone set to French

- **WHEN** the recognizer language is `fr-FR`
- **THEN** no model is offered

#### Scenario: the Whisper model on an English phone

- **WHEN** the model wanted is `whisper`, it is not downloaded and the language is `en-US`
- **THEN** the offer names 376 MB and shows "Download model"

### Requirement: The model download shows its progress

While the model downloads, capture mode SHALL read "Downloading the speech model: <n>% of <size> MB. You can keep capturing meanwhile.", the percentage rounded down, also for a download that was started before the page opened. A failed download SHALL read "The download stopped. It picks up where it left off when you try again." with a "Try again" button.

#### Scenario: a download already running

- **WHEN** capture mode opens while the model is being downloaded
- **THEN** the page shows the download's progress, not the offer

#### Scenario: the download fails

- **WHEN** the download is rejected
- **THEN** the page reads "The download stopped. It picks up where it left off when you try again." and "Try again" starts it again

### Requirement: On Android the on-device model listens once it is downloaded

The Android app SHALL listen with a downloaded on-device model when the language is English, and with Android's own recognizer otherwise. The model wanted is `streaming` while the feature flag `enable_streaming_dictation` is on, else `whisper`; with `streaming` wanted but not downloaded, a downloaded `whisper` model is used. Starting either recognizer SHALL ask for the microphone permission if needed and pause a note being read aloud, and the screen is kept on while it listens.

#### Scenario: the model is not downloaded

- **WHEN** the language is `en-US` and no model is downloaded
- **THEN** Android's own recognizer listens

### Requirement: Android's recognizer is restarted between utterances

The `SpeechToText` plugin hears one utterance at a time, so it SHALL listen again 100 ms after each utterance or silence, and after any other error wait 200 ms, doubling up to 3,000 ms. The ninth such error in a row with no speech between ends the session with `failed`. A refused permission gives `permission-denied`, and a device with no recognizer rejects the start with `unavailable`. A stop waits up to 3,000 ms for the last words. The session ends when the app is left.

#### Scenario: the app is put in the background

- **WHEN** the person switches to another app while dictating
- **THEN** the session ends and the `end` event is sent with no error

### Requirement: The on-device models are downloaded and checked file by file

The `LocalSpeechToText` plugin SHALL report a model's `status` as `missing`, `downloading` or `ready` with the bytes downloaded and the total: 376,144,933 bytes for `whisper`, 169,227,953 bytes for `streaming`. `download` fetches the files that are missing, resumes a part-downloaded file, checks each file's size and SHA-256 before keeping it, sends `progress` events with `model`, `downloaded` and `total`, and rejects with `failed`. A second `download` call for the same model joins the first.

#### Scenario: a download cut off half way

- **WHEN** a download stops at 50% and is started again
- **THEN** it goes on from the bytes already on the phone

### Requirement: Removing the on-device models

The plugin's `remove` call SHALL delete every downloaded speech model from the phone, and MUST reject with `busy` while a session is listening or a download is running.

#### Scenario: removing while dictating

- **WHEN** `remove` is called during a listening session
- **THEN** the call is rejected with `busy` and the files stay

### Requirement: On-device listening sends words as they are heard

A `LocalSpeechToText` session SHALL send `partial`, `segment` and `end` events tagged with the `session` number its start returned, hearing 16 kHz mono audio. Speech is cut at 0.6 s of silence or after 20 s; with `whisper` the live words refresh about every 0.7 s of speech. Sounds that are not words, such as "[BLANK_AUDIO]", "(static)" or "♪", MUST be dropped, and a stretch with no words sends no `segment`. Speech still waiting when the session is stopped is sent before `end`.

#### Scenario: sounds beside the words

- **WHEN** the model writes "[BLANK_AUDIO] so ♪ it goes *coughs*"
- **THEN** the segment reads "so it goes"

#### Scenario: stopping mid-sentence with the streaming model

- **WHEN** the live words read "Call the plu" and the session is stopped
- **THEN** the events are an empty `partial` and then the segment "Call the plumber"

#### Scenario: a streaming sentence ends at a pause

- **WHEN** the streaming model hears "Undo", then "Undo that last line", then a pause
- **THEN** the events are `partial` "Undo", `partial` "Undo that last line", an empty `partial`, and `segment` "Undo that last line."

### Requirement: On-device start errors, recording and release

A `LocalSpeechToText` start SHALL reject with `permission-denied` when the microphone is refused, `unavailable` when the model is not downloaded and `failed` when the microphone cannot be opened. A new start ends the session before it. A session also stops when the app is left, and a loaded model is released after 120 s without listening.

#### Scenario: the model was removed

- **WHEN** a session is started with the model `whisper` and its files are not on the phone
- **THEN** the start is rejected with `unavailable`

### Requirement: An on-device session can record its audio

With `record` set, a `LocalSpeechToText` session SHALL write what the microphone hears as a WAV file in the app's cache folder `capture-recordings`, and its `end` event carries `recording` with the file's `path` and the `mimeType` `audio/wav`. The app deletes the file with `deleteRecording` once it has read it, and files older than 24 hours are deleted when the plugin loads. If the file cannot be written, listening goes on without a recording. Android's own recognizer does not record.

#### Scenario: deleting a file that is not a recording

- **WHEN** `deleteRecording` is called with a path outside `capture-recordings`
- **THEN** the call is rejected with `failed` and nothing is deleted

#### Scenario: a capture on a phone with the model

- **WHEN** capture mode listens with the on-device model and the session is stopped
- **THEN** the `end` event names a WAV file, and the capture's note gets the recording as an `audio/mp4` attachment

### Requirement: Hotwords for the streaming model

For the `streaming` model the plugin SHALL boost the hotwords it is given. Before use, every character of a phrase that is not a letter, digit or apostrophe (such as "/", ":", "#", "@" and "-") becomes a space, a phrase that then holds anything but the letters a to z, apostrophes and spaces is left out so that the others keep their boost, and repeated phrases are dropped. The `whisper` model, Android's own recognizer and the browser's recognizer take no hotwords.

#### Scenario: phrases the model cannot spell

- **WHEN** the hotwords are "Zoë", "NotesGraph", "Pixel 9" and a phrase in Japanese
- **THEN** only "NotesGraph" is boosted
