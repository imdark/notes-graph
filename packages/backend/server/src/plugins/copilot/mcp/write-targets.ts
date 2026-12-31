/**
 * The before-write target check: which notes an agent run may change in
 * place through MCP. A run below full access may rewrite, rename or delete
 * only what is its own: the task or note it was started on, the notes and
 * task blocks it made, and the notes the system prompt has it keep (the
 * "Agent memory" and "Agent lessons" notes and those linked under them).
 * Adding stays open everywhere it was (file_task, append_to_section,
 * link_document, comments): those can't overwrite what a person wrote.
 *
 * Pure, so the rules are tested without a server; provider.ts loads the
 * run's job and the memory notes, and records what the run makes.
 */

/** How a tool changes its target. */
export type WriteKind = 'block' | 'delete-block' | 'doc' | 'rename' | 'delete';

export interface WriteScope {
  /** The note the run was started on, and its task block when on one. */
  docId: string | null;
  blockId: string | null;
  /** Task blocks in `docId` the run is on. */
  taskIds: readonly string[];
  /** What the run made: a note's id, or `docId#blockId` for a block. */
  created: readonly string[];
}

export const createdBlock = (docId: string, blockId: string) =>
  `${docId}#${blockId}`;

/**
 * Whether the run may make a `kind` write to `docId` (`blockId` for a block
 * write) without the memory notes: those are checked after, only when this
 * says no, so most calls don't read them.
 */
export function ownTarget(
  scope: WriteScope,
  kind: WriteKind,
  docId: string,
  blockId?: string
): boolean {
  if (scope.created.includes(docId)) return true;
  // A note the run is on as a whole; a run on a task block has only that
  // block (and the doc's other tasks it was given), not the page around it.
  const ownNote = docId === scope.docId && !scope.blockId;
  if (kind === 'delete') return false;
  if (kind !== 'block' && kind !== 'delete-block') return ownNote;
  if (ownNote) return true;
  if (!blockId) return false;
  if (scope.created.includes(createdBlock(docId, blockId))) return true;
  // The task it works on is the person's line: to change, not to delete.
  if (kind === 'delete-block') return false;
  return (
    docId === scope.docId &&
    (blockId === scope.blockId || scope.taskIds.includes(blockId))
  );
}

/** Memory notes are kept by appending and editing, never deleted. */
export const memoryWritable = (kind: WriteKind) => kind !== 'delete';

/** The refusal, naming what the run may change instead. */
export function writeRefusal(
  tool: string,
  scope: WriteScope,
  docId: string,
  blockId?: string
): string {
  const target = blockId
    ? `block ${blockId} of note ${docId}`
    : `note ${docId}`;
  const own = scope.blockId
    ? `its own task (block ${scope.blockId} of note ${scope.docId})`
    : scope.docId
      ? `its own note (${scope.docId})`
      : null;
  const allowed = [
    own,
    'the notes and task blocks it created',
    'the "Agent memory" and "Agent lessons" notes and the notes linked under them',
  ].filter(Boolean);
  return (
    `${tool} refused: this agent run may not change ${target}. ` +
    `Below full access a run may change only ${allowed.join(', ')}. ` +
    'To add to another note, use file_task (a journal) or append_to_section; ' +
    'to change it, say in your result what should change and leave it to the person.'
  );
}
