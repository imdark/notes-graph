# Discover

Route: `@/discover` (sidebar: Discover).

Google News stories come through the link-card sidecar on :8088. With none
running the feed says "Couldn't load the feed" or stays on "Loading your
feed…"; that is the setup, not a bug.

## Web search (checked 2026-12-29)

`discover-web-search-toggle` opens the row; each topic is a button with
`aria-pressed`. A topic switched on is saved as a virtual view, so it also
shows under Virtual views in the sidebar, where `virtual-views-add-web-search`
in the + menu saves any other query.

Needs a cloud workspace and an Exa key on the server
(`{"copilot":{"exa":{"key":"..."}}}` in `packages/backend/server/config.json`,
gitignored). To avoid paid searches, preload a module that answers
`https://api.exa.ai/search` in `globalThis.fetch` through `NODE_OPTIONS=--import=`
when starting the server. The server keeps an answer for 30 minutes per query
and start day, so use a new query to see a new request.

The + menu's name field loses focus after a scripted click: focus
`rename-modal-input` before `type`.
