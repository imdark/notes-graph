# living-answers Specification

## Purpose
A living answer is a note whose first line is a standing question tagged `#living-answer`, such as "What are my open commitments to Flora? #living-answer". The server keeps the note's "Answer" section current from the person's other notes: one claim per bullet, each linking the notes it comes from. A refresh takes out claims whose notes are gone, then asks a model for edits only when the question or the related notes have changed, and makes only the edits a quote from a note backs. An automation template calls the two endpoints on a schedule.

## Requirements

### Requirement: A living answer is a note whose first line is a tagged question

The server SHALL treat a note as a living answer only when its first non-empty top-level line holds the tag `#living-answer` (at the line's start or after a space, in any letter case, not followed by a letter, a digit, `_`, `:` or `-`) and a question mark (`?`, `？` or `؟`). The question SHALL be that line without the tag.

#### Scenario: a tagged question

- **WHEN** a note's first line is "What do I owe Flora? #living-answer"
- **THEN** it is a living answer whose question is "What do I owe Flora?"

#### Scenario: lines that do not make one

- **WHEN** the first line is "What do I owe Flora?" (no tag), "Owed to Flora #living-answer" (no question mark) or "Why? #living-answers" (another tag), or the tagged question comes after a line "Some notes"
- **THEN** the note is not a living answer

### Requirement: Claims are the bullets under the Answer heading that link a note

The answer SHALL be the top-level blocks between the first heading titled `Answer` (any letter case, any heading level) after the question and the next heading. A claim SHALL be a list item in that section whose text links at least one note, by a note reference or by a link to `/workspace/<workspace>/<note id>`; its words are its text without the links. Other blocks in the section, and links anywhere else in the note, SHALL NOT count as claims and SHALL be left alone.

#### Scenario: a person's own bullet under Answer

- **WHEN** a note has `## Answer` with the bullet "my own bullet" and the claim "A." citing note `n1` is added, then every cited note is reported gone
- **THEN** the only claim read was "A.", and the note is left with the question, the `Answer` heading and "my own bullet"

#### Scenario: a link outside the Answer section

- **WHEN** a living answer with no `Answer` section has a line elsewhere that links note `n1`
- **THEN** it has no claims, and nothing is removed when `n1` is gone

### Requirement: The living answers of a workspace can be listed

`GET /api/notes/workspaces/:workspaceId/living-answers` SHALL require `Workspace.Read` and SHALL answer `{answers: [{docId, title, question}]}`: the notes the block index finds with the tag `living-answer` (at most 200 index hits are read), that are in the workspace's note list and not in the trash, that the caller may update (`Doc.Update`) and that read as living answers. `title` SHALL be the note's title in the workspace's note list; a tagged note that list does not hold is left out.

#### Scenario: a tagged note that is not a living answer

- **WHEN** the index reports the notes `living` (first line "What are my open commitments to Flora? #living-answer") and `journal` (text "x") as tagged
- **THEN** the answer lists only `living`, with the question "What are my open commitments to Flora?"

### Requirement: A refresh brings one living answer up to date and says what it did

`POST /api/notes/workspaces/:workspaceId/living-answers/:docId/refresh` SHALL require `Doc.Update` on the note and SHALL answer `{docId, question, status, added, replaced, removed, retracted}`, with `status` one of `unchanged` (the model was not asked), `answered` (it was asked and its reply used), `invalid` (its reply could not be used) or `busy`. The counts SHALL be the claims added, replaced and removed by the model's edits, and those retracted because their notes are gone.

#### Scenario: a first answer

- **WHEN** a living answer with no claims is refreshed, the note `journal` reads "Promised Flora the contract", and the model appends "Send Flora the contract." quoting that line
- **THEN** the answer is `status: answered` with `added: 1`, and the note has the claim "Send Flora the contract." citing `journal`

### Requirement: A refresh is refused for a note that is not a living answer or is in the trash

The refresh SHALL be refused with 400 "Not a living answer: its first line has to be a question tagged #living-answer" when the note has no stored content or does not read as one, and with 404 "Note not found, or in the trash" when it reads as one but is missing from the workspace's note list or is in the trash. In both cases nothing SHALL be changed.

#### Scenario: a note that is not a living answer

- **WHEN** a refresh is posted for a note whose first line is "What do I owe Flora?" with no tag, or for a note id that has no content
- **THEN** it is refused with 400 "Not a living answer: its first line has to be a question tagged #living-answer"

#### Scenario: the note itself is in the trash

- **WHEN** a living answer with the claim "Call Flora." citing `n1` is in the trash and is refreshed
- **THEN** the refresh fails and the claim is still there

### Requirement: Only one refresh of a note runs at a time

While a refresh of a note is under way in a server process, another refresh of the same note in that process SHALL answer at once with `status: busy` and all counts 0. It SHALL change nothing and SHALL NOT ask the model.

#### Scenario: two refreshes at once

- **WHEN** two refreshes of one living answer start together
- **THEN** one answers `answered` and the other `busy`, the model is asked once, and the note has one claim

### Requirement: Claims whose notes are gone are retracted without a model

Before anything else a refresh SHALL remove each claim whose cited notes are all deleted or in the trash, and SHALL remove only the links to gone notes from a claim that still cites a live one. No model is involved, and this happens whatever the model later says. `retracted` SHALL count the claims removed. A note the caller may not read is not gone: a claim citing it SHALL stay.

#### Scenario: one of two cited notes is gone

- **WHEN** the claims are "Only n1." citing `n1`, "Both." citing `n1` and `n2`, and "Only n2." citing `n2`, and `n1` is gone
- **THEN** one claim is removed, and what remains is "Both." citing `n2` and "Only n2." citing `n2`

#### Scenario: the cited note is in the trash

- **WHEN** the claim "Send Flora the contract." cites a note that is in the trash, "Call Flora." cites a live note, and the model replies with no edits
- **THEN** the answer is `status: answered` with `retracted: 1`, only "Call Flora." remains, and the trashed note's text is not given to the model

#### Scenario: the cited note is one the caller may not read

- **WHEN** the claim "Call Flora." cites a note the caller may not read
- **THEN** `retracted` is 0, the claim stays, and that note's text is not given to the model

### Requirement: An answer is drawn from the cited notes and the notes the question finds

A refresh SHALL read at most 12 notes: those the claims cite first, then the notes the question finds by meaning (up to 20 hits) and by a keyword search for each of the question's search words (up to 20 hits each), merged by reciprocal rank so that a note several searches find comes first. No note the caller may not read (`Doc.Read`) SHALL be read.

#### Scenario: a note found by a keyword search

- **WHEN** a living answer with no claims is refreshed and a keyword search finds the note `journal`, which the caller may read
- **THEN** the model is given `journal` as note `N1`

### Requirement: Some found notes are never read

The notes a refresh finds by searching SHALL NOT include the living answer itself, notes that are in the trash or missing from the workspace's note list, other notes the block index reports as tagged `living-answer`, or notes whose title reads like an agent conversation (`YYYY-MM-DD <text> · <8 hex digits>`). These filters SHALL NOT apply to the notes the claims cite, except that the living answer itself is never read.

#### Scenario: another living answer and an agent conversation are found

- **WHEN** the searches find `journal`, a second note tagged `living-answer` and a note titled "2026-12-28 PERSONAL-605 · 21041ec9"
- **THEN** the model is given `journal` as note `N1` and neither of the other two

### Requirement: The question's search words leave out the words around them

The search words SHALL be the question's distinct words (runs of letters, digits, `'` and `-`) in lower case and in order, each without a trailing `'s`, leaving out one-letter words and a fixed list of English question and function words (such as "what", "are", "to", "me"), and SHALL be at most the first 6.

#### Scenario: a question about commitments

- **WHEN** the question is "What are Flora's open commitments to me?"
- **THEN** the search words are `flora`, `open` and `commitments`

### Requirement: Without an embedding provider the question is searched by keyword alone

When the server has no embedding provider, a refresh SHALL go on with the keyword searches alone. Any other failure of the search by meaning SHALL fail the refresh with nothing changed, so that the notes read are not mistaken for a changed input.

#### Scenario: no embedding provider

- **WHEN** the search by meaning fails because no provider is available and a keyword search finds `journal`
- **THEN** the refresh answers `status: answered` with `added: 1`

#### Scenario: the search by meaning times out

- **WHEN** the search by meaning fails with "timed out"
- **THEN** the refresh fails with that error and the note has no claims

### Requirement: A long note is given to the model as an excerpt

A note of at most 6,000 characters, trimmed, SHALL be given whole. A longer one SHALL be given as the lines that name the most search words, then the lines next to those, in the note's order, with a line `…` wherever lines are left out. Each line SHALL first be cut to a quarter of the note's limit (1,500 characters), and lines SHALL be kept, best first, while their lengths plus 3 each fit in the limit.

#### Scenario: a long note

- **WHEN** a note of 300 lines names "Flora" only on line 200 and is excerpted for the word `flora` within 600 characters
- **THEN** the excerpt holds line 199, "Promised Flora the contract" and line 201, and is no longer than 620 characters

#### Scenario: a short note

- **WHEN** the note is "short" and "note" on two lines
- **THEN** it is given whole

### Requirement: What the model reads is bounded and has its secrets masked

The notes together SHALL be read within 40,000 characters: each note's limit is the smaller of 6,000 and what is left, and no further note is read once less than 500 are left. The question SHALL be cut to 500 characters. What looks like a secret in a note's text or title, or in a claim, SHALL be replaced by a placeholder naming its kind, such as `[redacted GitHub token]`, before the model sees it.

#### Scenario: a token in a note

- **WHEN** a note given to the model holds what looks like a GitHub token
- **THEN** the token is not in what the model is given

### Requirement: Claims and notes are given to the model by id

The model's input SHALL hold a line "Today: <YYYY-MM-DD>", the question under `## Question`, the claims under `## Claims in the answer now` as `[C1]`, `[C2]`… each followed, when it cites a given note, by "(from N…)" naming those notes ("(none yet)" with no claims), and each note under `## Note [N1]: <title>` ("Untitled" with no title). The notes the claims cite SHALL be numbered first.

#### Scenario: a claim citing the second note found

- **WHEN** the claim "Send the contract." cites note `b`, and the notes found are `a` then `b` ("Promised the contract")
- **THEN** the input holds "[C1] Send the contract. (from N1)" and "Note [N1]: b" followed by "Promised the contract"

### Requirement: The model is asked only when the question or the notes read have changed

A refresh SHALL hash the question and what would be read of each note (its id, title and text; the order of the notes does not matter). It SHALL answer `unchanged` without asking the model when there is no note to read, or when the hash equals the one stored by the last refresh and that refresh either used the model's reply or was the third unusable reply in a row.

#### Scenario: nothing has changed since the last answer

- **WHEN** a living answer is refreshed twice with no note changed in between
- **THEN** the second refresh answers `unchanged` and the model has been asked once

#### Scenario: a note has changed

- **WHEN** the note `journal` gains the line "Sent the contract, done" and the living answer is refreshed again
- **THEN** the model is asked again

#### Scenario: what the hash depends on

- **WHEN** the same two notes are read in another order
- **THEN** the hash is the same; with another question, or other text in one note, it differs

### Requirement: The refresh state is kept in the note's livingAnswer property

The server SHALL keep `{inputHash, failures}` in the note's `livingAnswer` doc property, in the workspace's doc-properties table beside the note's other properties. After a refresh whose reply was used it SHALL store the hash of the input as the edited claims rank it, with `failures: 0`. After an unusable reply it SHALL store the input's hash with `failures` one higher than before for that same input (1 for a new input).

#### Scenario: beside another property

- **WHEN** a note that has a `journal` property of "2026-12-28" gets the state `{inputHash: "h", failures: 1}`
- **THEN** the state reads back the same and the `journal` property is unchanged

### Requirement: The model replies with edits to single claims, each with quotes

The model SHALL be asked through the built-in prompt "Answer a standing question from notes" for a structured reply `{edits: [{op, target, text, sources: [{note, quote}]}]}`, where `op` is `append` (a new claim), `replace` or `remove` (the claim whose id is `target`, such as `C2`) and `note` is a note's id, such as `N3`. A claim the reply does not name SHALL stay exactly as it is.

#### Scenario: three kinds of edit

- **WHEN** the reply removes `C1`, replaces `C2` with "Lunch on Monday." and appends "Pay Flora 40 dollars. [N2]", each with a quote that is in the note it names
- **THEN** the edits kept are the removal of the first claim, the replacement of the second citing `n1`, and a new claim "Pay Flora 40 dollars." citing `n2`

### Requirement: An edit is made only when a quote in its note backs it

The server SHALL keep an edit only when at least one of its quotes is in the text given of the note it names, word for word (letter case and punctuation ignored; `…` or `...` may skip words). A quote under 6 characters without its punctuation (2 when it holds letters other than a to z) SHALL NOT count, and for `replace` and `remove` neither SHALL a quote that the claim's own text already holds. An edit with no such quote SHALL be left out, and the rest of the reply still applies.

#### Scenario: quotes that are not there

- **WHEN** the reply appends "Pay Flora 90." quoting "I owe Flora 90 dollars" (not in the note), appends "Pay Flora 40." quoting a line that is in another note than the one named, and removes "Send Flora the contract." quoting only "Send Flora the contract"
- **THEN** no edit is kept and three are counted as unproven

### Requirement: An invalid reply changes nothing

A reply SHALL be discarded whole, with `status: invalid` and the note unchanged, when `edits` is not a list or any entry has an `op` other than the three, names a claim or a note that was not listed, names a claim another entry already edits, has no `sources` list, or (for `append` and `replace`) has empty text. After 3 such replies in a row for the same input the model SHALL NOT be asked again until the input changes.

#### Scenario: one bad entry beside a good one

- **WHEN** a reply holds a good `append` and one of: a null entry, `op: "rewrite"`, target `C9`, note `N9`, a blank text, or no `sources`
- **THEN** the whole reply is invalid

#### Scenario: three unusable replies

- **WHEN** a living answer is refreshed four times and the model's reply holds an entry with `op: "rewrite"` each time it is asked
- **THEN** the first three refreshes answer `invalid`, the fourth answers `unchanged`, and the note has no claims

### Requirement: Claims written by a refresh are bounded and carry no secret

A new or replacing claim SHALL be left out when its text is longer than 400 characters or holds what looks like a secret. At most 12 claims SHALL be appended from one reply. In a claim's text, runs of whitespace SHALL become one space and note ids at its end (such as "[N2]" or "(N1, N2)") SHALL be removed. A claim SHALL cite the notes in which a quote was found.

#### Scenario: a note id at the end of the text

- **WHEN** the reply appends "Pay Flora 40 dollars. [N2]" with a quote found in note `N2`
- **THEN** the claim's text is "Pay Flora 40 dollars." and it cites that note

### Requirement: An edit touches its own claim and gives way to a person's change

Each edit SHALL change only its own bullet. A `replace` or `remove` SHALL be skipped when the claim's text is no longer what the refresh read, and an `append` SHALL be skipped when the answer already has a claim with the same text (letter case ignored). Removing a claim SHALL move the blocks nested under it up into its place.

#### Scenario: replacing one claim and adding another

- **WHEN** the claims are "A." citing `n1` and "B." citing `n2`, and the edits replace "A." with "A2." citing `n3` and append "C." citing `n1`
- **THEN** the first claim is "A2." citing `n3` in the same block, "B." is unchanged, and "C." is the third claim

#### Scenario: the claim was changed since it was read

- **WHEN** an edit removes a claim that reads "Mine." but was read as "As it was read."
- **THEN** nothing is written and no removal is counted

#### Scenario: the same claim again

- **WHEN** the answer has the claim "A." and an edit appends "a."
- **THEN** nothing is written

### Requirement: A refresh writes to the note as the caller

What a refresh changes in the note (retracted claims, the model's edits) SHALL be saved as edits by the calling user, who SHALL become the note's last editor (`updatedBy`). A refresh that changes no claim SHALL NOT write to the note's content.

#### Scenario: a refresh with nothing to change

- **WHEN** a living answer is refreshed and the model replies with no edits
- **THEN** the note's content is not written and its last editor stays who it was

### Requirement: New claims go after the last claim, under an Answer heading

A new claim SHALL be a bulleted list item holding the claim's words followed by a linked-note reference for each note it cites. New claims SHALL go right after the last claim, above whatever a person wrote below it; with no claim yet, right under the `Answer` heading. When the note has no `Answer` heading, a level 2 heading "Answer" SHALL be added right under the question.

#### Scenario: the first claims of a note that has other sections

- **WHEN** the note holds the question, a heading "My notes" and the line "Keep this", and "Send the contract." citing `n1` and "Return the drill." citing `n2` and `n3` are appended
- **THEN** the note reads, in order: the question, "Answer", "Send the contract.", "Return the drill.", "My notes", "Keep this", and the note's Markdown links the first claim to `n1`

### Requirement: A template automation refreshes every living answer on a schedule

The server SHALL offer an automation template with the id `living-answers`, named "Keep living answers current", with an interval trigger of 15 minutes and a timeout of 10 minutes. Its code SHALL list the workspace's living answers, post a refresh for each in turn, go on when one fails, and return `{summary, changed, failed}`. The run SHALL fail, with the first failure's message, only when there are living answers and every one failed or got an unusable reply.

#### Scenario: three living answers, two changed

- **WHEN** refreshing `a` answers `answered` with 2 added, `b` answers `unchanged`, and `c` answers `unchanged` with 1 retracted
- **THEN** the calls are the list, then a refresh of `a`, `b` and `c` in that order, and the summary is "2 of 3 living answers changed, 1 re-read, 0 failed"

#### Scenario: one note fails

- **WHEN** refreshing `a` fails with "no model" and `b` answers `answered` with 1 added
- **THEN** the run returns `changed: ["b"]` and one entry in `failed`

#### Scenario: every note fails

- **WHEN** the only living answer fails with "no model"
- **THEN** the run fails with that message

#### Scenario: no living answers

- **WHEN** the workspace has none
- **THEN** the summary is "0 of 0 living answers changed, 0 re-read, 0 failed"
