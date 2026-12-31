import { nanoid } from 'nanoid';
import * as Y from 'yjs';

export class DocNotFoundInBinaryError extends Error {}
export class NoteBlockNotFoundError extends Error {}
export class BlockNotFoundError extends Error {}

// Block CRDT shape reverse-engineered from a real `Store.addBlock(...)` call
// (via `@blocksuite/store`, verified once, then hand-replicated here) rather
// than depending on `@blocksuite/store` itself at runtime: that package is a
// Yarn workspace-local package whose real source lives outside
// `packages/backend/server` (in the top-level `blocksuite/` directory), and
// the production Docker image only copies `packages/backend/server` into the
// build context (see `.github/deployment/node/Dockerfile`) — so the
// workspace symlink resolves locally but is dangling inside the container,
// breaking at runtime with `Cannot find package '@blocksuite/store'`. Pure
// `yjs` (a real, already-vendored npm dependency — see
// `core/doc/merge-updates.ts`/`storage/doc.ts`) has no such problem.
//
// A paragraph block is a Y.Map under the doc's top-level 'blocks' Y.Map,
// keyed by block id, with these keys (verified against real output):
//   sys:id        string
//   sys:flavour   string
//   sys:version   number
//   sys:children  Y.Array<string>
//   prop:type     string ('text')
//   prop:text     Y.Text
//   prop:collapsed boolean
// (Undefined-valued props — textAlign, comments — are simply absent as keys,
// not stored as explicit undefined.)

/**
 * Loads `existingBinary`, appends a paragraph block containing a
 * `LinkedPage` reference to `targetDocId` under the doc's note, and returns
 * the minimal Y.js update delta for just that change — the same
 * "encode only what changed since the pre-op state" shape `DocWriter`'s
 * native markdown-diff functions already produce, so it can be pushed via
 * `PgWorkspaceDocStorageAdapter.pushDocUpdates` the same way.
 *
 * Mirrors the frontend's `DocsService.addLinkedDoc` (which does this against
 * a live in-browser doc via BlockSuite's `Store.addBlock`) — this is the
 * server-side equivalent, since the markdown write pipeline
 * (create_document/update_document) has no way to author a real doc-to-doc
 * reference: it only ever produces plain-text hyperlinks, never the
 * `reference` inline attribute a backlink requires.
 */
export function appendLinkedDocReference(
  existingBinary: Uint8Array,
  docId: string,
  targetDocId: string
): Uint8Array {
  return appendToNote(existingBinary, docId, [
    {
      fill: block => {
        const text = new Y.Text();
        text.insert(0, ' ', {
          reference: { type: 'LinkedPage', pageId: targetDocId },
        });
        block.set('sys:flavour', 'notesgraph:paragraph');
        block.set('sys:version', 1);
        block.set('prop:type', 'text');
        block.set('prop:text', text);
        block.set('prop:collapsed', false);
      },
    },
  ]);
}

/**
 * Appends an HTML embed block (a sandboxed, script-enabled iframe in the
 * editor) to the end of the doc's note, as the editor's "HTML" embed would.
 * The props past html/caption are the embed schema's defaults
 * (`createEmbedBlockSchema`), written out so the block is complete as stored.
 */
export function appendEmbedHtmlBlock(
  existingBinary: Uint8Array,
  docId: string,
  html: string,
  caption: string | null
): Uint8Array {
  return appendToNote(existingBinary, docId, [
    {
      fill: block => {
        block.set('sys:flavour', 'notesgraph:embed-html');
        block.set('sys:version', 1);
        block.set('prop:style', 'html');
        block.set('prop:html', html);
        block.set('prop:caption', caption);
        block.set('prop:index', 'a0');
        block.set('prop:xywh', '[0,0,0,0]');
        block.set('prop:lockedBySelf', false);
        block.set('prop:rotate', 0);
      },
    },
  ]);
}

/** A workspace blob shown in a note as an attachment block. */
export interface AttachmentSpec {
  /** The blob's key in the workspace's blob storage. */
  sourceId: string;
  name: string;
  size: number;
  /** MIME type. */
  type: string;
  /** Shown as a player/viewer in the note rather than as a file card. */
  embed: boolean;
  caption: string | null;
}

