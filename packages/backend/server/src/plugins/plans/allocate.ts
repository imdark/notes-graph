/**
 * Allocation: how many agents a step gets is decided while the plan runs,
 * by a document an earlier step wrote.
 *
 * A step with `split: <document>` takes its work from that document's
 * "Work split" section, which has lines "- <step>: <what to build>":
 *
 *   no work ("none")   the step does not run; what waited on it waits on
 *                      what it waited on
 *   one line           it runs once, told that line
 *   several lines      one agent per line, at once, each a step of its own
 *                      (`<step>-1`, `<step>-2`, ...) with its own branch and
 *                      document
 *
 * `allocate` is a pure function from the plan as written and the documents
 * accepted so far to the plan as it now stands. The conductor calls it every
 * time it looks at a run, so a split that is rewritten (its step sent back)
 * changes the plan again, and nothing but the written plan is stored.
 */
import {
  type AgentStep,
  type GateStep,
  type Plan,
  type PlanStep,
  writablePaths,
} from './spec';

export const SPLIT_HEADING = 'Work split';
/** The most agents one step may be split into. */
export const MAX_ITEMS = 6;

const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
const LINE = /^\s*(?:[-*+]|\d+[.)])\s+`?([a-z][a-z0-9-]*)`?\s*:\s*(.+?)\s*$/;
const NONE = /^(none|nothing|n\/a|-)\b/i;

/**
 * The work a document's "Work split" section gives each step: a list of
 * items, empty for a step it says has none. Null when it has no such section.
 */
export function readSplit(document: string): Record<string, string[]> | null {
  const split: Record<string, string[]> = {};
  let inside = false;
  let found = false;
  for (const line of document.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) {
      inside = heading[1].toLowerCase() === SPLIT_HEADING.toLowerCase();
      found = found || inside;
      continue;
    }
    if (!inside) continue;
    const item = LINE.exec(line);
    if (!item) continue;
    const [, stepId, what] = item;
    split[stepId] = split[stepId] ?? [];
    if (!NONE.test(what)) split[stepId].push(what);
  }
  return found ? split : null;
}

/** The steps that take their work from a step's document. */
export function splitters(plan: Plan, step: AgentStep): AgentStep[] {
  return plan.steps.filter(
    (other): other is AgentStep =>
      other.kind === 'agent' && other.split === step.produces
  );
}

/** What a step whose document splits the work is told about writing it. */
export function splitInstructions(plan: Plan, step: AgentStep): string | null {
  const takers = splitters(plan, step);
  if (takers.length === 0) return null;
  const lines = takers.map(taker => {
    const paths = writablePaths(plan, plan.roles[taker.role]);
    return `- ${taker.id} (${taker.role}${paths ? `; owns ${paths.join(', ')}` : ''})`;
  });
  return [
    `Your document decides who works next. End it with a section headed "${SPLIT_HEADING}" that has a line for each of these steps:`,
    lines.join('\n'),
    `Write each line as "- <step>: <what that agent is to build>", saying enough that the agent knows where its part starts and ends. Write "- <step>: none" for a step with nothing to do: it will not run.`,
    `Give a step more than one line (at most ${MAX_ITEMS}) to have that many agents work at once, one per line. Only for pieces that touch different files: each agent works on a branch of its own and the branches are merged after, so two that change the same file collide. Pieces that share files are one line.`,
    `If you have the code_affected tool, give it your pieces before you write two lines for one step, as its "pieces" input: it says which share files and which use what another one changes. Where one uses another, make them one line, or say in both lines the exact names and types the two agree on.`,
  ].join('\n');
}

