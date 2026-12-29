import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { BadRequest, NoCopilotProviderAvailable, NotFound } from '../../base';
import { DocReader, DocWriter } from '../../core/doc';
import {
  dropDeadCitations,
  editClaims,
  LIVING_ANSWER_TAG,
  type LivingAnswer,
  readLivingAnswer,
} from '../../core/doc/living-answer';
import { rootDocEntries } from '../../core/doc/root-entries';
import { PermissionAccess } from '../../core/permission';
import { CopilotContextService } from '../copilot/context/service';
import { fuseRanked } from '../copilot/mcp/rrf';
import {
  buildStructuredResponseFromSchemaJson,
  type RequiredStructuredOutputContract,
} from '../copilot/runtime/contracts';
import { PromptRuntime } from '../copilot/runtime/prompt-runtime';
import { tokenList } from '../copilot/search-filter';
import { IndexerService } from '../indexer';
import { SearchTable } from '../indexer/tables';
import { SearchQueryOccur, SearchQueryType } from '../indexer/types';
import {
  ANSWER_SCHEMA,
  answerContent,
  answerInput,
  MAX_SOURCES,
  parseAnswerReply,
  questionTerms,
  type SourceNote,
} from './answer';

const PROMPT = 'Answer a standing question from notes';
/** Living answers looked up per workspace. */
const MAX_LIVING = 200;
const SEARCH_LIMIT = 20;
/** Unusable replies in a row before waiting for the notes to change. */
const MAX_FAILURES = 3;
/** An agent conversation wf publishes: "2026-12-28 PERSONAL-605 · 21041ec9". */
const CONVERSATION_TITLE = /^\d{4}-\d{2}-\d{2} .* · [0-9a-f]{8}$/;

export interface RefreshResult {
  docId: string;
  question: string;
  /**
   * 'unchanged': nothing it reads has changed, so the model wasn't asked.
   * 'answered': the model was asked. 'invalid': its reply could not be used.
   * 'busy': another refresh of this note is under way.
   */
  status: 'unchanged' | 'answered' | 'invalid' | 'busy';
  added: number;
  replaced: number;
  removed: number;
  /** Claims taken out because every note they cite was deleted. */
  retracted: number;
}

/**
 * Keeps living answer notes (core/doc/living-answer.ts) current. One refresh
 * drops the claims whose cited notes were deleted, then, when the question
 * or what the related notes say has changed since the last one, has a model
 * edit the claims (answer.ts). The automation made from the "Keep living
 * answers current" template calls it for each such note, as its creator, so
 * an answer draws only on notes that person can read.
 */
@Injectable()
export class LivingAnswerService {
  private readonly logger = new Logger(LivingAnswerService.name);
  private readonly refreshing = new Set<string>();
  private contract: RequiredStructuredOutputContract | undefined;

  constructor(
    private readonly reader: DocReader,
    private readonly writer: DocWriter,
    private readonly ac: PermissionAccess,
    private readonly indexer: IndexerService,
    private readonly ref: ModuleRef
  ) {}

  /** The living answer notes `userId` can edit. */
  async list(workspaceId: string, userId: string) {
    const live = await this.liveDocs(workspaceId);
    const tagged = (await this.taggedDocs(workspaceId)).filter(id =>
      live.has(id)
    );
    const editable = await this.ac
      .user(userId)
      .workspace(workspaceId)
      .docs(
        tagged.map(docId => ({ docId })),
        'Doc.Update'
      );
    const found: { docId: string; title: string; question: string }[] = [];
    for (const { docId } of editable) {
      const answer = await this.read(workspaceId, docId);
      if (!answer) continue;
      const title = live.get(docId) ?? '';
      found.push({ docId, title, question: answer.question });
    }
    return found;
  }

