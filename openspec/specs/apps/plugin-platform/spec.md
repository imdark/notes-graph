# plugin-platform Specification

## Purpose

Plugins add commands, panels, settings pages, importers, editor extensions and note modes to the NotesGraph app. This spec covers the plugin manifest and SDK, how the app loads a plugin and what each capability gives it, the built-in plugins, the Plugins settings, plugins written by agents and served by the workspace's server, the marketplace server with its website, and the `notesgraph plugin` commands.

## Requirements

### Requirement: A plugin is described by a strict manifest

A plugin MUST carry a `manifest.json` with `id`, `name` and `version`. It MAY also carry `description`, `author`, `homepage` (a URL), `icon`, `minAppVersion`, `platforms`, `permissions`, `entry` (`client`, `server`) and `contributes` (`commands` as `{id, title}` items, `settings` as a boolean). Any other top-level key SHALL make the manifest invalid.

#### Scenario: the manifest of an agent-made plugin

- **WHEN** a manifest holds `id: "agent.word-count"`, `name: "Word count"`, `version: "1.0.2"`, a description, an author, three platforms, `permissions: ["ui", "docs"]` and `entry: {client: "index.js?v=1.0.2"}`
- **THEN** it is valid and its client entry is `index.js?v=1.0.2`

#### Scenario: an unknown key

- **WHEN** a manifest holds a top-level key `colour`
- **THEN** the manifest is invalid

### Requirement: The manifest id is reverse-DNS, the version is semver and the name is not empty

`id` MUST be two or more parts joined by dots, each part made of `a-z`, `0-9` and `-` and starting with a letter or digit; otherwise the issue reads "id must be reverse-DNS, e.g. com.acme.todo". `version` MUST start with three numbers joined by dots; otherwise the issue reads "version must be semver". `name` MUST hold at least one character.

#### Scenario: an id with one part

- **WHEN** a manifest has `id: "hello"`
- **THEN** it is invalid with "id must be reverse-DNS, e.g. com.acme.todo"

#### Scenario: a version with two numbers

- **WHEN** a manifest has `version: "1.0"`
- **THEN** it is invalid with "version must be semver"

### Requirement: Platforms, permissions and entry have defaults

When a manifest leaves them out, `platforms` SHALL be `web`, `desktop` and `mobile`, `permissions` SHALL be empty and `entry` SHALL be empty. With no `entry.client` the client entry file is `index.js`. `platforms`, when given, MUST name at least one of `web`, `desktop`, `mobile` and nothing else.

#### Scenario: a manifest with only the three required fields

- **WHEN** a manifest holds only `id`, `name` and `version`
- **THEN** it is valid, runs on all three platforms, asks for no permission and its client entry is `index.js`

### Requirement: A manifest can ask for twelve capabilities

Each item of `permissions` MUST be one of `docs`, `workspace`, `ui`, `editor`, `docModes`, `hooks`, `commands`, `storage`, `backend`, `net`, `native` and `agents`. Any other name SHALL make the manifest invalid.

#### Scenario: an unknown capability

- **WHEN** a manifest has `permissions: ["ui", "camera"]`
- **THEN** the manifest is invalid

### Requirement: The SDK package has four entry points

The package `@notesgraph/plugin-sdk` SHALL export the manifest schema and its parse functions from its root, the client plugin types and `definePlugin` from `./client`, the server function types and `defineServer` from `./server`, and the test harness from `./testing`.

#### Scenario: a client plugin

- **WHEN** a plugin's client file default-exports `definePlugin({activate(ctx) {}})` from `@notesgraph/plugin-sdk/client`
- **THEN** the export is a plugin definition the app can activate

### Requirement: The test harness runs a plugin against in-memory fakes

`createPluginHarness` from `@notesgraph/plugin-sdk/testing` SHALL give a plugin a context backed by in-memory fakes and record its commands, settings pages, sidebar panels, toolbar items, slash items, importers, notices, network requests, installed agents and started runs. It SHALL apply the same permission check and message as the app. A network call with no stub SHALL fail.

#### Scenario: a template installed twice

- **WHEN** a plugin calls `agents.installTemplate("video-editor", {deviceKey: "laptop"})` and then `agents.installTemplate("video-editor")`
- **THEN** both calls answer the same agent `{id: "agent-1", name: "Video editor", model: "video-editor", deviceKey: "laptop", enabled: true}` and one agent is recorded as installed

#### Scenario: an unknown template

- **WHEN** a plugin calls `agents.installTemplate("nope")` with templates `video-editor` and `research` seeded
- **THEN** the call fails with a message holding "no agent template 'nope' (have: video-editor, research)"

#### Scenario: a run started

- **WHEN** a plugin calls `agents.start("agent-1", {kind: "doc", docId: "doc-7"})`
- **THEN** the harness records `{agentId: "agent-1", target: {kind: "doc", docId: "doc-7"}}`, and `agents.start("ghost", ...)` fails with "no agent 'ghost'"

#### Scenario: a permission the harness was not given

- **WHEN** the harness is made with `permissions: ["ui"]` and the plugin calls `agents.listTemplates()`
- **THEN** the call fails with a message holding "missing permission: agents"

### Requirement: The app loads a plugin from a base URL

To load a plugin the app SHALL fetch `<base>/manifest.json`, check it against the manifest rules, import `<base>/<client entry>` as an ES module and call `activate` of its default export with the plugin's context. A manifest answer that is not OK SHALL fail with "failed to fetch manifest from <base> (<status>)". A module whose default export has no `activate` SHALL fail with "plugin <id> has no default export with activate()".

#### Scenario: a module with no default export

- **WHEN** the manifest of `com.example.todo` loads and its client file exports nothing by default
- **THEN** loading fails with "plugin com.example.todo has no default export with activate()"

#### Scenario: a missing manifest

- **WHEN** `http://localhost:5999/manifest.json` answers 404
- **THEN** loading fails with "failed to fetch manifest from http://localhost:5999 (404)"

### Requirement: A loaded plugin has a source and a status

The app SHALL list each plugin with its source (`dev`, `marketplace`, `builtin` or `agent`) and its status: `active` once `activate` has finished, `error` with the error's message when `activate` throws, `disabled` when turned off. Loading a plugin whose id is already active SHALL deactivate the running one first.

#### Scenario: activate throws

- **WHEN** a plugin's `activate` throws "boom"
- **THEN** the plugin is listed with status `error` and the message "boom", and nothing it registered stays

### Requirement: Installed plugins are remembered on the device and loaded again at start

