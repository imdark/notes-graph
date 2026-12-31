# journal Specification

## Purpose
The daily page. A journal is a note marked with a date. This spec covers how the app finds, makes and adopts the page of a day, the sections and task lists a new day starts with, the link a captured note leaves in today's Inbox, the "Scheduled" list above the page, the journal's header and side panel, and the weather band with its what-to-wear advice. Which tasks a project's Task List holds is in `notes/projects-and-boards`; what is scheduled on a day is in `notes/task-lines`; the journal pages agents make on the server are in `mcp/mcp-write`.

## Requirements

### Requirement: A journal is a note whose journal property holds a date

A note SHALL be a journal when its `journal` property holds a date written `YYYY-MM-DD` (four digits, two, two). A value of any other shape MUST be treated as no journal date. Removing the journal mark SHALL set the property to an empty string, which leaves the note an ordinary page.

#### Scenario: a value that is not a date

- **WHEN** a note's `journal` property holds text that is not `YYYY-MM-DD`
- **THEN** the note is not listed as a journal and has no journal date

#### Scenario: the mark is removed

- **WHEN** the journal mark of a note is removed
- **THEN** its `journal` property is an empty string and the note is no longer a journal

### Requirement: The journal property row marks and dates a note

The Journal property row of a note SHALL be a checkbox. Ticking it SHALL mark the note with the row's date, which is today until another is chosen; unticking it SHALL remove the mark. While ticked the row SHALL show the date, and picking another date in its date picker SHALL set the `journal` property to that date. A read-only row MUST change nothing.

#### Scenario: a page is turned into a journal

- **WHEN** a person makes a new page, adds the Journal property and ticks it
- **THEN** the page shows the journal header with its week picker and a journal title for today's date

### Requirement: A journal is named by its date

Wherever the app shows a note's name (lists, the sidebar, links to the note, the window title), a journal SHALL be named by its journal date, written for the reader's language, in place of the note's own title. A link that carries its own alias SHALL keep the alias.

#### Scenario: a journal in a list

- **WHEN** a note titled `2026-11-17` is the journal of 17 November 2026 and is shown in a list
- **THEN** its name is that date written out for the reader's language, not `2026-11-17`

### Requirement: The journals route opens the day's journal or offers to make it

The route `/journals` SHALL stand for the day in its `date` query parameter, or today without one. When that day has a journal it SHALL open the first one in place of the route (replacing the history entry), also when the journal shows up after the first render. When the day has none it SHALL show the date, the text "No Journal" and a "Create Daily Journal" button, and MUST NOT make a note until the button is pressed.

#### Scenario: the day has a journal

- **WHEN** `/journals` is opened for a day whose journal has the id `today`
- **THEN** the note `today` is opened and no placeholder is shown

#### Scenario: the day has no journal

- **WHEN** `/journals` is opened for a day with no journal
- **THEN** nothing is opened and the placeholder is shown

#### Scenario: the journal shows up after the first render

- **WHEN** the day looks empty at first and its journal `today` appears a moment later, as after a reload
- **THEN** the note `today` is opened

#### Scenario: the route has moved on

- **WHEN** the day has a journal but the view is no longer on `/journals`
- **THEN** nothing is opened

### Requirement: A day gets one journal, made with the date as its title

Asking for the journal of a day SHALL return the first note already marked with that date. Only when there is none SHALL a note be made: titled with the date as `YYYY-MM-DD`, its `journal` property set to that date, and its created time set to the journal's day (at the current time of day). The "Create Daily Journal" button, the journal header's Today button, a date picked in quick search or in the `@` menu, and the desktop tray's "Open Journal" item SHALL all get the journal this way.

#### Scenario: the first journal of a fresh workspace

- **WHEN** a person opens Journal from the sidebar of a fresh workspace and presses "Create Daily Journal"
- **THEN** today's journal note is made and opened, with the week picker in its header and the journal title

#### Scenario: the day already has a journal

- **WHEN** a captured note is to be linked from today's journal and today already has the journal `today`
- **THEN** no note is made and `today` is used

### Requirement: A page already titled with the day becomes its journal

When a day has no journal but a note that is not in the trash, and is not a journal, is titled exactly with the day's `YYYY-MM-DD`, asking for the day's journal SHALL mark that note with the date and return it, and MUST NOT make a second note. When new days get project sections, the adopted note SHALL be given them too, merged with what it already holds.

