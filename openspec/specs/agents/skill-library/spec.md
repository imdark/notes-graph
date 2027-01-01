# skill-library Specification

## Purpose
The skills an agent can be given beyond the built-in catalog, and how each kind reaches a run. A workspace has a skill library: Claude Code skills (a folder with a `SKILL.md`) and agent files imported from a GitHub repository at one commit, each analysed by an agent run for the programs it needs, where it can run and the permissions it asks for, so a person can install what it needs on a device and approve permissions once. A note titled "Skill: <name>" is a skill too. A job names a library skill as `library:<id>` and a skill note as `note:<docId>`. Runs in the app read their skills as text. Every skill call a run makes is recorded, and the calls for skills no run had are reported.

## Requirements

### Requirement: The library is read by workspace members and changed by those who may change its settings

The library's endpoints live under `/api/registry/workspaces/:workspaceId/library`. Reading (`GET /`, `GET /:id/SKILL.md`, `GET /:id/file`) SHALL need the right to read the workspace. Previewing, importing, analysing, approving permissions, preparing a device and removing SHALL also need the right to change the workspace's settings. On a server with the registry off every one SHALL answer 404.

#### Scenario: a member without the settings right

- **WHEN** a member who may read the workspace but not change its settings posts to `/library/import`
- **THEN** the request is refused and nothing is imported

### Requirement: The library lists its items with their analysis

`GET /library` SHALL answer `{items}`, agents before skills and each kind by name. Each item carries `id`, `ref` (`library:<id>`), `kind`, `name`, `description`, `source`, `files` (the paths of its other files), `analysis`, `analysisState` (`none`, `running`, `done` or `failed`), `analysisJobId`, `analysisError`, `analyzedAt`, `approvedPermissions`, `approvable`, `createdAt` and `updatedAt`. An agent item SHALL also carry `agent` with its `tools`, `model` and `instructions`.

#### Scenario: an imported agent file

- **WHEN** an agent file with `tools: Read, Grep`, no `model` and the body "You review code." is imported and the library is listed
- **THEN** its item carries `agent` with tools `Read` and `Grep`, an empty `model` and the instructions "You review code."

### Requirement: Only a GitHub repository link is accepted

A link SHALL be read as a GitHub repository when it is `owner/repo`, `https://github.com/owner/repo` (with or without `www.`, `.git`, a query or a fragment), `git@github.com:owner/repo.git`, or a `/tree/…` or `/blob/…` link into one. Anything else, including another host, another kind of GitHub page and a path holding `..`, SHALL be refused with "Paste a GitHub repository link, like https://github.com/owner/repo or a /tree/ link into one."

#### Scenario: links that read

- **WHEN** the link is `https://github.com/o/r/tree/release/1.2/skills/pdf?x=1#top`
- **THEN** it reads as repository `o/r` with `release/1.2/skills/pdf` to be split into a ref and a path

#### Scenario: links that do not

- **WHEN** the link is on another git host, is `https://github.com/o/r/issues/3`, or is `just-a-name`
- **THEN** it is refused

### Requirement: A link is read at one commit

The server SHALL resolve a link to one commit and read the file list and every file at that commit: the default branch's head for a bare repository link; otherwise the first split of what follows `/tree/` into ref and path, trying refs of 1 to 4 segments, that GitHub knows. An import that carries `sha` (40 lowercase hex characters, else 400 "sha must be a commit SHA") SHALL read at that commit instead, so what was previewed is what is imported.

#### Scenario: a ref with slashes

- **WHEN** a link holds `release/1.2/skills` after `/tree/`
- **THEN** `release` with path `1.2/skills` is tried first, then `release/1.2` with path `skills`, then `release/1.2/skills` with no path

#### Scenario: an unknown ref

- **WHEN** the repository exists but no reading of the ref does
- **THEN** the request fails with "<owner>/<repo> has no branch, tag or commit "<first segment>"."

### Requirement: GitHub is read with the workspace's token when it has one

GitHub requests SHALL carry the workspace's `GITHUB_TOKEN` secret, else the server's own GitHub token, else no token, and SHALL time out after 20 seconds. A missing or unreachable repository, a rate limit, a refused token and any other GitHub failure SHALL each be answered as a 400 with a sentence saying which, naming the `GITHUB_TOKEN` secret where adding one would help.

#### Scenario: a private repository with no token

- **WHEN** the repository cannot be seen and the workspace has no token
- **THEN** the error says GitHub has no such repository or it is private, and to add a `GITHUB_TOKEN` secret to import from a private one