/**
 * Appends an attachment block for a stored blob to the end of the doc's
 * note, as the editor does when a file is dropped in and the clipper does for
 * a clipped video (import-clipper/utils/playable-video.ts): a `video/*` or
 * `audio/*` attachment with `embed` on plays in the note. The props past the
 * file's own are the attachment schema's defaults (`defaultAttachmentProps`),
 * written out so the block is complete as stored.
 */
export function appendAttachmentBlock(
  existingBinary: Uint8Array,
  docId: string,
  file: AttachmentSpec
): Uint8Array {
  return appendToNote(existingBinary, docId, [
    {
      fill: block => {
        block.set('sys:flavour', 'notesgraph:attachment');
        block.set('sys:version', 1);
        block.set('prop:name', file.name);
        block.set('prop:size', file.size);
        block.set('prop:type', file.type);
        block.set('prop:sourceId', file.sourceId);
        block.set('prop:embed', file.embed);
        if (file.caption) block.set('prop:caption', file.caption);
        block.set('prop:style', 'horizontalThin');
        block.set('prop:index', 'a0');
        block.set('prop:xywh', '[0,0,0,0]');
        block.set('prop:lockedBySelf', false);
        block.set('prop:rotate', 0);
        block.set('prop:footnoteIdentifier', null);
      },
    },
  ]);
}

export interface Flashcard {
  question: string;
  answer: string;
}

/**
 * Appends flashcards to the end of the doc's note. Each card is a collapsed
 * bulleted list item holding the question, with the answer as its child
 * paragraph, so the answer stays hidden until the item is expanded. (The
 * list schema's `toggle` type is deprecated; any list item with children
 * collapses.)
 */
export function appendFlashcards(
  existingBinary: Uint8Array,
  docId: string,
  cards: Flashcard[]
): Uint8Array {
  return appendToNote(
    existingBinary,
    docId,
    cards.map(card => ({
      fill: block => {
        block.set('sys:flavour', 'notesgraph:list');
        block.set('sys:version', 1);
        block.set('prop:type', 'bulleted');
        block.set('prop:text', plainText(card.question));
        block.set('prop:checked', false);
        block.set('prop:collapsed', true);
        block.set('prop:order', null);
      },
      children: [
        {
          fill: block => {
            block.set('sys:flavour', 'notesgraph:paragraph');
            block.set('sys:version', 1);
            block.set('prop:type', 'text');
            block.set('prop:text', plainText(card.answer));
            block.set('prop:collapsed', false);
          },
        },
      ],
    }))
  );
}

function plainText(value: string): Y.Text {
  const text = new Y.Text();
  text.insert(0, value);
  return text;
}

const MARKDOWN_LINK = /\[([^\]]+)\]\((\S+?)\)/g;

/**
 * `value` as a text delta, its `[label](url)` links as linked labels. Apply
 * it once the text is in the doc: formatting given to a Y.Text before that
 * is dropped.
 */
function linkDelta(value: string) {
  const ops: { insert: string; attributes?: { link: string } }[] = [];
  let last = 0;
  for (const match of value.matchAll(MARKDOWN_LINK)) {
    const before = value.slice(last, match.index);
    if (before) ops.push({ insert: before });
    ops.push({ insert: match[1], attributes: { link: match[2] } });
    last = (match.index ?? 0) + match[0].length;
  }
  const rest = value.slice(last);
  if (rest) ops.push({ insert: rest });
  return ops;
}

const HEADING_TYPES = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function isHeading(block: Y.Map<unknown> | undefined): boolean {
  return (
    block?.get('sys:flavour') === 'notesgraph:paragraph' &&
    HEADING_TYPES.has(String(block.get('prop:type')))
  );
}

function blockText(block: Y.Map<unknown> | undefined): string {
  const text = block?.get('prop:text');
  return text instanceof Y.Text ? text.toString() : '';
}

/** A heading name compared ignoring case, spaces and punctuation. */
function nameKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isEmptyTodo(block: Y.Map<unknown> | undefined): boolean {
  return (
    block?.get('sys:flavour') === 'notesgraph:list' &&
    block.get('prop:type') === 'todo' &&
    !block.get('prop:checked') &&
    blockText(block).trim() === ''
  );
}

