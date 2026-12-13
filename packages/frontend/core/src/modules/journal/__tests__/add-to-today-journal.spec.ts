import { Framework, LiveData } from '@notesgraph/infra';
import { describe, expect, test } from 'vitest';

import { DocsService } from '../../doc/services/docs';
import { ProjectsService } from '../../projects';
import { TemplateDocService } from '../../template-doc';
import { JournalService } from '../services/journal';
import { JournalStore } from '../store/journal';

/**
 * A capture links its note from today's journal. When the capture is what
 * makes the day, the link has to wait for the day's sections, or it lands
 * above them instead of under Inbox.
 */
const setup = ({ existingJournal }: { existingJournal?: string } = {}) => {
  const events: string[] = [];
  let finishSections = () => {};
  const docs = {
    list: { docs$: new LiveData([]) },
    createDoc: ({ title }: { title: string }) => {
      events.push(`create ${title}`);
      return { id: 'journal', setMeta: () => {} };
    },
    addJournalProjectSections: (docId: string) =>
      new Promise<void>(resolve => {
        finishSections = () => {
          events.push(`sections ${docId}`);
          resolve();
        };
      }),
    addLinkedDoc: async (
      target: string,
      linked: string,
      options?: { journalInbox?: boolean }
    ) => {
      events.push(
        `link ${linked} in ${target}${options?.journalInbox ? ' inbox' : ''}`
      );
    },
  };
  const store = {
    // eslint-disable-next-line rxjs/finnish -- JournalStore's own name
    docsByJournalDate$: () =>
      new LiveData(existingJournal ? [{ id: existingJournal }] : []),
    setDocJournalDate: () => {},
    watchDocJournalDate: () => new LiveData(undefined),
  };
  const templates = {
    setting: {
      enablePageTemplate$: new LiveData(false),
      pageTemplateDocId$: new LiveData(undefined),
      journalTemplateDocId$: new LiveData(undefined),
      enableJournalProjectSections$: new LiveData(true),
    },
  };
  const projects = {
    projects: {
      revalidate: async () => {},
      projects$: new LiveData([]),
    },
  };
  const framework = new Framework();
  framework
    .store(JournalStore, store as any)
    .service(DocsService, docs as any)
    .service(TemplateDocService, templates as any)
    .service(ProjectsService, projects as any)
    .service(JournalService, [
      JournalStore,
      DocsService,
      TemplateDocService,
      ProjectsService,
    ]);
  const journal = framework.provider().get(JournalService);
  return { journal, events, finishSections: () => finishSections() };
};

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('addToTodayJournal', () => {
  test('on a new day, the link waits for the sections and goes under Inbox', async () => {
    const { journal, events, finishSections } = setup();
    const linked = journal.addToTodayJournal('captured');
    await tick();
    expect(events.some(e => e.startsWith('link'))).toBe(false);

    finishSections();
    await linked;
    expect(events.slice(1)).toEqual([
      'sections journal',
      'link captured in journal inbox',
    ]);
  });

  test('on a day that has its journal, the link goes under Inbox at once', async () => {
    const { journal, events } = setup({ existingJournal: 'today' });
    await journal.addToTodayJournal('captured');
    expect(events).toEqual(['link captured in today inbox']);
  });
});