#### Scenario: rate limited with no token

- **WHEN** GitHub answers 429, or 403 with no requests remaining, and no token was sent
- **THEN** the error is "GitHub rate limit reached. Add a GITHUB_TOKEN secret on the Secrets page to raise it."

#### Scenario: rate limited with a token

- **WHEN** GitHub answers 429 and a token was sent
- **THEN** the error is "GitHub rate limit reached; try again in a while."

#### Scenario: a token GitHub refuses

- **WHEN** GitHub answers 401
- **THEN** the error is "GitHub refused the GITHUB_TOKEN secret; it is wrong or expired."

#### Scenario: GitHub cannot be reached or answers something else

- **WHEN** the request fails or times out, or GitHub answers 500
- **THEN** the error starts "GitHub can't be reached:" for the first, and is "GitHub answered 500 for <path>" for the second

### Requirement: Frontmatter is read as simple top-level keys

The server SHALL read a file's frontmatter (between two `---` lines at its top) as top-level keys only: plain and quoted values, `>` and `|` blocks, and lists written as `[a, b]` or as `- a` lines. Nested maps SHALL be skipped. A file with no frontmatter has no keys and its whole text is its body. A list field (`tools`, `allowed-tools`) MAY also be written as one line separated by commas or spaces.

#### Scenario: plain, quoted, folded and list values

- **WHEN** the frontmatter holds `name: pdf-tools`, a `description: >` block of two lines "Fill PDF forms" and "and merge files.", `quoted: 'it''s'`, `allowed-tools: [Bash(qpdf:*), Read]`, a `tools:` list of `- Read` and `- Grep`, and a nested `metadata:` map
- **THEN** the description reads "Fill PDF forms and merge files.", `quoted` reads "it's", the two lists hold their two entries each, and `metadata` is not read

#### Scenario: no frontmatter

- **WHEN** a file is "# Just text"
- **THEN** it has no keys and its body is the whole file

### Requirement: Each folder with a SKILL.md is a skill, with its text files

Under the link's path, every folder holding a `SKILL.md` SHALL be one skill. Its other files are the files of that folder that no deeper skill folder owns, that have a known text extension or name, and that are at most 256 KiB each, up to 40 files and 1 MiB per skill; the rest are counted as left out. Files under `node_modules`, `.git`, `dist`, `build`, `vendor` and `__pycache__` SHALL be ignored. A link to a `SKILL.md` itself means its folder.

#### Scenario: a skill inside a skill

- **WHEN** a repository holds `skills/pdf/SKILL.md` with a script, a reference file, a PNG, a 300 KiB JSON file and an `agents/inner.md`, and `skills/pdf/forms/SKILL.md` with a template
- **THEN** `pdf` has `agents/inner.md`, `reference.md` and `scripts/fill.py` with 2 files left out, and `forms` has `template.txt`

#### Scenario: a link into one folder

- **WHEN** the link points at `skills/b`, or at `skills/a/SKILL.md`
- **THEN** only that skill is found

### Requirement: A markdown file under an agents folder is an agent when it describes itself

A markdown file directly inside a folder named `agents`, outside every skill folder and at most 256 KiB, SHALL be an agent when its frontmatter has a `name` and a `description` and its body is not empty. Its body is the agent's instructions; `tools` and `model` are read from the frontmatter. Any other file there SHALL be left out.

#### Scenario: an agent file and a readme

- **WHEN** `.claude/agents/reviewer.md` has a name, a description, `tools: Read, Grep` and the body "You review code.", and `.claude/agents/notes.md` has no frontmatter
- **THEN** only `reviewer` is offered, with tools `Read` and `Grep`

### Requirement: Items are named and described from their own files

A skill's name SHALL be its frontmatter `name`, else its folder's name, and an agent's its frontmatter `name`, each lowercased with runs of other characters turned into `-`, at most 64 characters. A skill's description SHALL be its frontmatter `description`, else the body's first line that is not a heading; descriptions are cut to 1,024 characters ending in `…`. Of two items of one kind with one name the first by path SHALL be kept, and one link SHALL offer at most 100 items.

#### Scenario: a skill that names itself

- **WHEN** `skills/pdf/SKILL.md` has `name: PDF Tools` and `description: Work with PDFs`
- **THEN** the skill is `pdf-tools`, described "Work with PDFs"

#### Scenario: a skill with no frontmatter

