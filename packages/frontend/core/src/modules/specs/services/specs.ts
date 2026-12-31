import { LiveData, Service } from '@notesgraph/infra';

import { FetchService, type WorkspaceServerService } from '../../cloud';

export interface SpecSummary {
  /** `<area>/<name>`, its folder under openspec/specs. */
  id: string;
  area: string;
  name: string;
  /** The first paragraph of its Purpose. */
  purpose: string;
}

export interface Spec extends SpecSummary {
  markdown: string;
}

export interface SpecsCatalog {
  /** The commit the specs were read from; empty when there are none. */
  commit: string;
  readme: string | null;
  specs: SpecSummary[];
}

const ACRONYMS = new Set(['ai', 'api', 'mcp', 'ui']);

/** A spec's or area's folder name as a title: "mcp-server" is "MCP server". */
export function specTitle(name: string): string {
  const words = name
    .split('-')
    .map(word => (ACRONYMS.has(word) ? word.toUpperCase() : word))
    .join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The Markdown without its first heading, which the note's title replaces. */
export function specBody(markdown: string): string {
  return markdown.replace(/^\s*# .*(\r?\n)*/, '');
}

/** The specs with every word of `query` in their id, title or purpose. */
export function matchSpecs(specs: SpecSummary[], query: string): SpecSummary[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return specs.filter(spec => {
    const text =
      `${spec.id} ${specTitle(spec.name)} ${spec.purpose}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}

/** The specs in the release that the workspace's server runs. */
export class SpecsService extends Service {
  constructor(private readonly workspaceServerService: WorkspaceServerService) {
    super();
  }

  /** Undefined until read. */
  readonly catalog$ = new LiveData<SpecsCatalog | undefined>(undefined);
  /** Why the last read of {@link catalog$} failed; null when it didn't. */
  readonly error$ = new LiveData<string | null>(null);

  /** Whether the workspace has a server; a local one has none to ask. */
  get hasServer(): boolean {
    return !!this.workspaceServerService.server;
  }

  async refresh(): Promise<void> {
    try {
      this.catalog$.setValue(
        await this.json<SpecsCatalog>('/api/server/specs')
      );
      this.error$.setValue(null);
    } catch (err) {
      this.error$.setValue(err instanceof Error ? err.message : String(err));
    }
  }

  async spec({ area, name }: SpecSummary): Promise<Spec> {
    const { spec } = await this.json<{ spec: Spec }>(
      `/api/server/specs/${encodeURIComponent(area)}/${encodeURIComponent(name)}`
    );
    return spec;
  }

  private async json<T>(url: string): Promise<T> {
    // In the server's scope, not the workspace's, so it can't be injected.
    const fetchService =
      this.workspaceServerService.server?.scope.get(FetchService);
    if (!fetchService) {
      throw new Error('This workspace has no server.');
    }
    const response = await fetchService.fetch(url);
    const text = await response.text();
    // A path the server doesn't have answers with the app's index.html.
    if (!response.ok || text.trimStart().startsWith('<')) {
      throw new Error(
        response.ok
          ? 'The server is older than this page and has no specs yet.'
          : `The server answered ${response.status}.`
      );
    }
    return JSON.parse(text) as T;
  }
}
