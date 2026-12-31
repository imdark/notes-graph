# journal: sources

## Code

- `packages/frontend/core/src/modules/journal/services/journal.ts`: `JournalService`: finding, making and adopting a day's journal (`ensureJournalByDate`, `adoptTitledPage`), the template order, waiting for the project list, `addToTodayJournal`.
- `packages/frontend/core/src/modules/journal/store/journal.ts`: `JournalStore`: the `journal` property, which notes are journals, journals by date.
- `packages/frontend/core/src/modules/journal/services/journal-doc.ts`: the journal date of the open note.
- `packages/frontend/core/src/modules/journal/suggest-journal-date.ts`: `suggestJournalDate`, the date a typed query stands for.
- `packages/frontend/core/src/modules/journal/weather/weather.ts`: the forecast and place-search URLs, reading one day out of a forecast, weather kinds, day phase, the sky's colours, and what to wear (`outfitFor`, `outfitLine`, `outfitReasons`).
- `packages/frontend/core/src/modules/journal/weather/use-weather.ts`: `useForecast` and `searchPlaces`: the 20 minute freshness, the shared request, the copy in local storage.
- `packages/frontend/core/src/modules/journal/weather/sky-scene.ts`: `SkyScene`, the moving sky drawn on a canvas, at most 30 frames a second.
- `packages/frontend/core/src/modules/doc/utils/journal-sections.ts`: `scaffoldJournalSections` and `journalInboxParentId`: the sections of a day and where an Inbox line goes.
- `packages/frontend/core/src/modules/doc/services/docs.ts`: `addJournalProjectSections`, `addLinkedDoc` with `journalInbox`, `duplicateFromTemplate`.
- `blocksuite/notesgraph/blocks/database/src/query-data-source.ts`: `addProjectTaskListBlock`, the Task List block a section gets.
- `packages/frontend/core/src/modules/template-doc/entities/setting.ts`: the settings `journalTemplateId`, `pageTemplateId`, `enablePageTemplate`, `journalProjectSections` (on when unset).
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/preference/template.tsx`: the journal template and "Project sections in journal" settings rows.
- `packages/frontend/core/src/desktop/pages/workspace/journals/index.tsx`: the `/journals` route on desktop, the date from the URL, the "No Journal" placeholder.
- `packages/frontend/core/src/desktop/pages/workspace/journals/use-open-day-journal.ts`: opening the day's journal from the route, also when it shows up late.
- `packages/frontend/core/src/mobile/pages/workspace/journals.tsx`: the `/journals` route on mobile.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/day-schedule-section.tsx`: the "Scheduled" list above a journal.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/journal-weather-band.tsx`: the weather band, its settings panel, the hour-by-hour panel and the what-to-wear row.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/journal-weather-band.css.ts`: the band's layout, the 520 px rule that hides the hours strip.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/detail-page.tsx`: puts the band, the calendar section and the Scheduled list on a journal page.
- `packages/frontend/core/src/mobile/pages/workspace/detail/mobile-detail-page.tsx`: the same on the mobile page.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/detail-page-header.tsx`: the journal header in place of the page header.
- `packages/frontend/core/src/blocksuite/block-suite-header/journal/date-picker.tsx`: the week picker of the journal header.
- `packages/frontend/core/src/blocksuite/block-suite-header/journal/today-button.tsx`: the header's Today button.
- `packages/frontend/core/src/blocksuite/block-suite-editor/journal-doc-title.tsx`: the journal's title: date, "Today" tag or weekday.
- `packages/frontend/core/src/components/root-app-sidebar/journal-button.tsx`: the sidebar's Journal entry.
- `packages/frontend/core/src/components/hooks/use-journal.ts`: helpers that open a day's journal, making it if needed.
- `packages/frontend/core/src/components/workspace-property-types/journal.tsx`: the journal property row, its date picker and the "Duplicated" tag.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/journal/index.tsx`: the journal side panel: month calendar and dots, duplicates, created and updated lists.
- `packages/frontend/core/src/modules/quicksearch/impls/journals.ts`: quick search's journal date items.
- `packages/frontend/core/src/modules/at-menu-config/services/index.ts`: the `@` menu's journal date items.
- `packages/frontend/apps/electron-renderer/src/app/effects/events.ts`: the desktop app opens today's journal when the tray asks.
- `packages/frontend/apps/electron/src/main/tray/index.ts`: the tray's "Open Journal" item.
- `packages/frontend/core/src/modules/doc-display-meta/services/doc-display-meta.ts`: a journal's display name (its date) and icon.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/journal/template-onboarding.tsx`: the side panel's "Set a Template for the Journal" card.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/journal/template-setting.tsx`: the side panel's journal template menu.
- `packages/frontend/core/src/mobile/pages/workspace/detail/menu/journal-conflicts.tsx`: the duplicate list on mobile.
- `packages/frontend/core/src/components/capture/index.tsx`: quick capture links its note from today's journal.
- `packages/frontend/core/src/desktop/pages/workspace/discover/index.tsx`: a saved Discover item is linked from today's journal.
- `packages/frontend/apps/android/src/app.tsx`: content shared into the Android app is linked from today's journal.
- `packages/frontend/core/src/modules/editor-setting/schema.ts`: the settings `journalWeather`, `journalWeatherPlace`, `journalWeatherUnit`, `journalWeatherMotion` and their defaults.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_journal_weather`.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/appearance/index.tsx`: the "Weather on the journal" switch on desktop.
- `packages/frontend/core/src/mobile/dialogs/setting/appearance/journal-weather.tsx`: the same switch on mobile.
- `.claude/skills/verify-notes-graph/features/journal.md`: how to drive the journal and the weather band in the real app.

## Tests

- `packages/frontend/core/src/desktop/pages/workspace/journals/use-open-day-journal.spec.ts`: the route opens the day's journal, shows the placeholder, opens a journal that shows up late, does nothing once the route moved on.
- `packages/frontend/core/src/modules/journal/__tests__/add-to-today-journal.spec.ts`: a captured note's link waits for a new day's sections; on a day with a journal it goes under Inbox at once.
- `packages/frontend/core/src/modules/doc/__tests__/journal-sections.spec.ts`: a new day's sections, merging into an agent's page, project order, applying twice, the Inbox line.
- `packages/frontend/core/src/modules/journal/__tests__/suggest-date.spec.ts`: today, yesterday, tomorrow, last and next week days, a month with and without a day.
- `packages/frontend/core/src/modules/journal/weather/weather.spec.ts`: the request URLs, place names, the unit, weather codes, reading today and other days, day phase, the sky, and every what-to-wear rule.
- `tests/notesgraph-local/e2e/journal.spec.ts`: making a journal from the sidebar, turning a page into a journal, the duplicate tag and removing a journal mark.
- `tests/notesgraph-local/e2e/journal-weather.spec.ts`: the band with a fixed forecast: the place, the what-to-wear row, the reasons on top of the day panel, the "Now" row.

## Related specs

- `notes/projects-and-boards`: the project list the sections come from, and which tasks a project's or the no-project Task List holds.
- `notes/task-lines`: what is scheduled or repeats on a day, and the task statuses a Task List's Status column holds.
- `mcp/mcp-write`: the journal pages and tasks agents file on the server (`ensure_journal`, `file_task`), which the app adopts.
- `capture/calendar-integration`: the calendar events shown above a journal and in its side panel.
- `apps/android-app`: the phone widget that shows the weather beside the date, and sharing into the app.
- `apps/desktop-app`: the tray menu whose "Open Journal" item opens today's journal.
- `inherited/quick-search`: the search box that offers journal dates.
- `inherited/doc-organization`: journals in lists, collections and filters.
- `inherited/databases-and-views`: the list view a Task List is shown in.
- `platform/feature-flags`: how `enable_journal_weather` is turned on and off.

## Requirements with no test

- A journal is a note whose journal property holds a date: a value of another shape, and the empty string left by removing the mark.
- The journal property row marks and dates a note: picking another date, and the read-only row. Ticking the row is tested.
- A journal is named by its date.
- The placeholder page moves between days without making notes.
- The side panel sets the journal template.
- A day gets one journal, made with the date as its title: the title, the created time, and each caller other than the placeholder button and the capture link.
- A page already titled with the day becomes its journal: finding and marking the titled page. Merging the sections into such a page is tested.
- What a new day starts with follows the template settings.
- Sections wait for the project list.
- A journal Task List shows open tasks in a list view: the view, its columns and its filter. The scope of each list is tested.
- A journal page lists what is scheduled on its day.
- The journal header moves between days.
- The journal side panel shows the month and the day's activity.
- Two journals on one day are shown as duplicates: the first 5 and the "more" menu, and the permission checks.
- The weather band is opt-in.
- A forecast is asked at most once in 20 minutes and kept across reloads.
- A place is found by searching for a town: the 2 characters, the 300 ms pause and the two messages. The request and the names are tested.
- Tapping the weather opens the day hour by hour: the scroll to now, the past marks and the empty message.
- The band's settings open from the place name: the panel and its controls. The place shown on the band is tested.
- The sky moves only when it may and when it is seen.

## Open questions

- A month query takes the day from the number typed or from today, and the date is built from the English month name by the browser's date parser. A day the month does not have (for example `feb 30`) is not checked, so what it gives depends on the browser.
- Date suggestions match English words only ("today", weekday and month names); a note in the code asks whether the reader's locale should be used.
- A captured note's link is added under a level-2 heading named `Inbox` wherever the page came from. A journal made from a template that has its own "Inbox" heading gets the link there too, though the template gave it no no-project Task List.
- Adoption looks only at the first note found with the day as its title. When that one is already a journal of another date, a second note with the same title is not adopted and a new journal is made.
- The weather keeps one forecast: choosing another place or unit replaces the kept one, so going back asks again.
- `packages/frontend/core/src/modules/schedule/services/schedule.ts` can make a dated instance of a repeating note and marks it with the `journal` property, which would make it a second journal of that day ("Duplicated"). Nothing calls it today.
- The side panel's Created and Updated lists come out oldest first, though the helper that sorts them (`sortPagesByDate`) is asked for descending order. With the cap of 99, a very active day shows its 99 oldest notes. Whether newest first was meant is not recorded.
- A journal template that is in the trash is still named by `journalTemplateId`. A new journal is then left empty: nothing is copied and, because a template is set, no project sections are added. Whether such a day should fall back to project sections is undecided.
- The "No Journal" placeholder shows the weather band, the calendar section and the Scheduled list for a day with no note, so a day can have visible content and still no journal.