/** A to-do item whose text is filled in by `later` once it is in the doc. */
function todoSpec(line: string, later: (() => void)[]): BlockSpec {
  return {
    fill: block => {
      const text = new Y.Text();
      block.set('sys:flavour', 'notesgraph:list');
      block.set('sys:version', 1);
      block.set('prop:type', 'todo');
      block.set('prop:text', text);
      block.set('prop:checked', false);
      block.set('prop:collapsed', false);
      block.set('prop:order', null);
      later.push(() => text.applyDelta(linkDelta(line)));
    },
  };
}

/**
 * Adds `lines` as unchecked to-do items under the heading named like
 * `heading` (ignoring case, spaces and punctuation), and returns only that
 * change as an update: every other block stays exactly as it was, which a
 * markdown rewrite of the doc can't promise (databases, images, embeds).
 *
 * In a journal day's section (to-dos nested under the heading, or a "todos:"
 * Task List after it) the lines go under the heading, above its trailing
 * empty to-do and so above the Task List. On a flat page the first line
 * fills the section's empty to-do when it has one; the rest go after the
 * section's last block before its first subheading. A missing heading is
 * added, as an h2, before the "Inbox" heading or at the end.
 */
export function insertUnderHeading(
  existingBinary: Uint8Array,
  docId: string,
  heading: string,
  lines: string[]
): Uint8Array {
  return insertTodosUnderHeading(existingBinary, docId, heading, lines).update;
}

/**
 * {@link insertUnderHeading}, also naming the to-do each line went into, in
 * line order, so a caller filing a task can move its status on later.
 */
export function insertTodosUnderHeading(
  existingBinary: Uint8Array,
  docId: string,
  heading: string,
  lines: string[]
): { update: Uint8Array; blockIds: string[] } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, existingBinary);
  const beforeState = Y.encodeStateVector(doc);
  const blockIds: string[] = [];
  if (lines.length === 0) {
    return { update: Y.encodeStateAsUpdate(doc, beforeState), blockIds };
  }

  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  if (blocks.size === 0) {
    throw new DocNotFoundInBinaryError(
      `Binary for doc ${docId} did not decode into any blocks.`
    );
  }
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  if (!note) {
    throw new NoteBlockNotFoundError(
      `Doc ${docId} has no notesgraph:note block to add to.`
    );
  }
  const children = note.get('sys:children') as Y.Array<string>;
  const ids = children.toArray();
  const at = (i: number) => blocks.get(ids[i]);

  const addBlock = blockAdder(blocks);

  const key = nameKey(heading);
  const start = ids.findIndex(
    (_, i) => isHeading(at(i)) && nameKey(blockText(at(i))) === key
  );

  // Texts to fill once their blocks are in the doc.
  const later: (() => void)[] = [];
  const todo = (line: string) => todoSpec(line, later);
  const addTodos = (texts: string[]) => {
    const added = texts.map(todo).map(addBlock);
    blockIds.push(...added);
    return added;
  };

  doc.transact(() => {
    insert();
    for (const fill of later) fill();
  });

  return { update: Y.encodeStateAsUpdate(doc, beforeState), blockIds };

  function insert() {
    if (start === -1) {
      const inbox = ids.findIndex(
        (_, i) => isHeading(at(i)) && nameKey(blockText(at(i))) === 'inbox'
      );
      const headingSpec: BlockSpec = {
        fill: block => {
          block.set('sys:flavour', 'notesgraph:paragraph');
          block.set('sys:version', 1);
          block.set('prop:type', 'h2');
          block.set('prop:text', plainText(heading));
          block.set('prop:collapsed', false);
        },
      };
      const added = [addBlock(headingSpec), ...addTodos(lines)];
      children.insert(inbox === -1 ? ids.length : inbox, added);
      return;
    }

    let end = ids.length;
    for (let i = start + 1; i < ids.length; i++) {
      if (isHeading(at(i))) {
        end = i;
        break;
      }
    }

    const headingBlock = at(start);
    const nested = headingBlock?.get('sys:children');
    const hasTaskList = ids
      .slice(start + 1, end)
      .some(id => blocks.get(id)?.get('sys:flavour') === 'notesgraph:database');
    if (
      headingBlock &&
      ((nested instanceof Y.Array && nested.length) || hasTaskList)
    ) {
      insertNested(headingBlock);
      return;
    }

    let rest = lines;
    const empty = ids.findIndex(
      (_, i) => i > start && i < end && isEmptyTodo(at(i))
    );
    let insertAt: number;
    const emptyBlock = empty === -1 ? undefined : at(empty);
    if (emptyBlock) {
      let text = emptyBlock.get('prop:text');
      if (text instanceof Y.Text) {
        text.delete(0, text.length);
      } else {
        // An empty item may have no text at all yet.
        text = new Y.Text();
        emptyBlock.set('prop:text', text);
      }
      (text as Y.Text).applyDelta(linkDelta(rest[0]));
      blockIds.push(ids[empty]);
      rest = rest.slice(1);
      insertAt = empty + 1;
    } else {
      // After the section's last block with text, so trailing blank
      // paragraphs stay between it and the next heading.
      insertAt = start + 1;
      for (let i = end - 1; i > start; i--) {
        const block = at(i);
        if (
          blockText(block).trim() ||
          block?.get('sys:flavour') !== 'notesgraph:paragraph'
        ) {
          insertAt = i + 1;
          break;
        }
      }
    }
    if (rest.length) {
      children.insert(insertAt, addTodos(rest));
    }
  }

  /**
   * A journal day's section, as the app lays one out: its to-dos are the
   * heading's children, so they sit above the section's "todos:" Task List,
   * and the last one is empty, kept last to type into. The lines go in above
   * it; with no empty to-do, at the end of the heading's children.
   */
  function insertNested(headingBlock: Y.Map<unknown>) {
    let kids = headingBlock.get('sys:children');
    if (!(kids instanceof Y.Array)) {
      kids = new Y.Array<string>();
      headingBlock.set('sys:children', kids);
    }
    const under = kids as Y.Array<string>;
    const last = under.length ? under.get(under.length - 1) : undefined;
    const insertAt =
      last && isEmptyTodo(blocks.get(last)) ? under.length - 1 : under.length;
    under.insert(insertAt, addTodos(lines));
  }
}

