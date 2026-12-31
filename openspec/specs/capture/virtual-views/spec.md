# virtual-views Specification

## Purpose

Virtual views are sidebar entries that list items from outside NotesGraph: a YouTube channel, an RSS or Atom feed, a Slack channel, a mailbox, Gmail, Google Drive, a saved web search, WhatsApp chats on a Mac, or a number tracked on a web page. The app reads each source itself and keeps the list in the workspace database. Items are links, not notes: clicking one opens the source. The one exception is a WhatsApp chat the user chooses to sync, which also gets a note with its messages.

## Requirements

### Requirement: Views and their items are kept in the workspace database

The app SHALL keep each view in the workspace table `virtualViews` (`id`, `type`, `name`, `config`, `lastCrawledAt`, `lastError`, `createdAt`), its items in `virtualItems` with the id `<view id>:<external id>`, and tracker readings in `virtualDataPoints`. Views are listed oldest first and items newest first. A refresh MUST add new items, update changed ones, remove items the source no longer returns, and leave unchanged rows untouched.

#### Scenario: A story leaves the source

- **WHEN** a view holds items `a` and `b` and a refresh returns only `b`
- **THEN** item `a` is removed and item `b` is kept as it was

### Requirement: Refreshing a view records the outcome

A refresh that succeeds SHALL set the view's `lastCrawledAt` to now and clear `lastError`. One that fails MUST store the error's message in `lastError` and leave the items as they were, except that a WhatsApp view whose chat list was read keeps the new list when syncing its notes fails. While a view is being refreshed the sidebar shows `syncing…` on it. For every view type except WhatsApp and tracker, items of a view that was deleted while it was being refreshed MUST NOT be stored.

#### Scenario: Deleted while running

- **WHEN** a web search view is deleted while its search is still running
- **THEN** no stories are stored for it when the search answers

#### Scenario: A failed refresh

- **WHEN** a refresh fails with `Exa is down`
- **THEN** the view's `lastError` is `Exa is down` and its items are unchanged

### Requirement: When views refresh by themselves

When the sidebar section loads, the app SHALL refresh every view not refreshed in the last 30 minutes, or 1 minute for a WhatsApp view; web search views follow their own rule. While a WhatsApp view exists and the page is visible, the same check MUST run every 2 minutes, and so reads WhatsApp each time. There is no other timer: with no WhatsApp view, the other views refresh only on load or from the menu. Refresh in a view's menu runs at once whatever its age.

#### Scenario: A hidden page

- **WHEN** a WhatsApp view exists and the page is not visible when the 2 minutes pass
- **THEN** no view is refreshed at that time

### Requirement: The sidebar section

The sidebar SHALL show a virtual views section (test id `navigation-panel-virtual-views`) with a menu to add a YouTube channel, RSS feed, Slack channel, web search, WhatsApp, tracker, IMAP mailbox, Gmail or Google Drive view. Web search is offered only with the flag `enable_web_search_view` on and WhatsApp only with `enable_whatsapp_view` on. Each view MUST have Refresh, Rename and Delete in its menu, and deleting one shows `Virtual view removed`.

#### Scenario: WhatsApp flag off

- **WHEN** `enable_whatsapp_view` is off
- **THEN** the add menu has no WhatsApp entry

### Requirement: Opening an item

Clicking an item in the sidebar SHALL open its address in a new window. A WhatsApp chat MUST open inside the app instead, and an item with no address, such as a mailbox message, opens nothing.

#### Scenario: A mailbox item

- **WHEN** an item of an IMAP view is clicked
- **THEN** nothing opens

### Requirement: A view that cannot be added

When adding a view fails, the app SHALL show an error notification titled `Couldn't add that channel` with the error's message, and MUST NOT add a view. Empty input adds nothing and shows nothing.

#### Scenario: Not a feed

- **WHEN** an RSS view is added with an address that returns an HTML page
- **THEN** the notification's message is `That URL does not look like an RSS or Atom feed` and no view is added