- **WHEN** `skills/video-cut/SKILL.md` is "# Video" and then "Cuts video."
- **THEN** the skill is `video-cut`, described "Cuts video."

### Requirement: A preview lists what a link offers without importing

`POST /library/preview` with `{url}` SHALL answer the repository, ref, commit `sha`, path and the items found: each with its kind, name, description, path, the number of other files, the number left out, and `existing`: `same` when the library holds an item of that kind and name with the same main file and file paths, `changed` when it holds one that differs, else null. It SHALL store nothing.

#### Scenario: a repository with one skill and one agent

- **WHEN** a link is previewed that holds the skill `pdf` with one script and the agent `reviewer`
- **THEN** both are listed with `existing` null, `pdf` with 1 file, and the library is still empty

### Requirement: An import stores the chosen items with their files

`POST /library/import` with `{url, sha?, paths?}` SHALL store each item whose path is in `paths` (all of them with no `paths`): its main file, its other files' text under paths that stay inside the skill folder, and its source (repository, ref, commit, path, link to the file at that commit). It SHALL answer the stored items. With nothing to import it SHALL fail, saying none of the chosen items are at the link any more, or that the link holds no skills or agents.

#### Scenario: one chosen skill

- **WHEN** `skills/pdf/SKILL.md` is imported at the previewed commit
- **THEN** one skill `pdf` is stored with `scripts/fill.py` and its text, its source naming the repository, commit and path

#### Scenario: nothing at the link

- **WHEN** the repository holds only a README
- **THEN** the import fails with "No skills (a folder with a SKILL.md) or agents (a file under agents/) at that link."

#### Scenario: the chosen item is gone

- **WHEN** `paths` names a path that is no longer at the link
- **THEN** the import fails with "None of the chosen skills or agents are at that link any more."

#### Scenario: a file path that is not plain

- **WHEN** a skill's file has a path segment with a character other than letters, digits, spaces and `_.@+()-`, or longer than 120 characters
- **THEN** the skill is stored without that file

### Requirement: Importing again updates the item of the same kind and name

An item SHALL be one per workspace, kind and name. Importing one that exists SHALL replace its files and source. When its main file or its files changed, its analysis, its analysis state and its approved permissions SHALL be cleared; when nothing changed they SHALL be kept and no new analysis started.

#### Scenario: the same content twice

- **WHEN** a repository is imported twice without changing
- **THEN** the second import answers the same items, starts no analysis, and a preview marks them `same`

### Requirement: Each new or changed item is analysed by an agent run

After an import the server SHALL queue, for each new or changed item, an agent job on the device `cloud` with the model `analyze-library`, a limit of 12 steps, the item's files as context (up to 60,000 characters, saying so when cut) and instructions to save the result with `save_library_analysis`. The item then reads `analysisState: running` with the job's id. When no run can be queued the item SHALL read `failed` with "No analysis run could start: <reason>" and stay usable.

#### Scenario: an import starts an analysis

- **WHEN** the skill `pdf` is imported
- **THEN** one job for `cloud` with model `analyze-library` is queued, its context holding the script's text and its instructions the item's id, and the item reads `running`

#### Scenario: an unchanged item whose analysis failed

- **WHEN** an item whose analysis reads `failed` is imported again with the same content
- **THEN** no analysis is queued; only items whose state is `none` are analysed by an import

#### Scenario: files past the limit

- **WHEN** adding an item's next file would take the context past 60,000 characters
- **THEN** that file and the ones after it are left out and the context ends "… (cut: N files in all; the rest left out)"

### Requirement: An analysis is saved through the MCP tool and replaces the earlier one

The MCP tool `save_library_analysis` with `{itemId, analysis}` SHALL store the analysis on the item, set its state to `done` with the time, and keep an earlier approved permission only while the new analysis still lists it. It SHALL be refused for a caller who may not change the workspace's settings, and on a server without the library.

#### Scenario: a second analysis asks for less

- **WHEN** `Bash(qpdf:*)` and `WebFetch` are approved and a new analysis lists only `WebFetch`
- **THEN** only `WebFetch` stays approved

#### Scenario: what the tool answers

- **WHEN** an analysis is saved
- **THEN** the tool answers `{saved: true, analysis}` with the analysis as stored

#### Scenario: a caller without the right, or an unknown item

- **WHEN** the caller may not change the workspace's settings, or `itemId` names no item of the workspace
- **THEN** the tool answers the error "Can't change this workspace's skill library." for the first and "No library item '<id>' in this workspace" for the second

