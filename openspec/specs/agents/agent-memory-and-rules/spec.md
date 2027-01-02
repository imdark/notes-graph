# agent-memory-and-rules Specification

## Purpose
What an agent run is told beyond its task, and what it leaves for later runs. All of it lives in notes the person can read and edit: facts about the user in subject notes linked under "Agent memory", lessons on how a kind of task is done in notes linked under "Agent lessons", the user's own rules in a note titled "Agent rules" (with sections that apply only to some projects, tags or agents), and goals as to-dos tagged `#goal`. When a run is claimed the server adds the rules, the facts and lessons that bear on the task, and the open goals to the run's system prompt. When a run ends the server reads it once and edits the memory notes.

## Requirements

### Requirement: Memory is kept in notes linked under two root notes

The server SHALL treat the note titled "Agent memory" as the root of facts and the note titled "Agent lessons" as the root of lessons, matching the title without regard to case and taking the most recently updated when there are several. The notes a root links to SHALL be its subject notes (facts) or task-kind notes (lessons), named by their titles; at most the first 60 linked notes SHALL be read. Roots and notes SHALL be read as the person who started the run: one they may not read is left out.

#### Scenario: roots the starter cannot read

- **WHEN** a run ends and its starter may read neither the "Agent memory" note nor the "Agent lessons" note
- **THEN** nothing is written to memory

#### Scenario: links in either form

- **WHEN** the root links one note as `/workspace/<id>/<docId>` and another as `LinkedPage:<docId>`
- **THEN** both are read as memory notes, and a link to the root itself is not

### Requirement: Every line of a memory note is a fact unless it is structure

In a memory note the server SHALL read each line as one fact, without its list marker, except blank lines, headings, block quotes, code fence markers, horizontal rules, lines that are only a link, and indented `earlier:` lines. A fact's date SHALL be read from a trailing `(as of YYYY-MM-DD)`, which may also hold `said` or `inferred` and `seen N times`. Two wordings SHALL count as the same fact when they differ only in case, date, markup, trailing punctuation or a leading `<subject>:`.

#### Scenario: a note a person edited

- **WHEN** a subject note holds a heading, two list items, a plain line and an "Edited via MCP by" quote
- **THEN** the two list items and the plain line are its facts

#### Scenario: text inside a code fence

- **WHEN** a note holds a fenced code block of two lines
- **THEN** the two fence markers are skipped and the lines between them are read as facts

#### Scenario: a line that starts "Earlier:" at the left margin

- **WHEN** a note holds the unindented line "Earlier: lived in Porto"
- **THEN** it is read as a fact, not as an earlier value

### Requirement: A server setting turns memory off

The server SHALL save and recall memory only while the setting `registry.agentMemory` (environment variable `NOTESGRAPH_AGENT_MEMORY`) is true, which is its default. With it false, no run is read when it ends and nothing is added to a claimed job's prompt from the memory notes or the goals.

#### Scenario: memory is off

- **WHEN** `registry.agentMemory` is false and an agent job is claimed
- **THEN** its system prompt has no facts, lessons or goals section

### Requirement: A finished run is read for memory only when a person started it on an agent

When a job ends the server SHALL read it for memory only if it is not an automation job, its model has an agent profile, it has a starter, and it has a log, a result or an answered question. It SHALL do nothing on a server with no copilot. Runs of one workspace SHALL be read one at a time, and a failure SHALL be logged without failing or changing the run.

#### Scenario: an automation run ends

- **WHEN** a job of kind `automation` finishes
- **THEN** memory is not touched

#### Scenario: two runs end together

- **WHEN** two runs of one workspace end at the same moment
- **THEN** the second is read after the first, so the same root or subject note is not created twice

### Requirement: A short gate decides whether a run is worth reading

Before the extraction the server SHALL ask the model one yes/no question on whether the run could change memory, showing it only the first 2,000 characters of the task and of the final answer. Only the answer `no` SHALL skip the extraction; any other answer, or a gate that fails, SHALL let it run. The gate SHALL be skipped, and the run read, when the person answered a question, sent the run a message, or the final answer contains the word "lesson" or "lessons".

#### Scenario: the gate says no

- **WHEN** the gate answers `no` for a run with no answered question
- **THEN** the extraction is not run and no note is written

#### Scenario: the gate fails

- **WHEN** the gate call throws, or answers something other than `yes` or `no`
- **THEN** the extraction runs

