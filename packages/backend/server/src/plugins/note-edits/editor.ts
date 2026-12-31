import { isDeepStrictEqual } from 'node:util';

import { Injectable } from '@nestjs/common';

import { BadRequest } from '../../base';
import { DocWriter } from '../../core/doc';
import {
  appendLink,
  blockTextOf,
  linksTo,
  pageTitleOf,
  removeLink,
  restoreBlockText,
  type TextOp,
} from '../../core/doc/note-edits';
import { docRevision } from '../../core/doc/revision';
import { rootDocEntry } from '../../core/doc/root-entries';
import { replaceTextInBlock } from '../../core/doc/text-edit';
import type { NoteChange } from './changes';

/** The part of the workspace an edit is about, before it and after it. */
export type NoteState =
  | { kind: 'title'; title: string; page: string | null }
  | { kind: 'text'; text: TextOp[] }
  | { kind: 'link'; blockId: string | null }
  | { kind: 'trash'; trashDate: number | null; revision?: string };

export type ApplyResult =
  | { status: 'applied'; after: NoteState }
  | { status: 'unchanged' }
  | { status: 'failed'; reason: string };

export type UndoResult =
  | { status: 'undone' }
  | { status: 'kept'; reason: string };

const CHANGED = 'the note was changed after this was proposed';
const GONE = 'the note is gone or in the trash';

/** Thrown inside for an edit that can't be made; its message is the reason. */
class CannotEdit extends Error {}

/**
 * Makes one approved edit, or takes it back. Both look at the note first:
 * an edit is made only on what the person saw when they approved it, and
 * taken back only while the note holds what the edit left.
 */
@Injectable()
export class NoteEditor {
  constructor(private readonly writer: DocWriter) {}

  private async entry(workspaceId: string, docId: string) {
    const root = await this.writer.readDocBinary(workspaceId, workspaceId);
    return root ? rootDocEntry(root, docId) : null;
  }

  /** The note's title and binary; throws when it isn't there to edit. */
  private async note(workspaceId: string, docId: string) {
    const entry = await this.entry(workspaceId, docId);
    const binary = await this.writer.readDocBinary(workspaceId, docId);
    if (!entry || entry.trashed || !binary) throw new CannotEdit(GONE);
    return { title: entry.title, binary };
  }

  /**
   * What `change` would work on, for the proposal: the note's title and the
   * state it is in now. A string says why the edit can't be proposed.
   */
  async look(
    workspaceId: string,
    change: NoteChange
  ): Promise<{ docTitle: string; before: NoteState } | string> {
    try {
      const { title, binary } = await this.note(workspaceId, change.docId);
      const before = this.stateOf(change, title, binary);
      // Computes the edit and drops it: finds what would refuse it.
      const planned = this.plan(change, before, binary);
      if (!planned) return 'the note already reads so';
      return { docTitle: title || pageTitleOf(binary) || '', before };
    } catch (err) {
      return reasonOf(err);
    }
  }

  private stateOf(
    change: NoteChange,
    title: string,
    binary: Uint8Array
  ): NoteState {
    switch (change.kind) {
      case 'title':
        return { kind: 'title', title, page: pageTitleOf(binary) };
      case 'text': {
        const text = blockTextOf(binary, change.blockId);
        if (!text) throw new CannotEdit('the block is gone or has no text');
        return { kind: 'text', text };
      }
      case 'link':
        return { kind: 'link', blockId: null };
      case 'trash':
        return {
          kind: 'trash',
          trashDate: null,
          revision: docRevision(binary),
        };
    }
  }

  /**
   * The edit worked out against the note as it is: what it will leave, and
   * the update that does it for the edits made inside the note. Null when
   * there is nothing to do.
   */
  private plan(
    change: NoteChange,
    now: NoteState,
    binary: Uint8Array
  ): { after: NoteState; update?: Uint8Array } | null {
    switch (change.kind) {
      case 'title': {
        const after: NoteState = {
          kind: 'title',
          title: change.title,
          page: change.title,
        };
        return isDeepStrictEqual(now, after) ? null : { after };
      }
      case 'text': {
        if (change.find === change.replace) return null;
        const { update, delta } = replaceTextInBlock(
          binary,
          change.blockId,
          change.find,
          change.replace,
          change.occurrence,
          null
        );
        return { after: { kind: 'text', text: delta }, update };
      }
      case 'link': {
        if (linksTo(binary, change.childDocId)) return null;
        const { update, blockId } = appendLink(
          binary,
          change.docId,
          change.childDocId
        );
        return { after: { kind: 'link', blockId }, update };
      }
      case 'trash':
        return { after: { kind: 'trash', trashDate: Date.now() } };
    }
  }