The app SHALL keep, under the device key `plugin:installed`, the base URL and source of each plugin that is not built in, and at start SHALL load each one again from that URL. A plugin whose manifest then answers 404 or 410 SHALL be taken off the kept list.

#### Scenario: a plugin gone from its source

- **WHEN** the app starts and a kept plugin's manifest answers 404
- **THEN** the plugin is not loaded and is no longer kept

### Requirement: Turning a plugin off or uninstalling it removes what it added

Turning a plugin off SHALL call its `deactivate` when it has one, remove every command, panel, settings page, hook, editor extension, note mode and importer it registered, and list it as `disabled`. Turning it on again SHALL load it again from its source. Uninstalling SHALL do what turning off does and take the plugin off the list and off the kept list.

#### Scenario: a plugin with a command is turned off

- **WHEN** a plugin that added a command is turned off in Settings
- **THEN** the command leaves the command palette and the plugin shows as `disabled`

### Requirement: A capability works only when the manifest lists it

Every call into a capability SHALL throw `[plugin:<id>] missing permission: <capability>` unless the plugin's manifest lists that capability. The app shows no consent prompt: the manifest's `permissions` are what the plugin is granted. The context SHALL also carry the plugin's id, its manifest, the platform (`web`, `desktop` or `mobile`) and the granted permissions.

#### Scenario: storage without the permission

- **WHEN** plugin `com.example.todo` with `permissions: ["ui"]` calls `storage.get("x")`
- **THEN** the call throws "[plugin:com.example.todo] missing permission: storage"

### Requirement: Plugins share the app's React

The app page SHALL carry an import map that resolves `react`, `react/jsx-runtime` and `react/jsx-dev-runtime` to modules under `/plugin-runtime/`. Those modules SHALL hand out the app's own React, which the app publishes on the global `__NOTESGRAPH_PLUGIN_RUNTIME__`.

#### Scenario: a plugin imports react

- **WHEN** a plugin's client file has `import { useState } from "react"` left unbundled
- **THEN** the import resolves to `/plugin-runtime/react.js` and the plugin uses the app's React instance

### Requirement: Plugin commands appear in the command palette

With `ui`, a command a plugin adds SHALL appear in the command palette under the id `plugin:<pluginId>:<commandId>` with its label, icon and key binding, and choosing it SHALL run the plugin's function. The palette SHALL also offer "Plugins: Manage plugins…", which opens Settings on the Plugins tab.

#### Scenario: a plugin command

- **WHEN** plugin `com.example.todo` adds a command with id `add` and label "Add to-do"
- **THEN** the palette lists "Add to-do" under the id `plugin:com.example.todo:add`

### Requirement: Plugin panels, settings pages, notices and importers show in the app

With `ui`: a sidebar panel SHALL show as a tab `plugin:<pluginId>:<panelId>` in the right sidebar of the note page on desktop and web; a settings page SHALL show as its own entry in Settings under the key `plugin:<pluginId>:<pageId>` with its title; `notify` SHALL show an in-app notice with the given title, message and theme; an importer SHALL be added to the app's list of importers.

#### Scenario: a settings page

- **WHEN** plugin `com.example.todo` adds a settings page with id `devices` and title "Devices"
- **THEN** Settings lists "Devices" and opening it shows the plugin's component

#### Scenario: the plugin is turned off while its page is open

- **WHEN** the plugin is turned off while its settings page is showing
- **THEN** the page shows nothing

### Requirement: The docs capability reads and edits notes of the open workspace

With `docs` a plugin SHALL be able to list the notes (`id`, `title`, `mode`), get one by id, get the current one, create one with a title, read a note's blocks (`id`, `flavour`, `props`, child ids), and insert, update and delete a block. Block `text` and `title` SHALL be given to and taken from the plugin as plain strings. With no workspace open a call SHALL fail with `[plugin:<id>] no active workspace`.

#### Scenario: no workspace is open

- **WHEN** plugin `com.example.todo` calls `docs.list()` while no workspace is open
- **THEN** the call fails with "[plugin:com.example.todo] no active workspace"

#### Scenario: a paragraph is inserted

- **WHEN** a plugin inserts a block of flavour `notesgraph:paragraph` with `props: {text: "hello"}` under a note's body block
- **THEN** the note gets a paragraph that reads "hello" and the call answers the new block's id

### Requirement: Block operations wait at most 5 seconds for a note to load

Before the first block read or write on a note in a session, the app SHALL wait for that note to finish loading, for at most 5 seconds, and SHALL then go on with the operation either way.

#### Scenario: a note that never reports loaded

- **WHEN** a plugin reads the blocks of a note that does not report loaded within 5 seconds
- **THEN** the read goes on against what is there

### Requirement: The workspace capability names the open workspace

With `workspace`, `getCurrent` SHALL answer `{id}` of the workspace open at the time of the call, or null when none is open.

#### Scenario: the user switches workspace

- **WHEN** the user switches workspace while a plugin stays active and the plugin calls `workspace.getCurrent()`
- **THEN** the answer holds the new workspace's id

### Requirement: The hooks capability delivers four app events

With `hooks` a plugin's handler SHALL be called for `app.open` when a workspace's page starts, `doc.open` with `{docId}` when a note becomes the current one, `doc.close` with `{docId}` for the note that stops being current, and `navigate` with `{pathname}` on each change of location. A handler that throws SHALL NOT stop the other handlers.

#### Scenario: moving from one note to another

- **WHEN** the current note changes from `a` to `b`
- **THEN** handlers get `doc.close` with `{docId: "a"}` and then `doc.open` with `{docId: "b"}`

### Requirement: The commands capability keeps functions by id

With `commands` a plugin SHALL be able to register a function under an id and run it by that id with arguments. Running an id that is not registered SHALL fail with `[plugin:<id>] command not found: <commandId>`.

#### Scenario: an unknown command

- **WHEN** plugin `com.example.todo` runs the command `sync` it never registered
- **THEN** the call fails with "[plugin:com.example.todo] command not found: sync"

### Requirement: The storage capability keeps data per plugin on the device

With `storage` a plugin SHALL be able to get, set and delete a value, list its keys, and put, get and delete a binary blob. Values SHALL be kept in the app's device state under `plugin:<pluginId>:kv:<key>` and blobs, as base64, under `plugin:<pluginId>:blob:<key>`. Listing keys SHALL give only that plugin's own value keys.

#### Scenario: two plugins use the same key

- **WHEN** plugins `com.example.a` and `com.example.b` each set the key `count`
- **THEN** each reads back its own value and each lists the one key `count`

### Requirement: The net capability makes requests from the app page

With `net`, `fetch(url, init)` SHALL make the request from the app page as an ordinary fetch and answer its response.

