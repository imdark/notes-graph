# calendar-integration Specification

## Purpose

A user links a Google or CalDAV calendar account to their NotesGraph account. The server copies the events of that account's calendars and keeps the copy current by polling and, for Google, by push. A workspace chooses which of those calendars it shows. The app lists a day's events on the journal page and gives each event one note. The copy is read-only: nothing is written back to the calendar.

## Requirements

### Requirement: Which providers are offered

The server SHALL offer Google only when `calendar.google.enabled` is on with a `clientId` and `clientSecret`, and CalDAV only when `calendar.caldav.enabled` is on with at least one entry in `providers`. This is checked again whenever the configuration changes. The GraphQL field `serverConfig.calendarProviders` lists the providers the user may link, and `calendarCalDAVProviders` lists each CalDAV preset as `{id, label, requiresAppPassword, docsUrl}` and MUST NOT expose its server address.

#### Scenario: CalDAV turned off

- **WHEN** `calendar.caldav.enabled` is off
- **THEN** `calendarCalDAVProviders` is empty and linking fails with code `caldav_disabled`

### Requirement: Starting a Google link

The mutation `linkCalendarAccount(input: {provider, redirectUri})` SHALL return Google's consent address for a signed-in user, asking for read-only calendar list, read-only events, email and profile access with `access_type=offline` and `prompt=consent`. The request is remembered under a random 36-character state for 3 hours. `POST /api/calendar/oauth/preflight` with `provider` and `redirect_uri` does the same and answers `{url}`. A provider without OAuth MUST be refused.

#### Scenario: Preflight without a provider

- **WHEN** `POST /api/calendar/oauth/preflight` is called with no `provider`
- **THEN** it fails with the error for a missing `provider` parameter

### Requirement: Finishing a Google link

`GET` and `POST /api/calendar/oauth/callback` SHALL take `code` and `state` without a session. A missing `code`, or a `state` that is missing or not 36 characters, is a missing-parameter error; an unknown state fails as expired. On success the account is stored as `active` for the user who started the link, its calendars are read, and the browser is sent to the remembered redirect address, or gets `{ok: true}`. On failure with a redirect address it MUST redirect there with `?error=<message>`.

#### Scenario: Calendar access not granted

- **WHEN** Google answers 403 while the link is being finished and a redirect address was remembered
- **THEN** the browser is redirected with `error=Calendar authorization failed: insufficient permissions. Please reauthorize and allow Calendar access.`

### Requirement: New Google accounts can be turned off

With `calendar.google.allowNewAccounts` set to false, the server SHALL let a user link Google only if they already have a Google calendar account, and MUST refuse storing a Google account they did not already have. The refusal has the code `calendar_provider_link_disabled` and the message `google calendar account linking is disabled.` Google is then left out of `calendarProviders` for users with no Google account.

#### Scenario: A user with no Google account

- **WHEN** `allowNewAccounts` is false and a user with no Google calendar account starts a link
- **THEN** the request fails with code `calendar_provider_link_disabled`

### Requirement: Linking a CalDAV account

The mutation `linkCalDAVAccount(input: {providerPresetId, username, password, displayName})` SHALL find the account on the preset's server: it tries `/.well-known/caldav` (falling back to the preset's address on 400, 404, 405 or 501), then reads the user's principal and calendar home. It stores an `active` account with the password encrypted and then reads its calendars. It MUST fail with `caldav_disabled`, `caldav_provider_not_found`, or a provider error such as `CalDAV principal not found.`

#### Scenario: Discovery and first sync

- **WHEN** an account is linked to a preset whose server answers 501 to `/.well-known/caldav` and has one calendar with three events
- **THEN** the preset's own address is used, the account has 1 calendar, and its three events are stored

### Requirement: CalDAV requests are restricted