### Requirement: Items appear in quick search

Quick search SHALL list virtual view items whose title contains the typed text, in any letter case, at most 20, with the item's snippet under the title. Choosing one MUST open it the same way as in the sidebar. Nothing is listed while the search box is empty.

#### Scenario: Title match

- **WHEN** the user types part of an item's title in quick search
- **THEN** the item is listed and choosing it opens its source

### Requirement: Outside pages are fetched through the link-card sidecar

Feeds, pages and outside APIs SHALL be fetched through the link-card sidecar's `/clip/fetch?url=<address>` route, and an authorization for the outside service is passed in the `x-proxy-authorization` header as `Bearer <token>`. A response that is not OK MUST fail the refresh with `Fetch failed (<status>) for <address>`.

#### Scenario: The feed is gone

- **WHEN** the sidecar answers 404 for a feed's address
- **THEN** the view's `lastError` is `Fetch failed (404) for <address>`

### Requirement: YouTube channel view

A YouTube view SHALL accept a channel id starting `UC`, a `/channel/UC…` address, a feed address with `channel_id=`, or a handle or custom address resolved by reading the channel page. It reads `https://www.youtube.com/feeds/videos.xml?channel_id=<id>`. Each video becomes an item with its title, `https://www.youtube.com/watch?v=<id>`, a description cut to 300 characters, thumbnail and publish time. Other input MUST fail with `Could not resolve a YouTube channel from that input`.

#### Scenario: Unknown input

- **WHEN** the input is not a channel id or address and the page read finds no channel
- **THEN** no view is added and the error is `Could not resolve a YouTube channel from that input`

### Requirement: RSS and Atom feed view

A feed view SHALL accept a full `http` or `https` address of an RSS, RDF or Atom feed. Each entry with a link becomes an item with its title (`Untitled` when it has none), link, a summary cut to 300 characters and its date; entries without a link are dropped. It MUST refuse other input with `Enter a full feed URL (https://…)` and a page that is not a feed with `That URL does not look like an RSS or Atom feed`.

#### Scenario: Not a feed

- **WHEN** the address returns an HTML page
- **THEN** no view is added and the error is `That URL does not look like an RSS or Atom feed`

### Requirement: A view's name follows its source

A YouTube view SHALL take its channel's title and a feed view its feed's title, both when added and again on every refresh that succeeds. Gmail and Drive views are set to `Gmail` and `Google Drive` on every refresh. A name given with Rename, or a label typed in the Gmail or Drive form, is therefore replaced by the next refresh. Slack, IMAP, tracker, web search and WhatsApp views MUST keep the name they have.

#### Scenario: A renamed feed

- **WHEN** a feed view is renamed and then refreshed
- **THEN** its name is the feed's title again

### Requirement: Slack channel view

A Slack view SHALL take a token and a channel id separated by a space. It checks them with Slack's `auth.test` and `conversations.info`, is named `Slack #<channel name>`, and on refresh reads 30 messages with `conversations.history`. Messages with no text are left out. An item's title is the message's first line cut to 100 characters, its snippet the text cut to 300, and its address `<team address>/archives/<channel>/p<timestamp without the dot>`. A Slack error MUST surface as `Slack: <error>`.

#### Scenario: Input without a channel

- **WHEN** only a token is entered
- **THEN** the error is `Enter a Slack token and a channel id, separated by a space (e.g. "xoxb-… C0123ABCD")`

### Requirement: Tracker view

A tracker view SHALL read one number from a page on each refresh and append it to its readings. With a pattern set, only the pattern is tried: its first capture group, or the whole match when it has no group. With none, the number is a `"price"` value in the page, else the first amount written with `$`, `€`, `£` or `¥`. Only digits and dots of the text are read. It MUST fail with `Could not find a value on that page` or `Invalid extraction pattern (not a valid regexp)`.

#### Scenario: Address without a scheme