/** Adds a block and its children to `blocks`, answering the block's id. */
function blockAdder(blocks: Y.Map<Y.Map<unknown>>) {
  const addBlock = (spec: BlockSpec): string => {
    const newId = nanoid(10);
    const kids = new Y.Array<string>();
    kids.push((spec.children ?? []).map(addBlock));
    const block = new Y.Map<unknown>();
    block.set('sys:id', newId);
    block.set('sys:children', kids);
    spec.fill(block);
    blocks.set(newId, block);
    return newId;
  };
  return addBlock;
}

interface BlockSpec {
  fill: (block: Y.Map<unknown>) => void;
  children?: BlockSpec[];
}

/**
 * Loads the doc, adds the given blocks (and their children) as the last
 * children of its note, and returns only that change as an update.
 */
function appendToNote(
  existingBinary: Uint8Array,
  docId: string,
  specs: BlockSpec[]
): Uint8Array {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, existingBinary);
  const beforeState = Y.encodeStateVector(doc);

  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  if (blocks.size === 0) {
    throw new DocNotFoundInBinaryError(
      `Binary for doc ${docId} did not decode into any blocks.`
    );
  }

  let noteBlock: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (block.get('sys:flavour') === 'notesgraph:note') {
      noteBlock = block;
    }
  });
  if (!noteBlock) {
    throw new NoteBlockNotFoundError(
      `Doc ${docId} has no notesgraph:note block to add to.`
    );
  }

  const note = noteBlock;
  const addBlock = (spec: BlockSpec): string => {
    const childIds = (spec.children ?? []).map(addBlock);
    const newId = nanoid(10);
    const children = new Y.Array<string>();
    children.push(childIds);
    const block = new Y.Map<unknown>();
    block.set('sys:id', newId);
    block.set('sys:children', children);
    spec.fill(block);
    blocks.set(newId, block);
    return newId;
  };

  doc.transact(() => {
    (note.get('sys:children') as Y.Array<string>).push(specs.map(addBlock));
  });

  return Y.encodeStateAsUpdate(doc, beforeState);
}

/**
 * Adds a section to the end of the doc's note: an h2 `heading`, a line linking
 * `source`, then the body of `sectionBinary` (a doc made from markdown). The
 * body's own h1 and h2 become h3, so they stay inside the section. Every block
 * already in the note keeps its content and id, which a markdown rewrite can't
 * promise, and sections added at the same time all survive the merge.
 *
 * Returns only that change as an update, or null when the note already links
 * `source.url`: the section is there.
 */
