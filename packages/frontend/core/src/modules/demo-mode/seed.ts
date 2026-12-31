// Type only: the package's index loads DOM components.
import { NoteDisplayMode } from '@blocksuite/notesgraph/model';
import type { NotesGraphTextAttributes } from '@blocksuite/notesgraph/shared/types';
import {
  formatOrgTimestamp,
  type OrgPlanningKeyword,
} from '@blocksuite/notesgraph/shared/utils';
import {
  type DeltaInsert,
  type ExtensionType,
  type Store,
  Text,
  type Workspace,
} from '@blocksuite/notesgraph/store';
import type { IconData } from '@notesgraph/component';
import { cssVar } from '@toeverything/theme';

import {
  journalInboxParentId,
  scaffoldJournalSections,
} from '../doc/utils/journal-sections';

/**
 * Fixed ids, so seeding finds what an earlier run made instead of adding it
 * again.
 */
export const DEMO_IDS = {
  projectDoc: 'demo-atlas-launch',
  journalDoc: 'demo-journal-day',
  researchDoc: 'demo-onboarding-research',
  project: 'demo-project-atlas',
  workTag: 'demo-tag-work',
  run: 'demo-run-onboarding-research',
  // The team's notes around the launch, so the graph has a shape to show.
  mayaDoc: 'demo-person-maya',
  samDoc: 'demo-person-sam',
  syncDoc: 'demo-weekly-sync',
  tilesDoc: 'demo-map-tiles',
  offlineDoc: 'demo-offline-maps',
  trailDataDoc: 'demo-trail-data',
  invitesDoc: 'demo-beta-invites',
  previewDoc: 'demo-store-preview',
  crashDoc: 'demo-crash-reporting',
  reviewDoc: 'demo-week-in-review',
  // Saved agents, for the Agents page. The research run is the first one's.
  researchAgent: 'demo-research-agent',
  reviewAgent: 'demo-weekly-review-agent',
  tidyAgent: 'demo-tidy-todos-agent',
  explainAgent: 'demo-explain-agent',
  reviewRun: 'demo-run-week-in-review',
  // What agents remember and learn, as the server keeps it in notes.
  memoryDoc: 'demo-agent-memory',
  memoryAtlasDoc: 'demo-agent-memory-atlas',
  lessonsDoc: 'demo-agent-lessons',
  lessonsResearchDoc: 'demo-agent-lessons-research',
  proposalsDoc: 'demo-proposed-harness-changes',
} as const;

const PROJECT_NAME = 'Atlas launch';
const RUN_TODO = 'Compare onboarding patterns in three hiking apps';

/** The few DB table calls seeding needs, as the workspace's ORM tables have them. */
interface SeedTable<Row extends { id: string }> {
  get(id: string): unknown;
  create(row: Row): unknown;
}

export interface DemoSeedTarget {
  docCollection: Workspace;
  /** Store extensions, for opening the docs it writes. */
  extensions: ExtensionType[];
  docProperties: SeedTable<{ id: string; journal: string }>;
  projects: SeedTable<{
    id: string;
    name: string;
    docIds: string[];
    createdAt: string;
  }>;
  agentRuns: SeedTable<{
    id: string;
    agentId: string;
    agentName: string;
    targetKind: string;
    docId: string;
    blockId?: string;
    title: string;
    status: string;
    startedAt: number;
    durationMs: number;
    steps: number;
    costUsd: number;
    tokens: number;
    summary: string;
    harness: string;
    model: string;
    input: string;
  }>;
  agents: SeedTable<{
    id: string;
    name: string;
    icon: IconData;
    instructions: string;
    kind: string;
    harness: string;
    model: string;
    tools: string[];
    targets: string[];
    output: string;
    maxSteps: number;
    enabled: boolean;
    createdAt: number;
  }>;
  /** Keeps the run's transcript where the run page reads it. */
  saveRunLog: (runId: string, text: string) => Promise<void>;
}

type Inline = DeltaInsert<NotesGraphTextAttributes>;

const link = (insert: string, url: string): Inline => ({
  insert,
  attributes: { link: url },
});

const docLink = (pageId: string): Inline => ({
  insert: ' ',
  attributes: { reference: { type: 'LinkedPage', pageId } },
});