- **WHEN** a tracker is added with an address that does not start with `http://` or `https://`
- **THEN** no view is added and the error is `Enter a full page URL (https://…)`

#### Scenario: A pattern that does not match

- **WHEN** a tracker has a pattern that matches nothing on a page that also holds a `"price"` value
- **THEN** the refresh fails with `Could not find a value on that page`

#### Scenario: A thousands separator

- **WHEN** the page's first amount is `$1,299.00` and no pattern is set
- **THEN** the reading is 1299

### Requirement: Tracker readings in the sidebar

A tracker SHALL be named with the label given, else the page's host without a leading `www.`. Its row shows the latest value with `▲` when it is above the reading before it and `▼` when below. Under it the sidebar MUST list the last 30 readings, newest first, each as `<unit><value> · <date>`, and clicking a reading opens the tracked page in a new window.

#### Scenario: The value fell

- **WHEN** a tracker's last two readings are 90 and then 85
- **THEN** its row shows `85 ▼`

### Requirement: Tracker alert on a fresh crossing

A tracker with an alert of `below` or `above` a threshold SHALL show a notification titled with the view's name and the message `Now <unit><value> (<below|above> <unit><threshold>)` when a reading is strictly past the threshold and the reading before it was not, or there was none. It MUST NOT repeat the notification while the value stays past the threshold.

#### Scenario: Still below

- **WHEN** the alert is `below 100`, the last reading was 90 and the new one is 85
- **THEN** no notification is shown

#### Scenario: A fresh crossing

- **WHEN** the alert is `below 100`, the last reading was 120 and the new one is 85
- **THEN** a notification says `Now 85 (below 100)`

### Requirement: IMAP mailbox view

An IMAP view SHALL need a host, user and password, else `Host, user and password are required`. It is named with the label given, else `<user> (<host>)`. The form asks for a secure connection unless the port is 143, and the mailbox is `INBOX` unless another is given. A refresh MUST post `{host, port, secure, user, pass, mailbox, limit: 30}` to the sidecar's `/clip/imap`, and a refusal fails with the sidecar's `error`, else `IMAP fetch failed (<status>)`.

#### Scenario: Missing password

- **WHEN** the form is saved without a password
- **THEN** no view is added and the error is `Host, user and password are required`

### Requirement: Mailbox messages as items

Each message an IMAP view reads SHALL become an item titled with its subject, or `(no subject)`, dated by the message, with the sender as its snippet: `<name> <address>` when the sender has a name, else the address. The item MUST have no address to open.

#### Scenario: A message without a subject

- **WHEN** the mailbox returns a message with an empty subject
- **THEN** its item is titled `(no subject)`

### Requirement: Google credentials for Gmail and Drive views

Gmail and Drive views MUST have a Google client id, client secret and refresh token, else `Client id, secret and refresh token are required`. On each refresh the app SHALL trade the refresh token for an access token by a `POST` through the sidecar's `/clip/fetch` to Google's token address, and send that token with its requests. When Google gives no token, the refresh fails with Google's description of the error, else `Google token refresh failed`.

#### Scenario: No refresh token

- **WHEN** a Gmail view is saved without a refresh token
- **THEN** no view is added and the error is `Client id, secret and refresh token are required`

### Requirement: Gmail view

A Gmail view SHALL list up to 30 messages matching its query, `in:inbox` when none was given. Each message becomes an item titled with its subject, or `(no subject)`, with Gmail's snippet (else the sender), the message's date, and the address `https://mail.google.com/mail/u/0/#all/<id>`.

#### Scenario: Default query

- **WHEN** a Gmail view is saved with no query
- **THEN** its stored query is `in:inbox`

### Requirement: Google Drive view

A Drive view SHALL list up to 30 files matching its query, `trashed = false` when none was given, latest change first. Each file becomes an item titled with its name, or `(untitled)`, dated by its last change, and linked to the file's own view link, else `https://drive.google.com/open?id=<id>`.