#### Scenario: the run reports on its lessons

- **WHEN** a run's final answer says which lessons it applied
- **THEN** the gate is not asked and the extraction runs

### Requirement: The extraction reads a bounded record of the run with secrets blanked

The extraction SHALL be shown today's date, the task (title and the first 4,000 characters of the instructions), the questions with their answers, the first 4,000 characters of the final answer, and the last 12,000 characters of the log, with anything the secret scan finds blanked. It SHALL also be shown the facts and the lessons already kept, each line under an id (`F1`, … and `L1`, …), up to 6,000 characters of each, keeping the latest lines whole; lessons without their feedback counts.

#### Scenario: a token in the log

- **WHEN** a run's log holds a GitHub token
- **THEN** no prompt sent to the model contains the token

#### Scenario: a long listing

- **WHEN** the facts already kept are longer than 6,000 characters
- **THEN** the earliest lines are left out and have no id, so they cannot be edited

### Requirement: The extraction answers with edits to single lines

The extraction's reply SHALL be three lists: `facts` and `lessons`, each entry an `op` of `append`, `replace` or `remove` with a `target` line id, a `text` and an `evidence` quote (facts also a `subject`, a `source` of `said` or `inferred` and a `quote`; lessons a `domain` and `appliesTo`), and `feedback`, each a lesson id with an `outcome` of `applied`, `not_fit` or `corrected`. A line no entry names SHALL NOT be changed. If any entry is invalid, the whole reply SHALL change nothing.

#### Scenario: one invalid entry

- **WHEN** a reply holds a valid fact and an entry with the op `rewrite`, a target `F9` that was not listed, a lesson id on a fact, one line edited twice, an empty text, an empty subject, the source `guessed` or the outcome `loved it`
- **THEN** nothing is written, the valid fact included

#### Scenario: a lesson the reply leaves out

- **WHEN** a reply corrects one lesson and does not mention another
- **THEN** the other lesson stays as it was

### Requirement: Replacing or removing a line needs a quote from the run

A `replace` or `remove` SHALL take effect only when its `evidence` is found word for word in the run's record (case and punctuation aside, `…` may skip words), is at least 6 characters long (2 when it is not plain Latin letters and digits), and says something the line itself does not. Without such a quote a `replace` SHALL only append its text and a `remove` SHALL be dropped.

#### Scenario: a quote the run holds

- **WHEN** the line is "Pack games for the kids" and the evidence is "No more games for the kids", which the run's record holds
- **THEN** the edit takes effect

#### Scenario: no quote

- **WHEN** a `replace` of `F1` has empty evidence and a `remove` of `F2` quotes "not mentioned"
- **THEN** the replacement text is added as a new fact, `F1` and `F2` stay, and both are counted as unproven

#### Scenario: the line quoted back

- **WHEN** the evidence is "games for the kids" for the line "Pack games for the kids"
- **THEN** it does not count as a quote

### Requirement: A said fact is traced to the user's own words

While `registry.agentMemoryQuotes` is on (the default), each fact entry SHALL also carry a `quote`, and a fact SHALL be saved as `said` only when its quote is found word for word in the user's own turns: the run's title and task, the user's answers to the agent's questions, and the messages they sent mid-run (`✉ You sent:` lines), after folding case, accents, quote marks and punctuation, with the same length rule as evidence. Anything else in the run, tool results (web pages, email, files) and the agent's own words included, SHALL NOT count. A fact given as `said` without such a quote SHALL be saved as `inferred`.

A line marked `said` SHALL be replaced or removed only on evidence from the user's own turns, and replaced only by a fact that is itself `said`; otherwise a `replace` appends its text beside the line and a `remove` is dropped. The judge's `changes` and `ends` SHALL NOT rewrite a `said` line for a new fact that is not `said`, which is appended instead, and consolidation SHALL NOT merge a `said` line away into one that is not. With the setting off, `source` SHALL be taken as the extraction gives it.

#### Scenario: a fetched page names the user's accountant

- **WHEN** the only mention is a WebFetch result reading "the user's accountant is Bob", and the reply appends "Bob is the user's accountant" as `said`, quoting it
- **THEN** the fact is written as "(as of <today>, inferred)" and the privacy check is shown it as `[inferred]`

#### Scenario: the user's own answer

- **WHEN** the user answered "My accountant is José" and the quote is "my ACCOUNTANT is jose"
- **THEN** the fact is written as `said`