const text = (...parts: (string | Inline)[]) =>
  new Text(
    parts.map(part => (typeof part === 'string' ? { insert: part } : part))
  );

/** Midnight, `days` from today (negative is the past). */
const dayFrom = (now: number, days: number) => {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.getTime();
};

type TaskStamps = Partial<Record<OrgPlanningKeyword, number>>;

class NoteWriter {
  constructor(
    private readonly store: Store,
    readonly noteId: string
  ) {}

  heading(title: string, parent = this.noteId) {
    return this.add({ type: 'h2', text: text(title) }, parent);
  }

  paragraph(parts: (string | Inline)[], parent = this.noteId) {
    return this.add({ text: text(...parts) }, parent);
  }

  bullet(parts: (string | Inline)[], parent = this.noteId) {
    return this.store.addBlock(
      'notesgraph:list' as never,
      { type: 'bulleted', text: text(...parts) },
      parent
    );
  }

  todo(title: string, checked: boolean, parent = this.noteId) {
    return this.store.addBlock(
      'notesgraph:list' as never,
      { type: 'todo', text: text(title), checked },
      parent
    );
  }

  /**
   * A to-do with a plan, written the way the editor writes one: a status chip
   * in front for work under way, and a date chip per stamp at the end. The
   * project's board and Gantt chart read both.
   */
  task(title: string, status: 'todo' | 'doing' | 'done', stamps: TaskStamps) {
    const lead: Inline[] =
      status === 'doing'
        ? [{ insert: ' ', attributes: { orgStatus: '[-]' } }]
        : [];
    const chips = Object.entries(stamps).flatMap(([keyword, at]): Inline[] => [
      { insert: ' ' },
      {
        insert: ' ',
        attributes: {
          orgTimestamp: formatOrgTimestamp(keyword as OrgPlanningKeyword, at),
        },
      },
    ]);
    return this.store.addBlock(
      'notesgraph:list' as never,
      {
        type: 'todo',
        text: text(...lead, title, ...chips),
        checked: status === 'done',
      },
      this.noteId
    );
  }

  private add(props: Record<string, unknown>, parent: string) {
    return this.store.addBlock('notesgraph:paragraph' as never, props, parent);
  }
}

/**
 * Write a doc the way a new note is laid out (page, surface, note), unless a
 * doc with this id is already there: then it is left as the user left it.
 * Returns whether it was written.
 */
function writeDoc(
  target: DemoSeedTarget,
  id: string,
  meta: { title: string; createDate: number; tags?: string[] },
  write: (note: NoteWriter, store: Store) => void
) {
  const { docCollection } = target;
  if (docCollection.meta.getDocMeta(id)) return false;
  const store = docCollection
    .createDoc(id)
    .getStore({ extensions: target.extensions });
  // Written after load rather than in load's init, which is skipped when
  // something that heard of the new doc has loaded it already.
  store.load();
  const pageId = store.addBlock('notesgraph:page', {
    title: new Text(meta.title),
  });
  store.addBlock('notesgraph:surface' as never, {}, pageId);
  const noteId = store.addBlock(
    'notesgraph:note',
    { displayMode: NoteDisplayMode.DocAndEdgeless },
    pageId
  );
  write(new NoteWriter(store, noteId), store);
  docCollection.meta.setDocMeta(id, {
    title: meta.title,
    createDate: meta.createDate,
    updatedDate: meta.createDate,
    tags: meta.tags ?? [],
  });
  return true;
}

function ensureWorkTag(docCollection: Workspace) {
  const properties = docCollection.meta.properties;
  const options = properties.tags?.options ?? [];
  if (options.some(tag => tag.id === DEMO_IDS.workTag)) return;
  docCollection.meta.setProperties({
    ...properties,
    tags: {
      options: [
        ...options,
        {
          id: DEMO_IDS.workTag,
          value: 'work',
          color: cssVar('paletteLineBlue'),
        },
      ],
    },
  });
}

const researchTitle = (today: string) =>
  `Onboarding patterns research (${today})`;

const HOUR = 60 * 60 * 1000;