#### Scenario: Default query

- **WHEN** a Drive view is saved with no query
- **THEN** its stored query is `trashed = false`

### Requirement: Secrets in a view are encrypted on the device

The app SHALL encrypt a view's Slack token, IMAP password, and Google client secret and refresh token before storing them, with a key kept in this browser's local storage under `notesgraph:virtual-views:secret-key`. Stored values start with `enc:`. A value without that prefix MUST be used as it is. Another device that syncs the view does not hold the key and cannot read the secret.

#### Scenario: A value saved before encryption

- **WHEN** a stored token does not start with `enc:`
- **THEN** it is used unchanged

### Requirement: Saved web search view

A web search view (type `websearch`) SHALL keep a query of 1 to 200 characters, trimmed, and is named with it. An empty query fails with `Enter what to search the web for`, a longer one with `A web search can be at most 200 characters`. Saving a query that differs from an existing view's only in letter case MUST NOT add a second view. The view needs a cloud workspace: in a local one a run fails with `Web search runs on a server, and this workspace is local.`

#### Scenario: Saved once per query

- **WHEN** `Rust` is saved and then `rust` is saved
- **THEN** there is one web search view

### Requirement: Running a web search

A run SHALL post `{query, since}` to `/api/notes/discover/web-search` with a 70 second limit, `since` being the view's last successful run or `null`. A story's id is its address without the `#` part and without `utm_*`, `fbclid` and `gclid` parameters. A story with no date counts from when it was found. New stories are merged with the stored ones, newest first; the view MUST keep at most 50 stories and drop those older than 30 days.

#### Scenario: Tracking parameters

- **WHEN** the query ` Rust ` is saved and run twice, each run returning one new story at `https://a.test/<n>?utm_source=x`
- **THEN** the server was asked for `Rust`, first with `since: null` and then with the first run's time, and the stories are stored under the ids `https://a.test/1` and `https://a.test/2`

#### Scenario: Old stories fall out

- **WHEN** stored and new stories together include one older than 30 days and more than 50 others
- **THEN** the old one is dropped and the 50 newest are kept

### Requirement: When a web search runs by itself

A web search view SHALL run by itself only when the flag `enable_web_search_view` is on, its last success is more than 12 hours ago and its last try in this session is more than 30 minutes ago. The sidebar checks every 30 minutes while a web search view exists. Only one run per view MUST be in progress: a second refresh joins the first. Refresh in the view's menu runs it whatever the flag and the times.

#### Scenario: Right after a failure

- **WHEN** a due search fails with `Exa is down` and a refresh is asked for again at once
- **THEN** the search is not run a second time

#### Scenario: Two refreshes at once

- **WHEN** two refreshes of one web search view start together
- **THEN** the server is asked once

#### Scenario: Flag off

- **WHEN** `enable_web_search_view` is off and a view's search is due
- **THEN** the search is not run by itself

### Requirement: Web search topics are shared with the server

When a web search view is added or deleted in a cloud workspace, the app SHALL send the queries of all web search views, at most 100, to `PUT /api/notes/discover/topics` as `{webTopics}`.

#### Scenario: Add then delete

- **WHEN** a view for `Rust` is added and then deleted
- **THEN** the server receives `['Rust']` and then `[]`

### Requirement: Setting up a WhatsApp view

Adding a WhatsApp view SHALL create an enabled automation from the server template `whatsapp-chats`, with no secrets and no retries, deploy it to the device the user picks, and add a view named `WhatsApp` whose config holds `automationId` and `target`. The cloud runner is not offered as a device, and with no device the form says `No device is connected. Run wf agent serve on the Mac that has WhatsApp.` Without the template it MUST fail with `This server has no WhatsApp automation yet.`

#### Scenario: Server without the template

- **WHEN** the server's templates do not include `whatsapp-chats`
- **THEN** no view is added and the error is `This server has no WhatsApp automation yet.`

