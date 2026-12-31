# workspace-secrets Specification

## Purpose
A workspace keeps named secrets (API keys, tokens, passwords) on the server. People can see a secret's name and what it is for, never its value. Owners and admins add, change, rename and delete them over GraphQL or on the app's Secrets page. The server reads a value only for its own use: an automation run that names the secret, releases, imports from GitHub into the library and the Slack search tool. How a run receives its secrets is in `runners/runner-protocol`.

## Requirements

### Requirement: Secrets are listed without their values

The GraphQL field `workspace.secrets` SHALL need `Workspace.Settings.Read` and return each secret's `id`, `name`, `description`, `createdAt` and `updatedAt`, ordered by name. No query and no answer SHALL carry a secret's value: `setWorkspaceSecret` takes one in, and nothing gives one back.

#### Scenario: a secret that was just added

- **WHEN** an owner adds `GH_TOKEN` with the value `ghp_secret` and the description "GitHub", then lists the secrets
- **THEN** the list is one secret named `GH_TOKEN` described "GitHub", and `ghp_secret` is nowhere in the answer

#### Scenario: a member who is not an admin

- **WHEN** a collaborator of the workspace lists the secrets
- **THEN** the names and descriptions are returned

### Requirement: Only owners and admins change secrets

The mutations `setWorkspaceSecret`, `renameWorkspaceSecret` and `deleteWorkspaceSecret` SHALL need `Workspace.Settings.Update`, which owners and admins have. While rate limiting is on they SHALL be limited by the `strict` throttler, which by default allows 20 requests in 60 seconds.

#### Scenario: a plain member

- **WHEN** a member who is not an admin calls `setWorkspaceSecret` with name `X` and value `v`
- **THEN** the mutation fails and no secret is stored

### Requirement: A secret's name is a valid environment variable name

`setWorkspaceSecret` and the new name of `renameWorkspaceSecret` SHALL accept only a name of 1 to 128 characters made of letters, digits and underscores that does not start with a digit, and otherwise fail with "Secret names use letters, digits and underscores, and cannot start with a digit."

#### Scenario: a name with a digit first and a space

- **WHEN** a secret named `1-bad name` is set with the value `v`
- **THEN** the mutation fails with a message that says "letters, digits and underscores"

#### Scenario: the longest name

- **WHEN** a secret is set with a name of 128 letters, and another with 129
- **THEN** the first is stored and the second fails

### Requirement: Setting a secret adds it or replaces its value

`setWorkspaceSecret(input: {workspaceId, name, value, description})` SHALL add the secret when the workspace has none of that name and otherwise replace its value, and return the secret without the value. A value longer than 65,536 characters SHALL fail with "Secret values are limited to 64 KB." A new secret with no value, or an empty one, SHALL fail with "A new secret needs a value."

#### Scenario: a value is replaced

- **WHEN** `KEY` is set to `a` and then to `b`
- **THEN** the workspace has one secret `KEY` and the server reads it as `b`

#### Scenario: a new secret with no value

- **WHEN** a secret named `EMPTY` that does not exist is set with no value
- **THEN** the mutation fails with a message that says "needs a value"

### Requirement: Setting without a value changes only the description

When `setWorkspaceSecret` names an existing secret and gives no value, or an empty one, the server SHALL keep the stored value and set only the description. A description that is left out SHALL stay as it is, with or without a new value, and an empty or null one SHALL clear it.

#### Scenario: only the note changes

- **WHEN** `KEY`, whose value is `b`, is set again with no value and the description "note"
- **THEN** its value is still `b` and its description is "note"

#### Scenario: a new value and no description

- **WHEN** `KEY`, described "note", is set to `c` with the description left out
- **THEN** its value is `c` and its description is still "note"

### Requirement: A secret can be renamed