#### Scenario: an agent filed a task before the app had the day's journal

- **WHEN** a note titled `2026-11-17` holds the flat headings `Work`, `notes graph` and `Inbox`, with the to-do `PERSONAL-296 Cache the build` after `notes graph`, and the day's journal is asked for
- **THEN** that note is the journal, and `PERSONAL-296 Cache the build` is nested under `notes graph` with the project's Task List after it

### Requirement: What a new day starts with follows the template settings

A new journal SHALL be filled, in this order of precedence: with a copy of the journal template when the workspace setting `journalTemplateId` names one; else with a copy of the page template when `enablePageTemplate` is on and `pageTemplateId` names one; else with project sections when `journalProjectSections` is on. `journalProjectSections` SHALL count as on when unset, and its switch ("Project sections in journal") SHALL be offered only while no journal template is set.

#### Scenario: no template is set

- **WHEN** a journal is made in a workspace with no journal template, no page template and `journalProjectSections` unset
- **THEN** the day is given a section per project and an Inbox

#### Scenario: a journal template is set

- **WHEN** a journal is made in a workspace whose `journalTemplateId` names a note
- **THEN** the day is filled from that note and no project sections are added

#### Scenario: the journal template is in the trash

- **WHEN** a journal is made in a workspace whose `journalTemplateId` names a note that is in the trash
- **THEN** nothing is copied and no project sections are added, so the day starts empty

### Requirement: A day gets a section per project, then Inbox

Project sections SHALL be, for each project in the project list's order and then for `Inbox`: a level-2 heading with the project's name, an empty to-do nested under it, and after the heading a Task List titled `todos:`. A project's Task List SHALL be scoped to that project; Inbox's SHALL be scoped to tasks of no project. The Inbox section MUST be added even when there are no projects.

#### Scenario: a new day with two projects

- **WHEN** an empty day is given sections for the projects `Work` (id `p-work`) and `notes graph` (id `p-ng`)
- **THEN** the page reads: `Work` with an empty to-do, the list for `p-work`, `notes graph` with an empty to-do, the list for `p-ng`, `Inbox` with an empty to-do, the no-project list

### Requirement: Sections are merged into a page that already has some

When the page already has a heading for a section, matched without regard to case, spaces, `_` or `-`, that section SHALL be completed in place: the list lines that directly follow the heading are nested under it, and its Task List is added only when the page has none for that scope. Missing sections SHALL be inserted in project order around the ones present. Applying the sections a second time MUST change nothing.

#### Scenario: an old page with one section

- **WHEN** a page holds the heading `notes-graph` followed by the to-do `PERSONAL-1 A task`, and sections for `Work` and `notes graph` are applied
- **THEN** the page reads: `Work`, its list, `notes-graph` with `PERSONAL-1 A task` nested under it, the list for `p-ng`, `Inbox`, the no-project list

#### Scenario: applied twice

- **WHEN** sections are applied to a new day and then applied again
- **THEN** the page is the same as after the first time

### Requirement: Sections wait for the project list

Before adding project sections the app SHALL ask for the project list again and wait up to 5 seconds for it to load. When it has not loaded by then, the sections SHALL be added from whatever list is known, which may be none, so the day gets at least its Inbox.

#### Scenario: the project list never loads

- **WHEN** a journal is made and the project list is still not loaded after 5 seconds
- **THEN** the day gets an `Inbox` section with the no-project Task List and no project sections

### Requirement: A journal Task List shows open tasks in a list view

Each Task List the journal adds SHALL be a query database with one view named `Tasks` in list mode, with a `Status` select column holding the task statuses and `Deadline` and `Scheduled` date columns. The view SHALL carry a filter that hides tasks whose status is Done; the filter MUST be on the view, not on the database, so another view added to the same database still shows done tasks.

#### Scenario: a new day's list

- **WHEN** a new day is given the section for project `p-work`
- **THEN** the block after the `Work` heading is a database titled `todos:` scoped to `p-work`, with one list view filtered to statuses other than Done

### Requirement: A captured note is linked under today's Inbox

Linking a note from today's journal SHALL get today's journal (making or adopting it), wait for sections still being added to it, and then add a line that links to the note: nested under the level-2 heading `Inbox` after the lines already there, or at the end of the page when the day has no Inbox. A journal MUST NOT be linked to itself. Notes made by quick capture, saved from the Discover feed, or made from text, images or a WhatsApp export shared into the Android app SHALL be linked this way.