### Requirement: WhatsApp answers are sealed for this browser

The app SHALL make an RSA-OAEP 2048-bit key pair once, keep it in local storage under `notesgraph:whatsapp:key`, and send the public key with every read. The device's answer comes back as `{sealed: {key, iv, data}}` and only the private key opens it. An answer sealed for another key MUST fail with `This answer was sealed for another browser's key: refresh the view to read it again.`

#### Scenario: Key kept across a reload

- **WHEN** the app is reloaded after a key was made
- **THEN** the same key pair is used and an answer sealed before the reload still opens

#### Scenario: Another browser's answer

- **WHEN** an answer sealed for a different key pair is opened
- **THEN** it is rejected with the message about another browser's key

### Requirement: Reading WhatsApp chats

A refresh SHALL start a run of the view's automation on its device with `{mode: 'chats', publicKey}` and wait for it, checking every second for up to 3 minutes. Each chat becomes an item titled with the chat's name, a snippet of `<sender>: <last message>` cut to 300 characters (the message alone when no sender is named), and the chat's time. Only one read per view MUST run at a time: a second refresh joins the first.

#### Scenario: A group chat

- **WHEN** the device returns the group chat `Go club` whose last message `first move` has a named sender
- **THEN** the item is titled `Go club` and its snippet is `<sender>: first move`

#### Scenario: A chat with no last message

- **WHEN** the device returns a chat with no last message
- **THEN** its item has no snippet

### Requirement: A WhatsApp read that fails

A read whose run does not succeed MUST fail with `The Mac took too long to answer.` when the run timed out, `The read was cancelled.` when it was cancelled, and otherwise the run's own error or `The read failed on the Mac.` A run that succeeds with no sealed answer fails with `The Mac sent back nothing to read.` A view whose config has lost its automation or device fails with `This WhatsApp view has lost its setup.` The message SHALL be stored as the view's `lastError`.

#### Scenario: The run fails on the device

- **WHEN** the run fails with an error about Full Disk Access
- **THEN** the refresh fails with that error and it is stored as the view's `lastError`

### Requirement: Reading one chat's messages

Opening a WhatsApp chat SHALL start a run with `{mode: 'messages', jid, limit, publicKey}`, `limit` being 100 unless set, and show the messages in a window inside the app, with a `Read again` button. The messages MUST be held only on screen and not stored; only a chat the user syncs to a note is stored, by a read of its own. A failed read shows its message in that window, and closing the window gives up waiting for the run.

#### Scenario: Opening a chat

- **WHEN** a chat item is clicked
- **THEN** a run is started for that chat with a limit of 100 and its messages are shown, and nothing is written to the workspace database

### Requirement: Turning on a WhatsApp chat's sync to a note

With the flag `enable_whatsapp_notes` on, a WhatsApp chat's window SHALL show the switch `Sync to a note` (test id `whatsapp-note-sync-switch`), off until the user turns it on for that chat, with a text saying that the note is stored on the server like any other. While it is on, `Open note` opens the note. Turning it off MUST stop the sync and leave the note as it is. With the flag off the switch is not shown and nothing syncs.

#### Scenario: Nothing is turned on

- **WHEN** a WhatsApp view refreshes and no chat is turned on
- **THEN** no messages are read and no note is made

#### Scenario: Turned off

- **WHEN** a synced chat is turned off and a new message arrives
- **THEN** the message is not added and the note keeps the messages it had

### Requirement: Which note a synced WhatsApp chat gets

Turning a chat's sync on SHALL link it to the note titled `WhatsApp: <chat>` that is not in the trash, else to a new note with that title, and start a sync at once. A note already linked to another chat MUST NOT be used again.

#### Scenario: An export was imported before

- **WHEN** the note `WhatsApp: Sam` exists from an imported export and the chat `Sam` is turned on
- **THEN** that note is used, and a second chat named `Sam` that is turned on gets a note of its own

### Requirement: A synced WhatsApp chat's note follows the chat

Each refresh of the view SHALL bring the chats that are turned on up to date: the whole history on the Mac the first time, then only what is new since the chat's cursor, read in pages until none is left. The note's id and the cursor are kept in the view's config. A chat that is not on the Mac leaves its note alone.

#### Scenario: A history of several pages

- **WHEN** a chat with 5 messages is turned on and the Mac returns 2 at a time
- **THEN** three reads bring all 5 into the note, and the next refresh asks only for what comes after the fifth

#### Scenario: Turned off and on during a read

- **WHEN** a chat is turned off and on again while its new messages are being read
- **THEN** that read is not written, and the next refresh reads the chat from its beginning

### Requirement: A WhatsApp chat's cursor waits for its note

The cursor MUST move on only once the messages are in the note, written as `inherited/import-export` says, and the note is saved to the server. A note not saved after 60 seconds fails the sync and leaves the cursor where it was.

#### Scenario: The note cannot be saved

- **WHEN** new messages are in the note but the note does not reach the server
- **THEN** the cursor stays, and the next refresh reads the same messages again without adding any twice

### Requirement: A WhatsApp sync that fails

A sync that fails SHALL store its error as the view's `lastError`. The chat list read before it stays updated, and a chat that cannot be written MUST NOT keep the view's other chats from syncing.

#### Scenario: One note is lost

- **WHEN** two chats sync and the note of one no longer exists
- **THEN** the other chat's new messages are in its note and the view shows the error

### Requirement: A synced chat whose note is gone

When a synced chat's note is in the trash, the chat's sync SHALL turn off. When the note no longer exists, once the list of notes has loaded, the sync of that chat MUST fail with `A synced WhatsApp chat has lost its note. Turn its sync off and on to make a new one.`

#### Scenario: The note is in the trash

- **WHEN** a synced chat's note is moved to the trash and the view refreshes
- **THEN** the chat is turned off and nothing is read for it

### Requirement: One page syncs WhatsApp chats at a time

The page that syncs SHALL hold a lease of 5 minutes in the view's config and renew it before every page it reads, and give it up when the sync ends or fails. Another tab or device MUST leave the sync to it until then, or until the lease of a page closed in the middle runs out, except when the user turns a chat on there: it then takes the lease, and the first page stops before it writes.

#### Scenario: A second tab

- **WHEN** a second tab refreshes the view while the first is syncing
- **THEN** the second tab reads no messages for the notes

#### Scenario: The page is reloaded

- **WHEN** a sync has ended and the page is reloaded
- **THEN** the next refresh syncs at once

#### Scenario: Turned on in the second tab

- **WHEN** the user turns a chat on in a second tab while the first is reading
- **THEN** only the second tab writes the messages, and each is in the note once

### Requirement: A WhatsApp reader from before the sync is updated

When a view's automation answers a sync in another mode, its code is older than the sync. The app SHALL save the server's current `whatsapp-chats` template as the automation's new version, deploy it to the view's device and read again, once per read. When the answer is still not a sync, it MUST fail with `The WhatsApp reader on the Mac can't sync chats to notes yet.`