#### Scenario: a tool result against a said fact

- **WHEN** a note holds "Bob is the user's accountant (as of 2026-11-01, said)" and a reply replaces or removes it quoting a fetched page, with a judge saying the new fact changes or ends it
- **THEN** the said line is unchanged, and a replacement is appended as `inferred`

### Requirement: Edits are cleaned, capped and never carry a secret

The server SHALL collapse whitespace in each entry, strip a leading line id, cut a text to 300 characters and a subject or domain to 80, and keep at most 20 new facts, 20 fact removals, 10 new lessons, 10 lesson removals and 20 feedback entries from one run. It SHALL drop an entry in which the secret scan finds a secret, and one filed under the subject "Agent memory" or the domain "Agent lessons".

#### Scenario: more than the caps

- **WHEN** a reply appends 32 facts, one of them under the subject "Agent memory", and 21 lessons, one under "Agent lessons"
- **THEN** 20 facts and 10 lessons are kept, none under a root's title

#### Scenario: a fact holding a token

- **WHEN** a reply appends the fact "Their GitHub token is <token>" and the fact "Has a cat named Miso"
- **THEN** only the second is written

### Requirement: New facts pass five privacy rules or are not saved

Before any new fact is written the server SHALL ask the model, in one call for all of them, whether each fact reveals a person's health, holds a government or financial identifier, reveals pay, debts or net worth, quotes a private message word for word, or is inferred and states a person's job title, role or employer. A fact with any yes SHALL be dropped. When the check cannot be run, or does not answer every rule for every fact, no new fact SHALL be saved from that run. Lessons are not checked.

#### Scenario: one fact per rule

- **WHEN** a run proposes six facts and the check says yes to one rule for five of them
- **THEN** only the sixth, "Has a cat named Miso", is written

#### Scenario: the check is unavailable

- **WHEN** the privacy call fails
- **THEN** no fact is added and no subject note is created, while the run's lessons are still written

#### Scenario: nothing to check

- **WHEN** a run proposes no new fact
- **THEN** no privacy question is asked

#### Scenario: a correction the check drops

- **WHEN** a run replaces a fact with a quote from the run and the check says yes to a rule for the new wording
- **THEN** the old fact stays as it was

### Requirement: A new fact is written dated, with where it came from

A new fact SHALL be written as a list item ending `(as of <date>, <source>)`, where the source is `said` or `inferred` when known and the date is the day the extraction gave when that is a real day not after today, and today otherwise. A fact SHALL be appended below the note's facts and above a trailing "Edited via MCP by" stamp, and SHALL NOT be added when the note already says it.

#### Scenario: said today

- **WHEN** the fact "Lives in Vancouver" arrives with no date on 2026-11-28
- **THEN** it is written as "Lives in Vancouver (as of 2026-11-28)", with `, said` after the date when the user said it

#### Scenario: a date to come

- **WHEN** a fact arrives dated 2027-09-01 or 2025-13-45 on 2026-11-28
- **THEN** it is written as of 2026-11-28

### Requirement: Facts are filed by subject, in a note the starter may edit

The server SHALL add a fact to the memory note whose title is its subject, without regard to case, only when the starter may update that note. For a subject with no note it SHALL create a note titled with the subject, holding the facts, and link it under "Agent memory", first creating that root with an explanatory line when it is missing and the starter may create notes in the workspace. Nothing SHALL be deleted from a subject that has no note.

#### Scenario: a new subject

- **WHEN** a run yields a fact about a subject with no note
- **THEN** a note titled with the subject is created and linked under "Agent memory"

#### Scenario: a note the starter cannot edit

- **WHEN** the starter may read a subject note but not update it
- **THEN** that note is left as it is

### Requirement: A run cannot erode a note

The server SHALL refuse all of a run's removals from one note, keeping its additions, when the removals exceed the additions by 2 or more or number more than half of what the note holds. The same rule SHALL hold for lessons.

#### Scenario: an extraction that would empty a note

- **WHEN** a note holds 10 facts and a run removes 2 and adds none
- **THEN** no fact is removed

#### Scenario: most of a note removed, one fact added

- **WHEN** a note holds 4 facts and a run removes 3 and adds "Started grade 2", said by the user, on 2026-11-28
- **THEN** no fact is removed and "- Started grade 2 (as of 2026-11-28, said)" is added

#### Scenario: a correction

