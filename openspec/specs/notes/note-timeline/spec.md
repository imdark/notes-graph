# note-timeline Specification

## Purpose
The Timeline tab in the right side panel of a note, in the desktop and web app. It lists, oldest first, what is known about the note's subject by day: the lines of the note that carry a date in the words "(as of 2026-10-02)", the values those lines had before, and what other notes say where they link to this one. The date format is the one agents write facts in; that side is specified in `agents/agent-memory-and-rules`.

## Requirements

### Requirement: Notes have a Timeline tab and journals do not

While the feature flag `enable_note_timeline` is on (its default), the right side panel of a note SHALL have a `timeline` tab. A journal page MUST NOT have it.

#### Scenario: a journal page

- **WHEN** the side panel is opened on a journal page
- **THEN** it has no timeline tab

### Requirement: A line that states a date is a fact

A paragraph or list line of the note that ends "(as of YYYY-MM-DD)" SHALL be listed as a fact on that day, its text shown without the ending. The ending may also hold ", said" or ", inferred", then ", seen <n> times", and may be followed by a full stop; a count above 1 is shown as "Stated <n> times". When "as of YYYY-MM-DD" stands elsewhere in the line, the last such date dates it and the text is kept whole. A day that does not exist is no date, and a line with no date MUST NOT be listed.

#### Scenario: a fact with its source and count

- **WHEN** a line reads "Cosmo is 7 (as of 2026-10-02, said, seen 3 times)."
- **THEN** the entry is "Cosmo is 7" on 2026-10-02 with "Stated 3 times"

#### Scenario: dates inside the line

- **WHEN** a line reads "Rome as of 2026-01-05, Oslo as of 2026-02-06, by train"
- **THEN** the whole line is listed on 2026-02-06

#### Scenario: a day that does not exist

- **WHEN** a line reads "Cosmo is 7 (as of 2026-02-31)"
- **THEN** it is not listed

### Requirement: Lines under a fact that start "earlier:" are its earlier values

A line directly under a fact whose text starts "earlier:" SHALL be listed as an earlier value of that fact, labelled "Earlier value" with "Now: <the fact's text>", and MUST NOT be listed as a line of its own. With a stated date it sits on that day. Without one it sits on the fact's day, ahead of that day's other entries, labelled "Earlier value, before <date>". Other lines under a fact are not earlier values.

#### Scenario: two dated earlier values

- **WHEN** "Cosmo is 7 (as of 2026-10-02, seen 2 times)" has under it "earlier: Cosmo is 6 (as of 2025-09-01)" and "earlier: Cosmo is 5 (as of 2024-09-01)"
- **THEN** the timeline lists "Cosmo is 5" on 2024-09-01, "Cosmo is 6" on 2025-09-01 and "Cosmo is 7" on 2026-10-02, the first two with "Now: Cosmo is 7"

#### Scenario: an earlier value with no date

- **WHEN** the note reads "Works at Acme (as of 2026-03-01)" and, after it, "Lives in Oslo (as of 2026-03-01)" with "earlier: Lives in Rome" under that
- **THEN** that day lists "Lives in Rome", then "Works at Acme", then "Lives in Oslo"

### Requirement: Lines in other notes that link here are mentions

Every block of another note outside the trash that links to this note SHALL be listed as a mention with "In <that note's title>". A mention that states a date is listed as a fact on that day, with the "earlier:" lines directly under it as its earlier values. Otherwise it is dated by the first of: the day of the journal it is in, the day the line was written, the day its note was created (then marked "Dated by when that note was created"). A mention with none of these MUST NOT be listed.

#### Scenario: each source of a date

- **WHEN** a mention "Met Cosmo" is in a journal for 2026-01-02, was written on 2026-01-03, in a note created on 2026-01-04
- **THEN** it is listed on 2026-01-02; without the journal on 2026-01-03; with only the note's creation on 2026-01-04

#### Scenario: a dated fact about this note in another note

- **WHEN** the note "Family" holds a line linking Cosmo that reads "lives in Oslo (as of 2025-03-03)" with "earlier: lives in Rome (as of 2023-02-02)" under it
- **THEN** Cosmo's timeline lists "lives in Rome" on 2023-02-02 as an earlier value and "Cosmo lives in Oslo" on 2025-03-03, both "In Family"

### Requirement: A bare link and an agent's stamp are not mentions

