import { Injectable, Logger } from '@nestjs/common';

import {
  BlobNotFound,
  Cache,
  CallMetric,
  CopilotContextFileNotSupported,
  CopilotFailedToGenerateEmbedding,
  EventBus,
  JobQueue,
  mapAnyError,
  NoCopilotProviderAvailable,
  OneDay,
  OnEvent,
  OnJob,
  UserFriendlyError,
} from '../../../base';
import { DocReader } from '../../../core/doc';
import { WorkspaceBlobStorage } from '../../../core/storage';
import { readAllDocIdsFromWorkspaceSnapshot } from '../../../core/utils/blocksuite';
import { EMBEDDING_DIMENSIONS, Models } from '../../../models';
import { CopilotStorage } from '../storage';
import { readStream } from '../utils';
import { CopilotEmbeddingClientService } from './client';
import type { Chunk, DocFragment, EmbeddingCallOptions } from './types';
import { EMBEDDING_PAUSE_KEY, EmbeddingClient, wrongDimensions } from './types';

/** Embedded once before a client's first use, to check its model. */
const PROBE_TEXT = 'NotesGraph embedding check';
/** A check that takes longer than this counts as no answer. */
const PROBE_TIMEOUT_MS = 60_000;
/** How long a paused job waits before checking the model again. */
export const PROBE_RETRY_MS = 60_000;

type Probe = {
  client: EmbeddingClient;
  /** When it started, so a failed one is tried again PROBE_RETRY_MS later. */
  at: number;
  /** Why the model can't be used, or null when it can. */
  failure: Promise<string | null>;
};

@Injectable()
export class CopilotEmbeddingJob {
  private readonly logger = new Logger(CopilotEmbeddingJob.name);
  private readonly workspaceJobAbortController: Map<string, AbortController> =
    new Map();

  private supportEmbedding = false;
  private client: EmbeddingClient | undefined;
  private probe: Probe | undefined;
  /** Why embedding is paused, or null while it runs. */
  private pausedReason: string | null = null;

  constructor(
    private readonly embeddingClients: CopilotEmbeddingClientService,
    private readonly doc: DocReader,
    private readonly event: EventBus,
    private readonly models: Models,
    private readonly queue: JobQueue,
    private readonly storage: CopilotStorage,
    private readonly workspaceStorage: WorkspaceBlobStorage,
    private readonly cache: Cache
  ) {}

  @OnEvent('config.init')
  async onConfigInit() {
    await this.setup();
  }

  @OnEvent('config.changed')
  async onConfigChanged() {
    await this.setup();
  }

  private async setup() {
    this.supportEmbedding =
      await this.models.copilotContext.checkEmbeddingAvailable();
    if (this.supportEmbedding) {
      this.client = await this.embeddingClients.refresh();
    }
  }

  // public this client to allow overriding in tests
  get embeddingClient() {
    return this.client as EmbeddingClient;
  }

  /**
   * The client to embed with, or undefined while embedding is off: the
   * database can't store vectors, or the model failed its check.
   *
   * A model that can't serve this database (it isn't answering, or its
   * vectors are the wrong size) would fail every doc the same way, none of
   * them fixable per doc. So each client embeds a short probe before its
   * first use; if that fails, the job pauses with the reason stored and
   * tries again PROBE_RETRY_MS later, the next time there's work.
   */
  private async readyClient(): Promise<EmbeddingClient | undefined> {
    if (!this.supportEmbedding) return undefined;
    const client = this.embeddingClient;
    if (!client) return undefined;
    let probe = this.probe;
    if (probe?.client !== client) probe = this.startProbe(client);
    let failure = await probe.failure;
    if (
      failure &&
      this.probe === probe &&
      Date.now() - probe.at >= PROBE_RETRY_MS
    ) {
      probe = this.startProbe(client);
      failure = await probe.failure;
    }
    return failure ? undefined : client;
  }

  private startProbe(client: EmbeddingClient): Probe {
    const probe: Probe = {
      client,
      at: Date.now(),
      failure: Promise.resolve(null),
    };
    // Current before it runs, so even a client that throws at once is
    // recorded as this client's result.
    this.probe = probe;
    probe.failure = this.runProbe(client);
    return probe;
  }

