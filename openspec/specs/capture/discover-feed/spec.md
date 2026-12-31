# discover-feed Specification

## Purpose
Discover is a page of the desktop web app, at `/discover`, that shows a feed of news cards. The news is on topics the user picked and on interests read from the titles and tags of their notes; new items from the user's virtual views are mixed in. The user can open a story, save it as a note, ask why it is shown and mark it not interesting. A server automation template can pull each morning's news ahead of time. The news itself comes from the link-card sidecar (`capture/link-cards`).

## Requirements

### Requirement: Discover opens from the sidebar at /discover

The desktop layout of the app SHALL serve the page at the workbench path `/discover`, with the title "Discover", and the sidebar SHALL hold a "Discover" button that opens it and is shown as active while that path is open.

#### Scenario: the sidebar button

- **WHEN** the user presses "Discover" in the sidebar
- **THEN** the workbench opens `/discover` and the button is shown as active

### Requirement: The feed starts from three topics until the user saves a selection

Until a selection is saved, the picked topics SHALL be "Technology", "Artificial intelligence" and "Science". A saved selection SHALL be used as it is, even when it is empty. The selection SHALL be kept in the browser under the local storage key `notesgraph:discover:topics`.

#### Scenario: a first visit

- **WHEN** Discover opens in a browser with no saved selection and the server has none
- **THEN** the picker shows Technology, Artificial intelligence and Science

### Requirement: A change of topics is saved after 700 ms, in the browser and on the server

A change in the topic picker SHALL take effect 700 ms after the last change: the selection is saved in the browser and sent with `PUT /api/notes/discover/topics` as `{topics}`. A topic list SHALL be trimmed, without blanks, and hold each topic once whatever its case, the first spelling kept.

#### Scenario: a selection with a repeat

- **WHEN** the selection `Rust`, `RUST`, `Chess` is saved to the server
- **THEN** the request is a `PUT` with the body `{topics: ["Rust", "Chess"]}`

#### Scenario: blanks and case

- **WHEN** the topics are " Science ", "", "science" and "Robotics"
- **THEN** the list is Science, Robotics

### Requirement: The server's selection wins when Discover opens

On opening, Discover SHALL read `GET /api/notes/discover/topics`. A list in `topics` SHALL replace the selection shown and the one saved in the browser, unless the user already changed the picker in this visit. When `topics` is null and the browser has a saved selection, that selection SHALL be sent to the server. A failed read SHALL leave the browser's selection in use.

#### Scenario: a saved selection with bad entries

- **WHEN** the server answers `{topics: ["Rust", " rust ", "Chess", 3]}`
- **THEN** the selection is Rust, Chess

#### Scenario: nothing saved on the server

- **WHEN** the server answers `{topics: null}`
- **THEN** it is read as no selection, where `{topics: []}` is read as an empty one

### Requirement: The picker offers the selection, the user's own topics and suggestions

The picker SHALL list the selected topics, then topics the user made, then suggestions (the three starting topics, the interests read from the notes and the built-in areas) other than those the user deleted. Making a topic SHALL keep it with its colour; deleting one SHALL remove it from the selection and hide it as a suggestion. These SHALL be kept under the local storage key `notesgraph:discover:topic-prefs` (`known`, `hidden`, `colors`).

#### Scenario: the order of options

- **WHEN** "Robotics" is selected, the user's own topics are "Sailing" and "robotics", and the suggestions are "Science" and "Sailing"
- **THEN** the options are Robotics, Sailing, Science

#### Scenario: a deleted suggestion

- **WHEN** the user deleted "science" and the suggestions are "Science" and "Music"
- **THEN** the only option is Music

### Requirement: A topic can be renamed and recoloured in the picker

Renaming a topic in the picker SHALL keep the new name as one of the user's own topics with the colour kept for the old one, hide the old name as a suggestion, and put the new name in the old one's place in the selection. A blank name, or one that differs only in case, SHALL change nothing. Changing a topic's colour SHALL be kept under `colors` by the topic's lower-case name. A topic with no kept colour SHALL get one of the tag colours, always the same for the same name.

#### Scenario: a selected topic is renamed

- **WHEN** "Science" is selected and the user renames it "Physics"
- **THEN** the selection holds "Physics" in its place, "Physics" is one of the user's own topics and "science" is hidden as a suggestion

### Requirement: News for a topic comes from the sidecar, with Google News as the fallback

