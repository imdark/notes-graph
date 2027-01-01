# claude-code-plugin Specification

## Purpose

The Claude Code plugin connects a person's Claude Code to one NotesGraph workspace and brings two skills for working on notes. This spec covers the marketplace this repo offers, the plugin's options and server, and how its skills are kept the same as their source. The endpoint it calls belongs to `mcp/mcp-server`.

## Requirements

### Requirement: The repo is a Claude Code marketplace

`.claude-plugin/marketplace.json` SHALL name the marketplace `notesgraph` and list one plugin, `notesgraph`, in `plugins/notesgraph`. The plugin SHALL have no `version`, so Claude Code takes each new commit as an update.

#### Scenario: installing the plugin

- **WHEN** a person adds this repo as a marketplace and installs `notesgraph@notesgraph`
- **THEN** Claude Code has the MCP server `notesgraph` and the skills `compile-into-notes` and `notes-health-check`

### Requirement: The plugin connects to one workspace

The plugin SHALL set up an HTTP MCP server at `<server_url>/api/workspaces/<workspace_id>/mcp` from its options. `workspace_id` and `access_token` are required; `server_url` SHALL default to `https://app.notesgraph.com`.

#### Scenario: no server address given

- **WHEN** only `workspace_id` and `access_token` are set
- **THEN** Claude Code calls `https://app.notesgraph.com/api/workspaces/<workspace_id>/mcp`

### Requirement: The access token is a secret option

The plugin SHALL send `access_token` as a bearer token in the `Authorization` header, and SHALL mark it `sensitive`, so Claude Code keeps it out of `settings.json`.

#### Scenario: a configured token

- **WHEN** all three options are set
- **THEN** `settings.json` holds the workspace ID and the server address and not the token, and each request carries the token

### Requirement: The skills are copies of the workflow repo's

Each skill in `plugins/notesgraph/skills` SHALL be a copy of the folder of that name in `claude/skills` of the workflow repo, with the tool prefix `mcp__notesgraph__` changed to `mcp__plugin_notesgraph_notesgraph__`, the one Claude Code gives the plugin's tools. `node scripts/plugin-skills.mjs --write` SHALL make the copies.

#### Scenario: a skill that names its tools

- **WHEN** the source says `mcp__notesgraph__*`
- **THEN** the copy says `mcp__plugin_notesgraph_notesgraph__*`

### Requirement: A copy that differs from its source fails

`node scripts/plugin-skills.mjs` SHALL compare the copies with the workflow repo's `main` on GitHub, or with the folder given by `--from`. It SHALL print one line for each file that differs, is missing or is extra, and exit 1. When it cannot read the source it SHALL exit 2. CI SHALL run it on every pull request.

#### Scenario: an edited copy

- **WHEN** a line of `notes-health-check/SKILL.md` was changed in the plugin only
- **THEN** it prints `notes-health-check/SKILL.md: differs from the source` and exits 1

#### Scenario: no source to compare with

- **WHEN** the folder given by `--from` does not exist
- **THEN** it exits 2