export function appendSection(
  existingBinary: Uint8Array,
  docId: string,
  heading: string,
  source: { label: string; url: string },
  sectionBinary: Uint8Array
): Uint8Array | null {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, existingBinary);
  const beforeState = Y.encodeStateVector(doc);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  const note = noteOf(blocks, docId);
  for (const block of blocks.values()) {
    if (linksTo(block, source.url)) return null;
  }

  const section = new Y.Doc();
  Y.applyUpdate(section, sectionBinary);
  const sectionBlocks = section.getMap<Y.Map<unknown>>('blocks');
  const childIds = (block: Y.Map<unknown> | undefined) => {
    const kids = block?.get('sys:children');
    return kids instanceof Y.Array ? (kids.toArray() as string[]) : [];
  };

  // Texts to fill once their blocks are in the doc.
  const later: (() => void)[] = [];
  const paragraph = (
    type: string,
    delta: ReturnType<typeof linkDelta>
  ): BlockSpec => ({
    fill: block => {
      const text = new Y.Text();
      block.set('sys:flavour', 'notesgraph:paragraph');
      block.set('sys:version', 1);
      block.set('prop:type', type);
      block.set('prop:text', text);
      block.set('prop:collapsed', false);
      later.push(() => text.applyDelta(delta));
    },
  });
  const copyOf = (original: Y.Map<unknown>): BlockSpec => ({
    fill: block => {
      original.forEach((value, key) => {
        if (key === 'sys:id' || key === 'sys:children') return;
        if (value instanceof Y.Text) {
          const text = new Y.Text();
          block.set(key, text);
          later.push(() => text.applyDelta(value.toDelta()));
        } else {
          block.set(
            key,
            value instanceof Y.AbstractType ? value.clone() : value
          );
        }
      });
      if (
        isHeading(original) &&
        ['h1', 'h2'].includes(String(original.get('prop:type')))
      ) {
        block.set('prop:type', 'h3');
      }
    },
    children: copiesOf(childIds(original)),
  });
  const copiesOf = (ids: string[]): BlockSpec[] =>
    ids.flatMap(id => {
      const block = sectionBlocks.get(id);
      return block ? [copyOf(block)] : [];
    });

  const specs = [
    paragraph('h2', [{ insert: heading }]),
    paragraph('text', [
      { insert: source.label, attributes: { link: source.url } },
    ]),
    ...copiesOf(childIds(noteOf(sectionBlocks, docId))),
  ];
  const addBlock = blockAdder(blocks);
  doc.transact(() => {
    (note.get('sys:children') as Y.Array<string>).push(specs.map(addBlock));
    for (const fill of later) fill();
  });
  return Y.encodeStateAsUpdate(doc, beforeState);
}

/** One thing to put under a block: a line, a note it links to, lines under it. */
export interface UnderBlockItem {
  /** The line; its [label](url) links become linked labels. */
  text: string;
  /** A note linked at the end of the line, as a real reference. */
  linkDocId?: string;
  /**
   * Paragraphs under the line. With any, the line is a collapsed bullet, so
   * a long result (a transcript) is there but folded away.
   */
  children?: string[];
  /**
   * A code block instead of a line (`text`, `linkDocId` and `children` are
   * then unused): a game record as `sgf` shows as a Go board.
   */
  code?: { text: string; language?: string };
}

/** Blocks that show what is nested under them. */
const NESTING_FLAVOURS = new Set(['notesgraph:paragraph', 'notesgraph:list']);

/**
 * Adds `items` under the block `blockId`, as its last children, and
 * returns only that change as an update with the ids of the blocks added for
 * the items, in order. A block that shows no children (a bookmark, an embed,
 * an image) gets them right after it instead, at its own level.
 */