#### Scenario: a plugin fetches a URL

- **WHEN** a plugin with `net` calls `net.fetch("https://api.example/items")`
- **THEN** the page requests that URL and the plugin gets the response

### Requirement: The backend capability calls the plugin's server function

With `backend`, `invoke(fn, payload)` SHALL POST the payload as JSON (`null` when there is none) to `<marketplace base>/p/<pluginId>/<fn>` and answer the `result` of the reply. A reply that is not OK SHALL fail with `[plugin:<id>] backend.invoke(<fn>) failed (<status>)`.

#### Scenario: the function does not exist

- **WHEN** plugin `com.example.todo` invokes `greet` and the marketplace answers 404
- **THEN** the call fails with "[plugin:com.example.todo] backend.invoke(greet) failed (404)"

### Requirement: The agents capability lists templates, agents and devices

With `agents` a plugin SHALL be able to list the agent templates (`id`, `label`), the open workspace's agents (`id`, `name`, `model`, `deviceKey`, `enabled`) and its devices (`key`, `name`). Listing agents or devices with no workspace open SHALL fail with `[plugin:<id>] no active workspace`.

#### Scenario: agents are listed

- **WHEN** a plugin with `agents` calls `agents.list()` in a workspace with one agent
- **THEN** the answer holds that agent's id, name, model, device key and whether it is enabled

### Requirement: A plugin installs an agent template once

`agents.installTemplate(templateId, {deviceKey?, scope?})` SHALL create an agent from the template, in the `personal` scope unless `scope` says otherwise, placed by `deviceKey` when given and else by the template's own device, and answer it. When the workspace already has an agent with the template's name and model, that agent SHALL be answered and none created. An unknown template SHALL fail with `[plugin:<id>] no agent template '<templateId>'`.

#### Scenario: the template is already installed

- **WHEN** a plugin installs a template whose agent already exists in the workspace
- **THEN** the existing agent is answered and the workspace has no new agent

### Requirement: A plugin starts an agent run on a note or a block

`agents.start(agentId, target)` with the target `{kind: "doc", docId}` or `{kind: "block", docId, blockId}` SHALL start a run of that agent on the target and answer as soon as the run is asked for, not when it ends. An agent id the workspace does not have SHALL fail with `[plugin:<id>] no agent '<agentId>'`.

#### Scenario: an unknown agent

- **WHEN** plugin `com.example.todo` starts the agent `ghost`
- **THEN** the call fails with "[plugin:com.example.todo] no agent 'ghost'"

### Requirement: The native capability reaches the computer in the desktop app

In the desktop app, with `native`, `available` SHALL be true, `notify(title, body)` SHALL show a system notification, `openExternal(url)` SHALL open the URL with the system's handler, and `fs.read(path)` and `fs.write(path, bytes)` SHALL work only inside the plugin's own folder `plugins/<plugin id>` under the app's user-data folder. For a path that leaves that folder the shell SHALL read or write nothing and log "path escapes plugin directory"; the plugin's call gets no error.

#### Scenario: a path that climbs out

- **WHEN** a plugin calls `native.fs.read("../other/secret.txt")`
- **THEN** nothing of that file is read, the shell logs "path escapes plugin directory", and the call answers without an error

#### Scenario: a file in a new sub-folder

- **WHEN** a plugin writes `cache/a.bin`
- **THEN** the sub-folder is made inside the plugin's folder and the file is written there

### Requirement: The native capability falls back on web and phone

On web and on the phone, `native.available` SHALL be false and there SHALL be no file access. `notify(title, body)` SHALL show an in-app notice and `openExternal(url)` SHALL open the URL in a new tab with no opener.

#### Scenario: a notification on web

- **WHEN** a plugin with `native` calls `native.notify("Done", "3 files")` in the browser
- **THEN** an in-app notice shows "Done" with "3 files"

### Requirement: The editor and docModes capabilities extend the editor

With `editor` a plugin SHALL be able to register editor view extensions, which the note editor then loads. With `docModes` a plugin SHALL be able to register a note mode. Both registrations SHALL be removed when the plugin is turned off.

#### Scenario: an editor extension is removed

- **WHEN** a plugin that registered an editor view extension is turned off
- **THEN** the note editor no longer loads that extension

### Requirement: Built-in plugins are off until the user turns them on

The app SHALL ship two built-in plugins: `com.notesgraph.edgeless` ("Edgeless", capability `docModes`) and `com.notesgraph.code-runner` ("Run code blocks", capability `editor`), both version 1.0.0. Each SHALL be listed with source `builtin` and status `disabled` until the user turns it on. The choice SHALL be kept on the device under `plugin:builtin-enabled:<id>` and applied at the next start.

#### Scenario: the first start

- **WHEN** the app starts on a device where no plugin choice was ever made
- **THEN** both built-in plugins are listed as `disabled`

#### Scenario: a built-in plugin turned on

- **WHEN** the user turns "Run code blocks" on and restarts the app
- **THEN** the plugin is active after the restart

### Requirement: The Edgeless plugin registers the edgeless note mode

While `com.notesgraph.edgeless` is on, it SHALL register the edgeless note mode with the app. When it is turned off the registration SHALL be removed.

#### Scenario: the plugin is turned off

- **WHEN** the user turns the Edgeless plugin off
- **THEN** the edgeless mode is no longer registered

### Requirement: The code runner runs JavaScript code blocks in place

While `com.notesgraph.code-runner` is on, a code block whose language is `javascript` or `js` in any letter case SHALL get the toolbar button "Run code (Mod-Enter)" in a note that can be edited, and Mod-Enter inside such a block SHALL run it. The output SHALL be written to a code block captioned "Results" right below it, made on the first run and overwritten on later runs. A block that is already running SHALL NOT start again.

#### Scenario: which languages run

- **WHEN** code blocks have the languages `javascript`, `JS`, `python` and none
- **THEN** the first two can run and the last two cannot

#### Scenario: a second run

- **WHEN** a block that already has a "Results" block below it is run again
- **THEN** the text of that "Results" block is replaced and no second one is added

### Requirement: Code runs away from the app with a 10 second limit

The code SHALL run as the body of an async function, in a worker inside a sandboxed frame that cannot reach the app's storage or session. The result text SHALL be each line the code logged (`log`, `info`, `warn`, `error`, `debug`), then the returned value or the thrown error, or "(no output)" when there is nothing. A run that has not ended after 10 seconds SHALL be stopped with "Stopped after 10s without finishing."

#### Scenario: output then a value

- **WHEN** the code logs "a" and "b" and returns 3
- **THEN** the result text is "a", "b" and "3" on three lines