Every CalDAV request SHALL use `https` unless `allowInsecureHttp` is on (`caldav_insecure_url`), go only to hosts in `allowedHosts` when that list is set, with `*.` and sub-domain matches (`caldav_host_blocked`), and never to a private network address unless `blockPrivateNetwork` is off (`caldav_private_network`). It MUST stop after `maxRedirects` redirects, 5 by default (`caldav_max_redirects`), after `requestTimeoutMs`, 10 seconds by default, and at a 50 MiB response.

#### Scenario: Private network host

- **WHEN** a preset points at `http://127.0.0.1:1/caldav/` with `blockPrivateNetwork` on
- **THEN** linking fails with code `caldav_private_network`

#### Scenario: Host not on the list

- **WHEN** `allowedHosts` is `['allowed.com']` and the preset's server is `https://blocked.example.com/caldav/`
- **THEN** linking fails with code `caldav_host_blocked`

#### Scenario: Redirect limit

- **WHEN** `maxRedirects` is 0 and the server redirects the first request
- **THEN** linking fails with code `caldav_max_redirects`

### Requirement: CalDAV sign-in method

A CalDAV preset's `authType` SHALL be `auto`, `basic` or `digest`. With `auto` the server sends basic credentials first and switches to digest when the server answers 401 with a digest challenge. Digest supports MD5 and SHA-256, their `-sess` forms and `qop=auth`.

#### Scenario: Server that wants digest

- **WHEN** a preset has `authType: auto` and the server answers 401 with a digest challenge
- **THEN** the request is repeated with a digest answer

### Requirement: An account's calendars are copied

When an account is linked the server SHALL record every calendar the provider lists as an enabled subscription, with its name, time zone and colour, and sync each one at once with the reason `initial`. Linking the same account again enables every listed calendar again. For CalDAV only collections of the calendar type are taken. A subscription that is disabled, or whose account is not `active`, MUST NOT be synced.

#### Scenario: Account marked invalid

- **WHEN** a sync is asked for a subscription whose account has the status `invalid`
- **THEN** the provider is not called

#### Scenario: A calendar disabled earlier

- **WHEN** an account whose calendar was disabled after a 404 is linked again and the provider still lists that calendar
- **THEN** the calendar's subscription is enabled again and synced

### Requirement: A link whose calendars cannot be read

When the provider refuses the calendar list right after an account is stored, for Google or CalDAV, the server SHALL set the account's status to `invalid` with the provider's error, and the link MUST fail with that error. The account stays stored and is listed with that status.

#### Scenario: Calendar list refused

- **WHEN** the provider answers 403 to the calendar list while a link is being finished
- **THEN** the account is stored with the status `invalid` and the provider's error, and the link fails

### Requirement: The sync window and incremental sync

A full sync SHALL ask the provider for events from 90 days before now to 180 days after. Once the provider has handed out a sync token, later syncs send only that token and get changes. When the provider rejects the token (Google: HTTP 410; CalDAV: 403, 404, 409, 410 or 501 on the sync report) the server MUST clear it and do a full sync in the same run. Google events are read as single instances, deleted ones included, up to 2500 per page.

#### Scenario: Stale sync token

- **WHEN** a subscription holds the token `stale-token` and the provider rejects it
- **THEN** the events are read again for the window and the subscription's token becomes `next-token`

#### Scenario: CalDAV sync report refused

- **WHEN** a CalDAV server answers 403 to the sync report for `stale-token`
- **THEN** the subscription's token is cleared and the calendar's three events are stored from a full query

### Requirement: How an event is stored

The server SHALL store each event with the provider's event id, title, description, location, status, UTC start and end, original time zone, all-day mark and raw event. An event whose start or end is a date without a time is all-day, with its dates taken in the event's or the calendar's time zone, else UTC. An instance of a repeating event keeps its original start as `recurrenceId`. When the provider reports an event as cancelled, every stored row with that event id MUST be deleted.

#### Scenario: A cancelled event

- **WHEN** a sync returns an event with the status `cancelled` whose id is already stored
- **THEN** the stored event is deleted

#### Scenario: All-day event