#### Scenario: the capture is what makes the day

- **WHEN** a note `captured` is linked on a day with no journal
- **THEN** the journal is made, its sections are added, and only then is the link to `captured` added under Inbox

#### Scenario: the day has its journal

- **WHEN** a note `captured` is linked on a day whose journal is `today`
- **THEN** the link is added under the Inbox of `today` at once

#### Scenario: the day has no Inbox

- **WHEN** a line is filed into a page whose only heading is `Work`
- **THEN** the line is added at the end of the page

### Requirement: A journal page lists what is scheduled on its day

Above the body of a journal, and on the "No Journal" placeholder, the app SHALL show a "Scheduled" list with a count for the page's date: the day's occurrences that repeat or that belong to a scheduled block. The list MUST be absent when there are none. A row SHALL show the title, the repeat label when there is one, and for a block a time chip (the time range, or "Time"). Clicking a row SHALL open the note, at the block when there is one; clicking the chip SHALL open the block's schedule editor.

#### Scenario: nothing is scheduled

- **WHEN** a journal's date has no repeating occurrence and no scheduled block
- **THEN** no "Scheduled" list is shown

#### Scenario: a scheduled block

- **WHEN** a block of another note is scheduled on the journal's date
- **THEN** the list shows its text with a time chip, and clicking the row opens that note at the block

### Requirement: The journal header moves between days

A journal that is not in the trash SHALL show a header with a week date picker in place of the normal page header. Picking a date there, or in the calendar of the journal side panel, SHALL open that day's first journal, or the route `/journals?date=<date>` when the day has none. The journal's title SHALL be its date, with a "Today" tag for today and the weekday's name otherwise. The sidebar's Journal entry SHALL lead to `/journals` and be shown active on that route and on any journal.

#### Scenario: a day without a journal is picked

- **WHEN** a person picks a date with no journal in the week picker
- **THEN** the view goes to `/journals?date=<that date>` and shows the placeholder

### Requirement: The placeholder page moves between days without making notes

On `/journals` the header SHALL hold a week date picker set to the route's day and, when that day is not today, a "Today" button. Picking a date or pressing "Today" SHALL go to `/journals?date=<date>` and MUST NOT make a note; the route then opens that day's journal when there is one. On the mobile app the header SHALL instead hold a date picker in which days that have a journal carry a dot.

#### Scenario: Today is pressed on another day's placeholder

- **WHEN** `/journals?date=2026-11-17` shows the placeholder on a later day and "Today" is pressed
- **THEN** the view goes to `/journals?date=<today>` and no note is made

### Requirement: The journal side panel shows the month and the day's activity

The journal side panel SHALL show a month calendar in which a day that is not the selected one carries a dot for each of: a journal exists, a calendar event, a note created or updated that day (notes in the trash left out), and a repeating or block-scheduled occurrence. Under it, it SHALL list the notes created and the notes updated on the selected day, oldest first, at most 99 of each, followed by "Showing the first 99 of <n>." when there are more. A count over 99 SHALL read "99+".

#### Scenario: a very active day

- **WHEN** 150 notes were created on the selected day
- **THEN** the Created list shows the 99 created first, its count reads "99+", and the line "Showing the first 99 of 150." follows

### Requirement: The side panel sets the journal template

The journal side panel SHALL show a card "Set a Template for the Journal" with a "Select" menu of templates until the card is closed; closing it SHALL be remembered on the device under `journal-template-onboarding-dismissed`. Below the lists, a template menu SHALL show the current journal template and let a person choose another or remove it. Both SHALL write the workspace setting `journalTemplateId`. A journal template that is in the trash SHALL be shown struck through with a "Deleted" tag.

#### Scenario: a template is chosen from the card

- **WHEN** a person picks a template in the card's "Select" menu
- **THEN** `journalTemplateId` names that template and the next new journal is filled from it

### Requirement: Two journals on one day are shown as duplicates

When more than one note is marked with the same date, the journal property row SHALL show a "Duplicated" tag, and the side panel SHALL list those notes for the selected day: the first 5, with the rest behind a "<n> more articles" menu. Each listed note SHALL offer "Remove journal mark", enabled only for someone who may update that note, and a move-to-trash action, enabled only for someone who may trash it.

#### Scenario: the duplicate is resolved