### Requirement: A saved analysis keeps only what checks out

The server SHALL clean an analysis field by field, dropping bad entries: `dependencies` (a command name with an optional one-line install, each command once, at most 30), `platforms` (of `macos`, `linux`, `windows`), `placement` (`any`, `cloud`, `device`; default `any`), `needs` (`network`, `browser`, `gpu`, true only when sent as true), `secrets` (upper-case names, at most 30), `permissions` (Claude Code rules, at most 40), `summary` and reasons (300 characters) and `notes` (600).

#### Scenario: a mixed analysis

- **WHEN** an analysis lists `ffmpeg` twice, the command `rm -rf /`, the bare string `yt-dlp`, the platforms `macOS`, `linux` and `beos`, the secrets `OPENAI_API_KEY` and `lowercase`, and the permissions `Bash(ffmpeg:*)`, `WebFetch` and `not a rule`
- **THEN** it is stored with `ffmpeg` and `yt-dlp`, `macos` and `linux`, `OPENAI_API_KEY`, and the two valid rules

### Requirement: An item that cannot run on Linux is placed on a device

When an analysis names operating systems and Linux is not among them, the stored placement SHALL be `device`, with the reason "Needs <systems>; the Cloud runner is Linux." unless the analysis already said `device`. Naming all three systems SHALL be stored as no particular system.

#### Scenario: macOS only, said to fit the cloud

- **WHEN** an analysis gives platforms `macos` and placement `cloud`
- **THEN** it is stored with placement `device` and the reason "Needs macOS; the Cloud runner is Linux."

#### Scenario: Linux among them

- **WHEN** an analysis gives platforms `linux` and `macos` and placement `cloud`
- **THEN** the placement stays `cloud`

### Requirement: An analysis whose run ended without saving reads as failed

When the library is listed, or an item is analysed again, an item still `running` whose job has ended or no longer exists SHALL be marked `failed`, with "The analysis run ended (<status>) without saving an analysis." or "The analysis run is gone." `POST /library/:id/analyze` SHALL start a new analysis, and SHALL answer the item unchanged while one is running.

#### Scenario: the run was cancelled

- **WHEN** an item's analysis job was cancelled and the library is listed
- **THEN** the item reads `failed` with the sentence naming `cancelled`

### Requirement: Only permissions the analysis found, and none that always asks, can be approved

`POST /library/:id/permissions` with `{permissions}` SHALL set the item's approved permissions to that list. It SHALL answer 400, naming the refused rules, when any rule is not in the item's analysis or is one that always asks: a whole shell, an interpreter or wrapper that runs whatever follows, or a command or tool that deploys, spends, deletes or sends a message. Each listed item carries `approvable`: the rules of its analysis that may be approved.

#### Scenario: a rule that deletes and one not found

- **WHEN** the analysis lists `Bash(qpdf:*)`, `Bash(rm:*)` and `WebFetch`, and a person approves `Bash(rm:*)`, or `Bash(curl:*)`
- **THEN** each request is refused, naming the rule

#### Scenario: rules that may be approved

- **WHEN** the person approves `Bash(qpdf:*)` and `WebFetch`
- **THEN** both are stored as approved

#### Scenario: the refusal's wording

- **WHEN** `Bash(rm:*)` is refused
- **THEN** the answer is 400 with "These can't be approved ahead of time: Bash(rm:*). Only the permissions the analysis found can be, and never a whole shell or a command that deploys, spends, deletes or sends a message."

#### Scenario: a body that is not a list

- **WHEN** `permissions` is missing or is not a list
- **THEN** the answer is 400 with "permissions must be a list"

#### Scenario: an unknown item

- **WHEN** the id names no item of that workspace
- **THEN** the answer is 404

### Requirement: A job given a library item gets the skill, its files and its approved permissions

When a job whose skills name `library:<id>` is claimed, the server SHALL look the ids up in the job's own workspace only. Each skill found SHALL be added to the profile's skills with its name, the server path of its `SKILL.md` and of each other file. The approved permissions of every item found, skill or agent, SHALL be added to the profile's allowed tools, except rules that always ask and except for a job at the `read` level. A failed look-up SHALL leave the job without them.

#### Scenario: a skill and an agent entry

