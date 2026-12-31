# calendar-integration: sources

## Code

- `packages/backend/server/src/plugins/calendar/service.ts`: `CalendarService`: linking, `syncAccountCalendars`, `syncSubscription`, `updateAccountRefreshInterval`, the sync window, failure handling and backoff, push channels, `getWebhookAddress`, the webhook token, workspace calendars and events.
- `packages/backend/server/src/plugins/calendar/resolver.ts`: the GraphQL fields and mutations and their access checks.
- `packages/backend/server/src/plugins/calendar/controller.ts`: `/api/calendar/oauth/preflight`, `/api/calendar/oauth/callback` and `/api/calendar/webhook/google`.
- `packages/backend/server/src/plugins/calendar/config.ts`: the `calendar.google` and `calendar.caldav` configuration keys and their defaults.
- `packages/backend/server/src/plugins/calendar/cron.ts`: the every-minute poll that queues due subscriptions.
- `packages/backend/server/src/plugins/calendar/job.ts`: the `calendar.syncSubscription` job.
- `packages/backend/server/src/plugins/calendar/oauth.ts`: the OAuth state kept for 3 hours.
- `packages/backend/server/src/plugins/calendar/types.ts`: the GraphQL types and inputs.
- `packages/backend/server/src/plugins/calendar/event-metadata.ts`: `extractEventMetadata` and `findMeetingUrl`: meeting link, event link, organizer, attendees, the list of call hosts.
- `packages/backend/server/src/plugins/calendar/providers/def.ts`: the provider base: when a provider counts as configured and is registered.
- `packages/backend/server/src/plugins/calendar/providers/factory.ts`: the provider names `google` and `caldav` and the registry of configured ones.
- `packages/backend/server/src/plugins/calendar/providers/google.ts`: Google: scopes, token exchange, listing calendars and events, `events/watch` and `channels/stop`.
- `packages/backend/server/src/plugins/calendar/providers/caldav.ts`: CalDAV: discovery, the request policy, basic and digest sign-in, `sync-collection` and `calendar-query`, iCalendar parsing (one stored event for each `VEVENT` of a resource, no repeat rules).
- `packages/backend/server/src/models/calendar-account.ts`: accounts, encrypted tokens, `invalidateAndPurge`.
- `packages/backend/server/src/models/calendar-subscription.ts`: subscriptions, `upsert` (which enables a listed calendar), sync state, channels, `disableAndPurge`.
- `packages/backend/server/src/models/calendar-event.ts`: stored events, `deleteByExternalIds` and the range query.
- `packages/backend/server/src/models/workspace-calendar.ts`: a workspace's calendar and its items.
- `packages/backend/server/schema.prisma`: the tables `CalendarAccount`, `CalendarSubscription`, `CalendarEvent`, `WorkspaceCalendar`, `WorkspaceCalendarItem`.
- `packages/backend/server/src/core/doc/calendar-event-note.ts`: the server's side of an event's note: `findCalendarEventNote` and `calendarEventPropertyUpdate`.
- `packages/common/graphql/src/graphql/calendar/calendar-events.gql`: the events query the app sends.
- `packages/frontend/core/src/modules/integration/entities/calendar.ts`: `CalendarIntegration`: loading calendars once, events by date, the days an event covers.
- `packages/frontend/core/src/modules/integration/store/calendar.ts`: the app's GraphQL calls for accounts, workspace calendars and events.
- `packages/frontend/core/src/modules/integration/services/calendar-event-note.ts`: `CalendarEventNoteService`: one note per event, `ensureNote`, `writeDetails`.
- `packages/frontend/core/src/modules/integration/utils/event-details.ts`: `buildEventDetails` and `descriptionToParagraphs`.
- `packages/frontend/core/src/modules/integration/views/use-event-detail-labels.ts`: the labels, given only while `enable_calendar_event_details` is on.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/day-calendar-section.tsx`: the day's events on a journal page and their Join link.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/journal/calendar-events.tsx`: events in the journal side tab and linking a new note into the journal page.
- `packages/frontend/core/src/desktop/dialogs/setting/account-setting/integrations-panel.tsx`: the account settings where accounts are linked and unlinked.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/integration/calendar/setting-panel.tsx`: the workspace settings where shown calendars are chosen.
- `packages/frontend/core/src/blocksuite/database-block/calendar/workspace-calendar-source.ts`: calendar events as entries of a database calendar view: `selectWorkspaceCalendarSubscriptionIds`, `calendarEventToExternalEntry`, the colour rules.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_calendar_event_details`.
- `packages/frontend/i18n/src/resources/en.json`: the texts under `com.notesgraph.integration.calendar`.

