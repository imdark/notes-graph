import { z } from 'zod';

/** The most edits one proposal holds: more is nothing a person can check. */
export const MAX_EDITS = 200;

const id = z.string().trim().min(1).max(256);

/** One edit to one note, as an agent proposes it. */
export const NoteChangeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('title'),
    docId: id,
    title: z.string().trim().min(1).max(500),
  }),
  z.object({
    kind: z.literal('text'),
    docId: id,
    blockId: id,
    find: z.string().min(1).max(10_000),
    replace: z.string().max(10_000),
    occurrence: z.number().int().min(1).optional(),
  }),
  z.object({
    kind: z.literal('link'),
    docId: id,
    childDocId: id,
  }),
  z.object({
    kind: z.literal('trash'),
    docId: id,
  }),
]);

export type NoteChange = z.infer<typeof NoteChangeSchema>;

/**
 * What makes two proposed edits the same one to a person who already said no.
 * A title or a trashing is about the note, whatever the new wording: an agent
 * asked again would only word it another way.
 */
export function identityOf(change: NoteChange): string {
  switch (change.kind) {
    case 'title':
    case 'trash':
      return `${change.kind}:${change.docId}`;
    case 'link':
      return `link:${change.docId}:${change.childDocId}`;
    case 'text':
      return JSON.stringify([
        'text',
        change.docId,
        change.blockId,
        change.find,
        change.replace,
        change.occurrence ?? 1,
      ]);
  }
}

/**
 * What an edit may do only once in a batch. Two edits of the same thing
 * would each be proposed against a state the other changes.
 */
export function targetOf(change: NoteChange): string {
  switch (change.kind) {
    case 'text':
      return `text:${change.docId}:${change.blockId}`;
    default:
      return identityOf(change);
  }
}