export function insertUnderBlock(
  existingBinary: Uint8Array,
  docId: string,
  blockId: string,
  items: UnderBlockItem[]
): { update: Uint8Array; blockIds: string[] } {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, existingBinary);
  const beforeState = Y.encodeStateVector(doc);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  if (blocks.size === 0) {
    throw new DocNotFoundInBinaryError(
      `Binary for doc ${docId} did not decode into any blocks.`
    );
  }
  const target = blocks.get(blockId);
  if (!target) {
    throw new BlockNotFoundError(`Doc ${docId} has no block ${blockId}.`);
  }

  // Texts to fill once their blocks are in the doc.
  const later: (() => void)[] = [];
  const addBlock = blockAdder(blocks);
  const paragraph = (value: string): BlockSpec => ({
    fill: block => {
      block.set('sys:flavour', 'notesgraph:paragraph');
      block.set('sys:version', 1);
      block.set('prop:type', 'text');
      block.set('prop:text', plainText(value));
      block.set('prop:collapsed', false);
    },
  });
  const codeBlock = (code: NonNullable<UnderBlockItem['code']>): BlockSpec => ({
    fill: block => {
      const text = new Y.Text();
      block.set('sys:flavour', 'notesgraph:code');
      block.set('sys:version', 1);
      block.set('prop:text', text);
      block.set('prop:language', code.language ?? null);
      block.set('prop:wrap', false);
      block.set('prop:caption', '');
      later.push(() => text.insert(0, code.text));
    },
  });
  const spec = (item: UnderBlockItem): BlockSpec =>
    item.code ? codeBlock(item.code) : lineSpec(item);
  const lineSpec = (item: UnderBlockItem): BlockSpec => ({
    fill: block => {
      const text = new Y.Text();
      if (item.children?.length) {
        block.set('sys:flavour', 'notesgraph:list');
        block.set('sys:version', 1);
        block.set('prop:type', 'bulleted');
        block.set('prop:text', text);
        block.set('prop:checked', false);
        block.set('prop:collapsed', true);
        block.set('prop:order', null);
      } else {
        block.set('sys:flavour', 'notesgraph:paragraph');
        block.set('sys:version', 1);
        block.set('prop:type', 'text');
        block.set('prop:text', text);
        block.set('prop:collapsed', false);
      }
      later.push(() =>
        text.applyDelta([
          ...linkDelta(item.text),
          ...(item.linkDocId
            ? [
                {
                  insert: ' ',
                  attributes: {
                    reference: { type: 'LinkedPage', pageId: item.linkDocId },
                  },
                },
              ]
            : []),
        ])
      );
    },
    children: (item.children ?? []).map(paragraph),
  });

  const blockIds: string[] = [];
  doc.transact(() => {
    const added = items.map(spec).map(addBlock);
    blockIds.push(...added);
    if (NESTING_FLAVOURS.has(String(target.get('sys:flavour')))) {
      const children = target.get('sys:children') as Y.Array<string>;
      children.insert(children.length, added);
    } else {
      let placed = false;
      blocks.forEach(block => {
        if (placed) return;
        const children = block.get('sys:children');
        if (!(children instanceof Y.Array)) return;
        const at = (children.toArray() as string[]).indexOf(blockId);
        if (at === -1) return;
        children.insert(at + 1, added);
        placed = true;
      });
      if (!placed) {
        throw new BlockNotFoundError(
          `Block ${blockId} of doc ${docId} is in no block's children.`
        );
      }
    }
    for (const fill of later) fill();
  });

  return { update: Y.encodeStateAsUpdate(doc, beforeState), blockIds };
}

/** A file a note holds: an image, or an attachment (a video, a PDF). */
export interface BlockFile {
  blockId: string;
  flavour: 'image' | 'attachment';
  /** The blob's key: GET /api/workspaces/:id/blobs/:key downloads it. */
  key: string;
  /** The attachment's file name; images have none. */
  name: string | null;
  /** The attachment's MIME type; images have none. */
  type: string | null;
}

/** Files deeper than this under the block are not looked for. */
const BLOCK_FILES_MAX_DEPTH = 8;

/**
 * The files on the block `blockId` and on the blocks under it, the block's
 * own first, then in the note's order; with none there, the images and
 * attachments right after the block. What an automation run from a line
 * works on.
 */
