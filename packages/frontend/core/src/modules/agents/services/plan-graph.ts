/**
 * A plan drawn as a graph: each step a box, in a column by how far down the
 * plan it is, with an arrow from every step it waits on, and a dashed arrow
 * back from a check or a gate to each step it can send back.
 *
 * The same drawing serves a plan nobody has run (boxes with no status) and
 * a run (each box in its step's state).
 */

/** What the layout needs of a step; a template's and a run's both have it. */
export interface PlanGraphStep {
  id: string;
  kind: 'agent' | 'gate';
  needs: string[];
  /** For a check: the steps it may send back. */
  sendsBack?: string[];
  /** For a gate: the steps its options can send back. */
  redoes?: string[];
}

export interface PlanGraphNode {
  id: string;
  /** Column: 0 for steps that wait on nothing. */
  column: number;
  /** Row within the column, from the top. */
  row: number;
  x: number;
  y: number;
}

export interface PlanGraphEdge {
  from: string;
  to: string;
  /** `back`: work sent back from a check or a gate, drawn dashed. */
  kind: 'needs' | 'back';
  /** An SVG path, in the graph's own coordinates. */
  path: string;
}

export interface PlanGraphLayout {
  nodes: PlanGraphNode[];
  edges: PlanGraphEdge[];
  width: number;
  height: number;
}

export const NODE_WIDTH = 156;
export const NODE_HEIGHT = 60;
const COLUMN_GAP = 40;
const ROW_GAP = 20;
/** Room under the boxes for the arrows that go back. */
const BACK_LANE = 26;

/**
 * Each step's column: one past the furthest of the steps it waits on. A
 * step that names one the plan doesn't have (a piece dropped by a work
 * split) or that is part of a loop is placed as if it waited on nothing
 * more, so a broken plan still draws.
 */
function columns(steps: PlanGraphStep[]): Map<string, number> {
  const byId = new Map(steps.map(step => [step.id, step]));
  const column = new Map<string, number>();
  const visiting = new Set<string>();
  const place = (id: string): number => {
    const known = column.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const needs = (byId.get(id)?.needs ?? []).filter(need => byId.has(need));
    const at = needs.length ? Math.max(...needs.map(place)) + 1 : 0;
    visiting.delete(id);
    column.set(id, at);
    return at;
  };
  for (const step of steps) place(step.id);
  return column;
}

export function layoutPlan(steps: PlanGraphStep[]): PlanGraphLayout {
  const column = columns(steps);
  const rowsIn = new Map<number, number>();
  const nodes: PlanGraphNode[] = steps.map(step => {
    const at = column.get(step.id) ?? 0;
    const row = rowsIn.get(at) ?? 0;
    rowsIn.set(at, row + 1);
    return { id: step.id, column: at, row, x: 0, y: 0 };
  });
  const tallest = Math.max(1, ...rowsIn.values());
  const boxesHeight = tallest * NODE_HEIGHT + (tallest - 1) * ROW_GAP;
  for (const node of nodes) {
    // A column with fewer boxes than the tallest sits centred beside it.
    const count = rowsIn.get(node.column) ?? 1;
    const own = count * NODE_HEIGHT + (count - 1) * ROW_GAP;
    node.x = node.column * (NODE_WIDTH + COLUMN_GAP);
    node.y = (boxesHeight - own) / 2 + node.row * (NODE_HEIGHT + ROW_GAP);
  }
  const at = new Map(nodes.map(node => [node.id, node]));

  const edges: PlanGraphEdge[] = [];
  let backs = 0;
  for (const step of steps) {
    const to = at.get(step.id);
    if (!to) continue;
    for (const need of step.needs) {
      const from = at.get(need);
      if (!from) continue;
      const x1 = from.x + NODE_WIDTH;
      const y1 = from.y + NODE_HEIGHT / 2;
      const x2 = to.x;
      const y2 = to.y + NODE_HEIGHT / 2;
      const bend = (x2 - x1) / 2;
      edges.push({
        from: need,
        to: step.id,
        kind: 'needs',
        path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`,
      });
    }
    for (const target of [...(step.sendsBack ?? []), ...(step.redoes ?? [])]) {
      const back = at.get(target);
      if (!back || back === to) continue;
      // Down from the sender, along under the boxes, up into the step sent
      // back. Each gets a lane of its own so two don't draw as one.
      const lane = boxesHeight + 12 + (backs % 3) * 7;
      backs += 1;
      const x1 = to.x + NODE_WIDTH / 2 - 10;
      const x2 = back.x + NODE_WIDTH / 2 + 10;
      // With a box under the step sent back, the arrow comes up beside
      // the column and in from the left, not through that box.
      const covered = nodes.some(
        node => node.column === back.column && node.row > back.row
      );
      const beside = back.x - COLUMN_GAP / 2 + 6;
      const into = back.y + NODE_HEIGHT - 12;
      const end = covered
        ? `L ${beside} ${lane} L ${beside} ${into} L ${back.x} ${into}`
        : `L ${x2} ${lane} L ${x2} ${back.y + NODE_HEIGHT}`;
      edges.push({
        from: step.id,
        to: target,
        kind: 'back',
        path: `M ${x1} ${to.y + NODE_HEIGHT} L ${x1} ${lane} ${end}`,
      });
    }
  }

  const lastColumn = Math.max(0, ...nodes.map(node => node.column));
  return {
    nodes,
    edges,
    width: (lastColumn + 1) * NODE_WIDTH + lastColumn * COLUMN_GAP,
    height: boxesHeight + (backs ? BACK_LANE + 8 : 0),
  };
}
