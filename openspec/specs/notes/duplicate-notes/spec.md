# duplicate-notes Specification

## Purpose
Finds notes that are copies of one another and combines them. The Duplicates page, at the workbench path `/duplicates` of the desktop and web app, lists notes that share a title and, with the on-device AI, pairs of notes with similar content. An open note also offers other notes whose titles are nearly the same. Combining appends one note to another and moves the first to the trash, where it can be restored.

## Requirements

### Requirement: Notes with the same title form a group

The app SHALL group the notes outside the trash whose titles are equal after trimming, lower-casing and reducing each run of white space to one space. A group needs at least 2 notes. A title of fewer than 2 characters after that, and the title "untitled", MUST NOT form a group.

#### Scenario: titles that differ in case and spacing

- **WHEN** two notes are titled "Meeting  Notes" and "meeting notes"
- **THEN** they form one group

#### Scenario: notes with no title

- **WHEN** three notes have no title
- **THEN** they form no group

### Requirement: Notes the app makes as records are left out

While the feature flag `enable_special_tags` is on, a note that carries the Journal, AI conversation or Calendar event tag MUST NOT be put in a same-title group, since such notes share titles by design. A note with the Captured idea tag SHALL still be grouped. With the flag off no note is left out for its tags.

#### Scenario: one note per recurring meeting

- **WHEN** two notes titled "Weekly sync" both carry the Calendar event tag and the flag is on
- **THEN** no group is shown for them

### Requirement: Groups are ordered and follow changes

Groups SHALL be listed largest first, groups of the same size by title in alphabetical order, and the notes of a group oldest first by creation time. The list SHALL be worked out again 300 ms after the last change to a note's title, trash state or times, so a group disappears once its notes are combined, renamed or trashed.

#### Scenario: a note is renamed

- **WHEN** one of two notes titled "Plan" is renamed "Plan B"
- **THEN** the group is gone from the list

### Requirement: The sidebar shows Duplicates only when there are groups

The sidebar SHALL show a "Duplicates" entry that opens `/duplicates`, with a badge holding the number of same-title groups, and MUST NOT show the entry when there are none. The page itself then reads "No duplicate notes — everything's tidy" under "Same title".

#### Scenario: the last group is combined

- **WHEN** the only group is combined
- **THEN** the sidebar entry disappears

### Requirement: A group lists its notes with checkboxes

Each group SHALL show its title, "<n> notes" and a "Combine <n>" button counting the checked notes, and SHALL list its notes, each with a checkbox and an "Open" button that opens the note in the active view. Every note in the group when it first appears is checked; clicking a row or its checkbox checks or unchecks it. "Combine <n>" MUST be disabled with fewer than 2 checked.

#### Scenario: one note left checked

- **WHEN** a group of two notes is shown and the person unchecks one
- **THEN** the button reads "Combine 1" and is disabled

### Requirement: A group is combined into its oldest checked note

Pressing "Combine <n>" SHALL ask "Combine duplicates?", naming the number of notes that will go and the title of the note kept, and, on confirming, merge every other checked note, oldest first, into the oldest checked one and show "Combined into “<title>”". If a merge fails the rest MUST NOT be attempted, the merges already made stay, and "Could not combine the notes" is shown.

#### Scenario: three notes, one unchecked

- **WHEN** a group has notes created Monday, Tuesday and Wednesday, the person unchecks Tuesday's and confirms "Combine 2"
- **THEN** Wednesday's note is merged into Monday's and Tuesday's note is untouched

### Requirement: Merge all combines every group

While there are groups the page header SHALL show "Merge all". Pressing it SHALL ask "Merge all duplicates?", naming the number of notes that will go and the number of groups, and on confirming merge the notes of every group, as listed when the button was pressed, into that group's oldest note, then show "Merged <n> duplicate note(s)". A failure stops the run and shows "Could not combine the notes".

#### Scenario: two groups

- **WHEN** there is a group of 3 and a group of 2 and the person confirms "Merge all"
- **THEN** 3 notes are merged away, 2 notes remain, and the notice reads "Merged 3 duplicate note(s)"

### Requirement: A merge appends, joins the tags and trashes the source

Merging a source note into a target SHALL append the source's page content after the target's, give the target every tag of both, and move the source to the trash. Only page content is copied, never the source's canvas layer. The target's title and the source's title are left as they are. Merging a note into itself MUST do nothing.

#### Scenario: tags of both notes

- **WHEN** a source tagged `work` is merged into a target tagged `idea`
- **THEN** the target carries `work` and `idea`, ends with the source's content, and the source is in the trash