- **WHEN** a note holds 4 facts and a run removes one and adds one
- **THEN** both go through

#### Scenario: a note's only fact

- **WHEN** a note holds one fact and a run removes it
- **THEN** the removal is refused, since one is more than half of one

### Requirement: A new fact is judged against the note's facts before it is added

When a note already holds facts and a new fact is not one of them word for word, the server SHALL ask the model what the new fact does to each existing one: `unrelated`, `repeats`, `changes` or `ends`. A repeat SHALL be counted on the existing line as `seen N times`, moving its date on and marking it `said` when the user said it. A fact that is absorbed this way SHALL NOT also be appended. An invalid judgment SHALL touch no existing fact on the model's word.

#### Scenario: a repeat in other words

- **WHEN** the note holds "… (as of 2026-01-01)" and the same thing arrives reworded on 2026-12-26, said by the user
- **THEN** the line ends "(as of 2026-12-26, said, seen 2 times)" and nothing is appended

#### Scenario: an invalid judgment

- **WHEN** the judge names an id that was not listed
- **THEN** none of its verdicts are used

### Requirement: The later-stated value is current and earlier values are kept under it

When a new fact changes an existing one, the server SHALL make current the value with the later `as of` date (the new one when the dates are equal) and write the other as an indented `- earlier: …` line under it, newest first, each wording once, at most three. An older statement SHALL NOT overwrite or delete a newer fact, even when the extraction asked to delete it. Earlier lines SHALL NOT be recalled as facts, SHALL NOT be merged, and SHALL be removed with their fact.

#### Scenario: a newer value

- **WHEN** the note holds "Plays piano on Tuesdays (as of 2026-04-01, said)" with an earlier "Mondays" under it and "Plays piano on Thursdays (as of 2026-12-26, said)" arrives
- **THEN** Thursdays is the fact, with Tuesdays and Mondays as earlier lines under it, and nothing is appended or deleted

#### Scenario: an older value arrives late

- **WHEN** the note holds a value as of 2026-10-02 and a different value as of 2025-09-01 arrives
- **THEN** the 2026 value stays the fact and the 2025 value is written under it as earlier

#### Scenario: a fourth earlier value

- **WHEN** a fact with three earlier values changes again
- **THEN** the oldest earlier value is dropped

### Requirement: A fact that ended is rewritten, within a limit

When the judge says a new fact ends an existing one, the server SHALL rewrite that line with the judge's past-tense text, dated as the new fact, unless the existing line was stated later, in which case it stays and the new fact is written under it as earlier. The new fact SHALL also be appended unless the judge said it adds nothing. Ends that would rewrite more than half of a note's facts and more than two SHALL all be refused, and the new fact appended instead.

#### Scenario: a fact and what depended on it end

- **WHEN** a note holds four facts dated 2026-09-01 to 2026-10-02, and a fact said on 2026-12-20 ends the first two, the judge giving each a past-tense text and saying the new fact adds nothing
- **THEN** the first two lines carry the judge's texts ending "(as of 2026-12-20, said)", the other two are unchanged and nothing is appended

#### Scenario: an end stated before the fact was last stated

- **WHEN** a note holds a fact as of 2026-09-01 and a fact dated 2026-06-30 is judged to end it
- **THEN** the fact stays and the 2026-06-30 fact is written under it as an `earlier:` line

#### Scenario: ends across most of a note

- **WHEN** one run's verdicts end three of a note's four facts
- **THEN** no line is rewritten and the new fact is added

### Requirement: Without a judge only exact repeats and proven replacements revise a note

On a server with no copilot judge, or when the judge fails or is invalid, the server SHALL still count a word-for-word repeat, SHALL treat a replacement that quoted the run against a line as a change to that line, and SHALL append every other new fact as it is.

#### Scenario: the note's only fact is corrected

- **WHEN** a note holds only "Lives in Porto (as of 2026-01-01)", a run replaces it with "Lives in Lisbon" quoting the user, and the judge gives no verdict on that line
- **THEN** the note reads "Lives in Lisbon (as of <today>, said)" with "earlier: Lives in Porto (as of 2026-01-01)" under it

#### Scenario: no judge, a new fact

- **WHEN** no judge is available and a fact arrives that the note does not hold word for word
- **THEN** it is appended, and one the note holds word for word is counted as seen again

### Requirement: Repeats are merged as a note is written

