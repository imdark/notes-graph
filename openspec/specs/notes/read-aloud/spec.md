# read-aloud Specification

## Purpose
Reads a note aloud on the phone, sentence by sentence, with a computer voice that runs on the device. It covers what of a note is read and how its text is prepared, the offer and download of the voice, the player with its pause, skip and speed controls, the mark on the sentence being read, and the Android side: the `ReadAloud` plugin, reading with the screen off, the media notification, and how reading yields to other sound.

## Requirements

### Requirement: Read aloud is offered on Android behind a flag

The mobile note menu SHALL show "Read aloud" only while the feature flag `enable_read_aloud` is on, the platform has a voice to read with (the Android app has one) and the note is in page mode. The flag is off by default and can be switched only on Android.

#### Scenario: the flag is off

- **WHEN** the platform has a voice and `enable_read_aloud` is off
- **THEN** reading aloud is not offered, and turning the flag on offers it

### Requirement: The title is read first, then the page in order

Reading SHALL say the note's title, then the text of its paragraphs, headings and list items in the order they are on the page, the lines under a list item after it and the lines inside a callout in place. A journal is titled by its date; another note with no title has no title sentence. A link to a note is said as the title the link itself carries, or, when it carries none, as that note's current title.

#### Scenario: a heading, a to-do with a child, a paragraph

- **WHEN** the note "My week" holds the heading "Shopping", the to-do "Fruit. Fresh ones." with the bullet "Apples" under it, and the paragraph "Done."
- **THEN** the sentences are "My week", "Shopping", "Fruit.", "Fresh ones.", "Apples", "Done."

#### Scenario: a linked note

- **WHEN** a line reads "Read", a link with no title of its own to the note titled "Vol. 2 Plans", then "first. Then go."
- **THEN** the sentences are "Read Vol. 2 Plans first." and "Then go."

### Requirement: What cannot be followed on the page is left out

Reading MUST leave out code blocks, tables, databases, pictures and every other kind of block that is not a paragraph, heading, list item or callout; the lines under a folded list item; the section under a folded heading, up to the next heading of its level or above; and content that is only on the canvas. Inside a line it MUST leave out formulas, footnotes, mentions, a task state, timestamps and tags, and a link whose text is its own address.

#### Scenario: folded content

- **WHEN** the note holds a folded list item "Folded list" over "Hidden item", a folded heading "Folded heading" over "Hidden text", then the heading "Next heading" and "Shown text"
- **THEN** the sentences are "Folded list", "Folded heading", "Next heading", "Shown text"

#### Scenario: code and addresses

- **WHEN** the note holds "Before", a code block, a line "See" + a link shown as its own address + "or" + a link shown as "the guide" + ".", and a line that is only a web address
- **THEN** the sentences are "Before" and "See or the guide."

#### Scenario: a task line

- **WHEN** a list item holds the task state TODO, " Call home ", the tag "#personal" and a formula
- **THEN** the sentence is "Call home"

### Requirement: Text is cleaned of what cannot be said

