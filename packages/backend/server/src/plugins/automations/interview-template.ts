/**
 * Interview calendar events: an automation that spots events on the
 * workspace calendar that might be interviews and hands each to an agent,
 * which decides whether it is one, tags it, and adds the candidate's CV and
 * LinkedIn link, found with the slack_search tool and in the notes.
 *
 * The code does the cheap, deterministic half (read the calendar, skip what
 * it has already handed over, queue the agent); the judgement calls are the
 * agent's. Like the nightly passes it works only through the sandbox's
 * `notesgraph` helper. Keep the code free of template literals and
 * backticks: it is embedded in String.raw below.
 */

export const INTERVIEW_EVENTS_TEMPLATE = String.raw`// Every run looks at the next LOOKAHEAD_DAYS of the workspace calendar,
// keeps the events that could be interviews, and queues one agent run for
// each it has not handed over before, with the event's note (the one the
// calendar opens). The agent classifies the event, tags that note
// #interview, and adds the candidate's CV and LinkedIn link, searching Slack
// (the workspace secret SLACK_TOKEN) and the notes. AGENT_DEVICE is the device
// that runs the agent ('cloud': the server's runner). CALENDAR, when set,
// keeps only calendars whose name override contains it; empty watches every
// calendar (a calendar nobody renamed has no override, so a name filter
// would skip it).
const AGENT_DEVICE = 'cloud';
const CALENDAR = '';
const LOOKAHEAD_DAYS = 14;
const LEDGER_TITLE = 'Interview events handed to the agent';
const LEDGER_FOLDER = ['ai', 'automations'];
const MAYBE_INTERVIEW = /interview|screen(ing)?\b|candidate|hiring|recruit|intro call|phone call|onsite|on-site|panel|debrief/i;
const ws = notesgraph.workspaceId;

if (!AGENT_DEVICE) {
  throw new Error('set AGENT_DEVICE at the top of the code to the key of a device that runs agents');
}
// The cloud runner runs Claude Code agents; a job naming no model would
// fail there as one for a Mac.
const AGENT_MODEL = 'claude-code';

const from = new Date();
const to = new Date(from.getTime() + LOOKAHEAD_DAYS * 24 * 3600 * 1000);
const query = 'query($id: String!, $from: DateTime!, $to: DateTime!) { workspace(id: $id) { calendars { displayNameOverride enabled events(from: $from, to: $to) { externalEventId title description location startAtUtc endAtUtc status } } } }';
const reply = await notesgraph.fetch('/graphql', {
  method: 'POST',
  body: { query, variables: { id: ws, from: from.toISOString(), to: to.toISOString() } },
});
if (reply.errors && reply.errors.length) {
  throw new Error('calendar query failed: ' + reply.errors[0].message);
}
const wanted = CALENDAR.trim().toLowerCase();
const events = [];
for (const calendar of reply.data.workspace.calendars) {
  if (!calendar.enabled) continue;
  if (wanted && !String(calendar.displayNameOverride || '').toLowerCase().includes(wanted)) continue;
  for (const event of calendar.events) {
    if (event.status === 'cancelled') continue;
    if (!MAYBE_INTERVIEW.test((event.title || '') + ' ' + (event.description || ''))) continue;
    events.push(event);
  }
}

const { docs } = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs?q=' + encodeURIComponent(LEDGER_TITLE) + '&limit=20');
const ledger = docs.find(d => d.title.trim().toLowerCase() === LEDGER_TITLE.toLowerCase());
let seen = new Set();
let ledgerText = '';
if (ledger) {
  const { markdown } = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(ledger.docId) + '/markdown');
  ledgerText = String(markdown || '');
  // The ledger is written with "- " but read back as the server renders it,
  // with "* " bullets; accept either.
  for (const m of ledgerText.matchAll(/^[-*+] (\S+)/gm)) seen.add(m[1]);
}

const fresh = events.filter(e => !seen.has(e.externalEventId));
const queued = [];
for (const event of fresh) {
  const when = event.startAtUtc;
  // The note the calendar opens for this event: the server finds it, or
  // makes it with the doc property that links it, which the agent's tools
  // can't set. A note the agent made itself would not be linked.
  const details = ['* **When:** ' + when + ' to ' + event.endAtUtc + ' (UTC)'];
  if (event.location) details.push('* **Where:** ' + event.location);
  const note = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/calendar-events/' + encodeURIComponent(event.externalEventId) + '/note', {
    method: 'PUT',
    body: { date: String(when).slice(0, 10), title: event.title || 'Interview', markdown: details.join('\n') },
  });
  const instructions = [
    'A calendar event may be a job interview. Decide, then add what the interviewer needs.',
    '',
    'Event: ' + (event.title || '(untitled)'),
    'Starts: ' + when + ' (ends ' + event.endAtUtc + ')',
    event.location ? 'Where: ' + event.location : '',
    'Event id: ' + event.externalEventId,
    'Event note: document ' + note.docId,
    'Description:',
    String(event.description || '(none)').slice(0, 4000),
    '',
    '1. Classify: is this a job interview with a candidate (not a standup, a 1:1, or an interview for a podcast)? If not, stop and say why in one line.',
    '2. Work in the event note, document ' + note.docId + ': it is the note the calendar opens for this event. Do not create another note for the event; a new one would not be linked to it. Add the tags #interview and #candidate:<name> to it.',
    '3. Work out the candidate name from the title and description. Search Slack with slack_search for their name: the CV is usually a file or a message in a hiring channel, so try the full name, the first name with "CV" or "resume", and "from:" a recruiter if the description names one. Search NotesGraph too (keyword_search, then semantic_search) for earlier notes about them and their LinkedIn URL.',
    '4. In the event note add a "Candidate" section with the CV (the Slack file or message link, or a link to the note) and the LinkedIn URL. Write only what you found; if you found neither, say so, and if slack_search said Slack is not connected, say that. Never guess a URL.',
  ].filter(l => l !== '').join('\n');
  const { job } = await notesgraph.fetch('/api/registry/workspaces/' + ws + '/devices/' + encodeURIComponent(AGENT_DEVICE) + '/jobs', {
    method: 'POST',
    body: { agentId: 'interview-events', agentName: 'Interview events', model: AGENT_MODEL, title: 'Interview: ' + (event.title || 'event').slice(0, 80), instructions },
  });
  queued.push(event.externalEventId);
  console.log('queued ' + job.id + ' for ' + (event.title || event.externalEventId));
}

if (queued.length) {
  const markdown = (ledgerText ? ledgerText + '\n' : 'Calendar events the interview automation has handed to an agent, so it does not queue them twice.\n\n') +
    queued.map(id => '- ' + id).join('\n');
  if (ledger) {
    await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(ledger.docId), { method: 'PUT', body: { markdown } });
  } else {
    await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs', { method: 'POST', body: { title: LEDGER_TITLE, markdown, folder: LEDGER_FOLDER } });
  }
}
const summary = queued.length + ' queued of ' + events.length + ' possible interviews';
console.log(summary);
return { summary, queued };
`;

export const INTERVIEW_TEMPLATES = [
  {
    id: 'interview-events',
    name: 'Tag interview events and add the candidate CV and LinkedIn',
    description:
      "Every 30 minutes, find upcoming calendar events that look like interviews and queue an agent for each: it classifies the event, tags the event's note #interview, and adds the candidate's CV and LinkedIn link found in Slack and the notes. Searching Slack needs a Slack user token saved as the workspace secret SLACK_TOKEN. It runs the agent on the server's runner; change AGENT_DEVICE at the top of the code to run it on a Mac.",
    triggers: [{ type: 'interval', minutes: 30 }],
    code: INTERVIEW_EVENTS_TEMPLATE,
    timeoutSeconds: 5 * 60,
  },
];
