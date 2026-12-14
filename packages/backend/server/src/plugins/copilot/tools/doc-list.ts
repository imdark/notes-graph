import { z } from 'zod';

import type { DocReader } from '../../../core/doc';
import {
  matchDocEntries,
  rootDocEntries,
  type RootDocEntry,
  type RootDocQuery,
} from '../../../core/doc/root-entries';
import type { PermissionAccess } from '../../../core/permission';
import type { Models } from '../../../models';
import { workspaceSyncRequiredError } from './doc-sync';
import { toolError } from './error';
import { defineTool } from './tool';
import type { CopilotChatOptions } from './types';

/**
 * Listing the workspace's notes by title. The search tools match what a note
 * says, so they cannot answer "which notes have no title" or "which notes did
 * I edit last"; this reads the list the app itself shows, from the workspace
 * root doc, where each note has its title, its dates and its trash mark.
 */

export const DOC_LIST_DEFAULT_LIMIT = 50;
export const DOC_LIST_MAX_LIMIT = 200;

export { matchDocEntries, rootDocEntries, type RootDocEntry };

export interface DocListQuery extends RootDocQuery {
  limit?: number;
}

export interface DocListAnswer {
  /** How many notes match, of which `notes` holds the most recently edited. */
  total: number;
  notes: {
    docId: string;
    title: string;
    untitled: boolean;
    createdAt: string | null;
    updatedAt: string | null;
  }[];
}

export function docListLimit(limit: number | undefined) {
  if (!limit || !Number.isFinite(limit) || limit < 1) {
    return DOC_LIST_DEFAULT_LIMIT;
  }
  return Math.min(Math.floor(limit), DOC_LIST_MAX_LIMIT);
}

const iso = (value: number | null) =>
  value === null ? null : new Date(value).toISOString();

export function docListAnswer(
  matched: RootDocEntry[],
  limit: number | undefined
): DocListAnswer {
  return {
    total: matched.length,
    notes: matched.slice(0, docListLimit(limit)).map(entry => ({
      docId: entry.docId,
      title: entry.title.trim() || 'Untitled',
      untitled: !entry.title.trim(),
      createdAt: iso(entry.createdAt),
      updatedAt: iso(entry.updatedAt),
    })),
  };
}

export const buildDocListGetter = (
  ac: PermissionAccess,
  docReader: DocReader,
  models: Models
) => {
  const listDocs = async (options: CopilotChatOptions, query: DocListQuery) => {
    if (!options?.user || !options.workspace) {
      return toolError(
        'Doc List Failed',
        'Missing workspace or user for doc_list.'
      );
    }
    const workspace = await models.workspace.get(options.workspace);
    if (!workspace) {
      return workspaceSyncRequiredError();
    }
    const access = ac.user(options.user).workspace(options.workspace);
    if (!(await access.can('Workspace.Read'))) {
      return toolError(
        'Doc List Failed',
        'You do not have permission to access this workspace.'
      );
    }
    const root = await docReader.getDoc(options.workspace, options.workspace);
    if (!root?.bin?.byteLength) {
      return docListAnswer([], query.limit);
    }
    const matched = matchDocEntries(rootDocEntries(root.bin), query);
    const readable = await access.docs(matched, 'Doc.Read');
    return docListAnswer(readable ?? [], query.limit);
  };
  return listDocs;
};

export const createDocListTool = (
  listDocs: (
    query: DocListQuery
  ) => Promise<DocListAnswer | ReturnType<typeof toolError>>
) => {
  return defineTool({
    description:
      'List the notes of the workspace by title, most recently edited first, without searching their content. Use it for questions about which notes exist: notes with no title ("untitled notes"), notes whose title contains a word, the notes edited most recently, or how many notes there are. The search tools match what a note says, so they cannot find a note that has no title. Notes in the trash are left out. Returns {total, notes: [{docId, title, untitled, createdAt, updatedAt}]}; total counts every match, and notes holds the first `limit` of them. Read a listed note with doc_read.',
    inputSchema: z.object({
      title: z
        .string()
        .optional()
        .describe(
          'Only notes whose title contains this text, ignoring case. Leave it out to list every note.'
        ),
      untitled: z
        .boolean()
        .optional()
        .describe('True to list only the notes that have no title.'),
      limit: z
        .number()
        .optional()
        .describe(
          `How many notes to return, at most ${DOC_LIST_MAX_LIMIT}. Default ${DOC_LIST_DEFAULT_LIMIT}.`
        ),
    }),
    execute: async ({ title, untitled, limit }) => {
      try {
        return await listDocs({ title, untitled, limit });
      } catch (e: any) {
        return toolError('Doc List Failed', e.message);
      }
    },
  });
};
