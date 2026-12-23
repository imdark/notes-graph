import { Logger } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import {
  applyUpdate,
  diffUpdate,
  Doc,
  encodeStateAsUpdate,
  encodeStateVector,
  encodeStateVectorFromUpdate,
  UndoManager,
} from 'yjs';

import { CallMetric } from '../../../base';
import { applyUpdatesWithNative, mergeUpdatesWithYjs } from '../merge-updates';
import { Connection } from './connection';
import { SingletonLocker } from './lock';

async function nativeApplyUpdates(updates: Uint8Array[]): Promise<Uint8Array> {
  return applyUpdatesWithNative(updates, 'doc.storage.squash.native');
}

async function yjsMergeUpdates(updates: Uint8Array[]): Promise<Uint8Array> {
  return mergeUpdatesWithYjs(updates, 'doc.storage.squash.yjs');
}

export interface DocRecord {
  spaceId: string;
  docId: string;
  bin: Uint8Array;
  timestamp: number;
  editor?: string;
}

export interface DocDiff {
  missing: Uint8Array;
  state: Uint8Array;
  timestamp: number;
}

export interface DocUpdate {
  bin: Uint8Array;
  timestamp: number;
  editor?: string;
}

export interface HistoryFilter {
  before?: number;
  limit?: number;
}

export interface Editor {
  name: string;
  avatarUrl: string | null;
}

export interface DocStorageOptions {
  mergeUpdates?: (updates: Uint8Array[]) => Promise<Uint8Array> | Uint8Array;
}

export abstract class DocStorageAdapter extends Connection {
  private readonly locker = new SingletonLocker();
  protected readonly logger = new Logger(DocStorageAdapter.name);

  constructor(
    protected readonly options: DocStorageOptions = {
      mergeUpdates: yjsMergeUpdates,
    }
  ) {
    super();
  }

  // open apis
  isEmptyBin(bin: Uint8Array): boolean {
    return (
      bin.length === 0 ||
      // 0x0 for state vector
      (bin.length === 1 && bin[0] === 0) ||
      // 0x00 for update
      (bin.length === 2 && bin[0] === 0 && bin[1] === 0)
    );
  }

  async getDoc(spaceId: string, docId: string): Promise<DocRecord | null> {
    const lock = await this.lockDocForUpdate(spaceId, docId).catch(() => null);
    if (!lock) {
      // Another writer holds the doc (the job that merges its pending updates,
      // most often, on a doc as busy as a workspace's root): reading it need
      // not wait for that. Its updates are merged here without being saved;
      // the writer saves them.
      return await this.readDocUnlocked(spaceId, docId);
    }
    await using _lock = lock;

    const snapshot = await this.getDocSnapshot(spaceId, docId);
    const updates = await this.getDocUpdates(spaceId, docId);

    if (updates.length) {
      const docUpdate = await this.squash(
        snapshot ? [snapshot, ...updates] : updates
      );
      try {
        return await this.squashUpdatesToSnapshot(
          spaceId,
          docId,
          updates,
          snapshot,
          docUpdate
        );
      } catch (error) {
        // The merge could not be saved (the database was too busy to start its
        // transaction, most often): the doc is still read as merged, and its
        // updates stay pending for the next merge to save.
        this.logger.warn(
          `Could not save the merged doc, read it unsaved, spaceId: ${spaceId}, docId: ${docId}: ${error instanceof Error ? error.message : String(error)}`
        );
        const { bin, timestamp, editor } = docUpdate;
        return { spaceId, docId, bin, timestamp, editor };
      }
    }

    return snapshot;
  }

  /** The doc as it is now, its pending updates merged in memory only. */
  private async readDocUnlocked(
    spaceId: string,
    docId: string
  ): Promise<DocRecord | null> {
    this.logger.verbose(
      `Reading doc without its lock (held by another writer), spaceId: ${spaceId}, docId: ${docId}`
    );
    const snapshot = await this.getDocSnapshot(spaceId, docId);
    const updates = await this.getDocUpdates(spaceId, docId);
    if (!updates.length) return snapshot;
    const { bin, timestamp, editor } = await this.squash(
      snapshot ? [snapshot, ...updates] : updates
    );
    return { spaceId, docId, bin, timestamp, editor };
  }

  /// get final binary only but not updating the snapshot in database
  async getDocBinNative(
    spaceId: string,
    docId: string
  ): Promise<Uint8Array | undefined> {
    // (It saves nothing: with the doc held by another writer, it is read as it is.)
    await using _lock = await this.lockDocForUpdate(spaceId, docId).catch(
      () => null
    );

    const snapshot = await this.getDocSnapshot(spaceId, docId);
    const updates = await this.getDocUpdates(spaceId, docId);

    if (updates.length) {
      const docUpdate = await this.squash(
        snapshot ? [snapshot, ...updates] : updates,
        nativeApplyUpdates
      );
      return docUpdate.bin;
    }

    return snapshot?.bin;
  }

