import type { Automation } from './automations';

/**
 * What an automation gets as `input` when it is run from the Cmd/Ctrl+K
 * palette or picked in the capture hand-off menu: the note, the blocks and
 * their text. `url` is the first link in the text, so an automation written
 * for a webhook body of `{"url": "..."}` works from either place unchanged.
 */
export interface AutomationHandOffInput {
  source: 'palette' | 'capture';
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
