# gale-bridge: sources

## Code

- `packages/backend/server/src/plugins/registry/gale-gateway.ts`: the whole capability.
- `packages/backend/server/src/plugins/registry/index.ts`: registers the gateway.
- `packages/backend/server/src/base/nestjs/exception.ts`: `GatewayErrorWrapper`, which turns a refusal into the `{error}` acknowledgement.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/gale-gateway.spec.ts`

## Related specs

- `gale: platform/remote-control`: the operations a Gale answers, and the `gale:hello` and `gale:reply` it sends.
- `gale: platform/widgets`, `gale: platform/scenes-3d`: the `widget` and `scene` operations, whose pages and models make the largest calls.
- `workflow: tools/gale-control`: the `gale_*` tools that call through this bridge, and `wf side`, which sends the op `fork`.
- `runners/remote-terminal`: the other gateway with the same access rule.

## Requirements with no test

- Gale events need workspace settings access (the test stubs the permission check and enables the registry).
- A call's operation name and arguments are bounded: the 8 MiB limit on `args`. The bad `op` name is tested.
- gale:reply is taken only from a Gale and given only to a caller: the missing `callId` or `to`, and the 8 MiB limit on `data`.
- A relayed reply carries a normalised result: a non-boolean `ok`, a non-string `error`.
- A Gale announces itself with gale:hello: the 120 character cut and the defaults.
- An accepted event is answered in data, a refused one in error: the `message` and the other fields of `error`. That an answer is under `data` and that a refusal has an `error` are tested.
- A call that cannot be delivered is refused and nothing is sent: the text of the two reasons, and `none is`.

## Open questions

- The limit is on the length of the JSON text in characters, not bytes, so the size in bytes of text outside ASCII can be larger than 8 MiB.
- `args` is checked with `typeof`, so a list passes as an object and is sent on to the Gale. Should a list be refused?
- Mismatch with `workflow: tools/gale-control`: wf sends a file or a model of up to 6 MiB, which is 8 MiB as base64 before the rest of `args` is counted, and it sets no limit on a call as a whole (several models in one `scene` call, a widget's page). Such a call passes wf's check and is refused here with "args must be an object under 8 MB". Which side should give way: a larger limit here, or a limit on the whole call in wf?
- Mismatch with `gale: platform/remote-control`: the limit here is 8 Mi characters, while Gale's socket client is opened with its library's default limits (16 MiB of bytes a frame by that library's documentation; neither read in its source nor run for this check). A call of mostly non-ASCII text can pass here and be more than that in bytes; Gale's connection then drops and the caller gets no reply.
- Mismatch with `gale: platform/remote-control`: Gale does not read the acknowledgement of `gale:hello` or `gale:reply`. A refusal here (no settings access, the registry API off, an answer over 8 MiB, `{ok: false}`) is shown to nobody: the Gale is simply not listed, or the caller waits and is told the Gale did not answer.