- **WHEN** a job names a skill with `Bash(qpdf:*)` and `Bash(git:*)` approved, an agent entry with `WebFetch` approved, an id that is gone and a catalog skill
- **THEN** the run gets the one skill with its file, and `Bash(qpdf:*)` and `WebFetch` allowed

#### Scenario: another workspace's item

- **WHEN** a job names an item of another workspace
- **THEN** the run does not get it

#### Scenario: a read-level job

- **WHEN** a job with access `read` names a skill with `Bash(qpdf:*)` approved
- **THEN** the run gets the skill and `Bash(qpdf:*)` is not allowed

### Requirement: A job is told what its library items say they need

The commands and secret names in the analysis of every library item a claimed job was given SHALL be in the profile's `surroundings`, each with the items that declare it. An item that is not analyzed declares nothing.

#### Scenario: two skills read the same secret

- **WHEN** a job names the analyzed skills `pdf` and `forms`, both declaring `SHARED_KEY`
- **THEN** `SHARED_KEY` is given once, with `pdf` and `forms`

### Requirement: A library skill's files are served by path

`GET /library/:id/SKILL.md` SHALL answer the skill's main file as `text/markdown`, as an attachment named `<name>-SKILL.md`, and `GET /library/:id/file?path=<path>` one of its stored files as plain text. An unknown item, an agent item, an item of another workspace, a missing `path` or a path that is not one of the stored files SHALL answer 404.

#### Scenario: a path outside the skill

- **WHEN** the path asked for is `../README.md`
- **THEN** the answer is 404

### Requirement: A device can be made ready for an item ahead of its first run

`POST /library/:id/prepare` with `{deviceKey}` SHALL queue an agent job on that device with the model `prepare-device` and a limit of 30 steps, told to check each of the analysis's commands with `command -v`, install only the missing ones with the install line given, and report one line per command. When the analysis names systems, the run is told to check `uname -s` first and install nothing on another system. It SHALL answer `{jobId}`, and 400 when the item has no dependencies or no analysis.

#### Scenario: no dependencies

- **WHEN** an item has not been analysed
- **THEN** the request fails saying it has no dependencies to install (it has not been analyzed yet)

#### Scenario: one program

- **WHEN** the analysis lists `qpdf` with `brew install qpdf` and no system
- **THEN** the job's instructions hold that install line and no `uname` check

#### Scenario: a macOS-only item

- **WHEN** the analysis names `macos` with a reason
- **THEN** the instructions say it works only on macOS, with the reason, and to install nothing on another system

### Requirement: An item can be removed

`DELETE /library/:id` SHALL delete the item of that workspace and answer `{removed: true}`, or `{removed: false}` when there was none. Jobs that still name it SHALL run without it.

#### Scenario: an agent keeps a removed skill's ref

- **WHEN** a skill is removed and an agent that names it runs
- **THEN** the run gets its other skills and not the removed one

### Requirement: Agents can import through an MCP tool

The MCP tool `import_skills` with `{url, preview?, paths?}` SHALL, for a caller who may change the workspace's settings, list what the link offers when `preview` is true, and otherwise import the paths given (all with none) and answer each item's `ref` (`library:<id>`), kind, name, description and analysis state. A failure SHALL be answered as a tool error with its message.

#### Scenario: a caller without the right

- **WHEN** the tool is called for a user who may not change the workspace's settings
- **THEN** it answers the error "Can't change this workspace's skill library (it takes the right to change its settings)."

#### Scenario: a server without the library

- **WHEN** the tool is called on a server where the library is not loaded
- **THEN** it answers the error "The skill library is not available on this server."

#### Scenario: an import

- **WHEN** the tool imports a link with no `preview`
- **THEN** it reads the link at the commit its ref points at now (the tool takes no `sha`) and answers `{imported: [{ref, kind, name, description, analysis}]}`, `analysis` being the item's analysis state

### Requirement: A note titled "Skill: <name>" is a skill

A note SHALL be a skill when its title is `Skill:` (any case, spaces allowed around the colon) followed by a name. The skill's name SHALL be that name without accents, lowercased, with runs of other characters turned into `-`, at most 64 characters; a title that leaves no name is not a skill. A job names the skill as `note:<docId>`.

#### Scenario: titles

- **WHEN** notes are titled "Skill: Deploy to prod", "  skill:release_notes v2 ", "Skills I want to learn" and "Skill: !!!"
- **THEN** the first two are the skills `deploy-to-prod` and `release-notes-v2` and the other two are not skills

### Requirement: A skill note is rendered as a SKILL.md