- **WHEN** an event runs from the date `2024-01-10` to `2024-01-11` in a UTC calendar
- **THEN** it is stored as all-day from `2024-01-10T00:00:00.000Z` to `2024-01-11T00:00:00.000Z`

#### Scenario: CalDAV event with a time zone

- **WHEN** a CalDAV event starts at 09:00 on 3 January 2025 in `America/Los_Angeles`
- **THEN** it is stored starting `2025-01-03T17:00:00.000Z` with the original time zone `America/Los_Angeles`

### Requirement: CalDAV events come from calendar resources

For CalDAV the server SHALL store each event in a calendar resource that has a start, with the resource's address as the event id; an event with no end ends at its start. Repeat rules are not expanded: a repeating event is stored once, at its first start, plus one row for each changed instance in the resource. An event with `STATUS:CANCELLED`, or a resource the sync report marks as gone, MUST be deleted from the copy.

#### Scenario: Three events on a CalDAV server

- **WHEN** a linked CalDAV calendar holds three event resources
- **THEN** three events are stored, each with its resource's address as its id

### Requirement: Polling

Every minute the server SHALL queue the job `calendar.syncSubscription`, with the reason `polling`, for up to 200 enabled subscriptions of active accounts whose next sync time has passed, oldest first. A subscription MUST have at most one queued sync at a time: the job's id is the subscription's id. After a successful sync the next one is due after the account's refresh interval, 30 minutes by default.

#### Scenario: Two subscriptions due

- **WHEN** two subscriptions are due and a third is not
- **THEN** two jobs are queued with `reason: 'polling'`, each with its subscription id as the job id

#### Scenario: Nothing due

- **WHEN** no subscription's next sync time has passed
- **THEN** no job is queued

### Requirement: Changing an account's refresh interval

The mutation `updateCalendarAccount(accountId, refreshIntervalMinutes)` SHALL set the account's refresh interval for the account's owner and move the next sync of each of its enabled calendars to its last sync, or now when it has none, plus the new interval. It MUST return null and change nothing for an account that is not the caller's.

#### Scenario: Someone else's account

- **WHEN** a user sends the mutation for an account that belongs to another user
- **THEN** the answer is null and the interval is unchanged

### Requirement: Retry after a failed sync

When a sync fails for a reason other than a rejected token, a lost account or a missing calendar, the server SHALL count the failure and try again after a delay that doubles each time, starting at 5 minutes and limited to 6 hours. A successful sync MUST reset the count.

#### Scenario: Two failures in a row

- **WHEN** a sync fails twice with `upstream timeout`
- **THEN** the first retry is due 5 minutes later and the second 10 minutes later

### Requirement: An account that loses access

When the provider answers 401 or reports `invalid_grant`, during a sync or a token refresh, the server SHALL set the account's status to `invalid` with the error, delete the stored events of all its calendars and clear their sync tokens. An access token is refreshed when it expires within 60 seconds.

#### Scenario: Grant revoked

- **WHEN** a sync fails with `invalid_grant`
- **THEN** the account's status is `invalid`, the subscription's sync token is empty and it has no stored events

### Requirement: A calendar that no longer exists

When the provider answers 404 for a calendar, the server SHALL disable that subscription, stop its push channel and delete its stored events, as one change: if deleting the events fails, the subscription MUST stay enabled.

#### Scenario: Calendar deleted at the provider

- **WHEN** a sync gets 404 for the calendar and a second sync is asked for
- **THEN** the subscription is disabled with no events, and the second sync does not call the provider

### Requirement: Google push channels

When `calendar.google.externalWebhookUrl` is set, the server SHALL open a push channel for each Google calendar after a successful sync, pointing at `/api/calendar/webhook/google` on that address's origin, with the verification token, and replace a channel that expires within 24 hours. If the calendar does not support push, it MUST stop asking and rely on polling. If opening the channel fails otherwise, the next sync is due at most 15 minutes later.

#### Scenario: Channel about to expire

