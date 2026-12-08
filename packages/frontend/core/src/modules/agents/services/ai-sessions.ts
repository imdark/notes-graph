import { LiveData, Service } from '@notesgraph/infra';

import { FetchService, type WorkspaceServerService } from '../../cloud';
import type { WorkspaceService } from '../../workspace';

/**
 * A harness session someone started in their own terminal with `wf ai`, as
 * `wf` reports it to the server while it runs. It has no screen to open
 * here: it is listed so that everything running on the machines is in one
 * place.
 */
export interface AiSessionInfo {
  id: string;
  /** The machine it runs on: a registry key when the machine is registered. */
  deviceKey: string;
  harness: string;
  /** The folder it was started in. */
  cwd: string | null;
  /** The wf task it is on, when it has one. */
  task: string | null;
  taskTitle: string | null;
  /** What the harness calls its window once it is on something. */
  title: string | null;
  /** What it goes by until then: "Claude Session (2)". */
  number: number;
  startedAt: number;
}

/** `wf` reports every 30 seconds; asking twice as often keeps the list close. */
const REFRESH_MS = 15_000;

export class AiSessionsService extends Service {
  constructor(
    private readonly workspaceServerService: WorkspaceServerService,
    private readonly workspaceService: WorkspaceService
  ) {
    super();
  }

  /** The `wf ai` sessions running now, newest first. */
  readonly sessions$ = new LiveData<AiSessionInfo[]>([]);

  private timer: ReturnType<typeof setInterval> | null = null;
  private followers = 0;

  async revalidate(): Promise<void> {
    const server = this.workspaceServerService.server;
    const workspaceId = this.workspaceService.workspace?.id;
    // A local workspace has no server to report to.
    if (!server || !workspaceId) return;
    const response = await server.scope
      .get(FetchService)
      .fetchRaw(
        `/api/registry/workspaces/${encodeURIComponent(workspaceId)}/ai-sessions`
      );
    // An older server has no such list; that is an empty one.
    if (!response.ok) return;
    const body = (await response.json()) as { sessions?: AiSessionInfo[] };
    this.sessions$.setValue(Array.isArray(body.sessions) ? body.sessions : []);
  }

  /** Keep the list fresh while something shows it; returns the stop. */
  follow(): () => void {
    this.followers += 1;
    if (this.followers === 1) {
      this.revalidate().catch(() => {});
      this.timer = setInterval(() => {
        this.revalidate().catch(() => {});
      }, REFRESH_MS);
    }
    return () => {
      this.followers -= 1;
      if (this.followers === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  override dispose() {
    if (this.timer) clearInterval(this.timer);
    super.dispose();
  }
}