  /**
   * Makes the edit if the note is still as it was in `before`. `intend` is
   * told what the edit will leave just before the write, so that a server
   * stopping between the write and its log entry can tell its own edit from
   * somebody else's: see {@link landed}.
   */
  async apply(
    workspaceId: string,
    change: NoteChange,
    before: NoteState,
    editorId: string,
    intend: (after: NoteState) => Promise<void>
  ): Promise<ApplyResult> {
    let writing: NoteState | null = null;
    try {
      const { title, binary } = await this.note(workspaceId, change.docId);
      if (change.kind === 'link') {
        const child = await this.entry(workspaceId, change.childDocId);
        if (!child || child.trashed) {
          throw new CannotEdit('the note to link is gone or in the trash');
        }
      }
      const now = this.stateOf(change, title, binary);
      if (change.kind === 'title' && !this.plan(change, now, binary)) {
        return { status: 'unchanged' };
      }
      if (!isDeepStrictEqual(now, before)) throw new CannotEdit(CHANGED);
      const planned = this.plan(change, now, binary);
      if (!planned) return { status: 'unchanged' };

      const { after, update } = planned;
      await intend(after);
      writing = after;
      if (change.kind === 'title') {
        await this.writer.updateDocMeta(
          workspaceId,
          change.docId,
          { title: change.title },
          editorId
        );
      } else if (after.kind === 'trash') {
        const trashed = await this.writer.trashDoc(
          workspaceId,
          change.docId,
          editorId,
          after.trashDate ?? undefined
        );
        if (!trashed) return { status: 'unchanged' };
      } else if (update) {
        await this.writer.editDoc(
          workspaceId,
          change.docId,
          () => ({ update }),
          editorId
        );
      }
      return { status: 'applied', after };
    } catch (err) {
      // The write can land and what follows it throw.
      if (writing && (await this.landedOrNot(workspaceId, change, writing))) {
        return { status: 'applied', after: writing };
      }
      return { status: 'failed', reason: reasonOf(err) };
    }
  }

  /** Whether the note holds what an edit left (its `after`, or its `before`). */
  async landed(
    workspaceId: string,
    change: NoteChange,
    state: NoteState
  ): Promise<boolean> {
    if (state.kind === 'trash') {
      const entry = await this.entry(workspaceId, change.docId);
      if (!entry) return false;
      return state.trashDate === null
        ? !entry.trashed
        : entry.trashed && entry.trashDate === state.trashDate;
    }
    const binary = await this.writer.readDocBinary(workspaceId, change.docId);
    if (!binary) return false;
    switch (state.kind) {
      case 'title': {
        const entry = await this.entry(workspaceId, change.docId);
        return (
          entry?.title === state.title && pageTitleOf(binary) === state.page
        );
      }
      case 'text':
        return (
          change.kind === 'text' &&
          isDeepStrictEqual(blockTextOf(binary, change.blockId), state.text)
        );
      case 'link':
        return (
          state.blockId !== null && blockTextOf(binary, state.blockId) !== null
        );
    }
  }

  /** {@link landed}, or false when the note can't be read. */
  private async landedOrNot(
    workspaceId: string,
    change: NoteChange,
    state: NoteState
  ) {
    return await this.landed(workspaceId, change, state).catch(() => false);
  }

  /** Takes the edit back, unless the note was changed there since. */
  async undo(
    workspaceId: string,
    change: NoteChange,
    before: NoteState,
    after: NoteState,
    editorId: string
  ): Promise<UndoResult> {
    try {
      if (before.kind === 'trash' && after.kind === 'trash') {
        const restored =
          after.trashDate !== null &&
          (await this.writer.restoreDoc(
            workspaceId,
            change.docId,
            after.trashDate,
            editorId
          ));
        if (restored) return { status: 'undone' };
        const entry = await this.entry(workspaceId, change.docId);
        return entry && !entry.trashed
          ? { status: 'undone' }
          : { status: 'kept', reason: 'the note was trashed again since' };
      }

      const { binary } = await this.note(workspaceId, change.docId);
      if (before.kind === 'title' && after.kind === 'title') {
        if (await this.landed(workspaceId, change, before)) {
          return { status: 'undone' };
        }
        if (!(await this.landed(workspaceId, change, after))) {
          return { status: 'kept', reason: 'the title was changed since' };
        }
        await this.writer.updateDocMeta(
          workspaceId,
          change.docId,
          { title: before.page ?? before.title },
          editorId
        );
        return { status: 'undone' };
      }

      if (
        change.kind === 'text' &&
        before.kind === 'text' &&
        after.kind === 'text'
      ) {
        if (await this.landed(workspaceId, change, before)) {
          return { status: 'undone' };
        }
        return await this.revert(
          workspaceId,
          change.docId,
          restoreBlockText(binary, change.blockId, before.text, after.text),
          editorId
        );
      }

      if (change.kind === 'link' && after.kind === 'link' && after.blockId) {
        if (!(await this.landed(workspaceId, change, after))) {
          return { status: 'undone' };
        }
        return await this.revert(
          workspaceId,
          change.docId,
          removeLink(binary, after.blockId, change.childDocId),
          editorId
        );
      }
      return { status: 'kept', reason: 'there is no record to undo it from' };
    } catch (err) {
      const back: NoteState =
        after.kind === 'trash' ? { kind: 'trash', trashDate: null } : before;
      if (
        after.kind !== 'link' &&
        (await this.landedOrNot(workspaceId, change, back))
      ) {
        return { status: 'undone' };
      }
      return { status: 'kept', reason: reasonOf(err) };
    }
  }

  private async revert(
    workspaceId: string,
    docId: string,
    reverted: ReturnType<typeof removeLink>,
    editorId: string
  ): Promise<UndoResult> {
    if (!reverted.update) return { status: 'kept', reason: reverted.kept };
    const { update } = reverted;
    await this.writer.editDoc(workspaceId, docId, () => ({ update }), editorId);
    return { status: 'undone' };
  }
}

/** The reason to log. */
function reasonOf(err: unknown): string {
  if (err instanceof CannotEdit || err instanceof BadRequest) {
    return err.message;
  }
  return `the server could not make the change (${
    err instanceof Error ? err.message : String(err)
  })`;
}