- **WHEN** a subscription's channel `old-channel` expires within 24 hours and a sync succeeds
- **THEN** the old channel is stopped and `new-channel` is stored, opened for `https://calendar.example.com/api/calendar/webhook/google` with the configured verification token

#### Scenario: Push not supported

- **WHEN** Google answers 400 `pushNotSupportedForRequestedResource`
- **THEN** the subscription has no channel, the channel is not asked for again on later syncs, and the sync still counts as a success

### Requirement: The Google webhook

`POST /api/calendar/webhook/google` SHALL need no session. It answers 200 and does nothing when no webhook address is configured or the request has no `x-goog-channel-id`. It MUST answer 401 when `x-goog-channel-token` differs from the verification token, which is `calendar.google.webhookVerificationToken` or, when that is empty, a random value made when the server starts. Otherwise it queues a sync, with the reason `webhook`, for the subscription that owns the channel.

#### Scenario: Wrong token

- **WHEN** a request arrives with a channel id and a token that is not the verification token
- **THEN** the answer is 401 and no sync is queued

### Requirement: A user's accounts

The GraphQL field `currentUser.calendarAccounts` SHALL list the user's own accounts with provider, name, email, status, last error, refresh interval and `calendarsCount`, and each account's `calendars`. Asking for another user's accounts MUST be refused. Tokens and passwords are stored encrypted and never returned. `unlinkCalendarAccount(accountId)` stops the account's push channels and deletes the account with its calendars and events; it returns false for an account that is not the caller's.

#### Scenario: Calendars count

- **WHEN** a user has one account with two calendars and another with one
- **THEN** the accounts are listed with `calendarsCount` 2 and 1

### Requirement: A workspace chooses its calendars

The mutation `updateWorkspaceCalendars(input: {workspaceId, items})` SHALL replace the workspace's list of shown calendars with the given subscriptions, each with an optional `sortOrder` (its position when left out) and `colorOverride`, for a user who may change the workspace's settings. The field `workspace.calendars` returns the list to a user who may read the workspace's settings.

#### Scenario: Empty list

- **WHEN** the mutation is sent with no items
- **THEN** the workspace shows no calendars

### Requirement: Reading a workspace's events

The field `events(from, to)` on a workspace calendar SHALL return the stored events of its subscriptions that overlap the range (start before `to` and end after `from`), ordered by start then end, to a user who may read the workspace's settings. Reading MUST also queue a sync, with the reason `on-demand`, for each subscription whose next sync time has passed, without waiting for it.

#### Scenario: A calendar that is due

- **WHEN** events are read for a workspace calendar that has one subscription whose next sync time has passed
- **THEN** the stored events are returned at once and a sync with the reason `on-demand` is queued for that subscription

### Requirement: The app loads a workspace's calendars before its events

Before its first request for events the app SHALL load the workspace's calendars and the user's account calendars, once, and share that load between requests. It then asks for the events of the workspace's first calendar. When the account calendars cannot be read, events MUST still be shown, without calendar names and colours. A failed load of the workspace's calendars fails that request and is tried again on the next one.

#### Scenario: A fresh page load

- **WHEN** the app asks for a day's events before the calendar settings were ever opened
- **THEN** it first loads the workspace's calendars, then the events, and the day's event `Standup` is shown with its calendar's name `Work`

#### Scenario: Loaded once

- **WHEN** the events of `2026-09-29` and `2026-09-30` are asked for together and then those of `2026-10-01`
- **THEN** the workspace's calendars and the account calendars are each loaded once

#### Scenario: Account calendars denied

- **WHEN** reading the account calendars fails with `denied`
- **THEN** the day's one event is still listed

#### Scenario: Retry after a failure

- **WHEN** loading the workspace's calendars fails with `offline` and the day's events are asked for again
- **THEN** the calendars are loaded a second time and the events are fetched once

### Requirement: Meeting link on an event

Each returned event SHALL carry `meetingUrl`, worked out from the stored raw event when it is read. For Google it is the conference's video entry, else the hangout link; for CalDAV a conference property; all whatever their host. Failing those it is the CalDAV `URL`, then the first link in the location, then in the description, and these MUST count only when the host is a known call service such as `meet.google.com`, `zoom.us` or `teams.microsoft.com`.