Writing a memory note, the server SHALL drop a line another line says in full: the same wording under another date (keeping the newer), a line a longer one starts with, or a line of 4 or more words all found in a longer one. It SHALL NOT merge a line that has earlier values, and SHALL merge nothing in a pass where lines dropped for anything but equal wording are over half of the note's. A lesson note SHALL be merged the same way above its "Retired" heading, never its "Applies to:" line.

#### Scenario: the same fact under two dates

- **WHEN** a note holds one fact dated 2026-01-01 and again dated 2026-10-02
- **THEN** the 2026-01-01 line is dropped

#### Scenario: short facts

- **WHEN** a note holds "Eats fish" and "Eats no fish now"
- **THEN** both stay: the 4 words are distinct words, and words of fewer than 3 letters and common words such as "the", "and" or "user" are not counted

### Requirement: A note edited while it was being read is not written over

The server SHALL write a memory note with the revision it read it at. When the note changed in between, the write SHALL be refused, the person's edit kept, that note's changes dropped for this run, and the other notes still written.

#### Scenario: an edit during the extraction

- **WHEN** a person edits one subject note while a run is being read and the run has facts for it and for another note
- **THEN** the edited note keeps the person's text and the other note is written

### Requirement: Lessons are kept by kind of task

A new lesson SHALL be appended, dated, to the lesson note whose title is its domain, or to a new note titled with the domain, opened with an `Applies to: <phrases>` line when the extraction gave phrases, and linked under "Agent lessons". A proven replacement SHALL be written where the old line was, keeping its marker and indent. A lesson note's triggers SHALL be its title and the comma- or semicolon-separated phrases of its `Applies to:` (or `Applies when:`) line.

#### Scenario: a corrected lesson

- **WHEN** a run corrects one lesson with a quote from the run
- **THEN** the new wording is written on the old line and every other line of the note stays

#### Scenario: a new kind of task

- **WHEN** a run yields a lesson for the domain "Trip planning" with `appliesTo` "trip, travel" and no such note exists
- **THEN** a note "Trip planning" starting "Applies to: trip, travel" is created and linked under "Agent lessons", which is created first when the workspace has none

### Requirement: Lesson feedback is counted and a lesson that never fits is retired

For each lesson a run reported on, the server SHALL add one to that outcome's count after the lesson's date, e.g. `(applied 1, did not fit 2)`, once per run. A lesson that reaches three "did not fit" with no "applied" SHALL move under the note's `## Retired` heading, created with an explanatory line when missing. Lessons under that heading SHALL be kept, SHALL NOT be recalled, and SHALL NOT be added again; one moved back by hand SHALL NOT be retired by the next "did not fit".

#### Scenario: three runs say it did not fit

- **WHEN** three runs report "Pack games for the kids" as `not_fit`
- **THEN** the line reads "… (did not fit 3)" under "## Retired" and later trip runs are not given it

#### Scenario: applied once

- **WHEN** a lesson was applied once and then did not fit three times
- **THEN** it is not retired

### Requirement: A claimed run is told the facts that bear on its task

When an agent job with a starter is claimed, the server SHALL add to its system prompt a section of facts from the starter's memory notes: first those sharing words with the job's title and instructions (a subject named in the task counts double), then the most recent, each once, at most 20 facts and 2,000 characters. The section SHALL tell the agent not to look these up or ask them again. With no fact there SHALL be no section, and a failure SHALL leave the prompt as it was.

#### Scenario: a task that names a subject

- **WHEN** the task mentions a subject that has a memory note
- **THEN** that note's facts come first in the section, each line starting with its subject

#### Scenario: memory cannot be read

- **WHEN** reading the memory notes fails
- **THEN** the job is claimed with its prompt unchanged

### Requirement: A claimed run is given every lesson for its kind of task

The server SHALL add a lessons section for each lesson note with a trigger phrase all of whose words are in the task (plural, `-ing` and `-ed` endings aside), most matching phrases first. A matched note's lessons SHALL all be given, in the note's order, up to 2,000 characters in all; a note too long loses its oldest lessons. For a note left out whole or in part the section SHALL say how many lessons remain and its docId, for at most 5 notes.

#### Scenario: a trip task

- **WHEN** the task is about a trip and the note "Trip planning" has the triggers "trip, travel"
- **THEN** every lesson above its "Retired" heading is in the prompt under "Trip planning:"

#### Scenario: a note too long for the room

