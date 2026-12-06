import { generateDocPath } from '../../../core/utils/doc';
import { DocMode } from '../../../models';

/** A link shown after the "Edited via MCP" stamp: the run that made the edit. */
export interface StampLink {
  label: string;
  url: string;
}

/** The parts of a registry job the stamp links to. */
export interface StampRun {
  id: string;
  docId: string | null;
  blockId: string | null;
}

/**
 * Links to the agent run behind an MCP edit, and to the block the run was
 * started on when it has one: whoever reads the note later can open the run
 * (its log, what else it changed) and what asked for it.
 */
export function runStampLinks(
  workspaceId: string,
  run: StampRun,
  link: (path: string) => string
): StampLink[] {
  const links: StampLink[] = [
    {
      label: 'agent run',
      url: link(
        `/workspace/${workspaceId}/agents?job=${encodeURIComponent(run.id)}`
      ),
    },
  ];
  if (run.docId) {
    links.push({
      label: 'started from',
      url: link(
        generateDocPath({
          workspaceId,
          docId: run.docId,
          mode: DocMode.page,
          blockId: run.blockId ?? undefined,
        })
      ),
    });
  }
  return links;
}

/** The stamp line's start for an agent: a line starting so is its stamp. */
export function stampPrefix(name: string) {
  return `> Edited via MCP by ${name} — `;
}

/**
 * `content` with the "Edited via MCP by <agent> — <time>" stamp at its end,
 * followed by `links`. The agent's own stamp on the last line is refreshed
 * rather than stacked, so an agent echoing the note back doesn't pile them up.
 */
export function stampAttribution(
  content: string,
  agent: string | undefined,
  now: Date,
  links: StampLink[] = []
): string {
  const name = (agent ?? '').replace(/[\r\n]+/g, ' ').trim() || 'AI agent';
  const time = now.toISOString().slice(0, 16).replace('T', ' ');
  const stamp = [
    `${stampPrefix(name)}${time}`,
    ...links.map(({ label, url }) => `[${label}](${url})`),
  ].join(' · ');
  const trimmed = content.replace(/\s+$/, '');
  const lastLine = trimmed.split('\n').at(-1) ?? '';
  if (lastLine.startsWith(stampPrefix(name))) {
    return `${trimmed.slice(0, trimmed.length - lastLine.length)}${stamp}`;
  }
  return `${trimmed}\n\n${stamp}`;
}