The server SHALL render a skill note as frontmatter with `name` and a quoted `description`, then a `# <name as titled>` heading and the note's markdown without a first heading that repeats its title. The description SHALL be the text of a `Description:` line, which is then left out of the body, else the first paragraph (a list or quote counts, headings and code do not) as plain text, else "<name>, from a NotesGraph note."; it is cut to 1,024 characters ending in `…`.

#### Scenario: described by its first paragraph

- **WHEN** the note "Skill: Deploy" starts with its own title heading, a "When" heading and a paragraph with bold text and a link
- **THEN** the file has `name: deploy`, the paragraph as plain text for its description, and one top heading "Deploy"

#### Scenario: a Description line

- **WHEN** the note holds "**Description:** Use when a "prod" alert fires: triage it." after a preamble
- **THEN** that sentence is the description and the body keeps the preamble without the line

#### Scenario: an empty note

- **WHEN** the note "Skill: Empty" has no text
- **THEN** the description is "Empty, from a NotesGraph note."

### Requirement: A skill note says when it applies

A `When to use:` line SHALL become a quoted `when_to_use`, and a `Paths:` line SHALL become `paths`, a list of its globs as written, split at the commas outside braces. The first such line outside code counts, its label bold or not, and leaves the body; one with nothing after its label, or a `Paths:` line with a space inside an entry, SHALL stay as text. `allowed-tools` SHALL NOT be written.

#### Scenario: Paths and When to use lines

- **WHEN** the note holds "Paths: `db/**/*.sql`, src/*.{ts,tsx}" and "**When to use:** any schema change." before its first paragraph
- **THEN** the file has `paths: ["db/**/*.sql","src/*.{ts,tsx}"]` and `when_to_use: "any schema change."`, the first paragraph is the description, and neither line is in the body

#### Scenario: a Paths line that is prose

- **WHEN** the note holds "Paths: see the table below."
- **THEN** the file has no `paths` and the line stays in the body

#### Scenario: a long When to use line

- **WHEN** the description and the `When to use:` text together pass 1,536 characters
- **THEN** `when_to_use` is cut, ending in `…`, so that the two hold at most 1,536

### Requirement: Skill notes are listed and served to those who can read them

`GET /api/registry/workspaces/:workspaceId/skills` SHALL list, for a workspace member, the skill notes that member can read, each with `ref`, `name`, `title` and `docId`, sorted by name. `GET …/skills/:docId/SKILL.md` SHALL answer the rendered file as an attachment named `<name>-SKILL.md` to a caller who may read the note, and 404 for a note that is missing or not a skill.

#### Scenario: a note that is not a skill

- **WHEN** the file is asked for a note titled "Deploy runbook"
- **THEN** the answer is 404

### Requirement: A job gets only the skill notes it names, from its own workspace

When a job is claimed, each `note:<docId>` among its skills SHALL be added to the profile's skills, in the job's order and once each, with the note's skill name and the server path of its `SKILL.md`, only when the note is in the job's workspace, is still titled as a skill, and can be read by the person who started the job. Other refs that are neither catalog names nor library refs SHALL be dropped, and a failed look-up SHALL leave the job without its note skills.

#### Scenario: a note the starter cannot read

- **WHEN** a job names `note:a`, `note:secret` and `antislop`, and its starter cannot read the second note
- **THEN** the run gets the first note's skill and the catalog skill

#### Scenario: a URL as a skill

- **WHEN** a job's skills hold `https://evil.example/SKILL.md` and `note:elsewhere`
- **THEN** neither reaches the run

#### Scenario: the order a run gets its skills in

- **WHEN** a job names `note:c`, `note:b` (not a skill), `note:a`, `note:c` again and a catalog skill
- **THEN** the run gets the catalog skill first, then the notes `c` and `a` once each, each served at `/api/registry/workspaces/<workspace>/skills/<docId>/SKILL.md`, and library skills after them

#### Scenario: a job the server queued with no starter

- **WHEN** a job has no starter and names a skill note of its workspace
- **THEN** the run gets it with no read check

### Requirement: The app can export a skill note

In a cloud workspace, the menu of a note titled as a skill SHALL offer "Export as SKILL.md", which downloads the file the server renders as `<name>-SKILL.md`. A failure SHALL be shown as "Could not export the skill" with the reason. The item SHALL NOT be offered in a local workspace or on any other note.

#### Scenario: a note with another title

- **WHEN** the open note is titled "Deploy runbook"
- **THEN** the menu has no "Export as SKILL.md"