  private async runProbe(client: EmbeddingClient): Promise<string | null> {
    let failure: string | null = null;
    try {
      const [probe] = await client.getEmbeddings([PROBE_TEXT], {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        featureKind: 'workspace_indexing',
      });
      if (probe?.embedding?.length !== EMBEDDING_DIMENSIONS) {
        failure = `${client.modelId}: ${wrongDimensions(probe?.embedding?.length)}`;
      }
    } catch (error) {
      failure = this.probeFailure(client, error);
    }
    if (this.probe?.client === client) await this.setPaused(failure);
    return failure;
  }

  /**
   * Why the model can't be used, for the embedding settings to show. A
   * network error is summed up there; the server log keeps its details.
   */
  private probeFailure(client: EmbeddingClient, error: unknown): string {
    if (error instanceof CopilotFailedToGenerateEmbedding) {
      return `${client.modelId}: ${error.data.message}`;
    }
    if (error instanceof UserFriendlyError) return error.message;
    this.logger.warn(`Embedding check for ${client.modelId} failed`, error);
    return `${client.modelId} didn't answer the embedding check`;
  }

  /** Store why embedding is paused (or that it isn't) for every process. */
  private async setPaused(reason: string | null) {
    if (reason && reason !== this.pausedReason) {
      this.logger.warn(`Embedding paused: ${reason}`);
    } else if (!reason && this.pausedReason) {
      this.logger.log('Embedding resumed: the model passed its check');
    }
    this.pausedReason = reason;
    if (reason) {
      await this.cache.set(EMBEDDING_PAUSE_KEY, reason);
    } else {
      await this.cache.delete(EMBEDDING_PAUSE_KEY);
    }
  }

  /**
   * The model's provider went away mid-run (the probe passed before): every
   * doc would now fail the same way. Pause as a failed probe would.
   */
  private async pauseForMissingProvider(error: NoCopilotProviderAvailable) {
    const client = this.embeddingClient;
    if (!client || this.pausedReason) return;
    this.probe = {
      client,
      at: Date.now(),
      failure: Promise.resolve(error.message),
    };
    await this.setPaused(error.message);
  }

  /** While paused, tell a chat context its item failed, and why. */
  private get pauseError() {
    return this.pausedReason ?? 'Embedding is paused';
  }

  @CallMetric('ai', 'addFileEmbeddingQueue')
  async addFileEmbeddingQueue(
    file: Jobs['copilot.embedding.files'],
    options?: { priority?: number }
  ) {
    if (!this.supportEmbedding) return;

    await this.queue.add('copilot.embedding.files', file, {
      priority: options?.priority,
    });
  }

  @CallMetric('ai', 'addBlobEmbeddingQueue')
  async addBlobEmbeddingQueue(blob: Jobs['copilot.embedding.blobs']) {
    if (!this.supportEmbedding) return;

    await this.queue.add('copilot.embedding.blobs', blob);
  }

  @OnEvent('workspace.doc.embedding')
  async addDocEmbeddingQueue(
    docs: Events['workspace.doc.embedding'],
    options?: { contextId: string; priority: number }
  ) {
    if (!this.supportEmbedding) return;

    for (const { workspaceId, docId } of docs) {
      const jobId = `workspace:embedding:${workspaceId}:${docId}`;
      const job = await this.queue.get(jobId, 'copilot.embedding.docs');
      // if the job exists and is older than 5 minute, remove it
      if (job && job.timestamp + 5 * 60 * 1000 < Date.now()) {
        this.logger.verbose(`Removing old embedding job ${jobId}`);
        await this.queue.remove(jobId, 'copilot.embedding.docs');
      }

      await this.queue.add(
        'copilot.embedding.docs',
        {
          contextId: options?.contextId,
          workspaceId,
          docId,
        },
        {
          jobId: `workspace:embedding:${workspaceId}:${docId}`,
          priority: options?.priority ?? 1,
          timestamp: Date.now(),
        }
      );
    }
  }

  @OnEvent('workspace.updated')
  async onWorkspaceConfigUpdate({
    id,
    enableDocEmbedding,
  }: Events['workspace.updated']) {
    // trigger workspace embedding
    this.event.emit('workspace.embedding', {
      workspaceId: id,
      enableDocEmbedding,
    });
  }

