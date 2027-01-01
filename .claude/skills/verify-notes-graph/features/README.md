# Feature map

One file per feature: its route, the steps to reach each screen, and what
needs a cloud workspace. Routes under a workspace are listed in
`packages/frontend/core/src/desktop/workbench-router.ts`; `@/<route>` opens
one in the current workspace.

| Feature             | File                                   | Signed out                           |
| ------------------- | -------------------------------------- | ------------------------------------ |
| Editor (a note)     | [editor.md](editor.md)                 | works                                |
| Journal             | [journal.md](journal.md)               | works                                |
| Agents, runs, plans | [agents.md](agents.md)                 | page renders; runs need cloud        |
| Bulk note edits     | [note-edits.md](note-edits.md)         | needs cloud                          |
| Deployments         | [deployments.md](deployments.md)       | needs cloud                          |
| Mobile web app      | [mobile.md](mobile.md)                 | works                                |
| All docs            | [all-docs.md](all-docs.md)             | works                                |
| Trash               | [trash.md](trash.md)                   | works                                |
| Sidebar layout      | [sidebar-layout.md](sidebar-layout.md) | works                                |
| Projects, boards    | [projects.md](projects.md)             | works                                |
| Discover            | [discover.md](discover.md)             | page renders; web search needs cloud |
| Virtual views       | [virtual-views.md](virtual-views.md)   | needs cloud and a Mac                |

Other routes have no file yet (`graph`, `capture`,
`automations`, `monitoring`, `secrets`, `settings`, ...). The first
run that drives one writes its file.
