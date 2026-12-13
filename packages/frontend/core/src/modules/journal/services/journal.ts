import { LiveData, Service } from '@notesgraph/infra';
import dayjs from 'dayjs';

import type { DocsService } from '../../doc';
import type { Project, ProjectsService } from '../../projects';
import type { TemplateDocService } from '../../template-doc';
import type { JournalStore } from '../store/journal';

export type MaybeDate = Date | string | number;

export const JOURNAL_DATE_FORMAT = 'YYYY-MM-DD';

export class JournalService extends Service {
  constructor(
    private readonly store: JournalStore,
    private readonly docsService: DocsService,
    private readonly templateDocService: TemplateDocService,
    private readonly projectsService: ProjectsService
  ) {
    super();
  }

  allJournalDates$ = this.store.allJournalDates$;
  allJournalDocIds$ = this.store.allJournalDocIds$;

  // Cached per doc: this is read on every render of every doc row and title,
  // and a fresh LiveData per call made each render re-subscribe the chain.
  private readonly journalDateCache = new Map<
    string,
    LiveData<string | undefined>
  >();

  journalDate$(docId: string) {
    let date$ = this.journalDateCache.get(docId);
    if (!date$) {
      date$ = LiveData.from(this.store.watchDocJournalDate(docId), undefined);
      this.journalDateCache.set(docId, date$);
    }
    return date$;
  }
  journalToday$(docId: string) {
    return LiveData.computed(get => {
      const date = get(this.journalDate$(docId));
      if (!date) return false;
      return dayjs(date).isSame(dayjs(), 'day');
    });
  }

  setJournalDate(docId: string, date: string) {
    this.store.setDocJournalDate(docId, date);
  }

  removeJournalDate(docId: string) {
    this.store.removeDocJournalDate(docId);
  }

  journalsByDate$(date: string) {
    return this.store.docsByJournalDate$(date);
  }

  private createJournal(maybeDate: MaybeDate) {
    const day = dayjs(maybeDate);
    const title = day.format(JOURNAL_DATE_FORMAT);
    const docRecord = this.docsService.createDoc({
      title,
    });
    // set created date to match the journal date
    docRecord.setMeta({
      createDate: dayjs()
        .set('year', day.year())
        .set('month', day.month())
        .set('date', day.date())
        .toDate()
        .getTime(),
    });

    const enablePageTemplate =
      this.templateDocService.setting.enablePageTemplate$.value;
    const pageTemplateDocId =
      this.templateDocService.setting.pageTemplateDocId$.value;
    const journalTemplateDocId =
      this.templateDocService.setting.journalTemplateDocId$.value;
    // if journal template configured
    if (journalTemplateDocId) {
      this.docsService
        .duplicateFromTemplate(journalTemplateDocId, docRecord.id)
        .catch(console.error);
    }
    // journal template not configured, use page template
    else if (enablePageTemplate && pageTemplateDocId) {
      this.docsService
        .duplicateFromTemplate(pageTemplateDocId, docRecord.id)
        .catch(console.error);
    }
    // No template configured — scaffold a section per project (default on),
    // so each day starts structured around the current projects.
    else if (
      this.templateDocService.setting.enableJournalProjectSections$.value
    ) {
      this.applyProjectSections(docRecord.id);
    }
    this.setJournalDate(docRecord.id, title);
    return docRecord;
  }

  /**
   * Scaffold the new journal with one section per project. Waits for the
   * projects list to actually load first: reading `projects$.value`
   * synchronously returns `undefined` while the Projects entity is cold, which
   * on mobile (where the Projects sidebar that would warm it isn't mounted)
   * silently produced an empty list and skipped the per-project headers.
   */
  private applyProjectSections(docId: string) {
    const done = this.scaffoldProjectSections(docId)
      .catch(console.error)
      .finally(() => {
        if (this.pendingSections.get(docId) === done) {
          this.pendingSections.delete(docId);
        }
      });
    this.pendingSections.set(docId, done);
  }

  /** Journals whose sections are still being added, by doc id. */
  private readonly pendingSections = new Map<string, Promise<void>>();

  private async scaffoldProjectSections(docId: string) {
    const projects = this.projectsService.projects;
    // Kick a load for cloud workspaces (local ones use a live watch already).
    projects.revalidate().catch(() => {});
    let list: Project[];
    try {
      list = await projects.projects$.waitForNonNull(AbortSignal.timeout(5000));
    } catch {
      list = projects.projects$.value ?? [];
    }
    await this.docsService.addJournalProjectSections(
      docId,
      list.map(project => ({ id: project.id, name: project.name }))
    );
  }

  /**
   * Link a freshly captured note from the journal of today, under its Inbox,
   * creating that journal if the day has none yet. A new day's sections are
   * added asynchronously (they wait for the project list), so the link waits
   * for them: added first, it would sit above them. Never links a journal to
   * itself.
   */
  async addToTodayJournal(docId: string) {
    const journal = this.ensureJournalByDate(new Date());
    if (journal.id === docId) return;
    await this.pendingSections.get(journal.id);
    await this.docsService.addLinkedDoc(journal.id, docId, {
      journalInbox: true,
    });
  }

  ensureJournalByDate(maybeDate: MaybeDate) {
    const day = dayjs(maybeDate);
    const title = day.format(JOURNAL_DATE_FORMAT);
    const docs = this.journalsByDate$(title).value;
    if (docs.length) return docs[0];
    return this.adoptTitledPage(title) ?? this.createJournal(maybeDate);
  }

  /**
   * A page titled with the day that isn't a journal yet: one an agent made
   * when it filed a task before the app had a journal for that day (the
   * server's ensure_journal, or `wf task create` before it). Making a second
   * page for the day would split it in two, so that page becomes the
   * journal: marked with the date, and given the sections a new day gets,
   * merged with what it already has (see addJournalProjectSections).
   */
  private adoptTitledPage(title: string) {
    const page = this.docsService.list.docs$.value.find(
      doc => doc.title$.value === title && !doc.trash$.value
    );
    if (!page || this.journalDate$(page.id).value) return null;
    this.setJournalDate(page.id, title);
    if (this.usesProjectSections()) {
      this.applyProjectSections(page.id);
    }
    return page;
  }

  /** New days get a section per project only when no template is set. */
  private usesProjectSections() {
    const setting = this.templateDocService.setting;
    if (setting.journalTemplateDocId$.value) return false;
    if (setting.enablePageTemplate$.value && setting.pageTemplateDocId$.value) {
      return false;
    }
    return !!setting.enableJournalProjectSections$.value;
  }
}