export function blockFiles(
  binary: Uint8Array,
  docId: string,
  blockId: string
): BlockFile[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  if (!blocks.get(blockId)) {
    throw new BlockNotFoundError(`Doc ${docId} has no block ${blockId}.`);
  }
  const files: BlockFile[] = [];
  const visit = (id: string, depth: number) => {
    const block = blocks.get(id);
    if (!block) return;
    const flavour = String(block.get('sys:flavour'));
    const key = block.get('prop:sourceId');
    if (
      (flavour === 'notesgraph:image' || flavour === 'notesgraph:attachment') &&
      typeof key === 'string' &&
      key
    ) {
      const attachment = flavour === 'notesgraph:attachment';
      const name = block.get('prop:name');
      const type = block.get('prop:type');
      files.push({
        blockId: id,
        flavour: attachment ? 'attachment' : 'image',
        key,
        name: attachment && typeof name === 'string' ? name : null,
        type: attachment && typeof type === 'string' ? type : null,
      });
    }
    if (depth >= BLOCK_FILES_MAX_DEPTH) return;
    const children = block.get('sys:children');
    if (children instanceof Y.Array) {
      for (const child of children.toArray() as string[]) {
        visit(child, depth + 1);
      }
    }
  };
  visit(blockId, 0);
  if (files.length) return files;
  // A file dropped after a line lands beside it, not under it: then the
  // files right after the line, up to the next block that is not one.
  let parent: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    const children = block.get('sys:children');
    if (
      !parent &&
      children instanceof Y.Array &&
      (children.toArray() as string[]).includes(blockId)
    ) {
      parent = block;
    }
  });
  if (!parent) return files;
  const siblings = (parent.get('sys:children') as Y.Array<string>).toArray();
  for (const id of siblings.slice(siblings.indexOf(blockId) + 1)) {
    const flavour = String(blocks.get(id)?.get('sys:flavour'));
    if (flavour !== 'notesgraph:image' && flavour !== 'notesgraph:attachment') {
      break;
    }
    visit(id, 0);
  }
  return files;
}

/** A YouTube video shown with YouTube's own player. */
export interface YoutubeSpec {
  url: string;
  videoId: string;
  title: string | null;
}

/** The doc's `notesgraph:note` block, or an error saying it has none. */
function noteOf(blocks: Y.Map<Y.Map<unknown>>, docId: string): Y.Map<unknown> {
  if (blocks.size === 0) {
    throw new DocNotFoundInBinaryError(
      `Binary for doc ${docId} did not decode into any blocks.`
    );
  }
  let note: Y.Map<unknown> | undefined;
  blocks.forEach(block => {
    if (!note && block.get('sys:flavour') === 'notesgraph:note') note = block;
  });
  if (!note) {
    throw new NoteBlockNotFoundError(
      `Doc ${docId} has no notesgraph:note block to add to.`
    );
  }
  return note;
}

function linksTo(block: Y.Map<unknown> | undefined, url: string): boolean {
  const text = block?.get('prop:text');
  if (!(text instanceof Y.Text)) return false;
  return (text.toDelta() as { attributes?: { link?: string } }[]).some(
    op => op.attributes?.link === url
  );
}

/**
 * Puts a clip's videos into its note as players, as the app's clipper import
 * does (import-clipper/utils/playable-video.ts): each file as an embedded
 * attachment that plays, then each YouTube video as YouTube's player, right
 * below the link to the original page, else below the title heading, else
 * first. A file or YouTube video the note already plays is skipped, so
 * filling a clip again adds nothing twice. Returns only that change as an
 * update.
 */
