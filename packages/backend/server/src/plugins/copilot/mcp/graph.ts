/**
 * Multi-hop walks over the link graph between notes, for the get_neighbors,
 * shortest_path and query_graph tools. get_links and get_backlinks go one hop;
 * these let an agent ask for a neighbourhood or a path in one call instead of
 * walking the graph itself.
 *
 * The graph is built from the block index's refDocId links and holds only
 * notes the caller may read, so a walk never passes through, or reveals, a
 * note they can't open.
 */

/** One block of `fromDocId` that links to `toDocId`. */
export interface GraphLink {
  fromDocId: string;
  toDocId: string;
}

export type GraphDirection = 'in' | 'out' | 'both';

export interface GraphEdge {
  from: string;
  to: string;
}

/** Hubs are never fewer than this many links, however small the workspace. */
export const MIN_HUB_DEGREE = 50;

export class LinkGraph {
  private readonly out = new Map<string, Set<string>>();
  private readonly in = new Map<string, Set<string>>();

  /** Self-links and links with an end the caller can't read are dropped. */
  constructor(links: GraphLink[], canRead: (docId: string) => boolean) {
    for (const { fromDocId, toDocId } of links) {
      if (!fromDocId || !toDocId || fromDocId === toDocId) continue;
      if (!canRead(fromDocId) || !canRead(toDocId)) continue;
      add(this.out, fromDocId, toDocId);
      add(this.in, toDocId, fromDocId);
    }
  }

  hasEdge(from: string, to: string) {
    return this.out.get(from)?.has(to) ?? false;
  }

  neighbors(docId: string, direction: GraphDirection): string[] {
    const outs = direction === 'in' ? [] : [...(this.out.get(docId) ?? [])];
    const ins = direction === 'out' ? [] : [...(this.in.get(docId) ?? [])];
    return [...new Set([...outs, ...ins])];
  }

  /** Distinct notes linked to or from `docId`. */
  degree(docId: string) {
    return this.neighbors(docId, 'both').length;
  }

  nodes(): string[] {
    return [...new Set([...this.out.keys(), ...this.in.keys()])];
  }

  /**
   * The degree at which a note counts as a hub: the 99th percentile of all
   * degrees, but at least MIN_HUB_DEGREE. Expanding a hub (an index note, a
   * busy journal day) would pull in most of the workspace and say little.
   */
  hubDegree() {
    const degrees = this.nodes()
      .map(id => this.degree(id))
      .sort((a, b) => a - b);
    if (degrees.length === 0) return MIN_HUB_DEGREE;
    const p99 = degrees[Math.floor(0.99 * (degrees.length - 1))];
    return Math.max(MIN_HUB_DEGREE, p99);
  }

  /** Links between `docId` and notes in `among`, in their real direction. */
  edgesTo(docId: string, among: Set<string>): GraphEdge[] {
    const edges: GraphEdge[] = [];
    for (const other of this.neighbors(docId, 'both')) {
      if (!among.has(other)) continue;
      if (this.hasEdge(docId, other)) edges.push({ from: docId, to: other });
      if (this.hasEdge(other, docId)) edges.push({ from: other, to: docId });
    }
    return edges;
  }
}

function add(map: Map<string, Set<string>>, key: string, value: string) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

export interface Reached {
  docId: string;
  hop: number;
}

/**
 * Breadth-first from `starts` (all at hop 0) out to `depth` hops. A node for
 * which `expand` returns false is reached but not walked through.
 */
function bfs(
  graph: LinkGraph,
  starts: string[],
  depth: number,
  direction: GraphDirection,
  expand: (docId: string) => boolean = () => true
): Reached[] {
  const seen = new Set(starts);
  const order: Reached[] = starts.map(docId => ({ docId, hop: 0 }));
  let frontier = [...starts];
  for (let hop = 1; hop <= depth && frontier.length; hop++) {
    const next: string[] = [];
    for (const docId of frontier) {
      if (!expand(docId)) continue;
      for (const other of graph.neighbors(docId, direction)) {
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
        order.push({ docId: other, hop });
      }
    }
    frontier = next;
  }
  return order;
}

