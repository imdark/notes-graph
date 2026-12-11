import type { Automation } from './automations';

/**
 * What an automation gets as `input` when it is run from the Cmd/Ctrl+K
 * palette, picked in the capture hand-off menu or picked in a line's
 * "Assign to agent" menu: the note, the blocks and their text. `url` is the
 * first link in the text, so an automation written for a webhook body of
 * `{"url": "..."}` works from any of them unchanged.
 */
export interface AutomationHandOffInput {
  source: 'palette' | 'capture' | 'line';
  docId: string;
  blockIds: string[];
  text: string;
  url?: string;
}

const LINK = /https?:\/\/[^\s)\]>"']+/;

export function automationHandOffInput(
  source: AutomationHandOffInput['source'],
  docId: string,
  blockIds: string[],
  text: string
): AutomationHandOffInput {
  const url = LINK.exec(text)?.[0];
  return { source, docId, blockIds, text, ...(url ? { url } : {}) };
}

/**
 * The text of one block as an automation reads it: what is written, then
 * each link the words don't spell out (a titled link, a bookmark or embed
 * block's address), one per line.
 */
export function blockTextWithLinks(block: {
  text?: string;
  linkTargets?: (string | null | undefined)[];
}): string {
  const text = block.text ?? '';
  const lines = text ? [text] : [];
  for (const link of block.linkTargets ?? []) {
    if (link && !lines.some(line => line.includes(link))) lines.push(link);
  }
  return lines.join('\n');
}

/** As much of a block's model as its text and links are read from. */
export interface HandOffBlock {
  text?: {
    toString(): string;
    toDelta(): { attributes?: Record<string, unknown> }[];
  };
  props?: unknown;
}

/** {@link blockTextWithLinks} of a block in the editor. */
export function modelTextWithLinks(model: HandOffBlock): string {
  const url = (model.props as { url?: unknown } | undefined)?.url;
  return blockTextWithLinks({
    text: model.text?.toString(),
    linkTargets: [
      ...(model.text?.toDelta() ?? []).map(op => {
        const link = op.attributes?.link;
        return typeof link === 'string' ? link : null;
      }),
      typeof url === 'string' ? url : null,
    ],
  });
}

/**
 * Whether an automation is offered to be run by hand: it is on, it is
 * deployed to a device, and it isn't one that only makes sense around an
 * agent run or a workspace event (its `input` is that run or event).
 */
export function automationRunsByHand(automation: Automation): boolean {
  if (!automation.enabled || !automation.deployments.length) return false;
  return (
    automation.triggers.length === 0 ||
    automation.triggers.some(
      trigger => trigger.type !== 'hook' && trigger.type !== 'event'
    )
  );
}