  @OnEvent('workspace.embedding')
  async addWorkspaceEmbeddingQueue({
    workspaceId,
    enableDocEmbedding,
  }: Events['workspace.embedding']) {
    if (!this.supportEmbedding || !this.embeddingClient) return;

    if (enableDocEmbedding === undefined) {
      enableDocEmbedding =
        await this.models.workspace.allowEmbedding(workspaceId);
    }

    if (enableDocEmbedding) {
      // Paused: don't queue every doc just for each to be skipped.
      if (!(await this.readyClient())) return;
      const toBeEmbedDocIds =
        await this.models.copilotWorkspace.findDocsToEmbed(
          workspaceId,
          this.embeddingClient.modelId
        );
      if (!toBeEmbedDocIds.length) {
        return;
      }
      // filter out trashed docs
      const rootSnapshot = await this.models.doc.getSnapshot(
        workspaceId,
        workspaceId
      );
      if (!rootSnapshot) {
        this.logger.warn(
          `Root snapshot for workspace ${workspaceId} not found, skipping embedding.`
        );
        return;
      }
      const allDocIds = new Set(
        readAllDocIdsFromWorkspaceSnapshot(rootSnapshot.blob)
      );
      this.logger.log(
        `Trigger embedding for ${toBeEmbedDocIds.length} docs in workspace ${workspaceId}`
      );
      const finalToBeEmbedDocIds = toBeEmbedDocIds.filter(docId =>
        allDocIds.has(docId)
      );
      for (const docId of finalToBeEmbedDocIds) {
        await this.queue.add(
          'copilot.embedding.docs',
          {
            workspaceId,
            docId,
          },
          {
            jobId: `workspace:embedding:${workspaceId}:${docId}`,
            priority: 1,
          }
        );
      }
    } else {
      const controller = this.workspaceJobAbortController.get(workspaceId);
      if (controller) {
        controller.abort();
        this.workspaceJobAbortController.delete(workspaceId);
      }
    }
  }

  @OnJob('copilot.embedding.updateDoc')
  async addDocEmbeddingQueueFromEvent(
    doc: Jobs['copilot.embedding.updateDoc']
  ) {
    if (!this.supportEmbedding || !this.embeddingClient) return;

    await this.queue.add(
      'copilot.embedding.docs',
      {
        workspaceId: doc.workspaceId,
        docId: doc.docId,
      },
      {
        jobId: `workspace:embedding:${doc.workspaceId}:${doc.docId}`,
        priority: 2,
      }
    );
  }

  @OnJob('copilot.embedding.deleteDoc')
  async deleteDocEmbeddingQueueFromEvent(
    doc: Jobs['copilot.embedding.deleteDoc']
  ) {
    await this.queue.remove(
      `workspace:embedding:${doc.workspaceId}:${doc.docId}`,
      'copilot.embedding.docs'
    );
    // No client: embedding was never set up here, so there's nothing to clear.
    if (!this.embeddingClient) return;
    await this.models.copilotContext.deleteWorkspaceEmbedding(
      doc.workspaceId,
      doc.docId,
      this.embeddingClient.modelId
    );
  }

  private async readCopilotBlob(
    userId: string,
    workspaceId: string,
    blobId: string,
    fileName: string
  ) {
    const { body } = await this.storage.get(userId, workspaceId, blobId);
    if (!body) throw new BlobNotFound({ spaceId: workspaceId, blobId });
    const buffer = await readStream(body);
    return new File([buffer], fileName);
  }

  private async readWorkspaceBlob(
    workspaceId: string,
    blobId: string,
    fileName: string
  ) {
    const { body } = await this.workspaceStorage.get(workspaceId, blobId);
    if (!body) throw new BlobNotFound({ spaceId: workspaceId, blobId });
    const buffer = await readStream(body);
    return new File([buffer], fileName);
  }

  private workspaceIndexingOptions(
    workspaceId: string,
    signal?: AbortSignal,
    userId?: string
  ): EmbeddingCallOptions {
    return {
      workspaceId,
      userId,
      signal,
      featureKind: 'workspace_indexing',
    };
  }