- **WHEN** two pages are marked as today's journal and a person removes the journal mark of one from the conflict list
- **THEN** the "Duplicated" tag and the conflict list are gone

### Requirement: A typed query suggests a journal date

Quick search and the `@` menu SHALL offer a journal date for a query, read without spaces or case, first match winning: empty or an abbreviation of "today"; of "tomorrow"; of "yesterday"; of "Next <weekday>" or "Last <weekday>", a day of next or last week; or of an English month name with an optional day number, that day of this year. A missing day number, or one outside 1 to 31, SHALL mean today's day of the month. Any other query SHALL give no date.

#### Scenario: short forms

- **WHEN** the query is `t`, `tm`, `y` or `lm`
- **THEN** the suggestion is today, tomorrow, yesterday, or the Monday of last week with the label "Last Monday"

#### Scenario: a month and a day

- **WHEN** the query is `dec 10`
- **THEN** the suggestion is 10 December of this year

#### Scenario: a day that does not exist

- **WHEN** the query is `dec 33`
- **THEN** the suggestion is December of this year on today's day of the month

### Requirement: The weather band is opt-in

A journal page and the "No Journal" placeholder SHALL show a weather band (`journal-weather`) only when the feature flag `enable_journal_weather` is on and the editor setting `journalWeather` is on; `journalWeather` is off by default. Its switch, "Weather on the journal", SHALL be under Settings, Appearance, and shown only when the flag is on. With no place chosen the band SHALL say "Choose a place to see its weather here." and ask no forecast.

#### Scenario: a fresh workspace

- **WHEN** a journal is opened in a workspace that never turned the weather on
- **THEN** no weather band is shown and nothing is asked of the weather service

### Requirement: Only a rounded place is sent to Open-Meteo

The forecast SHALL be asked of `https://api.open-meteo.com/v1/forecast` by the browser itself, with the place's latitude and longitude rounded to 2 decimals, `timezone=auto`, `past_days=7`, `forecast_days=8`, the temperature unit, and wind in `mph` for Fahrenheit and `kmh` otherwise. The place's name MUST NOT be sent.

#### Scenario: a place and Fahrenheit

- **WHEN** the forecast is asked for a place named `Home` at 51.507351, -0.127758 in Fahrenheit
- **THEN** the request carries `latitude=51.51`, `longitude=-0.13`, `temperature_unit=fahrenheit`, `wind_speed_unit=mph`, `past_days=7` and `timezone=auto`, and nowhere the word `Home`

### Requirement: A forecast is asked at most once in 20 minutes and kept across reloads

For one place and unit the app SHALL ask for a forecast only when the one it holds is 20 minutes old or older, SHALL share one request between pages that ask at once, and SHALL look again every 20 minutes while a journal is open. The last forecast SHALL be kept in local storage under `notesgraph:journal-weather` and shown at once after a reload. When asking fails, a kept forecast SHALL stay on screen; with nothing kept the band SHALL say "The weather could not be loaded."

#### Scenario: the service is down and nothing is kept

- **WHEN** the forecast request fails and no forecast for the place is kept
- **THEN** the band shows "The weather could not be loaded."

### Requirement: A place is found by searching for a town

The band's settings SHALL search for a place once at least 2 characters are typed and typing has paused for 300 ms, asking `https://geocoding-api.open-meteo.com/v1/search` for at most 6 matches with the trimmed query and the first part of the browser's language. A match SHALL be named by its town, region and country with repeats dropped; a match without a name or coordinates is left out. No match SHALL show "No place by that name."; a failed search "The place search could not be reached."

#### Scenario: two towns of one name

- **WHEN** the search returns Springfield in Illinois, United States, and Singapore whose region and country are also Singapore
- **THEN** the choices are `Springfield, Illinois, United States` and `Singapore`

#### Scenario: the query carries only the words and the language

- **WHEN** `  San José ` is searched from a browser in `es-MX`
- **THEN** the request carries `name=San José` and `language=es`

### Requirement: The temperature unit follows the reader unless chosen

The setting `journalWeatherUnit` SHALL be `auto`, `celsius` or `fahrenheit`, `auto` by default. On `auto` the unit SHALL be Fahrenheit when the browser language's region is US, BS, BZ, KY, LR or PW, and Celsius otherwise, also when the language has no region.

#### Scenario: auto

- **WHEN** the unit is `auto` and the browser language is `en-US`, `en-GB`, `de` or unknown
- **THEN** the unit is Fahrenheit for `en-US` and Celsius for the others