  @Transactional<TransactionalAdapterPrisma>({ timeout: 60000 })
  private async squashUpdatesToSnapshot(
    spaceId: string,
    docId: string,
    updates: DocUpdate[],
    snapshot: DocRecord | null,
    finalUpdate: DocUpdate
  ) {
    this.logger.verbose(
      `Squashing updates, spaceId: ${spaceId}, docId: ${docId}, updates: ${updates.length}`
    );

    const { bin, timestamp, editor } = finalUpdate;
    const newSnapshot: DocRecord = {
      spaceId,
      docId,
      bin,
      timestamp,
      editor,
    };

    const success = await this.setDocSnapshot(newSnapshot);

    // if there is old snapshot, create a new history record
    if (success && snapshot) {
      await this.createDocHistory(snapshot);
    }

    // always mark updates as merged unless throws
    const count = await this.markUpdatesMerged(spaceId, docId, updates);
    this.logger.verbose(
      `Marked ${count} updates as merged, spaceId: ${spaceId}, docId: ${docId}, timestamp: ${timestamp}`
    );

    return newSnapshot;
  }

  async getDocDiff(
    spaceId: string,
    docId: string,
    stateVector?: Uint8Array
  ): Promise<DocDiff | null> {
    const doc = await this.getDoc(spaceId, docId);

    if (!doc) {
      return null;
    }

    const missing = stateVector ? diffUpdate(doc.bin, stateVector) : doc.bin;
    const state = encodeStateVectorFromUpdate(doc.bin);

    return {
      missing,
      state,
      timestamp: doc.timestamp,
    };
  }

  abstract pushDocUpdates(
    spaceId: string,
    docId: string,
    updates: Uint8Array[],
    editorId?: string
  ): Promise<number>;

  abstract deleteDoc(spaceId: string, docId: string): Promise<void>;
  abstract deleteSpace(spaceId: string): Promise<void>;
  async rollbackDoc(
    spaceId: string,
    docId: string,
    timestamp: number,
    editorId?: string
  ): Promise<void> {
    await using _lock = await this.lockDocForUpdate(spaceId, docId);
    const toSnapshot = await this.getDocHistory(spaceId, docId, timestamp);
    if (!toSnapshot) {
      throw new Error('Can not find the version to rollback to.');
    }

    const fromSnapshot = await this.getDocSnapshot(spaceId, docId);

    if (!fromSnapshot) {
      throw new Error('Can not find the current version of the doc.');
    }

    const change = this.generateChangeUpdate(fromSnapshot.bin, toSnapshot.bin);
    await this.pushDocUpdates(spaceId, docId, [change], editorId);
    // force create a new history record after rollback
    await this.createDocHistory(fromSnapshot, true);
  }

  abstract getSpaceDocTimestamps(
    spaceId: string,
    after?: number
  ): Promise<Record<string, number> | null>;
  abstract listDocHistories(
    spaceId: string,
    docId: string,
    query: { skip?: number; limit?: number }
  ): Promise<{ timestamp: number; editor: Editor | null }[]>;
  abstract getDocHistory(
    spaceId: string,
    docId: string,
    timestamp: number
  ): Promise<DocRecord | null>;

  // api for internal usage
  protected abstract getDocSnapshot(
    spaceId: string,
    docId: string
  ): Promise<DocRecord | null>;
  protected abstract setDocSnapshot(snapshot: DocRecord): Promise<boolean>;
  protected abstract getDocUpdates(
    spaceId: string,
    docId: string
  ): Promise<DocUpdate[]>;
  protected abstract markUpdatesMerged(
    spaceId: string,
    docId: string,
    updates: DocUpdate[]
  ): Promise<number>;

  protected abstract createDocHistory(
    snapshot: DocRecord,
    force?: boolean
  ): Promise<boolean>;

  @CallMetric('doc', 'squash')
  protected async squash(
    updates: DocUpdate[],
    merge?: (updates: Uint8Array[]) => Promise<Uint8Array>
  ): Promise<DocUpdate> {
    const mergeFn = merge ?? this.options?.mergeUpdates ?? yjsMergeUpdates;
    const lastUpdate = updates.at(-1);
    if (!lastUpdate) {
      throw new Error('No updates to be squashed.');
    }

    // fast return
    if (updates.length === 1) {
      return lastUpdate;
    }

    const finalUpdate = await mergeFn(updates.map(u => u.bin));

    return {
      bin: finalUpdate,
      timestamp: lastUpdate.timestamp,
      editor: lastUpdate.editor,
    };
  }

  protected async lockDocForUpdate(
    spaceId: string,
    docId: string
  ): Promise<AsyncDisposable> {
    return this.locker.lock(`workspace:${spaceId}:update`, docId);
  }

  protected generateChangeUpdate(newerBin: Uint8Array, olderBin: Uint8Array) {
    const newerDoc = new Doc();
    applyUpdate(newerDoc, newerBin);
    const olderDoc = new Doc();
    applyUpdate(olderDoc, olderBin);

    const newerState = encodeStateVector(newerDoc);
    const olderState = encodeStateVector(olderDoc);

    const diff = encodeStateAsUpdate(newerDoc, olderState);

    const undoManager = new UndoManager(Array.from(newerDoc.share.values()));

    applyUpdate(olderDoc, diff);

    undoManager.undo();

    return encodeStateAsUpdate(olderDoc, newerState);
  }
}
