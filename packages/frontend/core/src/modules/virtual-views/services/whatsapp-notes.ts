/**
 * WhatsApp chats that sync to notes. The user turns it on chat by chat, since
 * a note is stored on the server as it is, where the view's own reads are
 * sealed. Each chat keeps its note and its cursor in the view's config, which
 * syncs, so any device can go on where another left off.
 */
import { nanoid } from 'nanoid';

import type { AutomationsService } from '../../agents/services/automations';
import type { DocsService } from '../../doc';
import type { SyncedMessage } from '../../import/whatsapp/sync';
import type { VirtualView, VirtualViewsStore } from '../stores/virtual-views';
import {
  OldWhatsAppReaderError,
  readSync,
  WHATSAPP_TEMPLATE_ID,
  type WhatsAppConfig,
  whatsAppConfig,
} from '../whatsapp';

export interface WhatsAppNote {
  docId: string;
  /** How far the note has the chat (see the reader's `sync`). */
  cursor?: string;
  /** The deleted messages last seen, to tell when there is another. */
  deleted?: string;
}

/** Which page syncs, so two devices don't write the same messages at once. */
interface Lease {
  by: string;
  until: number;
}

/**
 * How long a page that was closed in the middle keeps the others waiting.
 * It outlasts one slow read (3 minutes at most).
 */
const LEASE_MS = 5 * 60 * 1000;

/** How long a note may take to reach the server. */
const SAVE_MS = 60 * 1000;

interface Gathered {
  /** The chat's entry when the read began. */
  from: WhatsAppNote;
  messages: SyncedMessage[];
  deleted: string[];
  cursor: string;
}

/** The view's chats that sync to a note, by jid. */
export function whatsAppNotesOf(
  config: Record<string, unknown> | undefined
): Record<string, WhatsAppNote> {
  return (config?.notes ?? {}) as Record<string, WhatsAppNote>;
}

