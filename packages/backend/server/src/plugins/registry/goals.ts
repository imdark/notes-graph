/**
 * The user's active goals, for an agent run's system prompt: open to-dos
 * tagged #goal anywhere in the workspace (what the journal's day calendar
 * shows). A goal can carry a name, `#id:marathon`; a task that serves it
 * says so with `#goal:marathon`, which list_blocks finds by its props.
 *
 * Adapted from LifeOS's TELOS, where goals have stable ids and work items
 * name the goal they serve (danielmiessler/LifeOS USER/TELOS/TELOS.md).
 */

export interface Goal {
  docId: string;
  blockId: string;
  text: string;
  /** From `#id:<name>` on the goal, lowercase; null without one. */
  id: string | null;
}

/** Most goals named in a run's prompt; the rest are left to list_blocks. */
export const MAX_GOALS = 12;
const MAX_GOAL_TEXT = 200;

/** A goal's name from its props (`id:marathon`), or null. */
export function goalId(props: string[]): string | null {
  for (const prop of props) {
    const match = /^id:([\w-]+)$/i.exec(prop.trim());
    if (match) return match[1].toLowerCase();
  }
  return null;
}

/** A goal line without its markup: the #tags, #key:value props and status words. */
export function goalText(content: string): string {
  return content
    .replace(/(^|\s)#[\w-]+(?::[\w-]+)?/g, ' ')
    .replace(/^\s*(TODO|DOING|IN-PROGRESS)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_GOAL_TEXT);
}

/** Open goals only: a ticked or done goal is no longer active. */
export const isOpen = (status: string) =>
  !!status && !['done', 'cancelled', 'canceled'].includes(status.toLowerCase());

/** The system prompt's section for the active goals; empty for none. */
export function goalsSection(goals: Goal[]): string {
  if (!goals.length) return '';
  const lines = goals
    .slice(0, MAX_GOALS)
    .map(goal => `- ${goal.text}${goal.id ? ` (#goal:${goal.id})` : ''}`);
  return (
    `The user's active goals, from their #goal to-dos:\n${lines.join('\n')}\n` +
    `When a task you create or file serves one of these goals, tag it with ` +
    `the goal's #goal:<name> so the user can see which work moves which goal. ` +
    `Don't create tasks just to serve a goal unless asked.\n`
  );
}
