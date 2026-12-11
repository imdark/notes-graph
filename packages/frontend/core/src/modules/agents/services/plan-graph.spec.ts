import { describe, expect, test } from 'vitest';

import {
  layoutPlan,
  NODE_HEIGHT,
  NODE_WIDTH,
  type PlanGraphStep,
} from './plan-graph';

const agent = (
  id: string,
  needs: string[] = [],
  over: Partial<PlanGraphStep> = {}
): PlanGraphStep => ({ id, kind: 'agent', needs, ...over });

const FACTORY: PlanGraphStep[] = [
  agent('spec'),
  { id: 'approve', kind: 'gate', needs: ['spec'], redoes: ['spec'] },
  agent('backend', ['approve']),
  agent('frontend', ['approve']),
  agent('verify', ['backend', 'frontend'], {
    sendsBack: ['backend', 'frontend'],
  }),
];

describe('layoutPlan', () => {
  test('a step sits one column past the furthest step it waits on', () => {
    const { nodes } = layoutPlan(FACTORY);
    expect(nodes.map(node => [node.id, node.column, node.row])).toEqual([
      ['spec', 0, 0],
      ['approve', 1, 0],
      ['backend', 2, 0],
      ['frontend', 2, 1],
      ['verify', 3, 0],
    ]);
    // A step that also waits on an early one still goes after the late one.
    const late = layoutPlan([
      agent('a'),
      agent('b', ['a']),
      agent('c', ['a', 'b']),
    ]);
    expect(late.nodes.map(node => node.column)).toEqual([0, 1, 2]);
  });

  test('steps that run at once stack, and the lone ones sit centred beside them', () => {
    const { nodes, width, height } = layoutPlan(FACTORY);
    const at = Object.fromEntries(nodes.map(node => [node.id, node]));
    expect(at.frontend.y).toBeGreaterThan(at.backend.y + NODE_HEIGHT);
    expect(at.backend.x).toBe(at.frontend.x);
    expect(at.spec.y + NODE_HEIGHT / 2).toBe(
      (at.backend.y + at.frontend.y + NODE_HEIGHT) / 2
    );
    expect(width).toBe(at.verify.x + NODE_WIDTH);
    // Room under the boxes for the arrows that go back.
    expect(height).toBeGreaterThan(at.frontend.y + NODE_HEIGHT);
  });

  test('an arrow from each step waited on, and a dashed one back for each step it can send back', () => {
    const { edges } = layoutPlan(FACTORY);
    expect(edges.map(edge => `${edge.from}>${edge.to}:${edge.kind}`)).toEqual([
      'spec>approve:needs',
      'approve>spec:back',
      'approve>backend:needs',
      'approve>frontend:needs',
      'backend>verify:needs',
      'frontend>verify:needs',
      'verify>backend:back',
      'verify>frontend:back',
    ]);
    const forward = edges[0].path;
    expect(forward.startsWith(`M ${NODE_WIDTH} ${NODE_HEIGHT + 10}`)).toBe(
      true
    );
    // Two arrows back don't share a line.
    const [one, two] = edges.filter(
      edge => edge.kind === 'back' && edge.from === 'verify'
    );
    expect(one.path).not.toBe(two.path);
    // backend has frontend under it: its arrow comes in from the left.
    const at = Object.fromEntries(
      layoutPlan(FACTORY).nodes.map(node => [node.id, node])
    );
    expect(
      one.path.endsWith(`L ${at.backend.x} ${at.backend.y + NODE_HEIGHT - 12}`)
    ).toBe(true);
    expect(two.path.endsWith(`${at.frontend.y + NODE_HEIGHT}`)).toBe(true);
  });

  test('a plan with no arrows back takes no room for them', () => {
    const { height, edges } = layoutPlan([agent('a'), agent('b', ['a'])]);
    expect(height).toBe(NODE_HEIGHT);
    expect(edges).toHaveLength(1);
  });

  test('a broken plan still draws: a step it does not have, a loop, nothing', () => {
    const missing = layoutPlan([
      agent('b', ['gone'], { sendsBack: ['also-gone'] }),
    ]);
    expect(missing.nodes).toEqual([
      expect.objectContaining({ id: 'b', column: 0 }),
    ]);
    expect(missing.edges).toEqual([]);

    const loop = layoutPlan([agent('a', ['b']), agent('b', ['a'])]);
    expect(loop.nodes).toHaveLength(2);

    expect(layoutPlan([])).toEqual({
      nodes: [],
      edges: [],
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    });
  });
});