export function insertClipPlayers(
  existingBinary: Uint8Array,
  docId: string,
  sourceUrl: string | null,
  files: Omit<AttachmentSpec, 'embed' | 'caption'>[],
  youtube: YoutubeSpec[]
): Uint8Array {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, existingBinary);
  const beforeState = Y.encodeStateVector(doc);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  const note = noteOf(blocks, docId);
  const children = note.get('sys:children') as Y.Array<string>;

  const playing = new Set<string>();
  blocks.forEach(block => {
    const flavour = block.get('sys:flavour');
    if (flavour === 'notesgraph:attachment') {
      playing.add(`file:${String(block.get('prop:sourceId'))}`);
    } else if (flavour === 'notesgraph:embed-youtube') {
      playing.add(`youtube:${String(block.get('prop:videoId'))}`);
    }
  });

  const specs: BlockSpec[] = [];
  for (const file of files) {
    if (playing.has(`file:${file.sourceId}`)) continue;
    playing.add(`file:${file.sourceId}`);
    specs.push({
      fill: block => {
        block.set('sys:flavour', 'notesgraph:attachment');
        block.set('sys:version', 1);
        block.set('prop:name', file.name);
        block.set('prop:size', file.size);
        block.set('prop:type', file.type);
        block.set('prop:sourceId', file.sourceId);
        block.set('prop:embed', true);
        block.set('prop:style', 'horizontalThin');
        block.set('prop:index', 'a0');
        block.set('prop:xywh', '[0,0,0,0]');
        block.set('prop:lockedBySelf', false);
        block.set('prop:rotate', 0);
        block.set('prop:footnoteIdentifier', null);
      },
    });
  }
  for (const video of youtube) {
    if (playing.has(`youtube:${video.videoId}`)) continue;
    playing.add(`youtube:${video.videoId}`);
    specs.push({
      fill: block => {
        block.set('sys:flavour', 'notesgraph:embed-youtube');
        block.set('sys:version', 1);
        block.set('prop:url', video.url);
        block.set('prop:videoId', video.videoId);
        block.set('prop:title', video.title);
        block.set('prop:style', 'video');
        block.set('prop:caption', null);
        block.set('prop:image', null);
        block.set('prop:description', null);
        block.set('prop:creator', null);
        block.set('prop:creatorUrl', null);
        block.set('prop:creatorImage', null);
        block.set('prop:index', 'a0');
        block.set('prop:xywh', '[0,0,0,0]');
        block.set('prop:lockedBySelf', false);
        block.set('prop:rotate', 0);
      },
    });
  }
  if (!specs.length) return Y.encodeStateAsUpdate(doc, beforeState);

  const ids = children.toArray();
  let anchor = sourceUrl
    ? ids.findIndex(id => linksTo(blocks.get(id), sourceUrl))
    : -1;
  if (anchor === -1 && isHeading(blocks.get(ids[0]))) anchor = 0;
  const addBlock = blockAdder(blocks);
  doc.transact(() => {
    children.insert(anchor + 1, specs.map(addBlock));
  });
  return Y.encodeStateAsUpdate(doc, beforeState);
}

/** Flavours whose text can hold a reference to another note. */
const TEXT_FLAVOURS = new Set(['notesgraph:paragraph', 'notesgraph:list']);
/** Blocks that show another note, by `prop:pageId`. */
const LINKED_DOC_FLAVOURS = new Set([
  'notesgraph:embed-linked-doc',
  'notesgraph:embed-synced-doc',
]);

/**
 * Takes the links to `linkedDocId` out of a doc, as the app's
 * DocsService.removeLinkedDoc does: a line holding nothing but references to
 * it, and a card or embed of it. A line that also says something else is
 * kept. Returns only that change as an update (empty when there was none).
 */
export function removeLinkedDocReferences(
  existingBinary: Uint8Array,
  docId: string,
  linkedDocId: string
): Uint8Array {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, existingBinary);
  const beforeState = Y.encodeStateVector(doc);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  noteOf(blocks, docId);

  const doomed = new Set<string>();
  blocks.forEach((block, id) => {
    const flavour = String(block.get('sys:flavour'));
    if (LINKED_DOC_FLAVOURS.has(flavour)) {
      if (block.get('prop:pageId') === linkedDocId) doomed.add(id);
      return;
    }
    if (!TEXT_FLAVOURS.has(flavour)) return;
    const text = block.get('prop:text');
    if (!(text instanceof Y.Text)) return;
    const ops = text.toDelta() as {
      insert: unknown;
      attributes?: { reference?: { pageId?: string } };
    }[];
    const isLink = (op: (typeof ops)[number]) =>
      op.attributes?.reference?.pageId === linkedDocId;
    if (
      ops.some(isLink) &&
      ops.every(
        op => isLink(op) || (typeof op.insert === 'string' && !op.insert.trim())
      )
    ) {
      doomed.add(id);
    }
  });
  if (!doomed.size) return Y.encodeStateAsUpdate(doc, beforeState);

  // A removed block's children go with it.
  const remove = (id: string) => {
    const block = blocks.get(id);
    const kids = block?.get('sys:children');
    if (kids instanceof Y.Array) {
      for (const kid of kids.toArray() as string[]) remove(kid);
    }
    blocks.delete(id);
  };
  doc.transact(() => {
    blocks.forEach(block => {
      const kids = block.get('sys:children');
      if (!(kids instanceof Y.Array)) return;
      const list = kids.toArray() as string[];
      for (let i = list.length - 1; i >= 0; i--) {
        if (doomed.has(list[i])) kids.delete(i, 1);
      }
    });
    for (const id of doomed) remove(id);
  });
  return Y.encodeStateAsUpdate(doc, beforeState);
}