/** Notes within `depth` hops of `docId`, nearest first, without `docId`. */
export function neighborhood(
  graph: LinkGraph,
  docId: string,
  depth: number,
  direction: GraphDirection
): Reached[] {
  return bfs(graph, [docId], depth, direction).slice(1);
}

export interface PathHop {
  from: string;
  to: string;
  /** 'out': `from` links to `to`; 'in': `to` links to `from`. */
  direction: 'out' | 'in';
}

/**
 * A shortest chain of links from `from` to `to`, following links either way,
 * at most `maxDepth` hops. [] when they are the same note, null when there is
 * no such chain.
 */
export function shortestPath(
  graph: LinkGraph,
  from: string,
  to: string,
  maxDepth: number
): PathHop[] | null {
  if (from === to) return [];
  const parent = new Map<string, string>([[from, from]]);
  let frontier = [from];
  for (let hop = 1; hop <= maxDepth && frontier.length; hop++) {
    const next: string[] = [];
    for (const docId of frontier) {
      for (const other of graph.neighbors(docId, 'both')) {
        if (parent.has(other)) continue;
        parent.set(other, docId);
        if (other === to) return unwind(graph, parent, to);
        next.push(other);
      }
    }
    frontier = next;
  }
  return null;
}

function unwind(graph: LinkGraph, parent: Map<string, string>, to: string) {
  const hops: PathHop[] = [];
  let at = to;
  let prev = parent.get(at);
  while (prev !== undefined && prev !== at) {
    hops.push({
      from: prev,
      to: at,
      direction: graph.hasEdge(prev, at) ? 'out' : 'in',
    });
    at = prev;
    prev = parent.get(at);
  }
  return hops.reverse();
}

export interface Subgraph {
  nodes: (Reached & { seed: boolean })[];
  hubDegree: number;
  /** Hubs that were reached but not walked through. */
  skippedHubs: string[];
}

/**
 * The notes around `seeds`: breadth-first in both directions out to `depth`
 * hops, not walking through hubs unless they are seeds.
 */
export function querySubgraph(
  graph: LinkGraph,
  seeds: string[],
  depth: number
): Subgraph {
  const seedSet = new Set(seeds);
  const hubDegree = graph.hubDegree();
  const skippedHubs: string[] = [];
  const reached = bfs(graph, [...seedSet], depth, 'both', docId => {
    if (seedSet.has(docId) || graph.degree(docId) < hubDegree) return true;
    skippedHubs.push(docId);
    return false;
  });
  return {
    nodes: reached.map(r => ({ ...r, seed: seedSet.has(r.docId) })),
    hubDegree,
    skippedHubs,
  };
}

/**
 * The subgraph as text an agent can read: seeds first, then notes by hop,
 * each with the links joining it to notes listed before it. Whole lines are
 * kept until `maxChars`; what is cut is counted on the last line.
 */
export function subgraphText(
  graph: LinkGraph,
  subgraph: Subgraph,
  titles: Map<string, string>,
  maxChars: number
): { text: string; shownNotes: number; truncated: boolean } {
  const label = (id: string) => `${titles.get(id) || 'Untitled'} [${id}]`;
  const listed = new Set<string>();
  const lines: string[] = [];
  let chars = 0;
  let shownNotes = 0;
  let lastHop = -1;
  for (const node of subgraph.nodes) {
    const block: string[] = [];
    if (node.hop !== lastHop) {
      block.push(node.hop === 0 ? 'Seeds:' : `Hop ${node.hop}:`);
    }
    block.push(`- ${label(node.docId)}`);
    for (const edge of graph.edgesTo(node.docId, listed)) {
      block.push(
        edge.from === node.docId
          ? `  links to ${label(edge.to)}`
          : `  linked from ${label(edge.from)}`
      );
    }
    const size = block.reduce((n, line) => n + line.length + 1, 0);
    if (chars + size > maxChars) break;
    lines.push(...block);
    chars += size;
    listed.add(node.docId);
    lastHop = node.hop;
    shownNotes++;
  }
  const cut = subgraph.nodes.length - shownNotes;
  if (cut > 0) lines.push(`… ${cut} more notes cut to fit the token budget.`);
  return { text: lines.join('\n'), shownNotes, truncated: cut > 0 };
}