  async refresh(
    workspaceId: string,
    docId: string,
    userId: string
  ): Promise<RefreshResult> {
    const answer = await this.read(workspaceId, docId);
    if (!answer) {
      throw new BadRequest(
        `Not a living answer: its first line has to be a question tagged #${LIVING_ANSWER_TAG}`
      );
    }
    const result: RefreshResult = {
      docId,
      question: answer.question,
      status: 'busy',
      added: 0,
      replaced: 0,
      removed: 0,
      retracted: 0,
    };
    const key = `${workspaceId}/${docId}`;
    if (this.refreshing.has(key)) return result;
    this.refreshing.add(key);
    try {
      await this.run(workspaceId, docId, userId, answer, result);
    } finally {
      this.refreshing.delete(key);
    }
    this.logger.log(
      `living answer ${key}: ${result.status}, +${result.added} ~${result.replaced} -${result.removed}, ${result.retracted} retracted`
    );
    return result;
  }

  private async run(
    workspaceId: string,
    docId: string,
    userId: string,
    answer: LivingAnswer,
    result: RefreshResult
  ) {
    const live = await this.liveDocs(workspaceId);
    // The note itself is live, so a list without it was not read in full, and
    // every citation would look deleted.
    if (!live.has(docId)) throw new NotFound('Note not found, or in the trash');
    if (answer.claims.some(claim => claim.cites.some(id => !live.has(id)))) {
      const { removed } = await this.writer.editDoc(
        workspaceId,
        docId,
        binary => dropDeadCitations(binary, id => live.has(id)),
        userId
      );
      result.retracted = removed;
      answer = (await this.read(workspaceId, docId)) ?? answer;
    }

    const notes = await this.relatedNotes(
      workspaceId,
      docId,
      userId,
      answer,
      live
    );
    const input = answerInput(answer.question, answer.claims, notes);
    const last = await this.writer.livingAnswerState(workspaceId, docId);
    const failures = last?.inputHash === input.hash ? last.failures : 0;
    if (
      !input.sources.length ||
      (last?.inputHash === input.hash &&
        (failures === 0 || failures >= MAX_FAILURES))
    ) {
      result.status = 'unchanged';
      return;
    }

    const { value } = await this.promptRuntime().runStructured(
      PROMPT,
      {
        content: answerContent(
          input,
          answer.claims,
          new Date().toISOString().slice(0, 10)
        ),
      },
      {
        responseContract: this.responseContract(),
        providerOptions: { user: userId, workspace: workspaceId },
      }
    );
    const reply = parseAnswerReply(value, answer.claims, input);
    if ('invalid' in reply) {
      this.logger.warn(
        `living answer ${workspaceId}/${docId}: invalid reply, nothing changed (${reply.invalid})`
      );
      result.status = 'invalid';
      await this.writer.setLivingAnswerState(
        workspaceId,
        docId,
        { inputHash: input.hash, failures: failures + 1 },
        userId
      );
      return;
    }
    if (reply.unproven) {
      this.logger.log(
        `living answer ${workspaceId}/${docId}: left out ${reply.unproven} edit(s) no note backs`
      );
    }
    result.status = 'answered';
    if (reply.edits.length) {
      const { applied } = await this.writer.editDoc(
        workspaceId,
        docId,
        binary => editClaims(binary, reply.edits),
        userId
      );
      result.added = applied.append;
      result.replaced = applied.replace;
      result.removed = applied.remove;
    }
    // Which notes are cited decides which are read, so the next refresh is
    // compared with what these claims would read, not what the old ones did.
    const now = (await this.read(workspaceId, docId)) ?? answer;
    await this.writer.setLivingAnswerState(
      workspaceId,
      docId,
      {
        inputHash: answerInput(answer.question, now.claims, notes).hash,
        failures: 0,
      },
      userId
    );
  }

  private async read(workspaceId: string, docId: string) {
    const binary = await this.writer.readDocBinary(workspaceId, docId);
    return binary ? readLivingAnswer(binary) : null;
  }

  /** The workspace's notes and their titles, those in the trash left out. */
  private async liveDocs(workspaceId: string): Promise<Map<string, string>> {
    const root = await this.reader.getDoc(workspaceId, workspaceId);
    const entries = root?.bin?.byteLength ? rootDocEntries(root.bin) : [];
    return new Map(entries.map(entry => [entry.docId, entry.title]));
  }

