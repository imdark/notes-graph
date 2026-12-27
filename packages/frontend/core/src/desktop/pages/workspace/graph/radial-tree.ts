export interface TreeNode {
  id: string;
  children: TreeNode[];
  /** Leaf count below this node (1 for a leaf), which sizes its wedge. */
  leaves: number;
}

/**
 * The spanning tree the radial layout draws, built breadth-first from
 * `rootId`: every doc sits on the ring of its shortest link distance from the
 * root. Depth-first, a well-linked workspace came out as one long chain, one
 * doc per ring, all at the same angle: a straight line.
 *
 * `visited` is shared across calls, so a doc already in an earlier tree is
 * not placed again. `order` lists the nodes breadth-first.
 */
export function buildBreadthFirstTree(
  rootId: string,
  neighbours: (id: string) => string[],
  visited: Set<string>
): { root: TreeNode; order: TreeNode[] } {
  visited.add(rootId);
  const root: TreeNode = { id: rootId, children: [], leaves: 0 };
  const order = [root];
  // An array iterator reads the length each step, so it also visits the
  // children pushed below: `order` is the queue.
  for (const node of order) {
    for (const id of neighbours(node.id)) {
      if (visited.has(id)) continue;
      visited.add(id);
      const child: TreeNode = { id, children: [], leaves: 0 };
      node.children.push(child);
      order.push(child);
    }
  }
  // Children come after their parent in `order`, so walking it backwards
  // counts every subtree before the node above it.
  for (let i = order.length - 1; i >= 0; i--) {
    const node = order[i];
    node.leaves = node.children.length
      ? node.children.reduce((sum, c) => sum + c.leaves, 0)
      : 1;
  }
  return { root, order };
}