#### Scenario: an error after output

- **WHEN** the code logs "before" and then throws "Error: boom"
- **THEN** the result text is "before" and "Error: boom" on two lines

#### Scenario: nothing printed or returned

- **WHEN** the code logs nothing and returns nothing
- **THEN** the result text is "(no output)"

### Requirement: Settings has a Plugins page with four sections on desktop and web

Settings SHALL have a "Plugins" page with the sections "Marketplace", "Made by agents", "Development" and "Installed". Each installed plugin SHALL show its name, "<id> · v<version> · <source> · <status>" (or "<id> · v<version> · error: <message>"), a switch that turns it on or off and an "Uninstall" button. With none installed the section SHALL read "No plugins installed".

#### Scenario: a plugin that failed to activate

- **WHEN** plugin `com.example.todo` version 0.0.1 failed with "boom"
- **THEN** its row reads "com.example.todo · v0.0.1 · error: boom" and its switch is off

### Requirement: The app finds the marketplace at /market on its server

The marketplace base SHALL be `/market` on the origin of the app's server, and `http://localhost:8099` in a debug build. A value under the local-storage key `notesgraph:pluginMarketplaceBaseUrl` SHALL replace either.

#### Scenario: a self-hosted server

- **WHEN** the app's server is `https://ng.example` and no override is set
- **THEN** the marketplace is read from `https://ng.example/market`

### Requirement: The Marketplace section lists the plugins the marketplace offers

The Marketplace section SHALL request `<marketplace base>/plugins` and show, for each plugin, its name, "<id> · v<version> · <description>" and an "Install" button, which reads "Installed" and is disabled when a plugin with that id is installed. With an empty list it SHALL read "No plugins available".

#### Scenario: a plugin that is already installed

- **WHEN** the marketplace lists `com.notesgraph.hello` and that plugin is installed
- **THEN** its button reads "Installed" and cannot be pressed

### Requirement: Marketplace listing failures are explained

When the listing fails the section SHALL read "Marketplace unavailable" with a "Try again" button and the reason: "This server requires you to be signed in to browse plugins." for a 401, "Marketplace request failed (<status>)." for any other answer that is not OK, and "The plugin marketplace is not configured on this server: the request reached the app instead of the registry." for an OK answer that is not JSON.

#### Scenario: the server has no marketplace route

- **WHEN** `/market/plugins` answers 200 with an HTML page
- **THEN** the section says the marketplace is not configured on this server

### Requirement: Installing from the marketplace loads the plugin from its download URL

Pressing "Install" SHALL load the plugin from `<marketplace base, made absolute against the server><downloadUrl>` with the source `marketplace`. A failure SHALL show the notice "Failed to install plugin" with the reason.

#### Scenario: an install

- **WHEN** the user installs an entry with `downloadUrl: "/download/com.notesgraph.hello/0.0.1"` and the app's server is `https://ng.example`
- **THEN** the plugin is loaded from `https://ng.example/market/download/com.notesgraph.hello/0.0.1`

### Requirement: A development plugin is loaded from a URL typed in Settings

The Development section SHALL have a field "Load a dev plugin" with the placeholder `http://localhost:5999` and a "Load" button. Pressing it, or Enter, SHALL load the plugin from that URL with the source `dev` and clear the field. A failure SHALL show the notice "Failed to load plugin" with the reason.

#### Scenario: an empty field

- **WHEN** the user presses "Load" with nothing typed
- **THEN** nothing is loaded

### Requirement: The phone's plugin settings list marketplace and installed plugins only

On the phone, Settings SHALL have a "Plugins" entry that opens a sheet with the sections "Marketplace" and "Installed", with the same Install button, switch and "Uninstall" as on desktop. It SHALL have no field for a development plugin's URL and no "Made by agents" section.

#### Scenario: the phone sheet

- **WHEN** the user opens Plugins in the phone's settings
- **THEN** the sheet shows "Marketplace" and "Installed" and neither a "Development" nor a "Made by agents" section

### Requirement: The server lists a workspace's agent-made plugins to its readers

`GET /api/workspaces/:workspaceId/agent-plugins` SHALL answer a signed-in user who can read the workspace with `{plugins: [{id, version, manifest, agent, updatedAt, baseUrl}]}`, the latest change first, where `baseUrl` is `/api/agent-plugins/<token>`. A user who cannot read the workspace SHALL be refused.

#### Scenario: a reader lists the plugins

- **WHEN** a reader of workspace `ws` asks for its agent plugins and it has `agent.hello` with token `tok`
- **THEN** the first plugin has `id: "agent.hello"` and `baseUrl: "/api/agent-plugins/tok"`

#### Scenario: someone who cannot read the workspace

- **WHEN** a user with no read right on `ws` asks for its agent plugins
- **THEN** the request is refused

### Requirement: An agent-made plugin's two files are served by token without sign-in

`GET /api/agent-plugins/:token/manifest.json` SHALL answer the plugin's manifest as `application/json` and `GET /api/agent-plugins/:token/index.js` its code as `text/javascript`, with no sign-in, with `Access-Control-Allow-Origin: *`, `Cache-Control: no-cache` and `X-Content-Type-Options: nosniff`. An unknown token or any other file name SHALL answer 404. The token is 24 random bytes in base64url, made at the plugin's first save and kept afterwards.

#### Scenario: the manifest and the code

- **WHEN** `manifest.json` and `index.js` are requested under the token `tok`
- **THEN** the first answers the manifest as JSON with `Access-Control-Allow-Origin: *` and the second answers the code as `text/javascript`

#### Scenario: an unknown token or another file

- **WHEN** `index.js` is requested under the token `nope`, or `server.js` under `tok`
- **THEN** each answers 404

### Requirement: The server writes an agent-made plugin's manifest

The manifest served for an agent-made plugin SHALL hold its id, name and version, its description when it has one, the saving agent's name as `author` when given, all three platforms, the saved permissions, and the client entry `index.js?v=<version>`, so each version loads from a new URL. The first save SHALL be version 1.0.0 and each later save SHALL raise the patch number by one.

#### Scenario: version 1.0.2

- **WHEN** plugin `agent.word-count` is at version 1.0.2
- **THEN** its manifest has `entry.client: "index.js?v=1.0.2"` and passes the manifest rules

#### Scenario: a plugin saved again

- **WHEN** a plugin at version 1.0.0 is saved again
- **THEN** it is at version 1.0.1

### Requirement: Agent-made plugins are offered in Settings and run only after Install