For each topic Discover SHALL ask the link-card sidecar `GET /clip/news-feed?topic=<topic>` and use the items that have a string `title` and `link`, taking the link's host (without `www.`) as the source when none is given. When that request fails, is not OK or is not JSON, it SHALL read the Google News RSS search for the topic (US English) through `/clip/fetch` and drop a trailing " - <source>" from each headline. A topic that fails both ways SHALL be left out without failing the others.

#### Scenario: items from the sidecar

- **WHEN** the sidecar answers for "Tech" with the item "Chips" at `https://www.example.com/a` with an empty source, an item with no link and an item whose title is a number
- **THEN** one story is kept: "Chips", source `example.com`, topic "Tech", with its image

### Requirement: The news of all topics is merged, newest first, at most 80 stories

The stories of all topics SHALL be merged into one list with one story per headline (compared without case and with spaces collapsed, the first one kept), sorted newest first, and cut to 80 stories. The feed's topics SHALL be the picked topics followed by the interest topics.

#### Scenario: the same headline under two topics

- **WHEN** two topics each return a story with the same headline
- **THEN** the feed has it once, under the topic that came first

### Requirement: A pulled feed is reused until the next day

Discover SHALL keep the pulled news for a set of topics in the app's global cache under `discover:feed:v1:<the topics asked for, joined by "|">` with the time it was pulled, and show it at once on the next visit. It SHALL pull again when there is none, when it is older than 24 hours, or when it was pulled on an earlier calendar day. While a kept feed is shown, the pull SHALL run without the loading text.

#### Scenario: evening to morning

- **WHEN** a feed was pulled at 22:00 and Discover opens at 07:00 the next day
- **THEN** the feed is stale and is pulled again; a feed pulled an hour ago on the same day is not

### Requirement: Interests are read from note titles and tags

Discover SHALL read interests from the notes that are not in the trash: each tag of a note counts 2, each word and each pair of neighbouring words of its title counts 1, doubled for a note edited in the last 30 days. Title words shorter than 2 characters, with a digit, or on the built-in list of common words SHALL be skipped. A tag needs one note; a title term needs two. At most 12 interests SHALL be kept, heaviest first, a tag as written and a title term in title case.

#### Scenario: a tag and a phrase

- **WHEN** the notes are "reComputer CAN bus setup" (tag `teleop`), "CAN bus termination notes" and "Weekend trip"
- **THEN** the interests hold "teleop" and "Can Bus", and neither "Can" nor "Trip"

#### Scenario: recent notes weigh more

- **WHEN** a note tagged `gardening` was edited 200 days ago and one tagged `pottery` yesterday
- **THEN** "pottery" is the first interest

#### Scenario: dates and "Untitled"

- **WHEN** the notes are titled "2026-10-17", "2026-10-18", "Untitled" and "Untitled"
- **THEN** there are no interests

### Requirement: A phrase replaces the words inside it

A single title word that is not a tag SHALL be dropped when a phrase that contains it weighs at least 60% of the word's weight. An interest SHALL be skipped when it overlaps one already picked (a word of a picked phrase, or a phrase holding a picked word).

#### Scenario: "Can" and "Can Bus"

- **WHEN** "can bus" appears in two titles and "can" in the same two
- **THEN** "Can Bus" is an interest and "Can" is not

### Requirement: Interests map to broad areas and to areas next to them

Each interest SHALL be matched by keyword to the built-in areas; the at most 5 heaviest areas are the broad areas, each remembering the interests it came from. Up to 3 areas related to those and not already covered SHALL be offered as "Something new", each remembering the broad area it sits next to.

#### Scenario: robotics and jetson

- **WHEN** the tags are `robotics` on one note and `jetson` on two
- **THEN** the first broad area is "Robotics", and "Something new" holds "Embedded systems" and not "Robotics"

### Requirement: Interest topics are searched after the picked topics

With "Include interests from my notes" on, the feed SHALL also search, in this order: interests the user added, the first 6 interests from the notes, the first 3 broad areas, and the "Something new" areas. Interests the user removed SHALL be dropped before the cut, so the next one takes the place. A topic already picked, whatever its case, SHALL NOT be searched twice.

#### Scenario: a picked topic among the interests

- **WHEN** the interests are "teleop" and "Robotics", the broad area "Robotics", the new area "Embedded systems", and the user picked "TELEOP"
- **THEN** the interest topics are Robotics, Embedded systems

#### Scenario: an added and a removed interest

- **WHEN** the interests are A to G, the new area is "Music", the user added "Sailing" and removed "b" and "Music"
- **THEN** the interest topics are Sailing, A, C, D, E, F, G

#### Scenario: nothing read from the notes yet