#### Scenario: A view added before this feature

- **WHEN** the first sync gets an answer from an older reader
- **THEN** the automation gets the current code, is deployed to the same device, and the sync goes on

### Requirement: The WhatsApp automation template

The server SHALL offer the template `whatsapp-chats`, a shell automation with a manual trigger and a 120 second limit. A run reads WhatsApp's own database on the Mac read-only and returns `{mode, sealed}`. It MUST refuse to read without a public key (`no public key to seal the messages for…`) and, in `messages` mode, a chat id that is not a WhatsApp id (`no chat picked…`). It lists 1000 chats unless told otherwise, at most 5000, and 100 messages, at most 1000.

#### Scenario: The reader's own error

- **WHEN** the reader ends with the error `cannot read WhatsApp's database: turn on Full Disk Access`
- **THEN** the run fails with that error

#### Scenario: The reader prints no answer

- **WHEN** the reader ends with exit code 1 after printing `Traceback: boom`
- **THEN** the run fails with `the WhatsApp reader failed: Traceback: boom`

#### Scenario: Chats come back sealed

- **WHEN** a run starts with `{mode: 'chats'}` and a public key
- **THEN** the reader is asked for chats with a limit of 1000 and the output is `{mode: 'chats', sealed}`

#### Scenario: No public key

