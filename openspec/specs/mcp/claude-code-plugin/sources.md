# claude-code-plugin: sources

## Code

- `.claude-plugin/marketplace.json`: the marketplace and its one plugin.
- `plugins/notesgraph/.claude-plugin/plugin.json`: the options and the MCP server.
- `scripts/lib/plugin-skills.mjs`: the list of skills, where their source is, the prefix change, the comparison and the copy.
- `scripts/plugin-skills.mjs`: the command: fetches the source, `--write`, `--from`, the exit codes.
- `.github/workflows/build-test.yml`: the job `plugin-skills`.

## Tests

- `scripts/lib/plugin-skills.test.mjs`: each way a copy can differ, the prefix change, the marketplace entry, the secret option, the shipped skills' names.

## Related specs

- `mcp/mcp-server`: the endpoint the plugin connects to and its sign-in.
- `platform/access-tokens`: the personal access token the plugin asks for.

## Requirements with no test

- The plugin connects to one workspace: the address and its default.
- A copy that differs from its source fails: the command's exit codes and the fetch. The comparison is tested.

## Open questions

- The MCP endpoint has no OAuth sign-in, so the plugin asks for a token. With OAuth, `access_token` and the header would go.