### Requirement: The server gives the text of skills for runs in the app

`POST /api/registry/workspaces/:workspaceId/skills/text` with `{refs}` SHALL answer, for the first 24 distinct refs, each skill's `ref`, `name` and text without frontmatter: a catalog name (fetched from its catalog address within 10 seconds and kept for an hour, an older copy serving when a fetch fails), `note:<docId>` when the caller can read the note, or `library:<id>` of that workspace. Any other ref, and a skill that fails or has no text, SHALL be left out.

#### Scenario: notes and library skills

- **WHEN** the refs are a note the caller can read, a note they cannot, a library skill and a missing library id
- **THEN** the readable note and the library skill come back with their text

#### Scenario: a URL

- **WHEN** the refs hold `https://example.com/evil.md` and a catalog name twice
- **THEN** only the catalog skill comes back, fetched once, and the URL is never fetched

#### Scenario: a catalog skill that cannot be fetched

- **WHEN** a catalog skill's address answers an error and the server holds no earlier copy
- **THEN** that skill is left out and the others still come back

### Requirement: A run in the app reads its skills in its prompt, within a budget

A run on the on-device model, the server copilot or research SHALL add its agent's skills to its prompt under "## Skills", each under "### Skill: <name>" in the agent's order: at most 6,000 characters in all on the on-device model and 60,000 on the server's. Each skill gets an equal share, an unused share passing to the skills after it; a longer skill is cut and ends "[… the rest of this skill was cut to fit]". The run's log SHALL say which skills were given, which cut and how many not found.

#### Scenario: a short skill and a long one

- **WHEN** two skills of 100 and 1,500 characters share a budget of 2,000
- **THEN** both go in whole

#### Scenario: a skill too long

- **WHEN** one skill of 5,000 characters has a budget of 1,000
- **THEN** it is cut to at most 1,000 characters, ends with the cut line, and is reported as cut

#### Scenario: the server cannot give the skills

- **WHEN** the request for the skills' text fails
- **THEN** the run goes on without skills and logs "Skills: none loaded (<reason>)."

#### Scenario: the log line

- **WHEN** an on-device run's agent names three skills, the server gives `alpha` and `beta`, and `beta` is cut
- **THEN** the log reads "Skills: alpha, beta; beta cut to fit the on-device model; 1 not found."

#### Scenario: research on a server with no model

- **WHEN** a research run falls back to the device's own model
- **THEN** its skills share the 6,000 character budget

#### Scenario: three long skills on the on-device model

- **WHEN** three skills of 9,000 characters each share a budget of 6,000
- **THEN** all three are cut and their texts together stay within the budget

#### Scenario: an agent with no skills

- **WHEN** the agent names no skill, or every skill's text is empty
- **THEN** no "## Skills" section is added