#### Scenario: a chosen unit

- **WHEN** the unit is `celsius` and the browser language is `en-US`
- **THEN** the unit is Celsius

### Requirement: The band shows the page's own day

For the reader's today the band SHALL show the weather now (temperature, condition, high, low, feels-like, chance of rain) and the 6 hours after the hour in progress. For another day in the forecast it SHALL show that day's condition, high, low and chance of rain, and the hours 08, 11, 14, 17, 20 and 23, drawn in daylight. The reader's today MUST be read as the place's today whatever the date is there, other days keeping their distance from it. A day outside the forecast SHALL show no band.

#### Scenario: today at 14:15

- **WHEN** the place's time is 14:15 on 2026-12-11, 11.6° and raining, and the journal of 2026-12-11 is open
- **THEN** the band shows rain, 11.6° now, a high of 12.5° and a low of 6.4°, and the hours 15:00 to 20:00

#### Scenario: tomorrow

- **WHEN** the journal of 2026-12-12 is open on the same forecast
- **THEN** the band shows that day's snow with a high of 1.2° and the hours 08:00, 11:00, 14:00, 17:00, 20:00 and 23:00

#### Scenario: the place is a day ahead of the reader

- **WHEN** it is the evening of 2026-12-10 for the reader and already 2026-12-11 at the place
- **THEN** the journal of 2026-12-10 shows the place's weather now

#### Scenario: a journal from last month

- **WHEN** the journal of 2026-11-01 is open and the forecast covers 2026-12-10 to 2026-12-12
- **THEN** no band is shown

### Requirement: Weather codes and the sun decide the sky drawn

The band SHALL draw one of eight kinds from the forecast's WMO code: 0 and 1 clear, 2 partly cloudy, 3 cloudy, 45 and 48 fog, 65, 67, 81 and 82 heavy rain, other codes 51 to 82 rain, 71 to 77, 85 and 86 snow, 95 and above thunderstorm, and cloudy for a missing or any other code. Today's sky SHALL be dawn or dusk within 40 minutes of sunrise or sunset, day between them and night otherwise; with no sun times, day from 07:00 to 19:00. A clear or partly cloudy night SHALL show a moon.

#### Scenario: the phases of a winter day

- **WHEN** the sun rises at 07:56 and sets at 15:52, and the time is 03:00, 07:30, 08:20, 12:00, 15:30, 16:20 or 18:00
- **THEN** the phase is night, dawn, dawn, day, dusk, dusk, night

#### Scenario: codes

- **WHEN** the codes are 0, 2, 3, 45, 61, 65, 71 and 95
- **THEN** the kinds are clear, partly cloudy, cloudy, fog, rain, heavy rain, snow and thunderstorm

### Requirement: Tapping the weather opens the day hour by hour

Tapping the weather on the band (`journal-weather-open-day`) SHALL open a panel (`journal-weather-day`) listing every hour of the page's day with its condition, chance of rain and temperature. On today's page the hour in progress SHALL be labelled "Now", the list SHALL open scrolled to it, and the hours before it SHALL be marked as past. A day with no hourly data SHALL say "The forecast has no hours for this day."

#### Scenario: today at 10:00

- **WHEN** today's journal is open at 10:00 and the weather is tapped
- **THEN** the panel opens and its 10:00 row reads "Now"

### Requirement: Today's and later pages say what to wear

For a day that is not past, the band SHALL show a what-to-wear row (`journal-weather-wear`) picked from the feels-like temperature of the coldest hour out (the air temperature where feels-like is missing): below 0 °C heavy coat, below 5 winter coat, below 10 coat, below 15 light jacket, below 20 long sleeves, below 25 T-shirt, otherwise shorts and T-shirt. Fahrenheit readings SHALL be converted to Celsius first.

#### Scenario: the band edges

- **WHEN** every hour out feels like -0.1, 0, 5, 10, 15, 20 or 25 °C
- **THEN** the garment is heavy coat, winter coat, coat, light jacket, long sleeves, T-shirt, or shorts and T-shirt

#### Scenario: Fahrenheit

- **WHEN** every hour out feels like 31, 32, 41, 50, 59, 68 or 77 °F
- **THEN** the garment is heavy coat, winter coat, coat, light jacket, long sleeves, T-shirt, or shorts and T-shirt

#### Scenario: feels-like is colder than the air

