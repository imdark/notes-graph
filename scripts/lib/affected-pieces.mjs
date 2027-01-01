// Whether pieces of work can be done at the same time, each on its own branch.

/**
 * `pieces` are {name, starts, fresh}: starts as ImportGraph.affected takes
 * them, fresh the files that don't exist yet.
 *
 * Answers `shared` (files two pieces both change), `uses` (a piece's file
 * that uses what another piece's files export, with the trail between them)
 * and `groups` (pieces joined by either; each group is one agent's work, or
 * has an order).
 */
export function comparePieces(graph, pieces, depth) {
  const filesOf = new Map(
    pieces.map(({ name, starts, fresh }) => [
      name,
      new Set([...starts.map(([path]) => path), ...fresh]),
    ])
  );
  const shared = [];
  pieces.forEach((a, i) => {
    for (const b of pieces.slice(i + 1)) {
      const files = [...filesOf.get(a.name)].filter(path =>
        filesOf.get(b.name).has(path)
      );
      if (files.length) shared.push({ pieces: [a.name, b.name], files });
    }
  });

  const uses = [];
  for (const used of pieces) {
    const { reached } = graph.affected(used.starts, depth);
    for (const user of pieces) {
      if (user === used) continue;
      const trails = [...filesOf.get(user.name)]
        .filter(path => reached.has(path))
        .sort(
          (a, b) =>
            reached.get(a).steps - reached.get(b).steps || (a < b ? -1 : 1)
        )
        .map(path => graph.trail(reached, path));
      if (trails.length) uses.push({ piece: user.name, of: used.name, trails });
    }
  }

  const groupOf = new Map(pieces.map(({ name }) => [name, [name]]));
  const join = (a, b) => {
    const [to, from] = [groupOf.get(a), groupOf.get(b)];
    if (to === from) return;
    to.push(...from);
    for (const name of from) groupOf.set(name, to);
  };
  for (const { pieces: pair } of shared) join(...pair);
  for (const { piece, of } of uses) join(piece, of);

  return {
    pieces: pieces.map(({ name }) => ({
      name,
      files: [...filesOf.get(name)].sort(),
      fresh: pieces.find(piece => piece.name === name).fresh,
    })),
    shared,
    uses,
    groups: [...new Set(groupOf.values())],
  };
}