Before it is spoken a sentence SHALL lose its web addresses (a scheme with `://`, or a start of `www.`), brackets an address leaves empty, and emoji; have an arrow (→, ⟶, ➔, ⇒, `->`, `=>`) replaced by a comma; and lose the marks `` ` ``, `*`, `~`, `|` and `_`, except that an underscore standing alone becomes a space. A hyphen inside a word is kept. A sentence left with no letter or digit MUST NOT be read.

#### Scenario: addresses, arrows, emoji and marks

- **WHEN** the lines are "See https://example.com/a?b=c.", "Look (www.example.com/x) here", "Settings → Profile", "Done 🎉 today", "The **bold** `run` step", "snake_case name" and "A well-known fix"
- **THEN** they are said as "See.", "Look here", "Settings, Profile", "Done today", "The bold run step", "snake case name" and "A well-known fix"

#### Scenario: nothing to say

- **WHEN** a line is only "https://example.com", "🎉", "---" or "→"
- **THEN** it gives no sentence

### Requirement: Dates and their abbreviations are spelled out

A date written as YYYY-MM-DD SHALL be said as the month's name, the day and the year when the month is 01 to 12 and the day 1 to 31. A time on the hour loses its ":00" before AM or PM. An abbreviated month or weekday SHALL be said in full. "Jan", "Jun", "Mar", "Mon", "Thu", "Sat" and "Sun", which are also names or words, MUST be left as written unless a number or another date word stands beside them, or, for a weekday, "on" stands before it.

#### Scenario: dates in several forms

- **WHEN** the text is "Wed, Nov 19 at 3:00 PM", "Due 2026-12-23.", "Ends in Dec." or "Meet on Sun"
- **THEN** it is said as "Wednesday, November 19 at 3 PM", "Due December 23, 2026.", "Ends in December." or "Meet on Sunday"

#### Scenario: names that look like dates

- **WHEN** the text is "Jan said the Sun was out" or "Build 2026-99-99"
- **THEN** it is said as written

### Requirement: A line is cut into sentences

A line SHALL be cut after ".", "!", "?", "…" or "।" when a space or the end follows, a closing quote or bracket staying with its sentence, and at every line break. It MUST NOT be cut after a full stop that follows "Mr", "Mrs", "Ms", "Dr", "Prof", "St", "vs", "No", a single capital letter or a list number, or that comes before a lower-case word, or between a date abbreviation and a digit.

#### Scenario: five sentences

- **WHEN** the line is "It rained. Did we go? Yes! We did… Then home."
- **THEN** the sentences are "It rained.", "Did we go?", "Yes!", "We did…", "Then home."

#### Scenario: abbreviations and numbers

- **WHEN** the line is "Dr. Smith met J. Smith at 3.30 on St. James Street.", "Use a tool, e.g. a hammer, for this.", "1. Keep the receipt." or "It is due Nov. 19 at noon."
- **THEN** it is one sentence

### Requirement: No piece handed to the voice is longer than 220 characters

A sentence longer than 220 characters SHALL be cut into pieces of at most 220 characters: after the last ",", ";", ":", "–" or "—" that a space follows, that fits and that lies past the first third of the 220, else at the last space that does, else at 220 characters. Nothing of the sentence MUST be lost.

#### Scenario: a long sentence of clauses

- **WHEN** the sentence is "the quick brown fox jumps over the lazy dog," twelve times and then "at last."
- **THEN** it is read in more than one piece, each of at most 220 characters, every piece but the last ending in a comma

#### Scenario: a run of 500 characters with no space

- **WHEN** the line is the letter x 500 times
- **THEN** it is read as 3 pieces that together are the whole line

### Requirement: A note with nothing to read says so

Choosing "Read aloud" on a note that gives no sentence SHALL show "There is nothing to read aloud in this note." and open no player. When reading cannot be started the app SHALL show "Could not start reading aloud. Try again.".

#### Scenario: an empty untitled note

- **WHEN** the note has no title and one empty paragraph
- **THEN** the notice "There is nothing to read aloud in this note." is shown

### Requirement: The voice is offered before it is downloaded

When the voice is not on the device, "Read aloud" SHALL open a card that asks "Download a voice to read aloud?", gives its size in MB (bytes divided by 1,000,000, rounded), says the voice is computer-made and speaks English, and offers "Not now", "Download <size> MB" and a link to the voice's licence text. Nothing is downloaded until the person chooses Download. With the voice on the device, reading starts at once.

#### Scenario: first use

- **WHEN** the voice is missing and the person chooses "Read aloud"
- **THEN** the offer names the size and nothing is downloading

#### Scenario: the size on the button

- **WHEN** the voice is 145,295,768 bytes
- **THEN** the button reads "Download 145 MB"

### Requirement: The download shows its progress and reading follows it

While the voice downloads the card SHALL read "Downloading the voice: <n>% of <size> MB. Reading starts when it is here.", the percentage rounded down, and reading starts when the download ends. Choosing "Read aloud" while a download is running shows that download. "Hide, keep downloading" closes the card while the download goes on, and reading MUST NOT then start by itself.

#### Scenario: download then read

- **WHEN** the person chooses Download for the note "Note" with the sentences "One.", "Two.", "Three.", and the download reports 70 of 145, then ends
- **THEN** the card shows the download at 70, then the voice is asked to play the three sentences from the first at speed 1

#### Scenario: hidden during the download

- **WHEN** the person hides the card and the download then ends
- **THEN** nothing is read and no card is shown

#### Scenario: the note is emptied during the download

- **WHEN** the download ends and the note now gives no sentence
- **THEN** the card closes, nothing is read and no notice is shown

### Requirement: A failed voice download can be tried again

A voice download that fails SHALL make the card read "The download stopped. It picks up where it left off when you try again." with "Close" and "Try again". "Try again" SHALL start the download again and reading follows it.

#### Scenario: offline, then online

- **WHEN** the download is rejected, and the person chooses "Try again" and the download then ends
- **THEN** the card first shows the failure, then the note is read

### Requirement: The player shows the sentence and has pause, skip and stop

While a note is read the card SHALL show "Getting sentence <i> of <n> ready", "Reading sentence <i> of <n>" or "Paused at sentence <i> of <n>", and buttons for the speed, the previous sentence, play or pause, the next sentence and stop. Skipping MUST stay within the note: previous on the first sentence stays there, and next is disabled on the last. When the last sentence has been read the card closes. The card is hidden while the on-screen keyboard is up.

#### Scenario: pause, resume and skip

- **WHEN** the second of three sentences is playing and the person pauses, resumes, taps next twice, then previous three times
- **THEN** the voice is told to pause, to resume, to go to the third sentence twice, then to the second, the first and the first

#### Scenario: the end of the note

- **WHEN** the voice reports the reading has ended
- **THEN** the card closes

### Requirement: The speed goes round five steps and is kept

The speed button SHALL move to the next of 0.75, 1, 1.25, 1.5 and 2 times, and from 2 back to 0.75, tell the voice at once, and save the choice in the person's setting `readAloudSpeed` (default 1), which the next reading starts with. A stored speed that is none of the five moves to 0.75.

#### Scenario: from normal speed

- **WHEN** the speed is 1 and the button is tapped
- **THEN** the speed is 1.25, the voice is told, and the setting holds 1.25

### Requirement: After a failure reading goes on from the same sentence

When the voice fails, the card SHALL read "Reading stopped: the voice ran into a problem." with "Close" and "Try again". "Try again" SHALL start reading at the sentence it stopped at, or at the last sentence if the note has since become shorter.

#### Scenario: a failure on the third sentence

- **WHEN** the voice fails while on the third sentence and the person chooses "Try again"
- **THEN** reading starts again at the third sentence

### Requirement: One note is read at a time

Starting to read a note SHALL stop the reading of any other note, and what the earlier reading still reports MUST be ignored. Leaving the note's page, or switching the note to the canvas, SHALL stop the reading and put the card away. A voice download keeps going in each case.

#### Scenario: a second note

- **WHEN** note A is being read and "Read aloud" is chosen on note B
- **THEN** A's reading is stopped and the card shows B

### Requirement: The sentence being read is marked on the page

The sentence being read SHALL be painted on the page with the CSS highlight `read-aloud-sentence`, without changing the note. A sentence whose text was edited since reading began MUST NOT be marked, and the title of a journal is not marked. A web view without CSS highlights marks nothing.

#### Scenario: a sentence edited while it is read

- **WHEN** the text of the sentence being read is changed on the page
- **THEN** its mark is taken away

### Requirement: The page follows the sentence being read

When the marked sentence lies outside the area between the page header and the card, and the sentence marked before it was in view, the page SHALL scroll to put the sentence a third of the way down that area. The scroll is animated unless the person prefers reduced motion or the page is not showing. A web view without CSS highlights still scrolls.

#### Scenario: the reader scrolled away

- **WHEN** the person scrolls to another part of the note and the next sentence starts
- **THEN** the page does not jump back

#### Scenario: the next sentence is in view

- **WHEN** the next sentence starts inside the visible area
- **THEN** the page does not scroll

### Requirement: The voice's licence can be read in the app

The link in the download offer, and a "Read-aloud voice" row on the mobile About page shown while reading aloud is enabled, SHALL open a dialog titled "Read-aloud voice" that shows the licence texts shipped with the app for the voice.

#### Scenario: from the About page

- **WHEN** reading aloud is enabled and the person taps "Read-aloud voice" on the About page
- **THEN** the dialog with the licence texts opens

### Requirement: The ReadAloud plugin plays a list of sentences

The Android plugin `ReadAloud` SHALL offer `voiceStatus`, `downloadVoice`, `play`, `pause`, `resume`, `skipTo`, `setSpeed` and `stop`. `play` takes `title`, `sentences`, `start` (default 0) and `speed` (default 1) and returns a `session` number; it rejects with `empty` when there are no sentences and `unavailable` when the voice is not downloaded. Each change is sent as a `state` event with `session`, `index` and a `status` of `preparing`, `playing`, `paused`, `ended` or `failed`.

#### Scenario: three sentences

- **WHEN** three sentences are played
- **THEN** the first state is `preparing` at index 0, the sentences are heard in order, `playing` is reported for indexes 0, 1 and 2, and the last state is `ended`

#### Scenario: starting part way

- **WHEN** three sentences are played with `start` 1
- **THEN** the second and third are heard

### Requirement: A new play takes the place of the reading before it

`play` SHALL stop whatever is being read, which reports `ended` under its own session, and start a session numbered one higher. The app MUST act only on `state` events that carry the session its own `play` returned. `pause`, `resume`, `skipTo`, `setSpeed` and `stop` act on the reading now going, and resolve without doing anything when there is none.

#### Scenario: the end of an earlier session

- **WHEN** `play` returned session 2, and `state` events arrive with `ended` for session 1 and then `playing` for session 2
- **THEN** the first is ignored and the second is shown

### Requirement: The voice is downloaded in checked files

`voiceStatus` SHALL report `missing`, `downloading` (a `downloadVoice` call is running) or `ready` (every file is there at full size), with the bytes on the device and the total: 145,295,768 bytes in 7 files. `downloadVoice` fetches the missing files into the app's storage, resumes a file that was cut off, keeps a file only when its size and SHA-256 match, sends `progress` events with `downloaded` and `total`, and rejects with `failed`. A second call while one runs waits for the same download.

#### Scenario: a download cut off

- **WHEN** a download stops part way and `downloadVoice` is called again
- **THEN** it goes on from the bytes already on the device

#### Scenario: a file that fails its check

- **WHEN** a fetched file's SHA-256 is not the expected one
- **THEN** the file is deleted and `downloadVoice` rejects with `failed`

### Requirement: Speech is made ahead of the reading

The player SHALL make speech in English ahead of what is heard, up to 60 seconds of it, and leave 0.3 seconds of silence between sentences. When the voice makes speech slower than it is heard, the player stays `preparing` until it has a head start of the time it expects to fall behind over the rest of the note, at most 30 seconds. A voice that fails ends the reading with `failed`.

#### Scenario: a long note of 10-second sentences

- **WHEN** 100 sentences of 10 seconds each are played and none has been heard out
- **THEN** 6 sentences are made and no more

#### Scenario: a slow voice

- **WHEN** the voice takes 2 seconds for each second of speech, over 8 sentences of 5 seconds
- **THEN** the state stays `preparing` with nothing heard after 3 are made, and once playing it does not go back to `preparing`

### Requirement: Pause, skip and speed act on the plugin's player

`pause` SHALL hold the reading at its sentence until `resume`. `skipTo` drops the sentence being heard and goes on from the index given, kept within the first and last sentence. `setSpeed` applies to speech already made as well as to what is made after. `stop` ends the reading with `ended` and lets the voice and the audio output go, also when paused. A loaded voice that has had no speech to make for 120 seconds, as in a long pause, is let go and loaded again when needed.

#### Scenario: a skip during the first sentence

- **WHEN** five sentences are played and `skipTo` 3 is called while the first is heard
- **THEN** sentences 1, 4 and 5 are heard

#### Scenario: skips at the ends

- **WHEN** three sentences are played, and the player is told to go back one and then forward nine
- **THEN** the index is 0, then 2

### Requirement: Reading goes on with the screen off

While a note is read the Android app SHALL run a foreground media-playback service, so reading goes on with the screen off or another app in front. The phone is kept awake while reading, not while paused. Swiping the app away SHALL stop the reading, and so SHALL the end of the app's screen that holds the plugin. When the service cannot be started, reading still goes on while the app is open, without the media controls.

#### Scenario: the app is swiped away

- **WHEN** a note is being read and the person swipes the app away from the recent apps
- **THEN** the reading ends

### Requirement: The media notification has the controls and the title

The service SHALL show a notification on the channel `read-aloud` (named "Read aloud", low importance) with previous, play or pause and next buttons, and answer play, pause, next, previous and stop from the lock screen and headphone buttons. It shows the note's title, or "Read aloud" when the title is blank or the app lock is on, above the line "Read aloud by a computer voice". Tapping it opens the app.

#### Scenario: the app lock is on

- **WHEN** a note titled "Plans" is read with the app lock enabled
- **THEN** the notification and lock screen show "Read aloud", not "Plans"

#### Scenario: paused

- **WHEN** the reading is paused
- **THEN** the middle button reads "Play"; otherwise it reads "Pause"

### Requirement: Reading yields to other sound

Reading SHALL pause when another app takes the sound, also when it only asks for the volume to be lowered. It SHALL resume when the sound is handed back after such a passing loss, only if that loss is what paused it; after a lasting loss, as when another player starts, it stays paused. It SHALL pause when headphones are unplugged, pause instead of starting when the sound cannot be had (a phone call), and pause when dictation starts on the phone.

#### Scenario: a short sound from another app

- **WHEN** a navigation prompt asks other sound to lower while a note is read, then ends
- **THEN** reading pauses for the prompt and resumes after it

#### Scenario: paused by the person

- **WHEN** the person pauses reading, another app plays a sound and then hands the sound back
- **THEN** reading stays paused
