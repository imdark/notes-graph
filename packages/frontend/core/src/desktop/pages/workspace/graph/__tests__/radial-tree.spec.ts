import { describe, expect, test } from 'vitest';

import { buildBreadthFirstTree, type TreeNode } from '../radial-tree';

/** Undirected neighbours from an edge list, in the order the edges are given. */
const graph = (edges: [string, string][]) => {
  const map = new Map<string, string[]>();
  for (const [a, b] of edges) {
    map.set(a, [...(map.get(a) ?? []), b]);
    map.set(b, [...(map.get(b) ?? []), a]);
  }
  return (id: string) => map.get(id) ?? [];
};

const depthOf = (root: TreeNode) => {
  const depth = new Map<string, number>();
  const walk = (node: TreeNode, d: number) => {
    depth.set(node.id, d);
    node.children.forEach(c => walk(c, d + 1));
  };
  walk(root, 0);
  return depth;
};

describe('buildBreadthFirstTree', () => {
  test('puts every doc linked to the root on the first ring', () => {
    // Every note links the hub and the next note: depth-first walked this as
    // one chain, hub -> a -> b -> c -> d.
    const neighbours = graph([
      ['hub', 'a'],
      ['a', 'b'],
      ['hub', 'b'],
      ['b', 'c'],
      ['hub', 'c'],
      ['c', 'd'],
      ['hub', 'd'],
    ]);
    const { root } = buildBreadthFirstTree('hub', neighbours, new Set());
    expect(root.children.map(c => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(root.leaves).toBe(4);
  });

  test('places each doc at its shortest distance and counts leaves', () => {
    const neighbours = graph([
      ['r', 'a'],
      ['r', 'b'],
      ['a', 'a1'],
      ['a', 'a2'],
      ['b', 'b1'],
      ['a2', 'b1'],
    ]);
    const { root, order } = buildBreadthFirstTree('r', neighbours, new Set());
    expect(Object.fromEntries(depthOf(root))).toEqual({
      r: 0,
      a: 1,
      b: 1,
      a1: 2,
      a2: 2,
      b1: 2,
    });
    expect(order.map(n => n.id)).toEqual(['r', 'a', 'b', 'a1', 'a2', 'b1']);
    expect(root.leaves).toBe(3);
  });

  test('leaves out docs an earlier tree took', () => {
    const neighbours = graph([
      ['x', 'shared'],
      ['y', 'shared'],
    ]);
    const visited = new Set<string>();
    buildBreadthFirstTree('x', neighbours, visited);
    const { root } = buildBreadthFirstTree('y', neighbours, visited);
    expect(root.children).toEqual([]);
    expect(root.leaves).toBe(1);
  });
});
