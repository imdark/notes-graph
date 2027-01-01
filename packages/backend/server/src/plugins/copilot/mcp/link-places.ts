import { z } from 'zod';

import { tokenList } from '../search-filter';
import { formatHeadingPath } from './outline';

/** What the indexer adds to a linking block (`add_link_context` in native). */
const LinkContext = z.object({
  headings: z.array(z.string()).optional(),
  headingBlockId: z.string().optional(),
  linkTypes: z.record(z.array(z.string())).optional(),
});

/** A block that links to a note. */
export type LinkPlace = {
  blockId: string;
  /** The path of the heading it is under, as read_section takes it. */
  heading?: string;
  headingBlockId?: string;
  /** What the link is written as: `depends-on` for `depends-on:: [[Note]]`. */
  types?: string[];
};

/** An index row from before links carried a context has none. */
function linkContext(additional: unknown): z.infer<typeof LinkContext> {
  const [json] = tokenList(additional);
  if (!json) return {};
  try {
    return LinkContext.parse(JSON.parse(json));
  } catch {
    return {};
  }
}

/** The blocks that link to each note, by the note's id. */
export function linkPlaces(
  nodes: { fields: Record<string, unknown> }[]
): Map<string, LinkPlace[]> {
  const places = new Map<string, LinkPlace[]>();
  for (const { fields } of nodes) {
    const [blockId = ''] = tokenList(fields.blockId);
    const { headings, headingBlockId, linkTypes } = linkContext(
      fields.additional
    );
    for (const docId of new Set(tokenList(fields.refDocId))) {
      const place: LinkPlace = { blockId };
      if (headings?.length && headingBlockId) {
        place.heading = formatHeadingPath({
          blockId: headingBlockId,
          titles: headings,
        });
        place.headingBlockId = headingBlockId;
      }
      const types = linkTypes?.[docId];
      if (types?.length) place.types = types;

      const known = places.get(docId);
      if (known) known.push(place);
      else places.set(docId, [place]);
    }
  }
  return places;
}