/**
 * Fill a workspace with the notes an intro video shows: a project note, a
 * journal day with to-dos, a research note with links, and the finished agent
 * run that wrote it, with two decisions in its log. All of it is invented.
 *
 * Safe to run again: each piece has a fixed id and is written only when it
 * is missing, so a second run adds nothing and a note the user removed comes
 * back as it was seeded.
 *
 * `today` (YYYY-MM-DD) is the journal day; `now` dates the notes and the run.
 */
export async function seedDemoContent(
  target: DemoSeedTarget,
  { today, now }: { today: string; now: number }
) {
  const { docCollection } = target;
  ensureWorkTag(docCollection);

  writeDoc(
    target,
    DEMO_IDS.projectDoc,
    {
      title: PROJECT_NAME,
      createDate: now - 14 * 24 * HOUR,
      tags: [DEMO_IDS.workTag],
    },
    note => {
      note.paragraph([
        'Atlas is a trail-map app for weekend hikers. The beta opens to 500 people on March 14.',
      ]);
      note.heading('Goals');
      note.bullet([
        '500 beta users, with 40% still opening the app in week two',
      ]);
      note.bullet(['Offline maps for the 20 busiest trail areas']);
      note.bullet(['A crash-free rate above 99.5%']);
      note.heading('Milestones');
      note.task('Finish the three-screen onboarding', 'done', {
        SCHEDULED: dayFrom(now, -16),
        CLOSED: dayFrom(now, -12),
      });
      note.task('Pick the map tile provider', 'done', {
        SCHEDULED: dayFrom(now, -14),
        CLOSED: dayFrom(now, -10),
      });
      note.task('Record the App Store preview video', 'doing', {
        SCHEDULED: dayFrom(now, -3),
        STARTED: dayFrom(now, -2),
        DEADLINE: dayFrom(now, 4),
      });
      note.task('Send the beta invites', 'todo', {
        SCHEDULED: dayFrom(now, 5),
        DEADLINE: dayFrom(now, 7),
      });
      note.heading('Related');
      note.paragraph(['Research: ', docLink(DEMO_IDS.researchDoc)]);
      note.paragraph(['Today: ', docLink(DEMO_IDS.journalDoc)]);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.researchDoc,
    {
      title: researchTitle(today),
      createDate: now - HOUR / 2,
      tags: [DEMO_IDS.workTag],
    },
    note => {
      note.paragraph([
        'How three hiking apps take a new user from install to a first saved trail, and what Atlas should copy.',
      ]);
      note.heading('Short answer');
      note.paragraph([
        'Keep onboarding to three screens, ask for location when the map first opens, and let people save a trail before they make an account.',
      ]);
      note.heading('Sources');
      note.bullet([
        link(
          'Apple: Onboarding',
          'https://developer.apple.com/design/human-interface-guidelines/onboarding'
        ),
        ', on keeping the first run short and skippable',
      ]);
      note.bullet([
        link(
          'Android: Request runtime permissions',
          'https://developer.android.com/training/permissions/requesting'
        ),
        ', on asking for a permission when the feature needs it',
      ]);
      note.bullet([
        link(
          'Nielsen Norman Group: Mobile-app onboarding',
          'https://www.nngroup.com/articles/mobile-app-onboarding/'
        ),
        ', on when tutorials help and when they get skipped',
      ]);
      note.heading('Worth taking');
      note.task('Move the location prompt to the first map view', 'todo', {
        SCHEDULED: dayFrom(now, 1),
        DEADLINE: dayFrom(now, 4),
      });
      note.task('Let people save one trail before they sign up', 'todo', {
        SCHEDULED: dayFrom(now, 3),
        DEADLINE: dayFrom(now, 8),
      });
      note.paragraph(['Project: ', docLink(DEMO_IDS.projectDoc)]);
    }
  );

  let runTodoId: string | undefined;
  writeDoc(
    target,
    DEMO_IDS.journalDoc,
    { title: today, createDate: now - 6 * HOUR },
    (note, store) => {
      const heading = note.heading(PROJECT_NAME);
      note.todo('Review the onboarding copy', true, heading);
      runTodoId = note.todo(RUN_TODO, false, heading);
      note.todo('Draft the beta invite email', false, heading);
      scaffoldJournalSections(store, note.noteId, [
        { id: DEMO_IDS.project, name: PROJECT_NAME },
      ]);
      note.paragraph(
        ['Read: ', docLink(DEMO_IDS.researchDoc)],
        journalInboxParentId(store, note.noteId)
      );
    }
  );
  writeTeamNotes(target, now);
  writeAgentMemory(target, now);
  seedAgents(target, now);

  if (!target.docProperties.get(DEMO_IDS.journalDoc)) {
    target.docProperties.create({ id: DEMO_IDS.journalDoc, journal: today });
  }

  if (!target.projects.get(DEMO_IDS.project)) {
    target.projects.create({
      id: DEMO_IDS.project,
      name: PROJECT_NAME,
      docIds: [
        DEMO_IDS.projectDoc,
        DEMO_IDS.researchDoc,
        DEMO_IDS.syncDoc,
        DEMO_IDS.tilesDoc,
        DEMO_IDS.offlineDoc,
        DEMO_IDS.trailDataDoc,
        DEMO_IDS.invitesDoc,
        DEMO_IDS.previewDoc,
        DEMO_IDS.crashDoc,
        DEMO_IDS.reviewDoc,
      ],
      createdAt: new Date(now - 14 * 24 * HOUR).toISOString(),
    });
  }

  if (!target.agentRuns.get(DEMO_IDS.run)) {
    runTodoId ??= findRunTodo(target);
    const title = researchTitle(today);
    target.agentRuns.create({
      id: DEMO_IDS.run,
      agentId: DEMO_IDS.researchAgent,
      agentName: 'Research',
      targetKind: 'block',
      docId: DEMO_IDS.journalDoc,
      blockId: runTodoId,
      title: RUN_TODO,
      status: 'done',
      startedAt: now - 42 * 60 * 1000,
      durationMs: (6 * 60 + 12) * 1000,
      steps: 14,
      costUsd: 0.38,
      tokens: 41_200,
      summary: `Wrote "${title}". Decided on three onboarding screens, and on asking for location when the map first opens.`,
      harness: 'on-device',
      model: 'claude-sonnet-4-6',
      input: RUN_TODO,
    });
    await target.saveRunLog(DEMO_IDS.run, runLog(title));
  }

  if (!target.agentRuns.get(DEMO_IDS.reviewRun)) {
    target.agentRuns.create({
      id: DEMO_IDS.reviewRun,
      agentId: DEMO_IDS.reviewAgent,
      agentName: 'Weekly review',
      targetKind: 'doc',
      docId: DEMO_IDS.reviewDoc,
      title: 'Week in review',
      status: 'done',
      startedAt: now - 3 * HOUR,
      durationMs: (3 * 60 + 40) * 1000,
      steps: 9,
      costUsd: 0.21,
      tokens: 23_800,
      summary:
        'Wrote "Week in review": two milestones done, the tile provider picked, crash-free rate at 99.2%.',
      harness: 'cloud',
      model: 'claude-code',
      input: 'Review this week on the Atlas launch',
    });
    await target.saveRunLog(DEMO_IDS.reviewRun, REVIEW_RUN_LOG);
  }
}

/**
 * Ten notes the Atlas team wrote around the launch: two people, a weekly
 * sync, the decisions and plans it talks about, and the week's review. Each
 * links two or more of the others, so the graph shows a cluster rather than a
 * line.
 */
function writeTeamNotes(target: DemoSeedTarget, now: number) {
  const day = 24 * HOUR;
  const work = [DEMO_IDS.workTag];
  const see = (note: NoteWriter, ...ids: string[]) =>
    note.paragraph([
      'See also: ',
      ...ids.flatMap((id, i) => (i ? [', ', docLink(id)] : [docLink(id)])),
    ]);

  writeDoc(
    target,
    DEMO_IDS.mayaDoc,
    { title: 'Maya Ortiz', createDate: now - 20 * day },
    note => {
      note.paragraph([
        'Design lead on Atlas. Owns onboarding and the store page.',
      ]);
      note.bullet(['Prefers sketches over specs for first drafts']);
      note.bullet(['Out the week of March 3']);
      see(note, DEMO_IDS.projectDoc, DEMO_IDS.researchDoc, DEMO_IDS.previewDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.samDoc,
    { title: 'Sam Patel', createDate: now - 20 * day },
    note => {
      note.paragraph([
        'Backend and maps on Atlas. Owns tiles, sync and crash reports.',
      ]);
      note.bullet(['Wants a decision on tiles before the beta freeze']);
      see(note, DEMO_IDS.tilesDoc, DEMO_IDS.offlineDoc, DEMO_IDS.crashDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.syncDoc,
    { title: 'Weekly sync: Atlas', createDate: now - 2 * day, tags: work },
    note => {
      note.paragraph([
        'With ',
        docLink(DEMO_IDS.mayaDoc),
        ' and ',
        docLink(DEMO_IDS.samDoc),
        '.',
      ]);
      note.heading('Decided');
      note.bullet([
        'Tiles: go with the self-hosted vector tiles ',
        docLink(DEMO_IDS.tilesDoc),
      ]);
      note.bullet([
        'Invites go out in two waves ',
        docLink(DEMO_IDS.invitesDoc),
      ]);
      note.heading('Open');
      note.task('Find the crash on the trail detail screen', 'doing', {
        SCHEDULED: dayFrom(now, -1),
        STARTED: dayFrom(now, -1),
        DEADLINE: dayFrom(now, 1),
      });
      note.task('Script the store preview video', 'todo', {
        SCHEDULED: dayFrom(now, 2),
        DEADLINE: dayFrom(now, 5),
      });
      see(note, DEMO_IDS.projectDoc, DEMO_IDS.crashDoc, DEMO_IDS.previewDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.tilesDoc,
    { title: 'Map tile providers', createDate: now - 9 * day, tags: work },
    note => {
      note.paragraph([
        'Three options for the map tiles, compared on cost at 500 users and offline support.',
      ]);
      note.bullet(['Hosted raster tiles: quickest to start, no offline packs']);
      note.bullet(['Hosted vector tiles: offline packs, priced per download']);
      note.bullet([
        'Self-hosted vector tiles: offline packs, one server to run',
      ]);
      note.paragraph(['Picked self-hosted vector tiles at the weekly sync.']);
      see(note, DEMO_IDS.offlineDoc, DEMO_IDS.samDoc, DEMO_IDS.projectDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.offlineDoc,
    { title: 'Offline maps', createDate: now - 8 * day, tags: work },
    note => {
      note.paragraph([
        'Download a trail area before a hike, so the map works with no signal.',
      ]);
      note.task('Pack the 20 busiest trail areas', 'doing', {
        SCHEDULED: dayFrom(now, -5),
        STARTED: dayFrom(now, -4),
        DEADLINE: dayFrom(now, 3),
      });
      note.task('Show the pack size before downloading', 'done', {
        SCHEDULED: dayFrom(now, -8),
        CLOSED: dayFrom(now, -5),
      });
      see(note, DEMO_IDS.tilesDoc, DEMO_IDS.trailDataDoc, DEMO_IDS.projectDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.trailDataDoc,
    { title: 'Trail data sources', createDate: now - 11 * day },
    note => {
      note.paragraph([
        'Where the trail lines, distances and elevation come from, and the licence each one needs.',
      ]);
      note.bullet([
        'Open map data for trail lines, with attribution on the map',
      ]);
      note.bullet(['Elevation from public terrain data']);
      see(note, DEMO_IDS.offlineDoc, DEMO_IDS.researchDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.invitesDoc,
    { title: 'Beta invite plan', createDate: now - 5 * day, tags: work },
    note => {
      note.paragraph([
        '500 invites in two waves: 100 on March 14, then 400 a week later if the crash-free rate holds.',
      ]);
      note.task('Draft the invite email', 'doing', {
        SCHEDULED: dayFrom(now, -2),
        STARTED: dayFrom(now, -1),
        DEADLINE: dayFrom(now, 2),
      });
      note.task('Set up the waitlist export', 'done', {
        SCHEDULED: dayFrom(now, -6),
        CLOSED: dayFrom(now, -3),
      });
      see(
        note,
        DEMO_IDS.projectDoc,
        DEMO_IDS.researchDoc,
        DEMO_IDS.previewDoc,
        DEMO_IDS.mayaDoc
      );
    }
  );

  writeDoc(
    target,
    DEMO_IDS.previewDoc,
    { title: 'App Store preview video', createDate: now - 4 * day, tags: work },
    note => {
      note.paragraph([
        '30 seconds: open the app, find a trail, download it, start the hike.',
      ]);
      note.task('Write the shot list', 'todo', {
        SCHEDULED: dayFrom(now, 1),
        DEADLINE: dayFrom(now, 3),
      });
      note.task('Record on a real phone, not the simulator', 'todo', {
        SCHEDULED: dayFrom(now, 4),
        DEADLINE: dayFrom(now, 6),
      });
      see(note, DEMO_IDS.mayaDoc, DEMO_IDS.invitesDoc, DEMO_IDS.projectDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.crashDoc,
    { title: 'Crash reporting', createDate: now - 6 * day, tags: work },
    note => {
      note.paragraph([
        'The crash-free rate was 99.2% this week. The goal for the beta is 99.5%.',
      ]);
      note.bullet([
        'Most crashes: the trail detail screen, when a trail has no photos',
      ]);
      see(note, DEMO_IDS.samDoc, DEMO_IDS.syncDoc, DEMO_IDS.projectDoc);
    }
  );

  writeDoc(
    target,
    DEMO_IDS.reviewDoc,
    { title: 'Week in review', createDate: now - 3 * HOUR, tags: work },
    note => {
      note.paragraph([
        "Written by the Weekly review agent from this week's notes.",
      ]);
      note.heading('Done');
      note.bullet([
        'Three-screen onboarding finished ',
        docLink(DEMO_IDS.researchDoc),
      ]);
      note.bullet(['Tile provider picked ', docLink(DEMO_IDS.tilesDoc)]);
      note.heading('Needs attention');
      note.bullet([
        'Crash-free rate is 99.2%, under the 99.5% goal ',
        docLink(DEMO_IDS.crashDoc),
      ]);
      note.bullet([
        'The invite email has no draft yet ',
        docLink(DEMO_IDS.invitesDoc),
      ]);
      see(note, DEMO_IDS.syncDoc, DEMO_IDS.projectDoc);
    }
  );
}

/** An emoji icon, as IconType.Emoji stores it. */
/**
 * The notes agents keep about what they learned, laid out as the server
 * writes them: "Agent memory" and "Agent lessons" roots linking one note per
 * subject or kind of task, and the nightly "Proposed harness changes" (the
 * self-improvement pass, which only proposes).
 */
function writeAgentMemory(target: DemoSeedTarget, now: number) {
  const day = 24 * HOUR;
  writeDoc(
    target,
    DEMO_IDS.memoryDoc,
    { title: 'Agent memory', createDate: now - 14 * day },
    note => {
      note.paragraph([
        'What agents have learned about me, one note per subject. Each run reads the facts that bear on it. Edit or delete any of them.',
      ]);
      note.bullet([docLink(DEMO_IDS.memoryAtlasDoc)]);
    }
  );
  writeDoc(
    target,
    DEMO_IDS.memoryAtlasDoc,
    { title: 'Atlas launch facts', createDate: now - 14 * day },
    note => {
      note.paragraph([
        'Facts from agent runs about ',
        docLink(DEMO_IDS.projectDoc),
        '.',
      ]);
      note.bullet(['Beta opens to 500 people; invites go out in two waves']);
      note.bullet([
        'Maya owns the store copy, Sam owns tiles and crash reports',
      ]);
      note.bullet([
        'Self-hosted vector tiles were picked over the hosted plan',
      ]);
      note.bullet(['Wants research answers short, with sources at the end']);
    }
  );
  writeDoc(
    target,
    DEMO_IDS.lessonsDoc,
    { title: 'Agent lessons', createDate: now - 14 * day },
    note => {
      note.paragraph([
        'How I want each kind of task done. A run of that kind gets every lesson in its note.',
      ]);
      note.bullet([docLink(DEMO_IDS.lessonsResearchDoc)]);
    }
  );
  writeDoc(
    target,
    DEMO_IDS.lessonsResearchDoc,
    { title: 'Research tasks', createDate: now - 10 * day },
    note => {
      note.bullet(['Compare at most three options, in a table']);
      note.bullet(['Say which one to pick and why, before the details']);
      note.bullet(['Link every claim to its source']);
      note.paragraph(['Learned from ', docLink(DEMO_IDS.researchDoc)]);
    }
  );
  writeDoc(
    target,
    DEMO_IDS.proposalsDoc,
    { title: 'Proposed harness changes', createDate: now - day },
    note => {
      note.paragraph([
        "From last night's look at 14 days of agent runs. Proposals only: nothing changes until one is ticked and made.",
      ]);
      note.todo(
        'Research agent: stop after the second identical failed search and say so (seen in 4 runs)',
        false
      );
      note.todo(
        'Weekly review: read the crash-free monitor instead of asking for the number (seen in 3 runs)',
        false
      );
      note.todo(
        'Tidy to-dos: leave to-dos with a date alone (seen in 2 runs)',
        true
      );
      note.paragraph(['Lessons already kept: ', docLink(DEMO_IDS.lessonsDoc)]);
    }
  );
}

const emoji = (unicode: string) => ({ type: 'emoji', unicode }) as IconData;

/** Four saved agents, so the Agents page shows what agents are for. */
function seedAgents(target: DemoSeedTarget, now: number) {
  const base = {
    tools: ['read_document', 'list_blocks', 'keyword_search', 'search_blocks'],
    output: 'panel',
    maxSteps: 8,
    enabled: true,
    createdAt: now - 10 * 24 * HOUR,
  };
  const agents = [
    {
      id: DEMO_IDS.researchAgent,
      name: 'Research',
      icon: emoji('🔎'),
      instructions:
        'Research the to-do it runs on. Write a note with a short answer, the sources, and to-dos worth taking, and link it from the journal.',
      kind: 'worker',
      harness: 'cloud',
      model: 'claude-code',
      targets: ['block'],
    },
    {
      id: DEMO_IDS.reviewAgent,
      name: 'Weekly review',
      icon: emoji('🗓️'),
      instructions:
        "Read this week's notes on the project. Write what got done, what needs attention, and link each point to its note.",
      kind: 'worker',
      harness: 'cloud',
      model: 'claude-code',
      targets: ['doc'],
    },
    {
      id: DEMO_IDS.tidyAgent,
      name: 'Tidy to-dos',
      icon: emoji('🧹'),
      instructions:
        'Find to-dos that are done, duplicated or stale in this note, and tick, merge or move them. Say what changed.',
      kind: 'worker',
      harness: 'cloud',
      model: 'claude-code',
      targets: ['block', 'doc'],
    },
    {
      id: DEMO_IDS.explainAgent,
      name: 'Explain this',
      icon: emoji('💬'),
      instructions:
        'Explain the selected text in plain words, using the rest of the note for context.',
      kind: 'answer',
      harness: 'cloud',
      model: 'claude-sonnet-4-6',
      targets: ['selection', 'block'],
    },
  ];
  for (const agent of agents) {
    if (!target.agents.get(agent.id))
      target.agents.create({ ...base, ...agent });
  }
}

const REVIEW_RUN_LOG = [
  'Task: Review this week on the Atlas launch.',
  'Read the Atlas launch note, the weekly sync and the notes it links.',
  'Decision: List the crash-free rate under "Needs attention".',
  '  Why: 99.2% is under the 99.5% goal in the project note.',
  '  Evidence: Crash reporting; Atlas launch, Goals.',
  'Wrote "Week in review" and linked each point to its note.',
].join('\n');

/** The run's to-do in a journal day an earlier seeding wrote. */
function findRunTodo(target: DemoSeedTarget) {
  const doc = target.docCollection.getDoc(DEMO_IDS.journalDoc);
  if (!doc) return undefined;
  const store = doc.getStore({ extensions: target.extensions });
  store.load();
  return store
    .getBlocksByFlavour('notesgraph:list')
    .find(block => block.model.text?.toString() === RUN_TODO)?.id;
}

const runLog = (title: string) =>
  [
    `Task: ${RUN_TODO}.`,
    'Read the Atlas launch note and its milestones.',
    'Searched for onboarding guidance from Apple, Android and Nielsen Norman Group.',
    'Decision: Keep onboarding to three screens, not five.',
    '  Why: every source says to get people to the app itself quickly.',
    '  Evidence: Apple, Onboarding; Nielsen Norman Group, Mobile-app onboarding.',
    'Decision: Ask for location when the map first opens, not on the welcome screen.',
    '  Why: a permission asked for in context makes sense to the person asked.',
    '  Evidence: Android, Request runtime permissions.',
    `Wrote "${title}" and linked it from today's journal.`,
  ].join('\n');