The "Made by agents" section SHALL show only while the flag `enable_agent_plugins` is on (on by default) and the open workspace is not a local one. Each plugin SHALL show its name and "v<version> · by <agent> · uses <permissions> · <description>" ("asks for no permissions" when it has none) with an "Install" button. Nothing of an agent-made plugin SHALL run before the user presses it; the plugin is then loaded from its base URL on the workspace's server with the source `agent`.

#### Scenario: the load URL

- **WHEN** a plugin's base URL is `/api/agent-plugins/tok` and the server is `http://localhost:3010/`
- **THEN** it is loaded from `http://localhost:3010/api/agent-plugins/tok`

#### Scenario: a local workspace

- **WHEN** the open workspace is a local one
- **THEN** Settings has no "Made by agents" section

#### Scenario: no plugins yet

- **WHEN** the workspace has no agent-made plugin
- **THEN** the section reads "No agent plugins yet"

### Requirement: A failed listing of agent-made plugins is explained

When the list of agent-made plugins cannot be read, the "Made by agents" section SHALL read "Could not list agent plugins" with the reason and a "Try again" button, which asks again.

#### Scenario: the server cannot be reached

- **WHEN** the request for the workspace's agent plugins fails
- **THEN** the section reads "Could not list agent plugins" and offers "Try again"

### Requirement: An installed agent-made plugin takes the agent's newer versions

An installed agent-made plugin SHALL be loaded again from the server at each app start, which gives the latest saved version. In Settings, when the installed version differs from the server's, its button SHALL read "Update to v<version>" and pressing it SHALL load that version at once; otherwise it SHALL read "Installed" and be disabled. A failed load SHALL show the notice "Could not load <name>".

#### Scenario: the agent saved a new version

- **WHEN** version 1.0.1 is installed and the server lists 1.0.2
- **THEN** the button reads "Update to v1.0.2"

### Requirement: The marketplace server is set up by environment variables

The marketplace server SHALL listen on `PORT` (8099 by default) and keep `registry.json`, `developers.json`, `signing-key.json` and `plugins/<id>/<version>/` under `PLUGIN_DATA_DIR` (`./data` by default). `NOTESGRAPH_URL` (default `http://localhost:3010`) names the app it asks about callers, `PLUGIN_SITE_DIR` the website's files, `PLUGIN_SEED_DIR` the bundled plugins, and `AUTO_APPROVE` set to `false` holds submissions for review.

#### Scenario: defaults

- **WHEN** the server starts with none of these set
- **THEN** it listens on port 8099, keeps its data under `./data` and approves submissions at once

### Requirement: The marketplace answers health and its public key

`GET /health` SHALL answer `{ok: true}`. `GET /pubkey` SHALL answer `{publicKey}`, the public half of an Ed25519 key pair the server makes at its first start and keeps in `signing-key.json`.

#### Scenario: health

- **WHEN** `GET /health` is requested
- **THEN** the answer is 200 with `{ok: true}`

### Requirement: Marketplace JSON answers allow any origin

Every JSON answer and every download SHALL carry `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, POST, OPTIONS` and `Access-Control-Allow-Headers: Content-Type, Authorization, x-notesgraph-version`. Any `OPTIONS` request SHALL answer 204 with those headers. A route that does not exist SHALL answer 404 `{error: "not found"}`, and a failure inside a route 500 with `{error}`.

#### Scenario: a preflight

- **WHEN** a browser sends `OPTIONS /plugins`
- **THEN** the answer is 204 with the three headers

### Requirement: The marketplace lists the newest approved version of each plugin

`GET /plugins` SHALL answer `{plugins}` with, for each plugin id, its approved version published last: `id`, `version`, `name`, `description`, `author`, `platforms`, `permissions`, `hasServer`, `status`, `signature`, `publishedAt`, `downloadUrl` (`/download/<id>/<version>`) and, for a developer's submission, `developer: {name, keyId}`. With `?q=` only plugins whose name, id or description holds the text, in any letter case, are listed.

#### Scenario: a search

- **WHEN** `GET /plugins?q=HELLO` is requested and `com.notesgraph.hello` is approved
- **THEN** the list holds that plugin with `downloadUrl: "/download/com.notesgraph.hello/0.0.1"`

#### Scenario: a pending version

- **WHEN** a plugin's only version is pending
- **THEN** `GET /plugins` does not list it

### Requirement: The marketplace lists one plugin's versions

`GET /plugins/<id>` SHALL answer `{id, versions}` with the plugin's approved versions. When the plugin has a pending or rejected version, a signed-in developer SHALL also get their own such versions, and their own versions then carry the file list, `rejectedReason` and `reviewedAt`. With no version to show it SHALL answer 404 `{error: "not found"}`.

#### Scenario: an unknown plugin

- **WHEN** `GET /plugins/com.example.none` is requested
- **THEN** the answer is 404 with `{error: "not found"}`

### Requirement: The marketplace serves a version's files

`GET /download/<id>/<version>/<path>` SHALL answer the stored file with a content type from its extension: `.json`, `.js` and `.mjs`, `.css`, `.svg`, `.html`, `.png`, `.jpg` and `.jpeg`, `.webp`, `.ico`, `.woff2`, `.md` and `.txt`, else `application/octet-stream`. A missing file, or a path holding `..`, SHALL answer 404 "not found".

#### Scenario: a manifest

- **WHEN** `GET /download/com.notesgraph.hello/0.0.1/manifest.json` is requested
- **THEN** the answer is the manifest as `application/json`

#### Scenario: a climbing path

- **WHEN** the path holds `..`
- **THEN** the answer is 404

### Requirement: The marketplace asks the app who a caller is

For routes that need a caller, the server SHALL forward the request's `Cookie` and `Authorization` headers to the app's `/graphql`, asking for the current user's id, name, email and features, and wait at most 5 seconds. A user whose features hold `Admin` is an admin. A request with neither header SHALL count as nobody without the app being asked; a signed-out answer, an error answer or a failed request SHALL count as nobody too.

#### Scenario: an admin's cookie

- **WHEN** a request carries `cookie: sid=abc` and the app answers user `u1` with features `["Admin"]`
- **THEN** the caller is `u1` and an admin, and the cookie was forwarded with no `authorization` header

#### Scenario: no credentials

- **WHEN** a request carries neither a cookie nor an authorization header
- **THEN** the caller is nobody and the app is not asked

#### Scenario: the app fails

- **WHEN** the app answers 500, answers no current user, or cannot be reached
- **THEN** the caller is nobody

#### Scenario: a user without the Admin feature

- **WHEN** the app answers a user with features `["ProPlan"]`
- **THEN** the caller is not an admin

### Requirement: The marketplace tells a caller who they are