### Requirement: Each skill call of a job is recorded without its arguments

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/skill-uses` with `{skill, found, argsLen?, sessionId?}` SHALL, for a workspace member, store one row: the skill's name without a leading `/`, whether the session had it, the arguments' length, and from the job its agent, model, task block and, for a plan step, the role. It SHALL answer `{skillUse: {id}}`; 400 for no skill, a `found` that is no boolean or an `argsLen` that is no whole number from 0 up; 404 for a job not in that workspace.

#### Scenario: a call with its text

- **WHEN** a runner posts `{skill: "/antislop", found: true, argsLen: 42, sessionId: "sess-1", args: "…"}` for a `claude-code` job
- **THEN** the row holds `antislop`, 42, the job's agent, `claude-code` and the session, and the `args` text is stored nowhere

#### Scenario: a plan step

- **WHEN** the job is a plan step played by the role `builder`
- **THEN** the row records the role `builder`

#### Scenario: refused bodies

- **WHEN** a body has no `skill`, has no `found`, or has `argsLen: -1`
- **THEN** the answers are 400 with "skill is required", "found must be true or false" and "argsLen must be a whole number, 0 or more", and no row is stored

#### Scenario: another workspace's job

- **WHEN** the job id belongs to another workspace
- **THEN** the answer is 404 with "No job '<id>' in this workspace" and no row is stored

#### Scenario: long values

- **WHEN** the skill's name or the session id is longer than 200 characters
- **THEN** each is stored cut to 200 characters

### Requirement: The skills runs asked for and did not have are reported

`GET /api/registry/workspaces/:workspaceId/skill-gaps` SHALL answer, for a workspace member, `gaps`: one entry per skill recorded with `found: false`, with its count, when it was last asked for, and its agents and kinds of run with counts, most frequent first. Entries SHALL be ordered by count, then most recent, then name. `limit` defaults to 20, capped at 100; `since` keeps calls from that date on. A `limit` that is no positive whole number or a `since` that is no date SHALL answer 400.

#### Scenario: one skill missed by three agents

- **WHEN** `deploy-prod` was missed 2, 3 and 1 times by three agents, 5 times in `claude-code` jobs and once in a `research` job, last on 2026-12-24, and `pdf` 3 times by one
- **THEN** `deploy-prod` comes first as `{skill, count: 6, lastSeenAt: "2026-12-24T00:00:00.000Z", agents, categories}`, its `agents` (`agentName`, `count`) in the order 3, 2, 1 and its `categories` (`category`, the job's model, and `count`) 5 then 1, then `pdf`

#### Scenario: a tie on count

- **WHEN** three skills were each missed once, on 2026-12-01, 2026-12-10 and 2026-12-05, and `limit` is 2
- **THEN** the ones of 2026-12-10 and 2026-12-05 are answered, in that order

#### Scenario: limits

- **WHEN** `limit` is `500`, or `0`
- **THEN** 100 entries at most are answered for the first, and the second is refused with "limit must be a positive whole number"

#### Scenario: a since that is no date

- **WHEN** `since` is `soon`
- **THEN** the answer is 400 with "since must be a date, e.g. 2026-12-01"

### Requirement: The app has a Skill library page in workspace settings

With the flag `enable_skill_library` on, workspace settings SHALL show a "Skill library" page: an import box (a link, "Find skills", a list where items already imported unchanged start unticked, "Import"), then the skills and agents, each with its analysis state and, opened, its source, needs, programs, permissions to tick, "Install on this device", "Analyze again" and "Remove". The page SHALL reload every 10 seconds while an analysis runs. In a local workspace it SHALL say it needs a cloud one.

#### Scenario: a permission that always asks

- **WHEN** an item's analysis lists a rule that is not in its `approvable` list
- **THEN** its box cannot be ticked and reads "keeps asking: it can deploy, publish or delete"

#### Scenario: what a row says about its analysis

- **WHEN** items are running, failed, never analysed, and analysed as macOS only needing `ffmpeg`
- **THEN** their rows read "Analyzing…", "Analysis failed", "Not analyzed" and "MacOS only · needs ffmpeg"; an analysis that names no system and no program reads "Analyzed"

#### Scenario: no device to install on

- **WHEN** an item's analysis lists programs and the workspace has no agent device besides the Cloud runner
- **THEN** there is no "Install on this device" button, and the page says to register a device that runs agents

#### Scenario: changed ticks

- **WHEN** a person ticks or unticks a permission
- **THEN** "Save permissions" appears, and saving sends the ticked rules to `POST /library/:id/permissions`

#### Scenario: removing an item

- **WHEN** "Remove" is pressed on a skill
- **THEN** the page asks "Remove “<name>”?", saying agents given it stop getting it on their next run, before it is removed

### Requirement: An imported agent file becomes an agent on the Cloud runner

"Create agent" on an agent item, and "New agent" then "From GitHub…" in the Agents settings (offered with the flag on, in a cloud workspace), SHALL make a workspace agent named as the item, with its instructions, running Claude Code on the Cloud runner, with that model's default skills plus the item's `library:<id>` ref. Importing through "From GitHub…" an agent file whose ref an agent already carries SHALL update that agent's instructions and make no second agent.

#### Scenario: an agent file imported again

- **WHEN** a repository's agent file is imported through "From GitHub…" a second time after its text changed
- **THEN** the agent made before gets the new instructions and the dialog says its instructions were updated

### Requirement: The agent editor offers catalog, note and library skills

Under "Skills" the agent editor SHALL list the catalog skills, each skill note the user can read as "<name> (note)", and each library skill as "<name> (library)", whose hint names its programs, its systems and a device-only placement. For an agent that does not run Claude Code the list SHALL be shown only with the flag `enable_agent_skills_everywhere` on and in a cloud workspace, with a line saying the model reads a skill as text and cannot run its scripts.

#### Scenario: an on-device agent with the flag off

- **WHEN** `enable_agent_skills_everywhere` is off and the agent runs on the on-device model
- **THEN** the editor shows no "Skills" list and saves the agent with no skills
