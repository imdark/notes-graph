/**
 * An automation's description, and the agent run that writes one for an
 * automation made without it. The description is what an agent reads to
 * decide whether the automation's tool is the one it wants (see
 * copilot/mcp/automation-tools.ts), so it says what the code does and the
 * input it takes.
 */

/** Longest description kept. */
export const MAX_DESCRIPTION_CHARS = 600;
/** The agent profile of a run that writes a description (agent-profiles.ts). */
export const DESCRIBE_AGENT_MODEL = 'describe-automation';
/** Most of an automation's code a describing run is given. */
const MAX_CODE_CHARS = 30_000;

/** A description as stored: one paragraph, capped; null when empty. */
export function cleanDescription(value: unknown): string | null {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, MAX_DESCRIPTION_CHARS) : null;
}

/** The body `RegistryJobService.enqueue` takes for a describing run. */
export function describeJobBody(
  automation: { id: string; name: string; runtime: string; triggers: unknown },
  code: string
): Record<string, unknown> {
  const clipped =
    code.length > MAX_CODE_CHARS
      ? `${code.slice(0, MAX_CODE_CHARS)}\n… (cut: ${code.length - MAX_CODE_CHARS} more characters)`
      : code;
  return {
    agentId: 'describe-automation',
    agentName: 'Describe automation',
    model: DESCRIBE_AGENT_MODEL,
    title: `Describe "${automation.name}"`.slice(0, 120),
    instructions: [
      `The automation "${automation.name}" (id ${automation.id}) was saved without a description. Write one from its code, below, and save it with mcp__notesgraph__set_automation_description {automationId: "${automation.id}", description}.`,
      'Other agents read the description to decide whether to run this automation, so say, in two or three plain sentences and at most 500 characters: what it does and to what (which notes, services or devices); what input it takes, naming the fields of `input` its code reads and which are required, or that it takes none; and what it returns.',
      'Describe what the code does, not how. Mention anything it does that a caller should know first: sending a message, deploying, deleting, spending money.',
      'Read nothing else and change nothing else. Do not run the automation. Do not ask the person anything: when the code is too unclear to describe, save the best one-sentence description you can. Finish with the description as your answer.',
    ].join('\n\n'),
    context: [
      `Name: ${automation.name}`,
      `Written in: ${automation.runtime}`,
      `Triggers: ${JSON.stringify(automation.triggers ?? [])}`,
      'Code:',
      clipped,
    ].join('\n'),
    maxSteps: 4,
  };
}