  @OnJob('copilot.embedding.files')
  async embedPendingFile({
    userId,
    workspaceId,
    contextId,
    blobId,
    fileId,
    fileName,
  }: Jobs['copilot.embedding.files']) {
    if (!(await this.readyClient())) {
      if (this.pausedReason) {
        this.event.emit('workspace.file.embed.failed', {
          contextId,
          workspaceId,
          fileId,
          error: this.pauseError,
        });
      }
      return;
    }

    try {
      const file = await this.readCopilotBlob(
        userId,
        workspaceId,
        blobId,
        fileName
      );

      // no need to check if embeddings is empty, will throw internally
      const chunks = await this.embeddingClient.getFileChunks(file);
      const total = chunks.reduce((acc, c) => acc + c.length, 0);

      for (const chunk of chunks) {
        const embeddings = await this.embeddingClient.generateEmbeddings(
          chunk,
          this.workspaceIndexingOptions(workspaceId, undefined, userId)
        );
        if (contextId) {
          // for context files
          await this.models.copilotContext.insertFileEmbedding(
            contextId,
            fileId,
            embeddings,
            this.embeddingClient.modelId
          );
        } else {
          // for workspace files
          await this.models.copilotWorkspace.insertFileEmbeddings(
            workspaceId,
            fileId,
            embeddings,
            this.embeddingClient.modelId
          );
        }
      }

      this.event.emit('workspace.file.embed.finished', {
        contextId,
        workspaceId,
        fileId,
        chunkSize: total,
      });
    } catch (error: any) {
      this.event.emit('workspace.file.embed.failed', {
        contextId,
        workspaceId,
        fileId,
        error: mapAnyError(error).message,
      });

      // passthrough error to job queue
      throw error;
    }
  }

  @OnJob('copilot.embedding.blobs')
  async embedPendingBlob({
    workspaceId,
    contextId,
    blobId,
  }: Jobs['copilot.embedding.blobs']) {
    if (!(await this.readyClient())) {
      if (this.pausedReason && contextId) {
        this.event.emit('workspace.blob.embed.failed', {
          contextId,
          blobId,
          error: this.pauseError,
        });
      }
      return;
    }

    try {
      const file = await this.readWorkspaceBlob(workspaceId, blobId, 'blob');

      const chunks = await this.embeddingClient.getFileChunks(file);
      const total = chunks.reduce((acc, c) => acc + c.length, 0);

      for (const chunk of chunks) {
        const embeddings = await this.embeddingClient.generateEmbeddings(
          chunk,
          this.workspaceIndexingOptions(workspaceId)
        );
        await this.models.copilotWorkspace.insertBlobEmbeddings(
          workspaceId,
          blobId,
          embeddings,
          this.embeddingClient.modelId
        );
      }

      if (contextId) {
        this.event.emit('workspace.blob.embed.finished', {
          contextId,
          blobId,
          chunkSize: total,
        });
      }
    } catch (error: any) {
      if (contextId) {
        this.event.emit('workspace.blob.embed.failed', {
          contextId,
          blobId,
          error: mapAnyError(error).message,
        });
      }

      throw error;
    }
  }

  private async getDocFragment(
    workspaceId: string,
    docId: string
  ): Promise<DocFragment | null> {
    const docContent = await this.doc.getFullDocContent(workspaceId, docId);
    const authors = await this.models.doc.getAuthors(workspaceId, docId);
    if (docContent && authors) {
      const { title, summary } = docContent;
      const { createdAt, updatedAt, createdByUser, updatedByUser } = authors;
      return {
        title: title || 'Untitled',
        summary,
        createdAt: createdAt.toDateString(),
        updatedAt: updatedAt.toDateString(),
        createdBy: createdByUser?.name,
        updatedBy: updatedByUser?.name,
      };
    }
    return null;
  }

  /**
   * Embed a doc one chunk at a time, saving each as it's done, so a long doc
   * isn't one request that can time out and lose all its work. Chunks this
   * model already saved with the same content (a run cut short) are skipped.
   * Returns false if the workspace's embedding was stopped partway.
   */
  private async embedDocChunks(
    workspaceId: string,
    docId: string,
    fragment: DocFragment,
    signal: AbortSignal
  ): Promise<boolean> {
    if (!this.embeddingClient) return false;
    const model = this.embeddingClient.modelId;
    const file = new File(
      [fragment.summary],
      `${fragment.title || 'Untitled'}.md`
    );
    const chunks = this.formatDocChunks(
      (await this.embeddingClient.getFileChunks(file, signal)).flat(),
      fragment
    );
    const saved = await this.models.copilotContext.getWorkspaceChunks(
      workspaceId,
      docId,
      model
    );
    const options = this.workspaceIndexingOptions(workspaceId, signal);
    for (const chunk of chunks) {
      if (saved.get(chunk.index) === chunk.content) continue;
      if (signal.aborted) return false;
      const embeddings = await this.embeddingClient.generateEmbeddings(
        [chunk],
        options
      );
      await this.models.copilotContext.insertWorkspaceEmbedding(
        workspaceId,
        docId,
        embeddings,
        { model, pending: true }
      );
    }
    await this.models.copilotContext.finishWorkspaceEmbedding(
      workspaceId,
      docId,
      chunks.map(chunk => chunk.index)
    );
    return true;
  }