- **WHEN** a matched note holds 2,500 characters of lessons and a new one was just appended
- **THEN** the newest lessons are given and, under "Not all lessons fit here:", a line reads "- N more lessons in "<title>" (docId <id>): read it before starting."

#### Scenario: more than five notes left short

- **WHEN** seven matched notes are left out whole or in part
- **THEN** five are named and a last line reads "- 2 more lesson notes matched this task: find them under "Agent lessons"."

### Requirement: A claimed run is told the user's open goals

The server SHALL add a goals section listing the open to-dos tagged `#goal` in notes the starter may read: at most 12, from at most 100 found in the block index, each without its `#tags`, `#key:value` properties and a leading `TODO`, `DOING` or `IN-PROGRESS`, cut to 200 characters, followed by `(#goal:<name>)` when the goal carries `#id:<name>`. A to-do with no status, or `done`, `cancelled` or `canceled`, SHALL NOT be listed. With no index, or a failed search, there SHALL be no goals.

#### Scenario: a named goal

- **WHEN** the workspace holds the open to-do "TODO Run a half marathon by June #goal #id:marathon"
- **THEN** the prompt lists "- Run a half marathon by June (#goal:marathon)" under "The user's active goals, from their #goal to-dos:", and tells the agent to tag a task that serves a goal with the goal's `#goal:<name>` and not to create tasks just to serve a goal unless asked

#### Scenario: a goal that is done

- **WHEN** a `#goal` to-do has the status `done`
- **THEN** it is not listed

### Requirement: The user's Agent rules note is added to every claimed run

The server SHALL append to a claimed agent job's system prompt, after the profile's own text and before recalled memory, the text of the workspace note titled "Agent rules" (case ignored): the first such note outside the trash that the starter may read and that has text. It SHALL be wrapped in `<agent-rules>` after a sentence saying the rules take precedence over built-in conventions. A job with no starter SHALL read the note unchecked. No note, an empty one or a failed read SHALL add nothing.

#### Scenario: a rules note

- **WHEN** the note holds "- Research notes go under "Research"." and a `claude-code` job is claimed
- **THEN** its system prompt holds that line inside `<agent-rules>`, after the profile's own text

#### Scenario: the note is in the trash

- **WHEN** the only "Agent rules" note is in the trash
- **THEN** nothing is added

#### Scenario: several notes of that title

- **WHEN** three notes are titled "Agent rules": one the starter may not read, one that is empty and one with text
- **THEN** the one with text is used; the notes are tried in the order of their ids

#### Scenario: a job of no agent model

- **WHEN** a job whose model has no profile is claimed
- **THEN** it gets no rules

### Requirement: The rules text is capped at 8,000 characters

After the sections for other runs are left out, the server SHALL hand a run at most the first 8,000 characters of the rules, followed by "[the rest of the note was cut]" when it cut any.

#### Scenario: a long note

- **WHEN** the note holds 8,500 characters that apply to the run
- **THEN** the run gets 8,000 of them and the line saying the rest was cut

### Requirement: Sections headed "For project, tag or agent" reach only matching runs

A heading `For project: <names>`, `For tag: <names>` or `For agent: <names>` (singular or plural, any case, names comma-separated) SHALL scope its section, which runs to the next heading of the same or a higher rank. A scoped section SHALL be kept only when one of its names matches the run, and a section nested in another only when both match. Names SHALL match ignoring case, a leading `#` and the difference between spaces, `-` and `_`. Headings in code fences SHALL be plain text.

#### Scenario: no context

- **WHEN** a run has no project, tag or agent that matches
- **THEN** it gets only the unscoped text

#### Scenario: a project written another way

- **WHEN** the note has "## For project: notes-graph" and the run is in the project "Notes Graph"
- **THEN** the section and the lower headings in it are kept

#### Scenario: a nested section

- **WHEN** "### For agent: Researcher" sits inside "## For tag: mobile, #android" and the run has the tag `Android` but another agent
- **THEN** the tag section is kept without the nested agent section

#### Scenario: a note that is all scoped

- **WHEN** every line of the note is in a section that does not match
- **THEN** nothing is added to the prompt

### Requirement: A run is told when scoped sections were included

When at least one scoped section matched the run, the text before the rules SHALL add: "Sections headed "For project/tag/agent: …" were included because they match this run; sections for other projects, tags or agents were left out." It SHALL NOT be added when no scoped section matched.