export class WhatsAppNotes {
  private readonly page = nanoid();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: VirtualViewsStore,
    private readonly automations: AutomationsService,
    private readonly docs: DocsService,
    /** Resolves once a note's edits are on the server. */
    private readonly saved: (
      docId: string,
      signal: AbortSignal
    ) => Promise<void>
  ) {}

  /**
   * Sync a chat to its note from now on: the note with its title when there
   * is one (an imported export), else a new one. Resolves with the note's id;
   * `sync` then fills it.
   */
  async turnOn(viewId: string, jid: string, name: string): Promise<string> {
    const { findWhatsAppNote, whatsAppNoteTitle } =
      await import('../../import/whatsapp/note');
    const notes = whatsAppNotesOf(this.store.getView(viewId)?.config);
    if (notes[jid]) return notes[jid].docId;
    const title = whatsAppNoteTitle(name);
    const found = findWhatsAppNote(this.docs, title);
    // Two chats can have one name; each gets its own note.
    const taken = this.store
      .listViews()
      .some(view =>
        Object.values(whatsAppNotesOf(view.config)).some(
          note => note.docId === found?.id
        )
      );
    const docId =
      found && !taken ? found.id : this.docs.createDoc({ title }).id;
    this.patch(viewId, jid, () => ({ docId }));
    return docId;
  }

  /** Stop syncing a chat. Its note stays. */
  turnOff(viewId: string, jid: string) {
    this.patch(viewId, jid, () => null);
  }

  /**
   * Bring every synced chat of the view up to date. Another page that is
   * already at it is left to it, unless `take`: the user asked here.
   */
  sync(viewId: string, { take = false } = {}): Promise<void> {
    const run = this.queue.then(() => this.syncNow(viewId, take));
    this.queue = run.catch(() => {});
    return run;
  }

  private async syncNow(viewId: string, take: boolean): Promise<void> {
    this.dropTrashed(viewId);
    const view = this.store.getView(viewId);
    const setup = whatsAppConfig(view?.config ?? {});
    if (!view || !setup) return;
    const notes = whatsAppNotesOf(view.config);
    if (Object.keys(notes).length === 0) return;
    const lease = leaseOf(view);
    if (!take && lease && lease.by !== this.page && lease.until > Date.now()) {
      return;
    }

    try {
      const gathered = await this.read(viewId, setup, notes);
      if (!gathered) return;
      const errors: unknown[] = [];
      for (const [jid, chat] of gathered) {
        if (!this.holdsLease(viewId)) return;
        try {
          await this.write(viewId, jid, chat);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) throw errors[0];
    } finally {
      this.dropLease(viewId);
    }
  }

  /** Read all pages; null when another page took over meanwhile. */
  private async read(
    viewId: string,
    setup: WhatsAppConfig,
    notes: Record<string, WhatsAppNote>
  ): Promise<Map<string, Gathered> | null> {
    const gathered = new Map<string, Gathered>();
    let wanted = Object.entries(notes).map(([jid, note]) => ({
      jid,
      after: note.cursor,
    }));
    while (wanted.length > 0) {
      this.takeLease(viewId);
      const chats = await this.readPage(setup, wanted);
      if (!this.holdsLease(viewId)) return null;
      const next: typeof wanted = [];
      for (const chat of chats) {
        // Not on this Mac (any more): its note stays as it is.
        if (chat.missing) continue;
        const before = gathered.get(chat.jid);
        gathered.set(chat.jid, {
          from: notes[chat.jid],
          messages: [...(before?.messages ?? []), ...chat.messages],
          deleted: chat.deleted,
          cursor: chat.cursor,
        });
        if (chat.more) next.push({ jid: chat.jid, after: chat.cursor });
      }
      const stuck = next.every(({ jid, after }) =>
        wanted.some(was => was.jid === jid && was.after === after)
      );
      if (next.length > 0 && stuck) {
        throw new Error('The Mac stopped before the end of the chat.');
      }
      wanted = next;
    }
    return gathered;
  }

  private async readPage(
    setup: WhatsAppConfig,
    wanted: { jid: string; after?: string }[]
  ) {
    try {
      return await readSync(this.automations, setup, wanted);
    } catch (error) {
      if (!(error instanceof OldWhatsAppReaderError)) throw error;
      await this.updateReader(setup);
      return readSync(this.automations, setup, wanted);
    }
  }

  /** Put the current template's code on the Mac, as a new version. */
  private async updateReader({ automationId, target }: WhatsAppConfig) {
    const template = (await this.automations.templates()).find(
      t => t.id === WHATSAPP_TEMPLATE_ID
    );
    if (!template) throw new OldWhatsAppReaderError();
    await this.automations.saveCode(automationId, template.code);
    await this.automations.deploy(automationId, target);
  }

  private async write(viewId: string, jid: string, chat: Gathered) {
    const note = whatsAppNotesOf(this.store.getView(viewId)?.config)[jid];
    // Turned off, or off and on again, while it was being read: what was read
    // doesn't start where the note now stands.
    if (!note || !standsAt(note, chat.from)) return;
    const [{ withWhatsAppNote }, { syncWhatsAppChat }, { hash }] =
      await Promise.all([
        import('../../import/whatsapp/note'),
        import('../../import/whatsapp/sync'),
        import('../../import/whatsapp/write'),
      ]);
    const deleted = chat.deleted.length ? hash(chat.deleted.join()) : undefined;
    const news = chat.messages.length > 0 || note.deleted !== deleted;
    if (news) {
      const record = this.docs.list.doc$(note.docId).value;
      if (!record) {
        // The note's name can arrive after the view does.
        if (!this.docs.list.isReady$.value) return;
        throw new Error(
          'A synced WhatsApp chat has lost its note. Turn its sync off and on to make a new one.'
        );
      }
      if (record.trash$.value) return this.turnOff(viewId, jid);
      await withWhatsAppNote(this.docs, note.docId, (store, noteId) =>
        syncWhatsAppChat(store, noteId, { jid, ...chat }).then(() =>
          this.waitForSave(note.docId)
        )
      );
    }
    if (news || note.cursor !== chat.cursor) {
      this.patch(viewId, jid, now =>
        now && standsAt(now, chat.from)
          ? { ...now, cursor: chat.cursor, deleted }
          : now
      );
    }
  }

  /**
   * The note and the cursor are saved apart. A cursor that got through without
   * its messages would skip them for good, so it waits for them; messages
   * without their cursor are only read again.
   */
  private async waitForSave(docId: string) {
    try {
      await this.saved(docId, AbortSignal.timeout(SAVE_MS));
    } catch (cause) {
      throw new Error(
        'New WhatsApp messages are not saved yet. The next sync tries again.',
        { cause }
      );
    }
  }

  /** A note put in the trash ends its chat's sync. */
  private dropTrashed(viewId: string) {
    const notes = whatsAppNotesOf(this.store.getView(viewId)?.config);
    for (const [jid, { docId }] of Object.entries(notes)) {
      if (this.docs.list.doc$(docId).value?.trash$.value) {
        this.turnOff(viewId, jid);
      }
    }
  }

  private holdsLease(viewId: string) {
    const view = this.store.getView(viewId);
    return !!view && leaseOf(view)?.by === this.page;
  }

  private takeLease(viewId: string) {
    const view = this.store.getView(viewId);
    if (!view) return;
    const lease: Lease = { by: this.page, until: Date.now() + LEASE_MS };
    this.store.updateView(viewId, { config: { ...view.config, lease } });
  }

  /** Done: else a reload, which is a new page, waits for its own old lease. */
  private dropLease(viewId: string) {
    const view = this.store.getView(viewId);
    if (!view || !this.holdsLease(viewId)) return;
    const { lease: _, ...config } = view.config;
    this.store.updateView(viewId, { config });
  }

  /** Change one chat's entry in the config as it is now; null removes it. */
  private patch(
    viewId: string,
    jid: string,
    change: (note: WhatsAppNote | undefined) => WhatsAppNote | null | undefined
  ) {
    const view = this.store.getView(viewId);
    if (!view) return;
    const { [jid]: note, ...others } = whatsAppNotesOf(view.config);
    const next = change(note);
    this.store.updateView(viewId, {
      config: {
        ...view.config,
        notes: next ? { ...others, [jid]: next } : others,
      },
    });
  }
}

const leaseOf = (view: VirtualView) => view.config.lease as Lease | undefined;

const standsAt = (note: WhatsAppNote, from: WhatsAppNote) =>
  note.docId === from.docId && note.cursor === from.cursor;