  private formatDocChunks(chunks: Chunk[], fragment: DocFragment): Chunk[] {
    return chunks.map(chunk => ({
      index: chunk.index,
      content: [
        `Title: ${fragment.title}`,
        `Created at: ${fragment.createdAt}`,
        `Updated at: ${fragment.updatedAt}`,
        fragment.createdBy ? `Created by: ${fragment.createdBy}` : undefined,
        fragment.updatedBy ? `Updated by: ${fragment.updatedBy}` : undefined,
        chunk.content,
      ]
        .filter(Boolean)
        .join('\n'),
    }));
  }

  private getWorkspaceSignal(workspaceId: string) {
    let controller = this.workspaceJobAbortController.get(workspaceId);
    if (!controller) {
      controller = new AbortController();
      this.workspaceJobAbortController.set(workspaceId, controller);
    }
    return controller.signal;
  }

  private normalize(s: string) {
    return s.replaceAll(/[\p{White_Space}]+/gu, '');
  }

  @OnJob('copilot.embedding.docs')
  async embedPendingDocs({
    contextId,
    workspaceId,
    docId,
  }: Jobs['copilot.embedding.docs']) {
    if (!(await this.readyClient())) {
      if (this.pausedReason && contextId) {
        this.event.emit('workspace.doc.embed.failed', { contextId, docId });
      }
      return;
    }
    if (workspaceId === docId || docId.includes('$')) return;
    const signal = this.getWorkspaceSignal(workspaceId);
    const model = this.embeddingClient.modelId;

    try {
      const hasNewDoc = await this.models.doc.exists(
        workspaceId,
        docId.split(':space:')[1] || ''
      );
      const needEmbedding =
        await this.models.copilotWorkspace.checkDocNeedEmbedded(
          workspaceId,
          docId,
          model
        );
      this.logger.debug(
        `Check if doc ${docId} in workspace ${workspaceId} needs embedding: ${needEmbedding}`
      );
      if (needEmbedding) {
        if (signal.aborted) {
          this.logger.debug(
            `Doc ${docId} in workspace ${workspaceId} is aborted, skipping embedding.`
          );
          return;
        }
        // if doc id deprecated, skip embedding and fulfill empty embedding
        const fragment = !hasNewDoc
          ? await this.getDocFragment(workspaceId, docId)
          : undefined;
        if (!hasNewDoc && fragment) {
          // fast fall for empty doc, journal is easily to create a empty doc
          if (fragment.summary.trim()) {
            // Only what this model embedded counts: chunks another model
            // made can't be searched with this one's vectors.
            const existsContent =
              await this.models.copilotContext.getWorkspaceContent(
                workspaceId,
                docId,
                { model }
              );
            if (
              existsContent &&
              this.normalize(existsContent) === this.normalize(fragment.summary)
            ) {
              this.logger.debug(
                `Doc ${docId} in workspace ${workspaceId} has no content change, skipping embedding.`
              );
              if (contextId) {
                this.event.emit('workspace.doc.embed.finished', {
                  contextId,
                  docId,
                });
              }
              return;
            }

            const finished = await this.embedDocChunks(
              workspaceId,
              docId,
              fragment,
              signal
            );
            if (!finished) return;
            this.logger.debug(
              `Doc ${docId} in workspace ${workspaceId} has summary, embedding done.`
            );
          } else {
            // for empty doc, insert empty embedding
            this.logger.debug(
              `Doc ${docId} in workspace ${workspaceId} has no summary, fulfilling empty embedding.`
            );
            await this.models.copilotContext.fulfillEmptyEmbedding(
              workspaceId,
              docId,
              model
            );
          }
        } else {
          this.logger.debug(
            `Doc ${docId} in workspace ${workspaceId} has no fragment, fulfilling empty embedding.`
          );
          await this.models.copilotContext.fulfillEmptyEmbedding(
            workspaceId,
            docId,
            model
          );
        }
      }
      if (contextId) {
        this.event.emit('workspace.doc.embed.finished', {
          contextId,
          docId,
        });
      }
    } catch (error: any) {
      if (contextId) {
        this.event.emit('workspace.doc.embed.failed', {
          contextId,
          docId,
        });
      }
      if (error instanceof NoCopilotProviderAvailable) {
        await this.pauseForMissingProvider(error);
        return;
      }
      if (
        error instanceof CopilotContextFileNotSupported &&
        error.message.includes('no content found')
      ) {
        this.logger.debug(
          `Doc ${docId} in workspace ${workspaceId} has no content, fulfilling empty embedding.`
        );
        // if the doc is empty, we still need to fulfill the embedding
        await this.models.copilotContext.fulfillEmptyEmbedding(
          workspaceId,
          docId,
          model
        );
        return;
      }

      // log error and skip the job
      this.logger.error(
        `Error embedding doc ${docId} in workspace ${workspaceId}`,
        error
      );
    }
  }