A line that is only a link to this note SHALL be listed only when it is in a journal, on the journal's day, shown as the journal's title. In any other note such a line files the note and MUST NOT be listed. A mention whose text starts "Edited via MCP by " MUST NOT be listed.

#### Scenario: an index note

- **WHEN** the note "Index of people" holds a line that is only a link to Cosmo
- **THEN** Cosmo's timeline has no entry from "Index of people"

#### Scenario: a bare link in a journal

- **WHEN** the journal for 2026-01-02 holds a line that is only a link to this note
- **THEN** the timeline has an entry on 2026-01-02

### Requirement: A mention names the notes it links

A mention's text SHALL be the linking block's own lines with each link to a note replaced by that note's current title and the markdown marks removed. When the block's lines cannot be found in the index's preview of it, the block's plain text is used, with spaces where the links were. A mention that is a database block is shown as the database's name. In the note's own lines a link shows its own title when it was given one, else the linked note's current title.

#### Scenario: links named by their current titles

- **WHEN** a to-do reads "Took [Old title] to the [Old title] (as of 2026-05-01)", its links pointing at notes now titled "Cosmo" and "City *zoo*"
- **THEN** the mention reads "Took Cosmo to the City *zoo* (as of 2026-05-01)"

#### Scenario: a neighbour that is only a link

- **WHEN** the preview holds a line that is only a link, then "- Called [Cosmo] after dinner"
- **THEN** the mention reads "Called Cosmo after dinner"

### Requirement: Entries are grouped by day, oldest first

The timeline SHALL show one heading per day, oldest day first, with that day's entries under it. Within a day the order is: earlier values with no date of their own, then earlier values, then facts, then mentions; entries of the same kind keep the order of the note's lines, the note's own before those of other notes.

#### Scenario: facts, earlier values and a mention

- **WHEN** the note has "Cosmo started school (as of 2026-09-01)" and the fact "Cosmo is 7 (as of 2026-10-02)" with earlier values dated 2025-09-01 and 2024-09-01, and a journal for 2026-05-10 says "Zoo with Cosmo"
- **THEN** the days read 2024-09-01, 2025-09-01, 2026-05-10, 2026-09-01, 2026-10-02

### Requirement: An entry opens its line

Clicking an entry SHALL open the note the line is in, at `/<note id>?mode=<page or edgeless>&blockIds=<block id>`, so the line is shown. A mention in a database row opens the database block, and a mention in a note that is only on the canvas opens that canvas note in `edgeless` mode. A line of the note itself that is only on the canvas opens at its own block in `edgeless` mode.

#### Scenario: a mention in another note

- **WHEN** the person clicks the entry "Zoo trip with Cosmo went well", which is in "Family"
- **THEN** "Family" opens and the address carries `blockIds=`

### Requirement: The timeline follows edits

The note's own lines SHALL be read again 300 ms after the last change to its blocks, and the mentions SHALL follow the search index as it changes, without reopening the tab.

#### Scenario: a fact typed into the note

- **WHEN** the tab shows the empty message and the person types "Flora moved to Lima (as of 2025-05-05)" in the note
- **THEN** the timeline shows one entry, "Flora moved to Lima", and the empty message is gone

### Requirement: Loading, failure and empty states

The tab SHALL read "Reading the notes that link here…" until the mentions have been read, and "Couldn't read the notes that link here. Close and reopen this tab to try again." when reading them fails; the note's own facts are listed in both cases. Once read, with nothing to list, it SHALL read "No dated facts or mentions yet." and a hint to end a line with "(as of 2026-10-02)" or link to the note.

#### Scenario: a new note

- **WHEN** the tab is opened on a note with no dated lines and no links to it
- **THEN** it reads "No dated facts or mentions yet."

### Requirement: At most 1,000 mentions are read

The tab SHALL read at most 1,000 blocks that link the note. When the mentions read from other notes are fewer than the index's count of blocks linking the note, it SHALL read "Shows <shown> of <total> mentions.", which takes the place of the empty message when there is nothing to list.

#### Scenario: more mentions than the limit

- **WHEN** the index reports 1,200 blocks linking the note and returns 1,000
- **THEN** the tab reads "Shows 1000 of 1200 mentions."

### Requirement: A mention in a note the person may not read is hidden

An entry whose line is in a note the person has no read access to SHALL show "No access" in place of the line and its details, and MUST NOT be a link. The entry keeps its place under its day.

#### Scenario: a mention in a private note

- **WHEN** a mention is in a note the person cannot read
- **THEN** its entry shows only "No access" and a click on it opens nothing