## Tests

- `packages/backend/server/src/plugins/calendar/__tests__/service.spec.ts`: calendars count, new Google accounts turned off, stale sync token, all-day mapping, a cancelled event, lost access, missing calendar, backoff, push channels, polling.
- `packages/backend/server/src/plugins/calendar/__tests__/caldav.spec.ts`: CalDAV linking and parsing against a local server, the refused sync report, private network, allowed hosts, redirect limit.
- `packages/backend/server/src/plugins/calendar/__tests__/event-metadata.spec.ts`: meeting link, event link, organizer and attendees for Google and CalDAV.
- `packages/backend/server/src/core/doc/__tests__/calendar-event-note.spec.ts`: finding and setting an event's note on the server, trashed and unlisted notes.
- `packages/frontend/core/src/modules/integration/entities/calendar.spec.ts`: events after a fresh page load, calendars loaded once, events without account calendars, a failed load retried.
- `packages/frontend/core/src/modules/integration/utils/event-details.spec.ts`: the lines and paragraphs a new note starts with.
- `packages/frontend/core/src/__tests__/day-calendar-section.spec.tsx`: the journal page's section: rows, notes, the Join link, the flag.
- `packages/frontend/core/src/blocksuite/database-block/calendar/workspace-calendar-source.spec.ts`: the database calendar view's source: chosen subscriptions, entries, colours, failures.
- `packages/frontend/core/src/desktop/dialogs/setting/account-setting/integrations-panel.spec.tsx`: the settings panel: the redirect address sent when linking, account rows.

## Related specs

- `platform/notes-api`: `PUT /api/notes/workspaces/:workspaceId/calendar-events/:externalEventId/note`, which makes or returns an event's note from outside the app.
- `notes/journal`: the journal page and its side tab, and the goals listed under the day's events.
- `inherited/databases-and-views`: the database calendar view that the events are shown in.
- `platform/feature-flags`: how `enable_calendar_event_details` is defined and switched.
- `inherited/accounts-workspaces-sharing`: sign-in and the workspace settings rights the fields check.
- `automations/automations`: templates that make a note for a calendar event through the notes API.

## Requirements with no test

- Which providers are offered (only the `allowNewAccounts` filter is tested)
- Starting a Google link
- Finishing a Google link (the route; refusing a new account is tested)
- CalDAV sign-in method (digest)
- A link whose calendars cannot be read
- CalDAV events come from calendar resources: repeating and cancelled events (three plain events are tested)
- Changing an account's refresh interval
- The Google webhook
- A workspace chooses its calendars
- Reading a workspace's events (the server's range query and on-demand sync)
- The day's events on a journal page: the days an event that crosses days is listed on
- The Join link: in the journal side tab (the journal page's link is tested)
- Events in the journal side tab

## Open questions

- A CalDAV full query returns no sync token, so a CalDAV subscription never gets one and the sync report is not reached in normal use. Events deleted on a CalDAV server then stay in the copy, since a full sync only deletes events reported as cancelled.
- CalDAV repeat rules are not expanded, so a repeating CalDAV event is stored once, at its first start, and does not appear on its later days. Google events are asked for as single instances. It is not clear whether CalDAV repeats are meant to work.
- A comment in `packages/backend/server/src/plugins/calendar/event-metadata.ts` gives the unanswered status as `needsAction`. CalDAV events return `needsAction`, but Google's value is lower-cased to `needsaction`.
- The push address is built from the origin of `calendar.google.externalWebhookUrl`, so a path in that setting is dropped.
- `calendar.caldav.allowCustomProvider` is defined in the configuration and read nowhere.
- `updateCalendarAccount` accepts any number as the refresh interval, with no lower limit, and the app does not call it.
- `POST /api/calendar/oauth/preflight` has no caller in this repository; the app uses the `linkCalendarAccount` mutation.
- With no `webhookVerificationToken` configured, the token is new on every server start and differs between server processes, so push messages for channels opened earlier are answered 401 until the channel is renewed.
- The table `CalendarEventInstance` exists and nothing writes to it.
- Reading a workspace's events needs the right to read the workspace's settings. Which workspace roles hold that right is not stated here, so it is not clear whether every member sees the events.
- The database calendar view returns no entries when the user's account calendars cannot be read, while the journal page still shows the events in that case.
