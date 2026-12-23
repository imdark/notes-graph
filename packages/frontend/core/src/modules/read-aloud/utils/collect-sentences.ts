import {
  type ListBlockModel,
  type NoteBlockModel,
  NoteDisplayMode,
  type ParagraphBlockModel,
} from '@blocksuite/notesgraph/model';
import { calculateCollapsedSiblings } from '@blocksuite/notesgraph/shared/utils';
import type { BlockModel, Store } from '@blocksuite/notesgraph/store';

import { speakableText } from './speakable-text';
import { splitSentences } from './split-sentences';

export interface Sentence {
  /** The block it is in; null for the note's title. */
  blockId: string | null;
  /** Its range in the block's text. */
  start: number;
  end: number;
  /** The block's text there, to tell whether it has been edited since. */
  source: string;
  /** What the voice is given to say. */
  text: string;
}

export interface CollectOptions {
  title: string;
  /** The title of a linked note. */
  titleOf: (docId: string) => string | undefined;
}

interface Delta {
  insert: string;
  attributes?: {
    link?: string | null;
    reference?: { pageId: string; title?: string } | null;
    [attribute: string]: unknown;
  };
}

/** Drawn as a chip, a formula or a number, and not part of the sentence. */
const SILENT = [
  'latex',
  'footnote',
  'mention',
  'orgStatus',
  'orgTimestamp',
  'orgTag',
];

/** Stands for a linked note while sentences are split, so a title such as "Vol. 2" isn't cut. */
const LINKED_NOTE = '\ufffc';

const withoutScheme = (address: string) =>
  address.replace(/^[a-z][a-z\d+.-]*:\/*/i, '').replace(/\/$/, '');

/** A link whose text is the address itself, with or without "https://". */
const isBareAddress = ({ insert, attributes }: Delta) =>
  !!attributes?.link &&
  withoutScheme(insert) === withoutScheme(attributes.link);

function sentencesOf(
  blockId: string | null,
  deltas: Delta[],
  titleOf: CollectOptions['titleOf']
): Sentence[] {
  const linked = new Map<number, string>();
  const source = deltas.map(({ insert }) => insert).join('');
  let text = '';
  // Character for character as long as the block's text, so ranges hold in both.
  for (const delta of deltas) {
    const { insert, attributes } = delta;
    if (attributes?.reference) {
      const { pageId, title } = attributes.reference;
      linked.set(text.length, title || titleOf(pageId) || '');
      text += LINKED_NOTE.repeat(insert.length);
    } else if (
      SILENT.some(attribute => attributes?.[attribute]) ||
      isBareAddress(delta)
    ) {
      text += ' '.repeat(insert.length);
    } else {
      text += insert;
    }
  }

  return splitSentences(text).flatMap(({ start, end }) => {
    let said = '';
    for (let index = start; index < end; index++) {
      said +=
        text[index] === LINKED_NOTE ? (linked.get(index) ?? '') : text[index];
    }
    const spoken = speakableText(said);
    return spoken
      ? [
          {
            blockId,
            start,
            end,
            source: source.slice(start, end),
            text: spoken,
          },
        ]
      : [];
  });
}

/**
 * What reading a note aloud says, in the order it is on the page: the title,
 * then its paragraphs, headings and lists. Code blocks, tables, databases and
 * pictures are passed over, and so is anything folded away or only on the
 * canvas: the reader follows along on the page.
 */
export function collectSentences(
  store: Store,
  { title, titleOf }: CollectOptions
): Sentence[] {
  const sentences = sentencesOf(null, [{ insert: title }], titleOf);

  const read = (models: BlockModel[]) => {
    const folded = new Set<BlockModel>();
    for (const model of models) {
      if (folded.has(model)) continue;
      switch (model.flavour) {
        case 'notesgraph:note': {
          const { displayMode } = (model as NoteBlockModel).props;
          if (displayMode !== NoteDisplayMode.EdgelessOnly) {
            read(model.children);
          }
          break;
        }
        case 'notesgraph:callout':
          read(model.children);
          break;
        case 'notesgraph:paragraph':
        case 'notesgraph:list': {
          const { props } = model as ParagraphBlockModel | ListBlockModel;
          sentences.push(
            ...sentencesOf(model.id, props.text.toDelta() as Delta[], titleOf)
          );
          if (!props.collapsed) {
            read(model.children);
          } else if (model.flavour === 'notesgraph:paragraph') {
            for (const sibling of calculateCollapsedSiblings(
              model as ParagraphBlockModel
            )) {
              folded.add(sibling);
            }
          }
          break;
        }
      }
    }
  };
  read(store.root?.children ?? []);
  return sentences;
}
