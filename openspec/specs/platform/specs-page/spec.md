# specs-page Specification

## Purpose

The Specs page shows, inside the app, what the running release does: the OpenSpec specs of the commit the server was built from, one read-only page per capability. This spec covers how a deploy packs the specs into the server build, the two routes that serve them, and the page on desktop and mobile. How a spec is written and checked is in `openspec/README.md`; the deploy record written beside the specs belongs to `platform/release-and-deploy`.

## Requirements

### Requirement: A deploy packs the commit's specs into the server build

`node scripts/prod/deploy-info.mjs` SHALL write `packages/backend/server/specs.json` beside the deploy record, with `commit` (the deployed commit), `readme` (the text of `openspec/README.md`, null when there is none) and `specs`: one entry for each `openspec/specs/<area>/<name>/spec.md`, in order of area and then name, with `id` (`<area>/<name>`), `area`, `name`, `purpose` and `markdown`. A checkout with no `openspec` folder SHALL give an empty list and a null `readme`.

#### Scenario: a checkout with two specs

- **WHEN** the checkout holds `openspec/README.md`, `openspec/specs/notes/b/spec.md` and `openspec/specs/agents/z/spec.md`
- **THEN** the entries are `agents/z` and `notes/b`, in that order, and `readme` is the README's text

#### Scenario: no openspec folder

- **WHEN** the checkout has no `openspec` folder
- **THEN** `readme` is null and `specs` is empty

### Requirement: Only spec files are packed

A folder with no `spec.md`, a `sources.md` beside a `spec.md`, and anything under `openspec/changes` MUST NOT be packed.

#### Scenario: other files in the openspec folder

- **WHEN** `openspec/specs/notes/b` also holds a `sources.md`, `openspec/specs/agents/unwritten` holds only a `sources.md`, and `openspec/changes/x/specs/notes/b/spec.md` is a proposal
- **THEN** the pack holds `notes/b` once, from its `spec.md`, and nothing of the other three

### Requirement: A spec's summary is the first paragraph of its Purpose

`purpose` SHALL be the first paragraph under the heading `## Purpose`, with its line breaks and runs of spaces made single spaces. It SHALL be empty when the spec has no such heading or nothing under it.

#### Scenario: a purpose of two paragraphs

- **WHEN** the text under `## Purpose` is `What b`, a line break, `does.`, an empty line and `More.`
- **THEN** `purpose` is `What b does.`

#### Scenario: no purpose

- **WHEN** a spec goes from its title straight to `## Requirements`
- **THEN** `purpose` is empty

### Requirement: The server lists the release's specs without their text

`GET /api/server/specs` SHALL answer a signed-in caller `{commit, readme, specs}`, each spec with `id`, `area`, `name` and `purpose` and without its `markdown`. The record SHALL be read once for the life of the process from `specs.json` in the server's working directory. When that file is missing, is not JSON or has no `specs` list, the answer SHALL be an empty `commit`, a null `readme` and no specs.

#### Scenario: a release with specs

- **WHEN** the record holds the spec `notes/a` and the list is asked for
- **THEN** the answer has the record's `commit` and `readme`, and `notes/a` with its purpose and no `markdown`

#### Scenario: a server built without specs

- **WHEN** the server was built with no `specs.json`, or with a broken one
- **THEN** the answer is `{commit: "", readme: null, specs: []}`

### Requirement: One spec is read by its area and name

`GET /api/server/specs/:area/:name` SHALL answer a signed-in caller `{spec}` with the spec's `id`, `area`, `name`, `purpose` and `markdown`. A spec the release does not have SHALL be answered 404 "Resource not found."

#### Scenario: a spec the release has

- **WHEN** `GET /api/server/specs/notes/a` is asked for and the release has it
- **THEN** the answer is `{spec}` with that spec's `markdown`

#### Scenario: an unknown spec

- **WHEN** a spec the release does not have is asked for
- **THEN** the answer is 404 with the message "Resource not found."

### Requirement: The page is reached at /specs while its flag is on

With the flag `enable_specs_page` on (its default) the desktop sidebar SHALL offer `Specs`, as one of the operations links, unless the person removed it from their layout, and the phone's home header SHALL have a button named `Specs`; both open `/specs`. With the flag off neither SHALL be shown, and `/specs` SHALL say "The Specs page is turned off in Settings, under Experimental features."

#### Scenario: the flag is turned off

- **WHEN** a person turns `enable_specs_page` off and opens `/specs`
- **THEN** the page says it is turned off in Settings, and neither the sidebar nor the phone's header offers it

### Requirement: The list groups the specs by area

The page SHALL list the specs under their areas, each a link to `/specs/<area>/<name>` with the spec's purpose as its tooltip, and `About these specs` (the README) first when the release has one. Names SHALL be shown as titles: dashes become spaces, the first letter is a capital, and `ai`, `api`, `mcp` and `ui` are written in capitals. Below the list it SHALL say how many specs there are and the first 7 characters of the release's commit.

#### Scenario: names as titles

- **WHEN** the release has `mcp/mcp-server`, `agents/ai-chat`, `platform/notes-api` and `capture/virtual-views`
- **THEN** they are listed as "MCP server", "AI chat", "Notes API" and "Virtual views"

### Requirement: The filter needs every word typed

With text in `Filter specs` the list SHALL keep only the specs whose id, title or purpose together hold every word typed, whatever the case, and SHALL leave out `About these specs`. With none left it SHALL say "No spec matches “<text>”."

#### Scenario: words from the id and the purpose

- **WHEN** the specs are `mcp/mcp-server` ("The endpoint agents call.") and `notes/journal` ("The daily page.")
- **THEN** `agents mcp` finds the first, `Daily` the second, and `mcp daily` neither

### Requirement: A spec is shown as a note that cannot be edited

An open spec SHALL be shown in the note editor, read-only, with the spec's title as the note's title and its own first heading left out. Nothing SHALL be added to the workspace. A text that cannot be made into a note SHALL be shown as plain text.

#### Scenario: opening a spec

- **WHEN** `/specs/notes/journal` is opened and the release has it
- **THEN** the page shows a note titled "Journal" that starts at its Purpose heading and takes no typing, and the workspace has no new note

### Requirement: What opens with no spec or an unknown one

`/specs` and `/specs/readme` SHALL show the README when the release has one; `/specs` without a README SHALL say "Choose a spec from the list." An address of a spec the release does not have SHALL say "This release has no spec “<area>/<name>”."

#### Scenario: a spec that was renamed

- **WHEN** `/specs/notes/old-name` is opened and the release has no such spec
- **THEN** the page says "This release has no spec “notes/old-name”." beside the list

### Requirement: The page says why it has nothing to show

A workspace with no server SHALL be told that it is local. A release with no specs SHALL say that it has none. A failed read SHALL give its reason and a `Try again` button: "The server answered <status>.", or "The server is older than this page and has no specs yet." when the answer is a web page. When a list was already shown, a failed refresh SHALL leave it in place.

#### Scenario: a server from before the page

- **WHEN** the server answers `/api/server/specs` with the app's own web page
- **THEN** the page says "Couldn't load the specs. The server is older than this page and has no specs yet." with `Try again`

#### Scenario: a local workspace

- **WHEN** the page is opened in a workspace that syncs with no server
- **THEN** it says the workspace is local and asks the person to open one that syncs with a server