- **WHEN** the air is 12 °C and feels like 8 °C
- **THEN** the advice is a coat, not a light jacket

#### Scenario: a past day

- **WHEN** the journal of a day before the place's today is open
- **THEN** no what-to-wear row is shown

### Requirement: The advice counts the hours someone is out

The hours dressed for SHALL be 07:00 to 21:00 of the page's day, both ends counted. On today's page only the hour in progress and later hours SHALL count, and after 21:00 the hours left of the day SHALL count instead. Another day MUST NOT be dressed for by its night. A day with no such hour SHALL have no advice.

#### Scenario: a cold night on another day

- **WHEN** a day feels like -5 °C before 07:00 and after 21:00 and 12 °C between
- **THEN** the advice is a light jacket, counted from 07:00 to 21:00

#### Scenario: today at 2 PM after a cold morning

- **WHEN** it is 14:00, the hours before felt like 2 °C and the rest of the day feels like 12 °C
- **THEN** the advice is a light jacket, counted from 14:00 to 21:00

#### Scenario: after 9 PM

- **WHEN** it is 22:00 and the hours left feel like 3 °C
- **THEN** the advice is a winter coat, counted from 22:00 to 23:00

### Requirement: The advice adds layers and what to take

The advice SHALL name a second, lighter garment when the warmest hour out feels at least 8 °C warmer than the coldest and falls in another band. It SHALL add: hat and gloves with a heavy coat; an umbrella when any hour out has a 50% or higher chance of rain; a wind layer when wind reaches 30 km/h and the garment is long sleeves, T-shirt or shorts; sunglasses and sunscreen when UV reaches 6 in an hour the sun is up. Each addition SHALL be said once.

#### Scenario: a swing of 10 °C

- **WHEN** the day feels like 6 °C except 16 °C at 14:00
- **THEN** the advice is a coat with long sleeves as the lighter garment, read "Layers: coat, long sleeves by 2 PM"

#### Scenario: just under the swing

- **WHEN** the day feels like 6 °C except 13.9 °C at 14:00
- **THEN** the advice is a coat alone

#### Scenario: rain at exactly 50%

- **WHEN** the chance of rain is 50% at 15:00 and 16:00 and 49% otherwise
- **THEN** an umbrella is added once

#### Scenario: wind under a coat

- **WHEN** wind reaches 45 km/h on a day that feels like 7 °C
- **THEN** no wind layer is added

### Requirement: The advice explains itself

The what-to-wear row SHALL open the day panel with a "What to wear" block first (`journal-weather-wear-why`): the advice line, then one reason per line: the hours counted, how the coldest and warmest hours feel and when, the swing when layers are advised, the hours with a 50% or higher chance of rain (hours that follow each other given as one stretch), the wind when a wind layer is advised, and the UV when sun protection is advised.

#### Scenario: a cool wet afternoon

- **WHEN** it is 10:00, the day feels like 44 to 48 °F and rain is 80% likely from 16:00 to 21:00
- **THEN** the row reads "Coat · umbrella" and the reasons are "Hours counted: 10 AM to 9 PM", "Feels like 48° at 1 PM, 44° at 8 PM" and "Rain chance 50% or more: 4 PM to 9 PM"

### Requirement: The band's settings open from the place name

The place name on the band (`journal-weather-place`) SHALL open the weather settings: the place search, the unit (Auto, °C, °F), a "Moving sky" switch stored as `journalWeatherMotion` (on by default) and "Hide the weather", which turns `journalWeather` off. The chosen place SHALL be stored as `journalWeatherPlace` with its name, latitude and longitude. The band SHALL show the place's name up to its first comma, or "Choose a place".

#### Scenario: a place is chosen

- **WHEN** `journalWeather` is on and `journalWeatherPlace` is London at 51.51, -0.13
- **THEN** the band on a journal page shows `London` as its place

### Requirement: The sky moves only when it may and when it is seen

The sky behind the weather SHALL be animated only when `journalWeatherMotion` is on and the system does not ask for reduced motion; otherwise it SHALL be a still frame. It SHALL draw at most 30 frames a second and MUST stop drawing while the band is scrolled out of view or the tab is hidden. The strip of coming hours SHALL be hidden at widths of 520 px and under.

#### Scenario: the system asks for reduced motion

- **WHEN** the system setting "reduce motion" is on and `journalWeatherMotion` is on
- **THEN** the sky is drawn as one still frame