- **WHEN** no interests have been read and the user added "Sailing"
- **THEN** the interest topic is Sailing

### Requirement: The interests row groups the topics by where they came from

While "Include interests from my notes" is on, the page SHALL list the interest topics in the groups "Added by you", "From your notes", "Broader areas" and "Something new", leaving out a group with no topic, each topic with a × button labelled "Remove <topic>", followed by the field "Add an interest", which adds what was typed on Enter. While the switch is off, only the switch SHALL be shown.

#### Scenario: an added interest and a broad area

- **WHEN** the interest topics are "Sailing", which the user added, and the broad area "Robotics"
- **THEN** "Sailing" is listed under "Added by you" and "Robotics" under "Broader areas", and no other group is shown

### Requirement: The user can add and remove interests

"Add an interest" SHALL add the text with spaces collapsed; a blank or an interest already added SHALL change nothing; adding one that was removed SHALL only bring it back. The × on an interest SHALL forget one the user added and hide any other. "Undo my changes", shown while either list holds something, SHALL clear both lists. The lists SHALL be kept in the global cache under `discover:interest-edits:v1:<workspaceId>`.

#### Scenario: adding, then removing

- **WHEN** the user adds "  sailing   boats " and then removes "Sailing Boats"
- **THEN** the added list held "sailing boats" and is empty again, with nothing hidden

#### Scenario: removing, then adding

- **WHEN** the user removes "Robotics" and then adds "robotics"
- **THEN** nothing is hidden and nothing is added

### Requirement: Interests are read again after 24 hours or on request

The interests SHALL be kept in the global cache under `discover:interests:v1:<workspaceId>` and read from the notes again when there are none or they are older than 24 hours, and when the user presses "Re-read my notes". The switch "Include interests from my notes" SHALL be on by default and kept under the local storage key `notesgraph:discover:use-interests`; when it is off, no interest topic is searched.

#### Scenario: the switch is off

- **WHEN** the user turns "Include interests from my notes" off
- **THEN** the feed searches the picked topics only, and the choice holds on the next visit

### Requirement: New items from virtual views are cards in the feed

Items of the user's virtual views SHALL be cards with the view's name as source and a chip "Email" (types `gmail`, `imap`), "Slack", "YouTube", "RSS", "Drive" (`gdrive`) or the view's type. Items of a `tracker` view, of a web search view, of a view that is gone, and items with no title SHALL be left out. The 30 newest SHALL be kept, newest first.

#### Scenario: email and Slack views

- **WHEN** an email view and a Slack view each hold an item
- **THEN** both are cards, newest first, with the chips Email and Slack and the views' names as sources

#### Scenario: a tracker and a removed view

- **WHEN** an item belongs to a tracker, or to a view that no longer exists
- **THEN** it is not a card

### Requirement: One view card follows every two news cards

The feed SHALL place one view card after every two news cards. When the news runs out, the remaining view cards SHALL follow; with no news, the view cards SHALL be shown alone.

#### Scenario: five news and two records

- **WHEN** the news is n1 to n5 and the view cards are r1 and r2
- **THEN** the order is n1, n2, r1, n3, n4, r2, n5

### Requirement: A saved web search gives the news for its topic

While the flag `enable_web_search_view` is on, items of a web search view SHALL be news cards under the view's query as topic, with the publisher's host (without `www.`) as source; where other news has the same headline, the web search's story SHALL be kept. While such a view has items and was last run less than 3 days ago, its topic, whatever its case, SHALL NOT be asked from the sidecar. With the flag off, a web search view's items SHALL NOT be shown on Discover.

#### Scenario: a working web search

- **WHEN** the web search view for "Rust" holds the item "title a" at `https://www.example.com/a` and ran today
- **THEN** the story is news on "Rust" with the source `example.com`, it is not a view card, and "rust" is not pulled from the sidecar

#### Scenario: a web search that stopped or found nothing

- **WHEN** a web search view last ran 3 days ago or more, or has no items
- **THEN** its topic is pulled from the sidecar again

### Requirement: A topic is switched to a web search from the page

While the flag `enable_web_search_view` is on, the page SHALL show "Web search: N of M topics" over the feed's topics and the topics of the web search views. Opened, it SHALL list each topic as a switch: turning one on adds a web search view for that topic, and turning it off deletes that view. The row SHALL show "Searching…" while one of the views is running, "Web search didn't work: <error>" when a view's last run failed, and a toast "Web search didn't work" when the view cannot be added.

#### Scenario: one of three topics is on a web search