`renameWorkspaceSecret(workspaceId, name, newName)` SHALL give the secret its new name, keep its value and description, and return it. A `name` the workspace does not have SHALL fail as not found with "No secret named <name>." A `newName` that another secret already has SHALL fail with "A secret named <newName> already exists."

#### Scenario: a rename

- **WHEN** an owner renames `GH_TOKEN` to `GH`
- **THEN** the workspace has `GH` with the old value and no `GH_TOKEN`

#### Scenario: names that cannot be used

- **WHEN** `MISSING`, which the workspace does not have, is renamed to `X`; `A` is renamed to `B` while `B` exists; `A` is renamed to `2A`
- **THEN** the answers are "No secret named MISSING."; "A secret named B already exists."; and the message about letters, digits and underscores

### Requirement: A secret can be deleted

`deleteWorkspaceSecret(workspaceId, name)` SHALL delete the secret and return true, or return false when the workspace has no secret of that name. Deleting a workspace SHALL delete its secrets.

#### Scenario: deleting twice

- **WHEN** the secret `NEW` is deleted, and then deleted again
- **THEN** the first call returns true, the second false, and the list is empty

### Requirement: Values are stored encrypted and kept apart for each workspace

The server SHALL store a secret's value encrypted and decrypt it only for its own use. A name SHALL be unique within one workspace, and two workspaces with a secret of the same name SHALL each read their own value.

#### Scenario: the stored row

- **WHEN** `GH_TOKEN` is stored with the value `ghp_secret`
- **THEN** the stored row does not contain `ghp_secret`, and the server reads the secret back as `ghp_secret`

#### Scenario: two workspaces

- **WHEN** one workspace stores `K` as `1` and another stores `K` as `2`
- **THEN** each reads its own: `1` and `2`

### Requirement: Two secret names are read by the server itself

The server SHALL read the secret `GITHUB_TOKEN` as the workspace's GitHub token for releases and for imports from GitHub into the library, ahead of the server's own configured token; a secret that is blank or cannot be read counts as none. It SHALL read the secret `SLACK_TOKEN` as the Slack user token of the MCP Slack search tool, which answers that Slack is not connected when the workspace has no such secret.

#### Scenario: no GitHub secret

- **WHEN** a workspace has no `GITHUB_TOKEN` secret and the server has a token configured
- **THEN** releases use the server's token and name its source `env`

#### Scenario: a GitHub secret and a server token

- **WHEN** a workspace has a `GITHUB_TOKEN` secret and the server has a token configured too
- **THEN** releases use the secret and name its source `secret`

#### Scenario: no Slack token

- **WHEN** the Slack search tool is called in a workspace with no `SLACK_TOKEN` secret
- **THEN** the answer says there is no workspace secret `SLACK_TOKEN` and that one can be saved on the Secrets page

### Requirement: The app has a Secrets page

The app SHALL show a workspace's secrets at `/secrets`: each name, its description and when it changed, never a value. Owners and admins SHALL get "Add secret", editing and "Delete", which asks first with "Delete <name>?". Others SHALL see the list with "Only workspace owners and admins can add or change them." When editing, a blank value SHALL keep the stored one and a changed name SHALL rename the secret. A local workspace SHALL show that it has no secrets while it is local.

#### Scenario: an edit that leaves the value blank

- **WHEN** an admin edits a secret, changes its description and leaves "New value" blank
- **THEN** the app sets the secret with no value, and the stored value stays

#### Scenario: a name that is taken

- **WHEN** the name typed in the form is that of another secret
- **THEN** the form says "A secret named <name> already exists." and cannot be saved

#### Scenario: a name the server would refuse

- **WHEN** the name typed in the form is `2FA KEY`
- **THEN** the form says "Use letters, digits and underscores, not starting with a digit." and cannot be saved

#### Scenario: a secret is renamed and given a new value

- **WHEN** an admin edits `OLD`, types the name `NEW` and a new value, and saves
- **THEN** the app renames `OLD` to `NEW` and then sets `NEW` with the value