  /** Notes with a block tagged #living-answer, by the block index. */
  private async taggedDocs(workspaceId: string): Promise<string[]> {
    const { nodes } = await this.indexer.search({
      table: SearchTable.block,
      query: {
        type: SearchQueryType.boolean,
        occur: SearchQueryOccur.must,
        queries: [
          {
            type: SearchQueryType.match,
            field: 'workspaceId',
            match: workspaceId,
          },
          {
            type: SearchQueryType.match,
            field: 'tags',
            match: LIVING_ANSWER_TAG,
          },
        ],
      },
      options: {
        fields: ['docId', 'tags'],
        pagination: { limit: MAX_LIVING },
      },
    });
    const ids = nodes
      .filter(node => tokenList(node.fields.tags).includes(LIVING_ANSWER_TAG))
      .flatMap(node => tokenList(node.fields.docId).slice(0, 1));
    return [...new Set(ids)];
  }

  /**
   * The notes to answer from, best first: those the claims cite, then what
   * the question finds by meaning and by its words. Other living answers are
   * left out, or two could keep re-answering from each other, and so are
   * agent conversations, which mention everything and change all day.
   */
  private async relatedNotes(
    workspaceId: string,
    docId: string,
    userId: string,
    { question, claims }: LivingAnswer,
    live: Map<string, string>
  ): Promise<SourceNote[]> {
    const cited = [...new Set(claims.flatMap(claim => claim.cites))];
    const [chunks, ...byTerm] = await Promise.all([
      this.ref
        .get(CopilotContextService, { strict: false })
        .matchWorkspaceDocs(workspaceId, question, SEARCH_LIMIT)
        // With no embedding provider set up, keyword search has to do. Any
        // other failure passes: the notes read would differ from last time
        // and the model be asked for nothing.
        .catch(err => {
          if (err instanceof NoCopilotProviderAvailable) return [];
          throw err;
        }),
      ...questionTerms(question).map(term =>
        this.indexer.searchDocsByKeyword(workspaceId, term, {
          limit: SEARCH_LIMIT,
        })
      ),
    ]);
    const skip = new Set([docId, ...(await this.taggedDocs(workspaceId))]);
    const hits = fuseRanked([
      {
        source: 'semantic',
        hits: chunks.flatMap(chunk =>
          'docId' in chunk ? [{ docId: String(chunk.docId) }] : []
        ),
      },
      ...byTerm.map(docs => ({
        source: 'keyword',
        hits: docs.map(doc => ({ docId: doc.docId })),
      })),
    ])
      .map(hit => hit.docId)
      .filter(
        id =>
          live.has(id) &&
          !skip.has(id) &&
          !CONVERSATION_TITLE.test((live.get(id) ?? '').trim())
      );
    const wanted = [...new Set([...cited.filter(id => id !== docId), ...hits])];
    const readable = await this.ac
      .user(userId)
      .workspace(workspaceId)
      .docs(
        wanted.map(id => ({ docId: id })),
        'Doc.Read'
      );
    const notes: SourceNote[] = [];
    for (const { docId: id } of readable.slice(0, MAX_SOURCES)) {
      const doc = await this.reader.getDocMarkdown(workspaceId, id, false);
      if (doc)
        notes.push({ docId: id, title: doc.title, markdown: doc.markdown });
    }
    return notes;
  }

  private promptRuntime(): PromptRuntime {
    return this.ref.get(PromptRuntime, { strict: false });
  }

  private responseContract(): RequiredStructuredOutputContract {
    if (!this.contract) {
      const { responseSchemaJson, schemaHash } =
        buildStructuredResponseFromSchemaJson(ANSWER_SCHEMA);
      if (!responseSchemaJson || !schemaHash) {
        throw new Error('Living answer response contract is required');
      }
      this.contract = { responseSchemaJson, schemaHash };
    }
    return this.contract;
  }
}