- **WHEN** a run starts with `{mode: 'chats'}` and no key, or `publicKey: 'not a key'`
- **THEN** it fails with an error matching `no public key` and nothing is read

#### Scenario: A chat id that is not a WhatsApp id

- **WHEN** a run asks for messages of the chat `x"; rm -rf ~`
- **THEN** it fails with an error matching `no chat picked` before any command runs

### Requirement: The WhatsApp template's sync mode

A run with `{mode: 'sync', chats: [{jid, after}], publicKey}` SHALL return `{mode: 'sync', sealed}`, a page of at most 1000 messages over all its chats. It MUST refuse a request with no chats, with a chat id that is not a WhatsApp id, or with a malformed cursor (`no chat picked…`).

#### Scenario: A sync's chats

- **WHEN** a run starts in `sync` mode with two chats, one with a cursor
- **THEN** both reach the reader through the environment, not in the command

### Requirement: What the WhatsApp reader returns

The reader SHALL return each chat's id, name (its number when it has none), group flag, time, unread count, archived flag, last message and its sender, newest chat first. It leaves out the status broadcast, removed chats and contacts with no messages. A chat's messages come oldest first. The user's own message is from `You`. A message with no text MUST be named by its kind, such as `Photo` or `Voice message`; a group event reads `Group event` and is never a chat's last message.

#### Scenario: Chats as a person would see them

- **WHEN** the database holds a direct chat, the group `Go club` whose newest entries are a voice message and then a group event, the status broadcast, a removed chat, a contact with no messages, and an archived group with no messages and the summary text `from the summary`
- **THEN** three chats come back, `Go club` first with the last message `Voice message`, and the archived group's last message is `from the summary`

#### Scenario: A group's messages

- **WHEN** the messages of `Go club` are read
- **THEN** they are `first move`, `Voice message` and `Group event` in that order, each of the first two with its sender's name and the last marked as a system message

#### Scenario: A limit and an own photo

- **WHEN** the last 2 messages of a direct chat are read, a photo the user sent and then the text `see you`
- **THEN** they come back as `Photo` from `You` and `see you` from the chat's name

#### Scenario: WhatsApp not set up

- **WHEN** the Mac has no WhatsApp database
- **THEN** the run fails with an error that starts `WhatsApp is not set up on this Mac`

### Requirement: What the WhatsApp reader returns for a sync

For each chat asked for, the reader SHALL return the messages that arrived on the Mac after the cursor, in the order they arrived, without group events and calls. With them come the ids of its latest 500 deleted messages, a new cursor, and whether more is left. A cursor made from another database MUST start the chat over. A page is halved until its sealed answer fits in 90,000 characters. A chat the Mac does not have comes back as `missing`.

#### Scenario: An old message that arrives late

- **WHEN** the phone sends the Mac a message dated before others that were already read
- **THEN** the next sync returns it, since the cursor follows arrival and not the date

### Requirement: A view's error is shown for WhatsApp and web search only

The sidebar SHALL show the mark `⚠` (test id `virtual-view-error`), with the stored error as its tooltip, on a WhatsApp or web search view whose last refresh failed. For the other view types the error MUST still be stored in `lastError`, but the sidebar shows no mark for it.

#### Scenario: A failing feed

- **WHEN** an RSS view's refresh fails
- **THEN** its `lastError` holds the message and the sidebar shows no warning mark on it