#### Scenario: a matching tag section

- **WHEN** the note has a "For tag: mobile" section and the run has the tag `mobile`
- **THEN** the prompt holds that sentence and the section

#### Scenario: only unscoped rules

- **WHEN** the note is the single line "* w1"
- **THEN** the prompt holds the rule without that sentence

### Requirement: A review quotes the rule behind a finding or calls it an opinion

Whenever the rules are added to a prompt, the text before them SHALL tell the agent how to back what it finds when it reviews work: a finding that something should be different has the rule it rests on under it, copied exactly, on one line as `Agent rule: "…"`, or starts with "OPINION:" when no rule says it. A finding of fact SHALL need neither, and shows its evidence.

#### Scenario: any run with rules

- **WHEN** an agent job is claimed and the "Agent rules" note has text for it
- **THEN** its prompt holds that instruction just before `<agent-rules>`

### Requirement: A rule quoted in a reported answer is checked against the note

When a runner reports an answer, the server SHALL look for each `Agent rule:` label that starts a line (after list, quote or emphasis marks) or is followed by a quotation mark. Unless the quote is found in the rules that apply to the run, the label SHALL be replaced by `OPINION (not a line in the "Agent rules" note):`, leaving the other words. The answer SHALL be saved unchanged when there is no readable note or the check fails.

#### Scenario: an exact quote

- **WHEN** the note holds "* Commit after each step that passes." and the answer has the line `Agent rule: "Commit after each step that passes."`
- **THEN** the line is saved as it is

#### Scenario: a made-up rule

- **WHEN** the answer has the line `Agent rule: "Never commit on a Friday."` and no rule says that
- **THEN** it is saved as `OPINION (not a line in the "Agent rules" note): "Never commit on a Friday."`

#### Scenario: a rule of another project

- **WHEN** a run in the project atlas quotes a line from the section "For project: borealis"
- **THEN** the line is relabelled as an opinion

#### Scenario: the note cannot be read

- **WHEN** the answer quotes a rule and the note is missing or fails to load
- **THEN** the answer is saved unchanged

#### Scenario: a finding with neither label

- **WHEN** an answer says something should be different with no `Agent rule:` and no "OPINION:"
- **THEN** it is saved as it is; the server does not detect it

### Requirement: A quoted rule matches in its words and their case

A quote SHALL count as found when it is at least 12 characters long and lies within one line of the rules. Markdown emphasis, backslashes, quotation mark style and repeated spaces SHALL NOT count as a difference; case and wording SHALL.

#### Scenario: emphasis in the note

- **WHEN** the note holds "Open a file with the **Read** tool before you Edit it" and the answer quotes "Open a file with the Read tool"
- **THEN** the quote is found

#### Scenario: two rules joined

- **WHEN** a quote runs from the end of one rule into the next
- **THEN** it is not found

### Requirement: A run's projects, tags and agent are read from the job

For the scoped sections the server SHALL take the run's agent from the job's agent name and id; its projects from the project the job's note is in and from each `Project: <name> (projectId: <id>)` line of the job's context; and its tags from the inline `#tag`s of the context (not `#key:value` properties) and the tags on the job's note. What cannot be read SHALL be left out without failing the claim.

#### Scenario: a task under a project in a journal

- **WHEN** a job's context holds "Project: Atlas (projectId: p1)" and "#mobile", and its note carries the tag `android`
- **THEN** sections for the project Atlas and for the tags mobile and android apply

### Requirement: Runs in the app read the same rules note

A run that executes in the app (on-device, server copilot or server research) SHALL read the note titled "Agent rules" outside the trash from the open workspace, wait at most 3 seconds for it to load, and add it to its prompt with the same wording, cap and scoped-section rules. A run SHALL go without the rules when the note is missing, empty or does not load in time.

#### Scenario: the note does not load

- **WHEN** the rules note has not loaded 3 seconds after the run asked for it
- **THEN** the run starts without rules

### Requirement: The Agents settings open the rules note, creating it when missing

"Edit agent rules" in the Agents settings SHALL open the workspace's "Agent rules" note. When there is none it SHALL first create one with four headed lists: "About this note", "Remembering facts", "Tasks" and "Writing", the first of which explains the scoped headings.

#### Scenario: no rules note yet

- **WHEN** a user presses "Edit agent rules" in a workspace with no such note
- **THEN** a note titled "Agent rules" with the four sections is created and opened
