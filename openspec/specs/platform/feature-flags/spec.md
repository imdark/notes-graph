# feature-flags Specification

## Purpose

New features ship behind a feature flag in the app. This spec covers how a flag is declared, how its value is decided from its default, the user's own setting and an admin's setting for everyone, how each flag is stamped with the commit that added it, and how the app uses that stamp and the server's deploy record to say whether production's build has the flag. What a given flag turns on belongs to the feature's own spec.

## Requirements

### Requirement: Flags are declared in one list

Every feature flag SHALL be declared once in the app's flag list (`packages/frontend/core/src/modules/feature-flag/constant.ts`) under its key, with the `commit` that added it, a `category` (`notesgraph`, or `blocksuite` with the editor flag it drives), a display name, and optionally a description, `configurable` (true when left out), `defaultState`, `hide`, and a feedback type (`discord`, `email` or `github`) with a feedback link.

#### Scenario: the release screen flag

- **WHEN** the flag list is read for `enable_release_screen`
- **THEN** the entry has category `notesgraph`, `configurable` true, `defaultState` true and a 40-digit `commit`

### Requirement: Every flag carries the commit that added it

The flag list's test MUST fail for any flag whose `commit` is not 40 lowercase hex digits, so a flag added with the placeholder `commit: ''` cannot pass until it is stamped.

#### Scenario: an unstamped flag

- **WHEN** the flag list holds a flag with `commit: ''` and the flag list test runs
- **THEN** the test case for that flag fails

### Requirement: How a flag's value is decided

A flag's value in the app SHALL be the admin's setting for everyone when there is one. Otherwise, for a configurable flag it SHALL be the user's own setting when they have made one, else the flag's default; for a flag that is not configurable it SHALL be the default whatever the user's stored setting is.

#### Scenario: an admin turned a flag off

- **WHEN** a configurable flag defaults to on, the user has switched it on, and the admin has set it off for everyone
- **THEN** the flag is off in that user's app

#### Scenario: no setting at all

- **WHEN** a configurable flag defaults to off and neither the user nor an admin has set it
- **THEN** the flag is off

### Requirement: A user's own setting is kept on the device

When a user switches a configurable flag, the app SHALL store the choice in its device-wide state under `notesgraph-flag:<flag key>`, so it holds for every workspace opened in that app and is not sent to the server. Switching a flag that is not configurable SHALL store nothing.

#### Scenario: a user turns a flag on

- **WHEN** a user switches the configurable flag `enable_deploy_with_automations` on
- **THEN** the app's device-wide state holds `true` under `notesgraph-flag:enable_deploy_with_automations`

### Requirement: The Experimental features panel

The Experimental features panel in desktop settings SHALL show a prompt with a disclaimer checkbox and a confirm button that is disabled until the box is ticked, until the user has confirmed once in that browser. After that it SHALL list one switch for each flag that is configurable and not hidden. A flag an admin has set for everyone SHALL show its switch disabled with the text "Turned on for everyone by your server's admin." or "Turned off for everyone by your server's admin.".

#### Scenario: opening the panel for the first time

- **WHEN** a user opens the Experimental features panel, ticks the disclaimer and confirms
- **THEN** the prompt goes and the list of flag switches is shown

#### Scenario: a hidden flag

- **WHEN** the list is shown and `enable_ai` is declared with `hide: true`
- **THEN** the list has no switch for `enable_ai`

### Requirement: The Experimental Features list on mobile

The mobile settings SHALL have an "Experimental Features" row that opens a list with one switch for each flag that is configurable and not hidden, with the flag's description under it. The list SHALL have no disclaimer prompt. A switch SHALL stay enabled when an admin has set the flag for everyone: switching it stores the user's own setting, and the flag's value stays the admin's.

#### Scenario: a flag an admin turned off

- **WHEN** an admin set a configurable flag off for everyone and a user switches it on in the mobile list
- **THEN** the flag stays off in that user's app

### Requirement: Editor flags follow the app's flags

When a document is loaded, the app SHALL copy the current value of every flag of category `blocksuite` to the editor flag it names. A flag with no value (no default and no setting) SHALL be left as the editor has it.

#### Scenario: a document opens

- **WHEN** a document is loaded while a `blocksuite` flag is on in the app
- **THEN** the editor flag it names is on for that document

### Requirement: Changing the AI flag reloads the page

When the value of `enable_ai` changes after the app has started, the app SHALL reload the page.

#### Scenario: AI is turned off

- **WHEN** the value of `enable_ai` goes from on to off in a running app
- **THEN** the page reloads

### Requirement: The server reports what an admin set for everyone