`GET /me` SHALL answer `{user, developer}`: `user` is `{id, name, email, admin}` or null when nobody is signed in, and `developer` is `{id, name, publicKey, keyId, createdAt}` with the caller's current key, or null when the caller has not signed up as a developer.

#### Scenario: a signed-out visitor

- **WHEN** `GET /me` is requested with no credentials
- **THEN** the answer is `{user: null, developer: null}`

### Requirement: A signed-in user becomes a developer by registering a public key

`POST /developers {name, publicKey}` SHALL register the caller as a developer and answer `{developer}`. Nobody signed in SHALL get 401 "sign in first". The name is trimmed and cut to 80 characters; an empty one SHALL get 400 "name is required". The key MUST be a raw 32-byte Ed25519 public key in base64, else 400 "publicKey must be a raw 32-byte Ed25519 public key, base64". A key another developer holds SHALL get 400 "that key is registered to another developer".

#### Scenario: a sign-up

- **WHEN** user `u1` registers the name "  Acme  " with a valid key
- **THEN** the developer is saved with the name "Acme" and one key

#### Scenario: bad input

- **WHEN** a user registers with an empty name, with the key "nope", or with a key user `u1` already registered
- **THEN** the answers are "name is required", an error naming Ed25519, and "that key is registered to another developer"

### Requirement: Registering a new key retires the old one and keeps it on record

When a developer registers a different key, the server SHALL mark their earlier keys retired, keep them on record and make the new key the current one; the name SHALL be updated too. A key is named by its key id: the first 16 hex characters of the SHA-256 of the raw key. Developers SHALL be kept in `developers.json`.

#### Scenario: a rotation

- **WHEN** developer `u1` registers a second key with the name "Acme Inc"
- **THEN** the developer has two keys, the first retired and the second not, is named "Acme Inc", and is still found by the first key's id

#### Scenario: a restart

- **WHEN** a developer was registered and the developer file is read again
- **THEN** the developer is there

### Requirement: Only a developer with a registered key can publish

`POST /publish {manifest, files, keyId, signature}` SHALL answer 401 "sign in first" to nobody, 403 "sign up as a developer and register a key first" to a user who is not a developer, and 403 "key <keyId> is not registered to you" (or "key (none) is not registered to you") when `keyId` is not one of the caller's keys, current or retired.

#### Scenario: a signed-in user who is not a developer

- **WHEN** a signed-in user who never registered a key posts to `/publish`
- **THEN** the answer is 403 with "sign up as a developer and register a key first"

### Requirement: A submission is signed over its manifest and files

The signature MUST be a base64 Ed25519 signature, by the key named in `keyId`, over this digest: the SHA-256 of the manifest's JSON text as sent, followed for each file path in sorted order by the path, a line break, the hex SHA-256 of the file's bytes and a line break. A signature that does not verify SHALL get 403 "signature does not verify against your registered key: sign the exact manifest and files you are sending".

#### Scenario: the digest of a fixed input

- **WHEN** the manifest is `{"id":"a.b","version":"0.0.1"}` and the one file `index.js` holds "x"
- **THEN** the digest is the SHA-256 of that JSON text, then "index.js", a line break, the hex SHA-256 of "x" and a line break

#### Scenario: what changes the digest

- **WHEN** the manifest's keys are sent in another order, or one file byte changes
- **THEN** the digest changes; the order of the file map does not change it

#### Scenario: a wrong key or a changed input

- **WHEN** a signature is checked against another key, against a changed digest, or is not base64 of 64 bytes
- **THEN** it does not verify

#### Scenario: a file sent as base64

- **WHEN** a file is sent as `{base64}`
- **THEN** its decoded bytes are what is hashed

### Requirement: A plugin id belongs to whoever published it first

The server SHALL refuse a submission whose manifest id was first published by another developer with 403 "plugin id <id> belongs to another developer". The ids of the bundled plugins belong to the marketplace itself.

#### Scenario: someone else's id

- **WHEN** developer `u2` submits a version of an id that `u1` published first
- **THEN** the answer is 403 with "plugin id <id> belongs to another developer"

### Requirement: Submitted files are text or base64 and at most 20 MB together

`files` MUST be an object of path to content, each content a string or `{base64}`; otherwise the answer is 400 "files must be an object of path -> content" or "file <path> must be a string or { base64 }". A path that holds `..`, starts with `/` or holds a backslash SHALL get 400 "bad file path: <path>". Files over 20 MB together SHALL get 400 "submission is over 20 MB".

#### Scenario: a path that climbs

- **WHEN** a submission holds the file path `../x.js`
- **THEN** the answer is 400 with "bad file path: ../x.js"

### Requirement: A submission must be a new version with its entry files

The server SHALL answer 400 `{error: "invalid manifest", issues}` for a manifest that breaks the manifest rules, 409 "<id>@<version> already exists; bump the version" for a version already in the registry, 400 "missing client entry file: <file>" when the client entry is not among the files, and 400 "missing server entry file: <file>" when the manifest names a server entry that is not among them.

#### Scenario: the same version again

- **WHEN** a developer submits `com.example.todo` version 0.0.1 a second time
- **THEN** the answer is 409 with "com.example.todo@0.0.1 already exists; bump the version"

### Requirement: An accepted submission is stored, countersigned and approved or held

An accepted submission's files and `manifest.json` SHALL be written under `plugins/<id>/<version>/`, with a `package.json` of `{"type": "module"}` when it brings none. The entry in `registry.json` SHALL carry the marketplace's own signature, the developer's id, name, key id and signature, and the status `approved`, or `pending` when `AUTO_APPROVE` is `false`. The answer SHALL be the entry with its file list.

#### Scenario: review is on

- **WHEN** `AUTO_APPROVE` is `false` and a developer's submission is accepted
- **THEN** the answer has `status: "pending"` and `GET /plugins` does not list the version

### Requirement: A developer sees their own submissions

`GET /me/plugins` SHALL answer a signed-in caller with `{plugins}`: every version they submitted, the latest first, each with its status, file list, `rejectedReason` and `reviewedAt`. Nobody signed in SHALL get 401 "sign in first".

#### Scenario: a rejected version

- **WHEN** a developer's version was rejected with the reason "bundles its own React"
- **THEN** `GET /me/plugins` lists it with `status: "rejected"` and that reason

### Requirement: Admins review pending submissions

`GET /admin/pending` SHALL list pending versions, the oldest first. `POST /admin/<id>/<version>/approve` SHALL set the status `approved` and clear any reason; `POST /admin/<id>/<version>/reject` with `{reason}` SHALL set `rejected` and keep the reason, cut to 2,000 characters. Both set `reviewedAt` and answer the entry. Nobody signed in SHALL get 401 "sign in first", a user who is not an admin 403 "admins only", an unknown version 404 "not found" and another action 400 "bad action".