#### Scenario: Video entry wins

- **WHEN** a Google event has a hangout link `https://meet.google.com/old-link` and a conference video entry `https://meet.google.com/abc-defg-hij`
- **THEN** `meetingUrl` is `https://meet.google.com/abc-defg-hij`

#### Scenario: A call link in the location

- **WHEN** a Google event with no conference has the location `https://us02web.zoom.us/j/123456789?pwd=abc` and the description `See https://example.com/agenda`
- **THEN** `meetingUrl` is `https://us02web.zoom.us/j/123456789?pwd=abc`

#### Scenario: Not a call link

- **WHEN** an event's location is `https://docs.google.com/doc/1`
- **THEN** it has no `meetingUrl`

#### Scenario: Link in a CalDAV description

- **WHEN** a CalDAV event has no conference property and its description is `Join here: https://meet.google.com/abc-defg-hij.`
- **THEN** `meetingUrl` is `https://meet.google.com/abc-defg-hij` and `eventUrl` is empty

### Requirement: Event link and people on an event

Each returned event SHALL carry `eventUrl`, `organizer` and `attendees`. `eventUrl` is Google's own link to the event, or the CalDAV `URL` when that is not the meeting link. A person is `{email, name, responseStatus, organizer}`, with the status in lower case; an unanswered invitation reads `needsaction` from Google and `needsAction` from CalDAV. Rooms and resources MUST be left out of the attendees, and an entry with no email and no name is dropped.

#### Scenario: A room among the attendees

- **WHEN** a Google event lists the user, a room marked as a resource and the organizer as attendees
- **THEN** `attendees` holds the user and the organizer, the organizer marked `organizer: true`, and `eventUrl` is the event's Google link

### Requirement: The day's events on a journal page

A journal page SHALL show the events of its own date above the written notes (test id `day-calendar-section`): time range, title or `Untitled`, and `All day` for an all-day event. The calendar's name is shown only when the day's events come from more than one calendar. The section MUST NOT be shown on a day with no events and no goals. An event that crosses days is listed on each day it covers, except a day on which it ends at midnight.

#### Scenario: A timed event

- **WHEN** the page for `2026-09-29` has the event `Standup` from 09:00 to 09:15
- **THEN** the section lists `Standup` with `09:00 – 09:15`

#### Scenario: A day with nothing

- **WHEN** the day has no events and no goals
- **THEN** nothing is rendered

### Requirement: One note per event

Clicking an event SHALL open its note in the peek view, making the note first when the event has none. A new note is titled with the event's title, or `Untitled`, and carries a `calendarEvent` property with the provider's event id and the date as `YYYY-MM-DD`. An event's note is the note not in the trash whose property has that event id, so a second click MUST open the same note. The server looks up and sets an event's note by the same property.

#### Scenario: Event without a note

- **WHEN** the row of `Standup`, which has no note, is clicked
- **THEN** one note is made and opened in the peek view

#### Scenario: Event with a note

- **WHEN** the event already has a note and its row is clicked
- **THEN** that note is opened and no note is made

#### Scenario: Note in the trash

- **WHEN** the only note with the event's id is in the trash
- **THEN** the event counts as having no note

### Requirement: Event details in a new note

With the flag `enable_calendar_event_details` on, a new event note SHALL start with bulleted lines `When`, `Where`, `Meeting link`, `Organizer`, `Attendees` and `Open in calendar`, in that order, each only when the event has it, then the description as plain paragraphs. A location equal to the meeting link is left out, and the organizer is not repeated among the attendees. With the flag off the note MUST start empty. A note that exists is never rewritten.

#### Scenario: Lines of a new note