`GET /api/server/feature-flags` SHALL answer `{ overrides }`, the server config value `flags.featureOverrides`: a map from flag key to `true` (on for everyone) or `false` (off for everyone), `{}` by default. The endpoint SHALL need no sign-in.

#### Scenario: nothing set

- **WHEN** `GET /api/server/feature-flags` is sent to a server whose `flags.featureOverrides` was never changed, with no sign-in
- **THEN** the answer is HTTP 200 with `{"overrides": {}}`

### Requirement: Only the server's admin changes the overrides

`flags.featureOverrides` SHALL be changed with the GraphQL mutation `updateAppConfig` (module `flags`, key `featureOverrides`), which MUST be refused for anyone who is not the server's admin signed in with a session. A value that is not a map of text keys to true or false MUST be refused as invalid config input. A saved change SHALL take effect on the running server without a restart.

#### Scenario: a member tries

- **WHEN** a signed-in user who is not the server's admin sends `updateAppConfig` for `flags.featureOverrides`
- **THEN** the request fails with an action-forbidden error and the overrides are unchanged

### Requirement: The app applies the overrides when a workspace opens

When a workspace on a server is opened, the app SHALL read `GET /api/server/feature-flags` from that server and apply it: each flag the answer lists follows it, and every other flag loses any admin setting. The app SHALL change nothing when the answer is not a success or its body starts with `<` (a server without the endpoint answers with the app's page). A local workspace has no server and SHALL read nothing.

#### Scenario: an override is removed on the server

- **WHEN** the app holds an admin setting for `enable_x` and the server's answer no longer lists `enable_x`
- **THEN** `enable_x` goes back to the user's own setting or its default

#### Scenario: the Feature flags page is opened

- **WHEN** a user opens `/feature-flags` in a workspace on a server
- **THEN** the app reads `GET /api/server/feature-flags` again and applies the answer

### Requirement: The last known overrides hold from the next start

The app SHALL keep each admin setting it applied in its device-wide state under `notesgraph-flag-admin:<flag key>`, and use it from the next start before the server has answered.

#### Scenario: starting offline

- **WHEN** the server set `enable_x` off for everyone, the app applied that, and the app is then started with no network
- **THEN** `enable_x` is off

### Requirement: The Feature flags page lists every flag

The page at `/feature-flags` in a workspace, on desktop and mobile, SHALL list every flag in the build with its display name, key, the first 7 digits of its commit (a link to that commit on GitHub when the deploy record names a repo; the badge "No commit" when it has none), "On here" or "Off here" for its value in this app, and a selector of who decides it.

#### Scenario: a stamped flag

- **WHEN** the page lists a flag stamped with a commit and production's deploy record names a repo
- **THEN** the row shows the flag's key and a 7-digit link to `https://github.com/<repo>/commit/<commit>`

### Requirement: An admin sets a flag for everyone from the page

Each row's selector SHALL offer "Each user (default on|off)" (or "Default (on|off)" for a flag that is not configurable), "On for everyone" and "Off for everyone". Choosing one SHALL send `updateAppConfig` with the whole override map: the flag set to true or false, or removed for the first choice, and apply it in this app at once. A failure SHALL show "Could not change the flag" with the reason.

#### Scenario: on for everyone

- **WHEN** the admin picks "On for everyone" for `enable_x` while the map is `{ "enable_y": false }`
- **THEN** the app sends `flags.featureOverrides` as `{ "enable_y": false, "enable_x": true }`

#### Scenario: back to each user

- **WHEN** the admin picks "Each user" for `enable_y` while the map is `{ "enable_y": false }`
- **THEN** the app sends `flags.featureOverrides` as `{}`

### Requirement: The page is read-only for everyone else

The selectors SHALL be disabled unless the signed-in user is the server's admin and the overrides have been read from the server. To anyone who is not known to be the admin the page SHALL show "Only this server's admin can turn flags on or off for everyone.". In a local workspace, which has no server, nobody is the admin and every selector SHALL be disabled. When reading the overrides fails, the page SHALL show the error's text above the list.

#### Scenario: a member opens the page

- **WHEN** a user who is not the server's admin opens `/feature-flags`
- **THEN** every selector is disabled and the admin-only line is shown

#### Scenario: a local workspace

- **WHEN** `/feature-flags` is opened in a local workspace
- **THEN** every selector is disabled and the admin-only line is shown

### Requirement: Whether production has a flag

The app SHALL decide whether production's build has a flag from the deploy record's `featureFlags` map: in production when the map lists the flag's key with the same commit as the flag's stamp, not in production when the key is missing or its commit differs, and unknown when there is no deploy record, the record has no `featureFlags`, or the flag has no commit.

#### Scenario: the same commit

- **WHEN** the record's `featureFlags` is `{ enable_x: "aaaa…" }` (40 digits) and `enable_x` is stamped with that commit
- **THEN** the flag is in production

#### Scenario: another commit or a missing key

- **WHEN** the same record is checked for `enable_y`, or for `enable_x` stamped with a different commit
- **THEN** the flag is not in production

#### Scenario: no record

- **WHEN** there is no deploy record, or the record has no `featureFlags`, or the flag's commit is empty
- **THEN** nothing is said about the flag

### Requirement: The page checks the flags against production

Each row SHALL show "In prod" or "Not in prod" when that can be told. The page's first line SHALL read "Checking what prod runs…" until the deploy record is read, then "Checked against prod's build <7 digits>: it has every flag listed here." or "N of these is|are not in it yet.". With no record, or one with no `featureFlags`, it SHALL read "Prod's deploy record doesn't list feature flags yet, so they can't be checked against it. It will from the next deploy.".

#### Scenario: two flags not deployed yet

- **WHEN** the deploy record lists flags and two of the app's flags are not in production
- **THEN** the first line ends "2 of these are not in it yet." and those two rows show "Not in prod"

#### Scenario: a server with no deploy record

- **WHEN** the page is opened on a server that has no deploy record, or whose record cannot be read
- **THEN** the first line is the "doesn't list feature flags yet" text and no row shows "In prod" or "Not in prod"

### Requirement: The Deployments screen names the flags not in production

When the deploy record lists flags, the Production card of the Deployments screen SHALL show a line "Flags not in prod:" followed by the keys of the app's flags that are not in production, or "none", and a "Feature flags" link that opens `/feature-flags`. With no flag list in the record the line SHALL be left out.

#### Scenario: one flag waiting for a deploy

- **WHEN** the app has the flag `enable_x` and production's record does not list it
- **THEN** the card shows "Flags not in prod: enable_x"

### Requirement: The older Deployments view names the flags not in production

While `enable_release_screen` is off, the Deployments screen SHALL show, when the deploy record lists flags, "Prod has every feature flag this app has." or "Not in prod yet: <keys>.", followed by a "Feature flags" link that opens `/feature-flags`. With no flag list in the record the line SHALL be left out.

#### Scenario: nothing waiting

- **WHEN** the older view is shown and every flag of the app is in production
- **THEN** the line reads "Prod has every feature flag this app has." with the "Feature flags" link

### Requirement: Stamping flags with their commit

`node scripts/stamp-feature-flags.mjs`, run from the repository root, SHALL find each flag in the flag list with no commit, look up the oldest commit that added or removed the flag's opening line in that file, write it as the flag's `commit` (replacing a `commit: ''` placeholder, or adding the line right after the opening line), and print `<flag key>: <7 digits>`. With nothing to stamp it SHALL print "Every feature flag has its commit." and exit 0.

#### Scenario: a new committed flag

- **WHEN** a flag was committed with `commit: ''` and the script is run
- **THEN** the placeholder is replaced by the 40-digit hash of that commit and the script prints the key with the first 7 digits

### Requirement: Checking for unstamped flags

With `--check` the script SHALL change nothing. When any flag has no commit it SHALL print "No commit on: <keys>. Commit the flag, then run node scripts/stamp-feature-flags.mjs." to standard error and exit 1.

#### Scenario: one unstamped flag

- **WHEN** `node scripts/stamp-feature-flags.mjs --check` is run while `enable_x` has `commit: ''`
- **THEN** the message names `enable_x`, the exit code is 1 and the flag list is unchanged

### Requirement: A flag in no commit cannot be stamped

When a flag with no commit is in no commit of the flag list yet, the script SHALL leave it unstamped, still write the stamps of the other flags, print "Not in any commit yet: <keys>. Commit them, then run this again." to standard error and exit 1.

#### Scenario: stamping before committing

- **WHEN** a new flag is added to the flag list, not committed, and the script is run
- **THEN** the flag keeps its empty commit and the exit code is 1

### Requirement: The deploy record lists the build's flags

When the deploy record is written (`node scripts/prod/deploy-info.mjs`), its `featureFlags` SHALL map each flag key in the flag list to its stamped commit, leaving out any flag with no commit or whose commit is not in the history of the commit being deployed.

#### Scenario: a stamp that is not in the history

- **WHEN** a flag is stamped with a commit that is not an ancestor of the deployed commit
- **THEN** the record's `featureFlags` does not list that flag, and the app shows it as not in production