  @OnJob('copilot.embedding.cleanupTrashedDocEmbeddings')
  async cleanupTrashedDocEmbeddings({
    workspaceId,
  }: Jobs['copilot.embedding.cleanupTrashedDocEmbeddings']) {
    // No client: embedding was never set up here, so there's nothing to clear.
    if (!this.embeddingClient) return;
    const workspace = await this.models.workspace.get(workspaceId);
    if (!workspace) {
      this.logger.warn(`workspace ${workspaceId} not found`);
      return;
    }

    const oneMonthAgo = new Date(Date.now() - OneDay * 30);
    const snapshot = await this.models.doc.getSnapshot(
      workspaceId,
      workspaceId
    );
    if (!snapshot) {
      // maybe local workspace or empty workspace
      this.logger.verbose(`workspace root snapshot ${workspaceId} not found`);
      // mark last check time to avoid repeated checking
      await this.models.workspace.update(
        workspaceId,
        { lastCheckEmbeddings: new Date() },
        false
      );

      return;
    } else if (
      // always check if never cleared
      workspace.lastCheckEmbeddings > new Date(0) &&
      snapshot.updatedAt < oneMonthAgo
    ) {
      this.logger.verbose(
        `workspace ${workspaceId} is too old, skipping embeddings cleanup`
      );
      await this.models.workspace.update(
        workspaceId,
        { lastCheckEmbeddings: new Date() },
        false
      );
      return;
    }

    const [docIdsInEmbedding, docIdsInSnapshots] = await Promise.all([
      this.models.copilotContext.listWorkspaceDocEmbedding(workspaceId),
      this.models.copilotWorkspace.listEmbeddableDocIds(workspaceId),
    ]);

    if (!docIdsInEmbedding.length && !docIdsInSnapshots.length) {
      this.logger.verbose(
        `No doc embeddings and snapshots found in workspace ${workspaceId}, skipping cleanup`
      );
      await this.models.workspace.update(
        workspaceId,
        { lastCheckEmbeddings: new Date() },
        false
      );
      return;
    }

    const docIdsInWorkspace = readAllDocIdsFromWorkspaceSnapshot(snapshot.blob);
    const docIdsInWorkspaceSet = new Set(docIdsInWorkspace);

    const deletedDocIds = new Set(
      [...docIdsInEmbedding, ...docIdsInSnapshots].filter(
        docId => !docIdsInWorkspaceSet.has(docId)
      )
    );
    for (const docId of deletedDocIds) {
      const isPlaceholder = await this.models.copilotWorkspace.hasPlaceholder(
        workspaceId,
        docId
      );
      if (isPlaceholder) continue;
      await this.models.copilotContext.deleteWorkspaceEmbedding(
        workspaceId,
        docId,
        this.embeddingClient.modelId
      );
    }

    await this.models.workspace.update(
      workspaceId,
      { lastCheckEmbeddings: new Date() },
      false
    );
  }

  @OnEvent('workspace.updated')
  async onWorkspaceUpdated({ id }: Events['workspace.updated']) {
    if (!this.supportEmbedding) return;

    await this.queue.add('copilot.embedding.cleanupTrashedDocEmbeddings', {
      workspaceId: id,
    });
  }
}
