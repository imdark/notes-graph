---
name: upgrade-model
description: Move notes-graph to a newer AI model, or off one its provider is retiring. Lists every source file that names a model ID (Claude, GPT, Gemini), says which IDs the model registry accepts, and how to check the change. Use when asked to upgrade, switch or add a model, when a provider announces a retirement, or when model-ids.spec.ts fails.
---

# Upgrade a model

Two systems choose models, and they don't share IDs.

- **The app's AI** (chat, inline actions, embeddings) sends full model IDs. The
  registry of the IDs it accepts is the crate `llm_adapter`, in
  `src/core/model_catalog/`. This repo defines no models of its own:
  `packages/backend/native/src/llm/core/model_registry.rs` only wraps the crate.
- **Agent runs** use Claude Code's aliases (`haiku`, `sonnet`, `opus`,
  `fable`), listed in `ROUTER_MODELS` in
  `packages/backend/server/src/plugins/registry/model-router.ts`. An alias
  follows new releases by itself, so a new Claude version needs no change there.
  Keep full IDs out of that code.

## Where the IDs are

`packages/backend/server/src/__tests__/copilot/model-ids.spec.ts` fails when a
source file names an ID and is missing from these lists.

Models the app calls:

- `packages/backend/native/src/llm/assets/prompts/built-in.json`: `model`,
  `optionalModels` and `config.proModels` of each built-in prompt. The order of
  `optionalModels` matters to
  `packages/backend/server/src/plugins/copilot/runtime/task-policy.ts`: it takes
  the second for a user with a plan and the first for everyone else.
- `packages/backend/server/src/plugins/copilot/runtime/task-policy.ts`: the
  default embedding and rerank models. A new embedding model makes the stored
  vectors useless until every note is embedded again, so ask first.
- `packages/frontend/media-capture-playground/server/gemini.ts`: a developer
  playground, not shipped.

Models only shown:

- `packages/frontend/core/src/modules/demo-mode/seed.ts`: the demo workspace.

Tokenizer names, which stay as they are in a model upgrade:

- `packages/backend/server/src/native.ts`
- `packages/backend/native/src/tiktoken.rs`
- `packages/backend/native/src/llm/core/prompt/mod.rs`
- `packages/backend/native/src/llm/core/prompt/session.rs`
- `packages/backend/native/benchmark/index.js`

The spec skips tests and Markdown. Find those with
`rg -n "<old id>" --hidden -g '!.git'`. A test that uses an ID as sample data
can keep it. One that picks a model in the chat menu
(`tests/notesgraph-cloud-copilot`) has to name one the chat prompt offers.
`openspec/specs/platform/search-index-and-embeddings/spec.md` names the
embedding and rerank models.

## Steps

1. **Check the provider's own page** for the old and the new ID. The registry
   keeps retired models, so resolving there does not mean the provider still
   serves it.
   - Claude: https://platform.claude.com/docs/en/about-claude/model-deprecations.
     Google sets its own dates for Claude on Vertex.
   - OpenAI: https://developers.openai.com/api/docs/deprecations
   - Gemini: https://aistudio.google.com/docs/deprecations
2. **Check the registry has the new ID** in the version `Cargo.lock` pins:
   `rg -n "<new id>" ~/.cargo/registry/src/*/llm_adapter-<version>/src/core/model_catalog`.
   If not, raise `llm_adapter` in `Cargo.toml` first, as a change of its own: it
   also carries the request code for every provider. Read the new entry's
   capabilities and flags, since a newer model can refuse parameters the old one
   took.
3. **Change the ID** in the files above.
4. **Add the old ID to `RETIRED`** in `model-ids.spec.ts` if its provider has
   stopped serving it, so a merge can't bring it back.
5. **Run the spec** from the repo root:
   `yarn workspace @notesgraph/server ava src/__tests__/copilot/model-ids.spec.ts`.
   It reads the prompts from disk, but asks the built native addon about the
   registry: after a crate change, run
   `yarn workspace @notesgraph/server-native build` first.
6. **Try one prompt per changed model** against the real provider. The spec
   makes no model calls, so it can't tell whether the provider answers or
   whether the answers are still good.
7. **Update the specs** under `openspec/specs` that name the old ID.