- **WHEN** the feed's topics are "Rust", "Chess" and "Science" and a web search view exists for "rust"
- **THEN** the row reads "Web search: 1 of 3 topics" and the switch of "Rust" is on

#### Scenario: the flag is off

- **WHEN** `enable_web_search_view` is off
- **THEN** the row is not shown

### Requirement: Cards on screen keep their place

When new stories or view items arrive for the same selection, Discover SHALL add them after the cards already shown, and keep shown cards that the update no longer holds. When the picked topics, the interests switch, the interest edits or the covered topics change, or the notes are re-read, the feed SHALL start over. "Load more", shown while the feed holds news, SHALL pull the news again and add the stories not yet shown at the end.

#### Scenario: an update with new stories and a new view card

- **WHEN** the feed shows n1, n2 and the view card r1, and an update holds n3, n1, the view card r2 and n4
- **THEN** the feed shows n1, n2, r1, n3, n4, r2

#### Scenario: an update without a shown story

- **WHEN** the feed shows n1 and n2 and an update holds only n3
- **THEN** the feed shows n1, n2, n3

#### Scenario: a new selection

- **WHEN** the feed shows n1 for selection a and n2 arrives for selection b
- **THEN** the feed shows n2 only

### Requirement: A card opens the story and shows its picture

A card SHALL show the source, how long ago it was published ("just now", "5m ago", "3h ago", "2d ago"), the topic chip, the title, a snippet when there is one, and a picture. Clicking it SHALL open the link in a new tab. A view card SHALL use only its own thumbnail. A news card without a picture SHALL ask `/clip/news-image?title=&source=&url=` when it comes within 800 px of the screen, and keep a found picture in the global cache under `discover:image:v3:<story id>`; a miss SHALL NOT be kept.

#### Scenario: a story far down the page

- **WHEN** a news card is more than 800 px below the screen
- **THEN** no picture is asked for it until the user scrolls near it

### Requirement: "Not interesting" hides a story and stories like it

With the flag `enable_discover_relevance` on, each card SHALL have "Not interesting". The marked story SHALL leave the feed, as SHALL any story whose title shares at least half its words with a marked one (shared words over all words of both). A story that shares at least a quarter SHALL move to the end. A toast "Marked not interesting" SHALL offer "Undo", which takes the mark back.

#### Scenario: the same match told twice

- **WHEN** "Rams beat Packers in overtime thriller" is marked, and the feed also holds "Packers lose to Rams in overtime thriller", "Packers coach on the overtime loss" and "New humanoid robot walks across the lab"
- **THEN** the feed shows the robot story and then the coach story, and two stories are hidden

### Requirement: A topic marked three times sinks and is offered for removal

A topic with at least 3 stories marked not interesting in the last 30 days SHALL have its news moved to the end of the feed; view cards are not moved. When that topic is an interest topic, Discover SHALL show "You marked N stories on “<topic>” not interesting lately." with the button "Stop following “<topic>”", which removes the interest.

#### Scenario: three recent marks

- **WHEN** three stories on "Journal" were marked a minute ago and the feed holds a "Journal" story before a "Robotics" one
- **THEN** the Robotics story comes first; with the same marks made 40 days ago the order is unchanged

#### Scenario: an interest with four marks

- **WHEN** four "Journal" stories were marked and the interest topics are Journal and Robotics
- **THEN** "Journal" is offered for removal with the count 4

### Requirement: Marks are shared between devices

Marks SHALL be kept under the local storage key `notesgraph:discover:dismissed` and at `/api/notes/discover/dismissed` as `{dismissed}`, each with `id`, `title`, `topic`, `source` and `at`. On opening, the server's and the browser's lists SHALL be merged: one mark per story, the latest kept, oldest first, at most the 500 newest. The merged list SHALL be sent back with `PUT` when its length differs from the server's, and after every mark or undo. A failed read SHALL leave the browser's list.

#### Scenario: two devices

- **WHEN** one list holds story x at time 1 and story y at time 5, and the other holds x at time 9
- **THEN** the merged list is y at 5, then x at 9

### Requirement: "Why this?" says where a story came from

With the flag `enable_discover_relevance` on, "Why this?" on a card SHALL list reasons and turn into "Hide why". The first names the origin: a picked topic, an added interest, a tag or title words with the number of notes, a broad area with up to 3 interests it came from, an area next to one the notes cover, or, for a view card, "It's new in your <chip> folder." A news card SHALL add who published it, when, and "via Google News" or "via your saved web search". A lowered card SHALL say why.

#### Scenario: where the topic came from