#### Scenario: a user who is not an admin

- **WHEN** a signed-in user without the Admin feature requests `GET /admin/pending`
- **THEN** the answer is 403 with "admins only"

#### Scenario: an approval

- **WHEN** an admin approves a pending version
- **THEN** its status is `approved` and `GET /plugins` lists it

### Requirement: Bundled plugins are published at every start

At each start the server SHALL publish every folder of the seed folder that has a valid `manifest.json` and the entry files it names, with those entry files only, as approved whatever `AUTO_APPROVE` says, replacing the entry of the same id and version. A folder with an invalid manifest, such as the template, SHALL be skipped. The repository bundles six, with ids under `com.notesgraph.`: `hello`, `logseq-flashcards`, `notes-graph-import`, `ponytail`, `registry` and `video-editor`.

#### Scenario: review is on

- **WHEN** the server starts with `AUTO_APPROVE` set to `false`
- **THEN** the bundled plugins are listed by `GET /plugins` as approved

### Requirement: The bundled plugins add commands to the command palette

Once installed, the bundled plugins SHALL add these commands: Hello Plugin "Plugin: Say hello", "Plugin: Insert a paragraph" and "Plugin: Call backend (greet)"; Ponytail "Ponytail: Review the change in this note"; Logseq Flashcards "Logseq flashcards: Copy this note's cards" and "Logseq flashcards: Download this note as a Logseq page"; Video Editor "Video editor: New project", "Video editor: Install the agent" and "Video editor: Edit this video"; Machine Registry "Registry: summarise devices".

#### Scenario: say hello twice

- **WHEN** "Plugin: Say hello" is run a second time on a device
- **THEN** the notice reads "Run count: 2 (persisted across reloads)"

### Requirement: The bundled plugins add panels, a settings page and an importer

Once installed, Hello Plugin SHALL add the sidebar panel "Hello Panel", Logseq Flashcards the panel "Logseq flashcards", Video Editor the panel "Video editor", Machine Registry the settings page "Machine Registry", and Notes Graph Import the importer "Notes graph (JSON)", which takes `.json` and `.txt` files.

#### Scenario: the registry plugin

- **WHEN** Machine Registry is installed
- **THEN** Settings lists "Machine Registry" and the palette lists "Registry: summarise devices"

### Requirement: Ponytail starts a review agent on the open note

"Ponytail: Review the change in this note" SHALL install the agent template `ponytail-review` when the workspace lacks it, on the first listed device that is not `cloud` (else the first device), start it on the open note and show the notice "Review started". With no note open it SHALL show "Open a note first" and start nothing. A failure SHALL show "Could not start the review" with the reason.

#### Scenario: no note open

- **WHEN** the command is run with no note open
- **THEN** the notice reads "Open a note first" and no agent is installed or started

#### Scenario: a laptop and the cloud

- **WHEN** the devices are `cloud` and `laptop` and a note is open
- **THEN** the review agent is installed once on `laptop` and started on that note

### Requirement: Logseq Flashcards exports the open note's cards

The two Logseq commands SHALL work on the open note. With no note open they SHALL show "Open a note first", and with no cards found "No flashcards in "<title>"". Copy SHALL put the cards on the clipboard as Logseq `#card` blocks. Download SHALL save them as `<title>.md`, where each of `\ / : * ? " < > | #` in the title becomes `_` and an empty title becomes `Untitled`, and show "Saved <file name>".

#### Scenario: a title with a slash

- **WHEN** the note "A/B test" with one card is downloaded
- **THEN** the file is named `A_B test.md`

### Requirement: The marketplace runs a plugin's server functions

`POST /p/<pluginId>/<fn>` SHALL run the function `<fn>` of the plugin's approved version published last that has a server entry, give it the request as `{method, headers, query, body}` and answer `{result}` with what it returns. A plugin with no such version SHALL get 404 `{error: "no server for plugin"}`. A function the server file does not define SHALL get 500 with an error holding "function not found: <fn>".

#### Scenario: the hello plugin's greet

- **WHEN** `POST /p/com.notesgraph.hello/greet` is sent with the body `{"name": "Ada"}` for the first time
- **THEN** the answer is `{result: {message: "Hello, Ada!", serverCount: 1}}`

#### Scenario: a plugin with no server

- **WHEN** `POST /p/com.notesgraph.ponytail/greet` is sent
- **THEN** the answer is 404 with `{error: "no server for plugin"}`

### Requirement: A server function gets storage of its own plugin

A server function SHALL get a context with its plugin id, a key-value store kept in `plugins/<id>/kv.json`, a blob store kept under `plugins/<id>/blob/`, the secrets read from `plugins/<id>/secrets.json`, a `fetch` and a `log` that prefixes lines with `[plugin:<id>]`. The stores are shared by all versions of the plugin.

#### Scenario: a counter across calls

- **WHEN** the hello plugin's `greet` is called twice
- **THEN** the second answer has `serverCount: 2`

### Requirement: The marketplace serves its website

`GET /` SHALL answer the website's `index.html` with `cache-control: no-cache`, and `GET /site/<file>` its files with `cache-control: public, max-age=300`; a file that is missing, or a path holding `..`, SHALL answer 404. The site has the pages `#/` (browse and search), `#/plugin/<id>`, `#/developer`, `#/publish`, `#/mine` and, for admins, `#/review`. A signed-out visitor to a page that needs a user SHALL be asked to sign in to the app.

#### Scenario: a missing site file

- **WHEN** `GET /site/nope.js` is requested
- **THEN** the answer is 404

### Requirement: A developer's key is made in the browser

The website SHALL make the developer's Ed25519 key pair in the browser, send only the public key to the server, and give the key file `notesgraph-developer-key.json` to download: `kind: "notesgraph-developer-key"`, `version: 1`, `keyId`, `name`, `publicKey` (raw, base64), `privateKey` (PKCS#8, base64) and `createdAt`. Keeping the key file in the browser's local storage SHALL be off unless the developer chooses it.

#### Scenario: a file that is not a key file

- **WHEN** the developer picks a JSON file whose `kind` is not `notesgraph-developer-key`
- **THEN** the site says "That is not a notesgraph-developer-key.json file."

### Requirement: The website reads a plugin from a zip or a folder