- **WHEN** an event on Monday 23 November 2026 from 09:00 to 09:30 has the location `Room 4`, a meeting link, an organizer and one other attendee
- **THEN** the note starts with `When: Mon 23 Nov 2026, 09:00 – 09:30`, then `Where: Room 4`, `Meeting link`, `Organizer`, `Attendees` with only the other attendee, and `Open in calendar`

#### Scenario: Location that is the meeting link

- **WHEN** an event's location and meeting link are both `https://zoom.us/j/1`
- **THEN** the lines are `When` and `Meeting link` only

#### Scenario: All-day event

- **WHEN** an all-day event runs from 23 November 2026 to midnight of 24 November
- **THEN** its `When` line is `Mon 23 Nov 2026 · All day`

#### Scenario: Description from Google

- **WHEN** the description is `<p>Notes: <a href="https://docs.example.com/x">doc</a></p><p>Tom &amp; Jerry</p>`
- **THEN** the note gets the paragraphs `Notes: doc (https://docs.example.com/x)` and `Tom & Jerry`

### Requirement: The Join link

With the flag `enable_calendar_event_details` on, an event that has a meeting link SHALL show a link labelled `Join`, with the accessible name `Join the meeting for <title>`, on the journal page and in the journal side tab. It opens the meeting link in a new tab and MUST NOT open or make the event's note. With the flag off, or with no meeting link, no Join link is shown.

#### Scenario: Join link

- **WHEN** an event has the meeting link `https://meet.google.com/abc` and the flag is on
- **THEN** its Join link points at `https://meet.google.com/abc` and opens in a new tab

#### Scenario: Flag off

- **WHEN** the flag is off and an event has the meeting link `https://meet.google.com/abc`
- **THEN** no link is shown on its row

### Requirement: Events in the journal side tab

The journal side tab SHALL list the selected day's events, each with `HH:mm - HH:mm` or `All day`. Clicking one makes or reuses the event's note, opens it in the peek view, and links a newly made note into that day's journal page. When the day has no journal page it MUST only show `No journal page found for <date>. Please create a journal page first.` and make nothing. A journal page the user may not edit is skipped with a no-permission message.

#### Scenario: Clicking twice

- **WHEN** an event in the side tab is clicked a second time
- **THEN** the same note opens and no second link is added to the journal page

### Requirement: Calendar events in a database calendar view

A database calendar view with its workspace-calendar source enabled SHALL show the workspace's events as read-only entries with the id `workspace-calendar:<event id>`, limited to subscriptions that are enabled in the workspace and, when the view names some, also named by the view. An entry carries the event's title, location, description, start, end, all-day mark and its calendar's name. Without a server, or when a calendar request fails, the source MUST return no entries.

#### Scenario: View and workspace both choose

- **WHEN** the workspace has `a` and `c` enabled and `b` disabled, and the view names `b` and `c`
- **THEN** only events of `c` are shown

#### Scenario: No server

- **WHEN** the workspace has no server
- **THEN** the source returns no entries

#### Scenario: Source turned off in the view

- **WHEN** the view's workspace-calendar source is not enabled
- **THEN** no calendar events are shown

#### Scenario: An event as an entry

- **WHEN** the event `event-1`, titled `Planning` in `Room A`, is shown from the calendar `Work`
- **THEN** its entry has the id `workspace-calendar:event-1`, the title `Planning`, the location `Room A` and the calendar name `Work`

### Requirement: Colours of calendar entries in a database view

An entry in a database calendar view SHALL take the colour the workspace set for its calendar, else the calendar's own colour from the account. A colour that is missing, not a hex colour, pale, grey or blue MUST be replaced by one of 6 fixed colours, chosen from the subscription id so that a calendar always gets the same one.

#### Scenario: Workspace colour wins

- **WHEN** the account's colour for a calendar is `#111` and the workspace's colour for it is `#ad3b69`
- **THEN** its entries are coloured `#ad3b69`

#### Scenario: Blue, pale and missing colours

- **WHEN** events of the subscription `sub-1` come with the colour `#00f`, with `#eee`, and with none
- **THEN** all three entries are coloured `#6f6b2f`
