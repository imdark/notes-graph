---
paths:
  - 'packages/backend/server/src/plugins/copilot/**'
  - 'packages/backend/native/src/llm/**'
---

# Keep the chat prompt cache working

Anthropic reads a cached prompt only up to the first byte that differs from an
earlier request, in the order tools, system prompt, messages. One changed byte
near the top makes every later token full price, and nothing fails.

- Send chat through `ChatHttpClient` (`native/src/llm/host/prompt_cache`). It
  adds the `cache_control` marks; `DefaultHttpClient` sends none.
- Anthropic allows four marks and all four are used: the last tool, the last
  system block, the last block before the newest user message, and the newest
  tool result.
- Put anything that changes per message (time, selection, search results,
  random ids) in the user message template, after the history. Don't add it to
  the system prompt.
- Append to history; don't rewrite or reorder earlier turns. Trim it in steps
  (`first_kept_turn` in `core/prompt/session.rs`), not by one turn per request.
- Give tools the same order and text on every turn of a chat.

These lose the cache on purpose: the open note is edited or switched, the date
in the system prompt changes, history is trimmed by a step, the model or the
tool switches change. If you add another, say so in the PR with its cost.

Check a change here with:

- `cargo test -p notesgraph_server_native prompt_cache`: two turns share a
  byte-identical prefix.
- `cargo test -p notesgraph_server_native measure_input_cost -- --ignored --nocapture`:
  simulated input cost per turn. Run it before and after.
- In the server log, `Prompt cache: read X of Y input tokens`: what the
  provider really read.
