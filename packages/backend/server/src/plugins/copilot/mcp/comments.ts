import { randomUUID } from 'node:crypto';

import { z } from 'zod';

/** The marker BlockSuite puts on a serialised Y.Text. */
const TEXT_MARKER = '$blocksuite:internal:text$';

type SnapshotBlock = {
  flavour?: string;
  props?: Record<string, unknown>;
  children?: SnapshotBlock[];
};

function deltaText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const delta = (value as { delta?: unknown }).delta;
  if (!Array.isArray(delta)) return '';
  return delta
    .map(op => {
      const insert = (op as { insert?: unknown })?.insert;
      return typeof insert === 'string' ? insert : '';
    })
    .join('');
}

/**
 * A comment's or reply's text, one line per paragraph. The body is a
 * BlockSuite doc snapshot (what the comment editor saves), so its text is
 * spread over the paragraph blocks under the page's note.
 */
export function commentText(content: unknown): string {
  const snapshot = (content as { snapshot?: { blocks?: SnapshotBlock } })
    ?.snapshot;
  const lines: string[] = [];
  const walk = (block: SnapshotBlock | undefined) => {
    if (!block) return;
    // The page block's title is always empty in a comment.
    if (!block.flavour?.endsWith(':page')) {
      const text = deltaText(block.props?.text);
      if (text) lines.push(text);
    }
    for (const child of block.children ?? []) walk(child);
  };
  walk(snapshot?.blocks);
  return lines.join('\n').trim();
}

function textProp(text: string) {
  return { [TEXT_MARKER]: true, delta: text ? [{ insert: text }] : [] };
}

/**
 * The content of a reply an agent writes: the same shape the comment editor
 * saves (page → note → one paragraph per line), so the app renders it as if
 * typed.
 */
export function replyContent(text: string) {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => ({
      type: 'block',
      id: randomUUID(),
      flavour: 'notesgraph:paragraph',
      props: { type: 'text', text: textProp(line) },
      children: [],
    }));
  const pageId = randomUUID();
  return {
    snapshot: {
      type: 'page',
      meta: { id: pageId, title: '', tags: [], createDate: Date.now() },
      blocks: {
        type: 'block',
        id: pageId,
        flavour: 'notesgraph:page',
        props: { title: textProp('') },
        children: [
          {
            type: 'block',
            id: randomUUID(),
            flavour: 'notesgraph:note',
            props: {},
            children: paragraphs,
          },
        ],
      },
    },
    attachments: [],
  };
}

export const SEVERITIES = ['high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];

const AgentMarkSchema = z.object({
  name: z.string(),
  /** The agent run that wrote it, when one did. */
  run: z.string().optional(),
  /** On a comment the agent started: a draft waiting for a person's verdict. */
  severity: z.enum(SEVERITIES).optional(),
});

/**
 * Who wrote a comment or reply, kept as `agent` in its content because its
 * userId is the person the agent works for. The app saves a comment a person
 * edited without this mark, which makes the comment theirs.
 */
export type AgentMark = z.infer<typeof AgentMarkSchema>;

export function agentMark(content: unknown): AgentMark | null {
  const parsed = AgentMarkSchema.safeParse(
    (content as { agent?: unknown } | null)?.agent
  );
  return parsed.success ? parsed.data : null;
}

/** The text of an agent's draft comment: "🤖 High: …", then its signature. */
export function draftText(text: string, severity: Severity, name: string) {
  const label = severity[0].toUpperCase() + severity.slice(1);
  return `🤖 ${label}: ${text.trim()}\n— ${name}, via MCP`;
}

type Thread = {
  content: unknown;
  resolved: boolean;
  replies: { content: unknown }[];
};

/**
 * Whether a thread is an agent's suggestion no person has judged yet: they
 * give their verdict by replying to it or resolving it.
 */
export function awaitsVerdict({ content, resolved, replies }: Thread) {
  return (
    !!agentMark(content)?.severity &&
    !resolved &&
    replies.every(reply => agentMark(reply.content))
  );
}