### Requirement: A second copy of a note adds only what is new

When at most 10% of the source's top-level blocks, blank lines aside, are missing from the target, the merge SHALL treat the source as another copy and append only the blocks the target lacks, dropping blank lines. Otherwise the source SHALL be appended whole, shared lines included. Blocks count as the same when their kind, text with its links, the file, page or address they point to, and their children match. A block that cannot be compared, such as a database, MUST always be appended.

#### Scenario: the same note twice

- **WHEN** the source has the target's ten lines, image and list, and one blank line
- **THEN** nothing is appended

#### Scenario: a copy with one more file

- **WHEN** the source is a copy of the target plus one attachment
- **THEN** only the attachment is appended

#### Scenario: a different note that shares a line

- **WHEN** the source has the lines "Line 0", which the target has, and "Something else"
- **THEN** both lines are appended

#### Scenario: links to different notes

- **WHEN** the source's only line links note `a` and the target's links note `b`
- **THEN** the line is appended

### Requirement: Similar by content needs the on-device model

Under "Similar by content" the page SHALL offer a "Scan" button only while the on-device embedding model is ready. Otherwise it reads "Preparing the on-device model…" while the model loads, or "Turn on local AI (Settings → AI) to also find duplicates by content." when the model has not been started or failed to load.

#### Scenario: local AI is off

- **WHEN** the on-device model is neither ready nor loading
- **THEN** there is no Scan button and the hint to turn on local AI is shown

#### Scenario: the model failed to load

- **WHEN** loading the on-device model ended in an error
- **THEN** the same hint to turn on local AI is shown, with no Scan button

### Requirement: A content scan lists up to 20 similar pairs

A content scan SHALL run only when the person presses "Scan", and list up to 20 pairs of notes scoring at least 0.82, the most similar first, each with both titles ("Untitled" for a note with none; a click opens that note in the active view), the score as a whole percentage and "Combine". A scan that finds no pair, or that fails, SHALL read "No content-similar notes found.".

#### Scenario: before the first scan

- **WHEN** the model is ready and no scan has run
- **THEN** the page reads "Scan to find notes with similar content, even when their titles differ."

### Requirement: A content pair is combined into its first note

"Combine" on a pair SHALL ask "Combine notes?", saying the second note will be merged into the first and moved to the trash. Confirming SHALL merge the second into the first with the same merge as a title group, remove from the list every pair that names the merged note, and show "Combined into “<first title>”". A failure shows "Could not combine the notes" and leaves the list as it was.

#### Scenario: the merged note is in two pairs

- **WHEN** the list holds A ↔ B and C ↔ B and the person combines A ↔ B
- **THEN** both pairs leave the list and B is in the trash

### Requirement: An open note offers notes with nearly the same title

While the feature flag `enable_suggest_parent` is on, a note's page, on desktop and on mobile, SHALL show, in its parent banner under "Duplicate node? Combine with:", up to 2 other notes outside the trash whose titles are near-duplicates of its own. The banner MUST NOT be shown on a project board or in demo mode.

#### Scenario: a note with a near-duplicate

- **WHEN** the open note is titled "Anelizing network" and another note outside the trash is titled "analyzing networks"
- **THEN** the banner offers "analyzing networks" to combine with

### Requirement: Near-duplicate titles match word for word

Two titles SHALL count as near-duplicates when they have the same number of words and each word of one matches a different word of the other, in any order, without regard to case or to a plural "s" on a word of more than 3 letters. Words of up to 3 letters must be equal; a longer word may differ by as many edits as 0.34 times the longer word's length, rounded down, and at least one. Titles with no words MUST NOT match.

#### Scenario: a typo and a plural

- **WHEN** the open note is titled "Anelizing network" and another is titled "analyzing networks"
- **THEN** the other note is offered

#### Scenario: a different word count

- **WHEN** the open note is titled "Network" and another is titled "Network notes"
- **THEN** the other note is not offered

### Requirement: Combining from the banner merges the open note away

Choosing an offered note SHALL ask "Combine notes?", saying the open note's content moves into the chosen note and the open note goes to the trash. Confirming SHALL merge the open note into the chosen one, show "Combined into “<title>”" and open the chosen note. A failure shows "Could not combine notes". Dismissing the banner SHALL hide it for that note until the app is restarted.

#### Scenario: combining with a suggested note

- **WHEN** the person opens "Anelizing network", chooses "analyzing networks" and confirms
- **THEN** "analyzing networks" ends with the open note's content and is shown, and "Anelizing network" is in the trash