/** What is wrong with the split a step's document gives; null when it can be followed. */
export function splitProblem(
  plan: Plan,
  step: AgentStep,
  document: string
): string | null {
  const takers = splitters(plan, step).map(taker => taker.id);
  if (takers.length === 0) return null;
  const split = readSplit(document);
  const how = `Add a section headed "${SPLIT_HEADING}" with a line "- <step>: <what to build>" for each of: ${takers.join(', ')} ("- <step>: none" for a step with nothing to do).`;
  if (!split) return `Your document has no work split. ${how}`;
  const missing = takers.filter(taker => !split[taker]);
  if (missing.length) {
    return `Your work split says nothing for ${missing.join(', ')}. ${how}`;
  }
  const strangers = Object.keys(split).filter(id => !takers.includes(id));
  if (strangers.length) {
    return `Your work split gives work to ${strangers.join(', ')}, which cannot take it. The steps it may name are: ${takers.join(', ')}.`;
  }
  const crowded = takers.filter(taker => split[taker].length > MAX_ITEMS);
  if (crowded.length) {
    return `Your work split gives ${crowded.join(', ')} more than ${MAX_ITEMS} pieces. Join pieces until each step has at most ${MAX_ITEMS}.`;
  }
  return null;
}

/** `list` with `from` replaced by `to`, in place, with nothing twice. */
function swap(list: string[], from: string, to: string[]): string[] {
  return [...new Set(list.flatMap(item => (item === from ? to : [item])))];
}

function withItem(step: AgentStep, item: string, part: number, of: number) {
  const others =
    of > 1
      ? ` This is part ${part} of ${of}. The other parts belong to other agents, working at the same time on branches of their own: build only yours, and leave the files of theirs alone.`
      : '';
  return [step.instructions, `Your part of the work:${others}\n${item}`]
    .filter(Boolean)
    .join('\n\n');
}

export interface Allocation {
  /** The plan as it stands with the splits accepted so far applied. */
  plan: Plan;
  /** Steps of the written plan that have no work and do not run. */
  skipped: string[];
}

/**
 * The plan with each split step whose document is in (`documents`, by name)
 * replaced by one step per piece of work, and everything that named it
 * (needs, reads, shows, a check's send-backs, a gate's "redo") pointed at
 * the pieces instead.
 */
export function allocate(
  plan: Plan,
  documents: Record<string, string | undefined>
): Allocation {
  let steps: PlanStep[] = plan.steps;
  const skipped: string[] = [];
  for (const written of plan.steps) {
    if (written.kind !== 'agent' || !written.split) continue;
    const document = documents[written.split];
    if (document === undefined) continue;
    const items = readSplit(document)?.[written.id];
    // Not said: it runs once, as written.
    if (!items) continue;
    // As it stands now: an earlier split may have changed what it needs.
    const step = steps.find(s => s.id === written.id) as AgentStep;
    const pieces: AgentStep[] =
      items.length === 1
        ? [
            {
              ...step,
              split: null,
              instructions: withItem(step, items[0], 1, 1),
            },
          ]
        : items.map((item, index) => ({
            ...step,
            id: `${step.id}-${index + 1}`,
            produces: `${step.produces}-${index + 1}`,
            split: null,
            instructions: withItem(step, item, index + 1, items.length),
          }));
    if (pieces.length === 0) skipped.push(step.id);
    const ids = pieces.map(piece => piece.id);
    const written_ = pieces.map(piece => piece.produces);

    steps = steps.flatMap((other): PlanStep[] => {
      if (other.id === step.id) return pieces;
      // With no piece to wait on, it waits on what the step waited on.
      const needs = swap(other.needs, step.id, ids.length ? ids : step.needs);
      if (other.kind === 'gate') {
        const gate: GateStep = {
          ...other,
          needs,
          shows: swap(other.shows, step.produces, written_),
          options: other.options.flatMap(option =>
            option.action.does === 'redo' && option.action.step === step.id
              ? pieces.map((piece, index) => ({
                  label:
                    pieces.length > 1
                      ? `${option.label} ${index + 1}`
                      : option.label,
                  action: { does: 'redo' as const, step: piece.id },
                }))
              : [option]
          ),
        };
        return [gate];
      }
      const sendsBack = other.check
        ? swap(other.check.sendsBack, step.id, ids)
        : [];
      return [
        {
          ...other,
          needs,
          reads: swap(other.reads, step.produces, written_),
          // With nobody left to send work back to, it only reports.
          check:
            other.check && sendsBack.length
              ? { ...other.check, sendsBack }
              : null,
        },
      ];
    });
  }
  return { plan: { ...plan, steps }, skipped };
}