The publish page SHALL take a `.zip` or a picked folder with `manifest.json` at its root or one folder down, else say "No manifest.json found: zip the plugin folder so manifest.json is at its root (or one folder down).". It SHALL leave out `__MACOSX/`, `.DS_Store`, `Thumbs.db` and `.git/`, and from a folder also `node_modules/` and `dist/`. An encrypted zip entry SHALL be refused with "<name> is encrypted; zips must not be password-protected."

#### Scenario: a zip of the folder

- **WHEN** a zip holds `todo/manifest.json` and `todo/index.js` and nothing else
- **THEN** the plugin's files are `manifest.json` and `index.js`

### Requirement: The website checks and signs a submission before sending it

The publish page SHALL list these problems and keep "Sign and publish" disabled while there is one: a bad id, an empty name, a bad version, a client or server entry that is not in the bundle, and unknown permissions. It SHALL send files ending `.js`, `.mjs`, `.css`, `.json`, `.svg`, `.md`, `.txt` or `.html` as text and all others as `{base64}`, sign the submission with the developer's key and post it to `/publish`.

#### Scenario: text and binary files

- **WHEN** the bundle holds `readme.md` with the text "hello ✓" and `icon.png`
- **THEN** `readme.md` is sent as that string and `icon.png` as `{base64}` of its bytes

#### Scenario: a .js file that is not UTF-8

- **WHEN** a file `bad.js` holds bytes that are not valid UTF-8
- **THEN** it is sent as `{base64}` so the same bytes are signed and stored

#### Scenario: a signature made in the browser

- **WHEN** the site signs a manifest and files, and the version in the manifest is then changed to 9.9.9
- **THEN** the signature verifies for the first input and not for the changed one

### Requirement: notesgraph plugin create makes a plugin folder from the template

`notesgraph plugin create <name> [dir]` SHALL copy the plugin template to `dir`, or to `./<name>`, and replace `__PLUGIN_ID__` in its files with the name when it holds a dot, else with `com.example.<name>`, and `__PLUGIN_NAME__` with the name. When the target exists it SHALL print "error: <target> already exists" and exit with 1.

#### Scenario: a name with no dot

- **WHEN** `notesgraph plugin create todo` is run
- **THEN** the folder `./todo` holds a manifest with `id: "com.example.todo"` and `name: "todo"`

### Requirement: notesgraph plugin build runs the plugin's build file

`notesgraph plugin build [dir]` SHALL run `node build.mjs` in the plugin folder when that file is there, else print "no build.mjs — skipping build", and then print "Done.". `notesgraph plugin dev` and `notesgraph plugin publish` SHALL do the same build step first.

#### Scenario: a folder with no build file

- **WHEN** `notesgraph plugin build` is run in a folder with no `build.mjs`
- **THEN** it prints "no build.mjs — skipping build" and "Done."

### Requirement: notesgraph plugin dev serves the folder on the loopback address

`notesgraph plugin dev [dir] [--port|-p <port>] [--origin <origin>]` SHALL serve the plugin folder on `127.0.0.1` at the port (5999 by default) and print the URL to load in Settings. It SHALL answer `GET` and `HEAD` with the file and its content type, `OPTIONS` with 204, and any other method with 405. A request whose `Host` is not `localhost` or `127.0.0.1` SHALL get 403 "forbidden host".

#### Scenario: the manifest and the entry

- **WHEN** the app requests `/manifest.json` and `/dist/index.js?t=1`
- **THEN** both answer 200, as `application/json` and `text/javascript`

#### Scenario: a rebound host name

- **WHEN** a request arrives with the host `rebound.example:<port>`
- **THEN** the answer is 403 and holds nothing of the manifest; with the host `localhost:<port>` it is 200

#### Scenario: the listening address

- **WHEN** the dev server starts
- **THEN** it listens on 127.0.0.1 only

### Requirement: The dev server answers only the app's origins

A request with an `Origin` SHALL be served only when the origin is allowed, with `Access-Control-Allow-Origin` set to it and `Vary: Origin`; any other origin SHALL get 403 "forbidden origin". Allowed are the two hosted web apps, the desktop app's `assets://.` and `assets://another-host`, `http://localhost:8080` and `http://127.0.0.1:8080`, the same two on `DEV_PORT` when set, and each `--origin` given, without its trailing slash. A preflight asking for private-network access SHALL be granted it.

#### Scenario: an origin that is not the app

- **WHEN** a request carries `Origin: https://evil.example`
- **THEN** the answer is 403 with no `Access-Control-Allow-Origin`

#### Scenario: no origin

- **WHEN** a request carries no `Origin`
- **THEN** the answer is 200 with no `Access-Control-Allow-Origin`

#### Scenario: a preflight

- **WHEN** an allowed origin sends `OPTIONS /manifest.json` with `access-control-request-private-network: true`
- **THEN** the answer is 204 with that origin allowed, `GET` among the allowed methods, `access-control-allow-private-network: true` and an empty body

#### Scenario: DEV_PORT and --origin

- **WHEN** `DEV_PORT` is 8093 and `--origin https://notes.example.org/` is given
- **THEN** `http://localhost:8093`, `http://127.0.0.1:8093`, `https://notes.example.org` and `http://localhost:8080` are allowed

### Requirement: The dev server serves nothing outside the folder and no dotfiles

The dev server SHALL answer 404 for a path that leaves the plugin folder, however it is encoded, for a file or folder whose name starts with a dot, for a folder, for a missing file and for a path with broken percent-encoding, and SHALL keep serving afterwards.

#### Scenario: a climb into a sibling folder

- **WHEN** `/../myplug-secrets/key.txt`, `/%2e%2e/myplug-secrets/key.txt`, `/..%2fmyplug-secrets%2fkey.txt` or `/dist/../../myplug-secrets/key.txt` is requested
- **THEN** each answers 404 and holds nothing of that file

#### Scenario: dotfiles

- **WHEN** `/.env`, `/%2eenv`, `/.git/config` or `/dist/.cache/state` is requested
- **THEN** each answers 404

#### Scenario: broken percent-encoding

- **WHEN** `/%E0%A4%A` is requested and then `/manifest.json`
- **THEN** the first answers 404 and the second 200

### Requirement: notesgraph plugin publish posts the plugin to a registry

`notesgraph plugin publish [dir] [--registry <url>]` SHALL post `{manifest, files}`, where `files` holds the client and server entry files named in the manifest, to `<registry>/publish`. The registry is `NOTESGRAPH_PLUGIN_REGISTRY`, else `http://localhost:8099`. It SHALL print "<status>: <answer>" and exit with 0 only when the answer is OK.

#### Scenario: the registry refuses

- **WHEN** the registry answers 401
- **THEN** the command prints "401: " with the answer's text and exits with 1
