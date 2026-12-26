import { NoteDisplayMode } from '@blocksuite/notesgraph/model';
import type { NotesGraphTextAttributes } from '@blocksuite/notesgraph/shared/types';
import {
  type DeltaInsert,
  type ExtensionType,
  type Store,
  Text,
  type Workspace,
} from '@blocksuite/notesgraph/store';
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
      note.todo('Finish the three-screen onboarding', true);
      note.todo('Pick the map tile provider', true);
      note.todo('Record the App Store preview video', false);
      note.todo('Send the beta invites', false);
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
      note.todo('Move the location prompt to the first map view', false);
      note.todo('Let people save one trail before they sign up', false);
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
  if (!target.docProperties.get(DEMO_IDS.journalDoc)) {
    target.docProperties.create({ id: DEMO_IDS.journalDoc, journal: today });
  }

  if (!target.projects.get(DEMO_IDS.project)) {
    target.projects.create({
      id: DEMO_IDS.project,
      name: PROJECT_NAME,
      docIds: [DEMO_IDS.projectDoc, DEMO_IDS.researchDoc],
      createdAt: new Date(now - 14 * 24 * HOUR).toISOString(),
    });
  }

  if (!target.agentRuns.get(DEMO_IDS.run)) {
    runTodoId ??= findRunTodo(target);
    const title = researchTitle(today);
    target.agentRuns.create({
      id: DEMO_IDS.run,
      agentId: 'demo-research-agent',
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
      model: 'claude-sonnet-5-5',
      input: RUN_TODO,
    });
    await target.saveRunLog(DEMO_IDS.run, runLog(title));
  }
}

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