- **WHEN** stories are on a picked topic, a tag on 42 notes, words in 3 note titles, a broad area and a new area
- **THEN** the reasons read `It's news on "Technology", a topic you picked.`, `It's news on "Journal": 42 notes of yours have that tag.`, `It's news on "Can Bus": the words come up in 3 note titles of yours.`, `It's news on Robotics, a broad area your interests "Can Bus", "Lidar" belong to.` and `Something new: Space sits next to Robotics, which your notes cover.`

#### Scenario: a lowered story

- **WHEN** a story from The Verge is on "Journal", where 4 stories were marked
- **THEN** the reasons include "The Verge published it, via Google News." and `It's lower in the list: you marked 4 stories on "Journal" not interesting lately.`

#### Scenario: a view card and an added interest

- **WHEN** a view card has the chip "Email", and a story is on "Lidar", an interest the user added
- **THEN** the first reasons read "It's new in your Email folder." and `It's news on "Lidar", an interest you added.`

### Requirement: "Save as note" makes a note from the story

"Save as note" SHALL create a note from the story's link and title, add it to today's journal, open it and show "Saved to a new note"; on failure it SHALL show "Could not save the note". With the flag `enable_discover_save_article` on, for a card that is not a view card it SHALL first ask the sidecar `POST /clip/read` with `{urls: [<link>], maxCharacters: 100000}`, waiting at most 15 seconds, and append the markdown to the note only when the first result has `isArticle` and `markdown`.

#### Scenario: an article

- **WHEN** the sidecar answers with a result that is an article and has markdown
- **THEN** that markdown is added to the new note

#### Scenario: not an article, or the sidecar fails

- **WHEN** the result is not an article, the answer is not OK, or the request fails
- **THEN** the note is still made, with the link and title only

### Requirement: The page says why the feed is empty

With no card to show, Discover SHALL show "Add some topics above to build your feed" when there are no picked topics and no interest topics; else "Couldn't load the feed — check your connection or try different topics" when the last pull failed or returned nothing and no pull is showing its loading text; and "Loading your feed…" otherwise.

#### Scenario: no topics

- **WHEN** the user removes every topic and turns interests off
- **THEN** the page shows "Add some topics above to build your feed"

### Requirement: A template preseeds the feed every morning

The server SHALL offer the automation template `preseed-discover` ("Preseed the Discover feed every morning") with the trigger cron `0 5 * * *` in `America/Los_Angeles` and a limit of 20 minutes. For each topic its code SHALL call `/clip/news-feed?refresh=1&topic=<topic>`, then `/clip/news-image` for those of the 30 newest stories with no picture, 2 at a time, and return a `summary` "N of M topics preseeded, K pictures ready". It SHALL fail with "no topic could be pulled" when every topic fails.

#### Scenario: three topics

- **WHEN** it runs over three topics: "Technology" with "Chips" (no picture, one is found) and "Phones" (has a picture), "Artificial intelligence" with "Models" (no picture found) and "Science" with no story
- **THEN** each topic's feed is pulled with `refresh=1`, a picture is asked for "Chips" and "Models" only, and the summary is "3 of 3 topics preseeded, 2 pictures ready"

#### Scenario: one topic fails

- **WHEN** the feed of one of three topics fails
- **THEN** the others go on and the summary starts "2 of 3 topics preseeded"

#### Scenario: forty stories

- **WHEN** a topic has 40 stories without pictures
- **THEN** pictures are asked for the 30 newest only

### Requirement: The preseed takes its topics from Discover and from a note

The template SHALL use the `topics` of `GET /api/notes/discover/topics` (the three starting topics when it is not a list), plus the lines of a note titled "Discover topics": list markers and checkboxes are stripped, heading lines are skipped, and a line is taken when it has at most 60 characters and does not end in ".", "!" or "?". Each topic SHALL be used once, whatever its case. Topics in that answer's `webTopics`, whatever their case, SHALL be left out.

#### Scenario: a note with a heading, a sentence and three list lines

- **WHEN** nothing is saved and the note holds "# Topics", "These are the things the feed should follow.", "- Climbing", "* [ ] Rust" and "1. technology"
- **THEN** the topics are Technology, Artificial intelligence, Science, Climbing, Rust

#### Scenario: a topic covered by a web search

- **WHEN** the topics include "Rust" and `webTopics` is `["rust", "Something else"]`
- **THEN** no request is made for Rust

#### Scenario: an empty saved selection

- **WHEN** the saved selection is `[]` and the note lists topics
- **THEN** only the note's topics are pulled
