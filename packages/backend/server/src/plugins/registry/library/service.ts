import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { BadRequest } from '../../../base';
import { type LibraryItem, Models } from '../../../models';
import { JOB_TERMINAL } from '../../../models/registry-job';
import { RegistryJobService } from '../jobs';
import { ReleaseService } from '../releases/service';
import {
  analysisJobBody,
  ANALYZE_DEVICE,
  approvable,
  cleanAnalysis,
  type LibraryAnalysis,
  osName,
} from './analysis';
import {
  blobUrl,
  GitHubRepoReader,
  LibraryImportError,
  type ResolvedRepo,
} from './github';
import { librarySkillRef, type StoredFile, storedFiles } from './refs';
import {
  agentFromFile,
  findInTree,
  type FoundSkill,
  type LibraryKind,
  type ParsedAgent,
  safeRelativePath,
  skillFromFile,
} from './source';

/**
 * The workspace's skill library: skills and agents imported from git
 * repositories, each with what an agent run found it needs to run.
 *
 * An agent is given a library skill as `library:<id>` among its skills, the
 * way it is given a skill note as `note:<docId>`; when its job is claimed
 * the server looks the ref up in the job's own workspace (jobs.ts, refs.ts), so a
 * job still can't point a runner at an arbitrary URL. The permissions a
 * person approved from an item's analysis go with every run given it.
 */

export interface LibrarySource {
  repo: string;
  ref: string;
  sha: string;
  path: string;
  url: string;
}

export interface LibraryItemDto {
  id: string;
  ref: string;
  kind: LibraryKind;
  name: string;
  description: string;
  source: LibrarySource;
  files: string[];
  analysis: LibraryAnalysis | null;
  analysisState: string;
  analysisJobId: string | null;
  analysisError: string | null;
  analyzedAt: string | null;
  approvedPermissions: string[];
  /** Its analysis's permissions that may be approved (analysis.ts approvable). */
  approvable: string[];
  /** For an agent: what a NotesGraph agent made from it is given. */
  agent?: Pick<ParsedAgent, 'tools' | 'model' | 'instructions'>;
  createdAt: string;
  updatedAt: string;
}

export interface PreviewItem {
  kind: LibraryKind;
  name: string;
  description: string;
  path: string;
  /** Files besides the main one that would come with it. */
  files: number;
  /** Files left out for being too large, too many or not text. */
  skipped: number;
  /** Already in the library: 'same' content, or 'changed' (importing updates it). */
  existing: 'same' | 'changed' | null;
}

export interface Preview {
  repo: string;
  ref: string;
  sha: string;
  path: string;
  items: PreviewItem[];
}

const storedSource = (raw: unknown): LibrarySource => {
  const s = (raw ?? {}) as Partial<LibrarySource>;
  return {
    repo: String(s.repo ?? ''),
    ref: String(s.ref ?? ''),
    sha: String(s.sha ?? ''),
    path: String(s.path ?? ''),
    url: String(s.url ?? ''),
  };
};

export function toLibraryDto(item: LibraryItem): LibraryItemDto {
  const kind = item.kind as LibraryKind;
  const parsed = kind === 'agent' ? agentFromFile(item.content) : null;
  const analysis = item.analysis ? cleanAnalysis(item.analysis) : null;
  return {
    id: item.id,
    ref: librarySkillRef(item.id),
    kind,
    name: item.name,
    description: item.description,
    source: storedSource(item.source),
    files: storedFiles(item.files).map(f => f.path),
    analysis,
    analysisState: item.analysisState,
    analysisJobId: item.analysisJobId,
    analysisError: item.analysisError,
    analyzedAt: item.analyzedAt?.toISOString() ?? null,
    approvedPermissions: item.approvedPermissions,
    approvable: analysis?.permissions.filter(approvable) ?? [],
    ...(parsed
      ? {
          agent: {
            tools: parsed.tools,
            model: parsed.model,
            instructions: parsed.instructions,
          },
        }
      : {}),
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

const SHA = /^[0-9a-f]{40}$/;

@Injectable()
export class LibraryService {
  private readonly logger = new Logger(LibraryService.name);
  /** Swapped in tests for a fake GitHub. */
  fetcher: typeof fetch = (...args) => fetch(...args);

  constructor(
    private readonly models: Models,
    @Optional() private readonly releases?: ReleaseService,
    @Optional() private readonly jobs?: RegistryJobService
  ) {}

  private async reader(workspaceId: string) {
    const token = (await this.releases?.token(workspaceId))?.value ?? null;
    return new GitHubRepoReader(this.fetcher, token);
  }

  private fail(err: unknown): never {
    if (err instanceof LibraryImportError) throw new BadRequest(err.message);
    throw err;
  }

  /** The library, with analyses whose run ended without saving marked failed. */
  async list(workspaceId: string): Promise<LibraryItemDto[]> {
    const items = await this.models.library.list(workspaceId);
    const out: LibraryItemDto[] = [];
    for (const item of items) out.push(toLibraryDto(await this.settle(item)));
    return out;
  }

  async get(workspaceId: string, id: string): Promise<LibraryItem> {
    const item = await this.models.library.get(workspaceId, id);
    if (!item) {
      throw new NotFoundException(`No library item '${id}' in this workspace`);
    }
    return item;
  }

  private async settle(item: LibraryItem): Promise<LibraryItem> {
    if (item.analysisState !== 'running' || !item.analysisJobId) return item;
    const job = await this.models.registryJob.get(
      item.workspaceId,
      item.analysisJobId
    );
    if (job && !(JOB_TERMINAL as readonly string[]).includes(job.status)) {
      return item;
    }
    return await this.models.library.update(item.id, {
      analysisState: 'failed',
      analysisError: job
        ? `The analysis run ended (${job.status}) without saving an analysis.`
        : 'The analysis run is gone.',
    });
  }

  /** What a link offers: its skills and agents, without importing them. */
  async preview(workspaceId: string, url: string): Promise<Preview> {
    try {
      const reader = await this.reader(workspaceId);
      const repo = await reader.resolve(url);
      const items = await this.read(reader, repo);
      const existing = await this.models.library.list(workspaceId);
      return {
        repo: `${repo.owner}/${repo.repo}`,
        ref: repo.ref,
        sha: repo.sha,
        path: repo.path,
        items: items.map(found => {
          const same = existing.find(
            e => e.kind === found.kind && e.name === found.name
          );
          return {
            kind: found.kind,
            name: found.name,
            description: found.description,
            path: found.path,
            files: found.files.length,
            skipped: found.skipped,
            existing: same
              ? same.content === found.content &&
                storedFiles(same.files)
                  .map(f => f.path)
                  .join('\n') === found.files.map(f => f.path).join('\n')
                ? 'same'
                : 'changed'
              : null,
          };
        }),
      };
    } catch (err) {
      this.fail(err);
    }
  }

  /**
   * The skills and agents under the link's path at its commit, each read in
   * full. Agent candidates whose frontmatter doesn't make an agent are
   * dropped; so is a skill whose SKILL.md has no usable name.
   */
  private async read(reader: GitHubRepoReader, repo: ResolvedRepo) {
    const found = findInTree(await reader.tree(repo), repo.path);
    const items: Array<{
      kind: LibraryKind;
      name: string;
      description: string;
      path: string;
      content: string;
      files: StoredFile[];
      skipped: number;
    }> = [];
    for (const entry of found) {
      const text = await reader.file(repo, entry.path);
      if (text === null) continue;
      if (entry.kind === 'agent') {
        const agent = agentFromFile(text);
        if (!agent) continue;
        items.push({
          kind: 'agent',
          name: agent.name,
          description: agent.description,
          path: entry.path,
          content: text,
          files: [],
          skipped: 0,
        });
        continue;
      }
      const skill = skillFromFile(entry.path, text);
      if (!skill) continue;
      items.push({
        kind: 'skill',
        name: skill.name,
        description: skill.description,
        path: entry.path,
        content: text,
        files: (entry as FoundSkill).files.map(path => ({ path, content: '' })),
        skipped: (entry as FoundSkill).skipped,
      });
    }
    // Two items of a kind can't share a name: the first (by path) wins.
    const seen = new Set<string>();
    return items.filter(item => {
      const key = `${item.kind}:${item.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /**
   * Import the items at `paths` from the link, at commit `sha` when given
   * (the one the preview showed), and start an analysis of each new or
   * changed one. Returns the imported items.
   */
  async import(
    workspaceId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<LibraryItemDto[]> {
    const url = String(body.url ?? '');
    const paths = Array.isArray(body.paths) ? body.paths.map(String) : null;
    const sha = body.sha ? String(body.sha) : null;
    if (sha && !SHA.test(sha)) throw new BadRequest('sha must be a commit SHA');
    const imported: LibraryItem[] = [];
    try {
      const reader = await this.reader(workspaceId);
      let repo = await reader.resolve(url);
      if (sha && sha !== repo.sha) repo = { ...repo, sha };
      const items = await this.read(reader, repo);
      const chosen = paths
        ? items.filter(item => paths.includes(item.path))
        : items;
      if (!chosen.length) {
        throw new LibraryImportError(
          paths
            ? 'None of the chosen skills or agents are at that link any more.'
            : 'No skills (a folder with a SKILL.md) or agents (a file under agents/) at that link.'
        );
      }
      for (const item of chosen) {
        const folder = item.path.replace(/\/?SKILL\.md$/, '');
        const files: StoredFile[] = [];
        for (const file of item.files) {
          const path = safeRelativePath(file.path);
          if (!path) continue;
          const content = await reader.file(
            repo,
            folder ? `${folder}/${file.path}` : file.path
          );
          if (content !== null) files.push({ path, content });
        }
        const source: LibrarySource = {
          repo: `${repo.owner}/${repo.repo}`,
          ref: repo.ref,
          sha: repo.sha,
          path: item.path,
          url: blobUrl(repo, item.path),
        };
        imported.push(
          await this.models.library.upsert({
            workspaceId,
            kind: item.kind,
            name: item.name,
            description: item.description,
            source: source as unknown as Prisma.InputJsonValue,
            content: item.content,
            files: files as unknown as Prisma.InputJsonValue,
            createdBy: userId,
          })
        );
      }
    } catch (err) {
      this.fail(err);
    }
    // New and changed items have no analysis yet: start one for each.
    const out: LibraryItemDto[] = [];
    for (const item of imported) {
      out.push(
        toLibraryDto(
          item.analysisState === 'none'
            ? await this.startAnalysis(item, userId)
            : item
        )
      );
    }
    this.logger.log(
      `library ${workspaceId}: imported ${imported.length} from ${url}`
    );
    return out;
  }

  /** Analyze an item (again). */
  async analyze(
    workspaceId: string,
    userId: string,
    id: string
  ): Promise<LibraryItemDto> {
    const item = await this.settle(await this.get(workspaceId, id));
    if (item.analysisState === 'running') return toLibraryDto(item);
    return toLibraryDto(await this.startAnalysis(item, userId));
  }

  private async startAnalysis(
    item: LibraryItem,
    userId: string
  ): Promise<LibraryItem> {
    if (!this.jobs) return item;
    try {
      const job = await this.jobs.enqueue(
        item.workspaceId,
        userId,
        ANALYZE_DEVICE,
        analysisJobBody({
          id: item.id,
          kind: item.kind,
          name: item.name,
          content: item.content,
          files: storedFiles(item.files),
          source: storedSource(item.source),
        })
      );
      return await this.models.library.update(item.id, {
        analysisState: 'running',
        analysisJobId: job.id,
        analysisError: null,
      });
    } catch (err) {
      // No cloud runner here, say: the item stays usable, unanalyzed.
      return await this.models.library.update(item.id, {
        analysisState: 'failed',
        analysisError: `No analysis run could start: ${(err as Error).message}`,
      });
    }
  }

  /**
   * Save an analysis, as its run does. A permission approved before stays
   * approved only while the new analysis still asks for it.
   */
  async saveAnalysis(
    workspaceId: string,
    id: string,
    raw: unknown
  ): Promise<LibraryItemDto> {
    const item = await this.get(workspaceId, id);
    const analysis = cleanAnalysis(raw);
    return toLibraryDto(
      await this.models.library.update(item.id, {
        analysis: analysis as unknown as Prisma.InputJsonValue,
        analysisState: 'done',
        analysisError: null,
        analyzedAt: new Date(),
        approvedPermissions: item.approvedPermissions.filter(rule =>
          analysis.permissions.includes(rule)
        ),
      })
    );
  }

  /**
   * Approve permissions for every run given the item. Only rules its
   * analysis lists, and none that always asks.
   */
  async approve(
    workspaceId: string,
    id: string,
    rules: unknown
  ): Promise<LibraryItemDto> {
    const item = await this.get(workspaceId, id);
    if (!Array.isArray(rules))
      throw new BadRequest('permissions must be a list');
    const listed = item.analysis
      ? cleanAnalysis(item.analysis).permissions
      : [];
    const wanted = [...new Set(rules.map(String))];
    const refused = wanted.filter(
      rule => !listed.includes(rule) || !approvable(rule)
    );
    if (refused.length) {
      throw new BadRequest(
        `These can't be approved ahead of time: ${refused.join(', ')}. Only the permissions the analysis found can be, and never a whole shell or a command that deploys, spends, deletes or sends a message.`
      );
    }
    return toLibraryDto(
      await this.models.library.update(item.id, {
        approvedPermissions: wanted,
      })
    );
  }

  async remove(workspaceId: string, id: string): Promise<boolean> {
    return await this.models.library.remove(workspaceId, id);
  }

  /**
   * Install an item's dependencies on a device ahead of its first run: a
   * run on that device checks each command and installs the missing ones,
   * asking before each install. Returns the run's job id.
   */
  async prepare(
    workspaceId: string,
    userId: string,
    id: string,
    deviceKey: string
  ): Promise<{ jobId: string }> {
    const item = await this.get(workspaceId, id);
    const analysis = item.analysis ? cleanAnalysis(item.analysis) : null;
    if (!analysis?.dependencies.length) {
      throw new BadRequest(
        `"${item.name}" has no dependencies to install${analysis ? '' : ' (it has not been analyzed yet)'}.`
      );
    }
    if (!this.jobs) throw new BadRequest('Agent runs are not available here.');
    const list = analysis.dependencies
      .map(
        d =>
          `- ${d.command}: ${d.install ? `install with \`${d.install}\`` : 'no install command known; say so'}`
      )
      .join('\n');
    const systems = analysis.platforms.map(osName);
    const osCheck = systems.length
      ? `It works only on ${systems.join(' or ')}${analysis.platformReason ? ` (${analysis.platformReason})` : ''}. First check this machine's system with \`uname -s\` (Darwin is macOS); if it is another one, install nothing and finish by saying "${item.name}" can't run on this machine and why.`
      : '';
    const job = await this.jobs.enqueue(workspaceId, userId, deviceKey, {
      agentId: 'prepare-device',
      agentName: 'Prepare device',
      model: 'prepare-device',
      title: `Install what "${item.name}" needs`.slice(0, 120),
      instructions: [
        `Make this machine ready to run the ${item.kind} "${item.name}": each command below must be on the PATH.`,
        ...(osCheck ? [osCheck] : []),
        list,
        'For each one, check with `command -v <command>`. Install only the missing ones, with the install command given (on Linux, use the system package manager instead of brew when brew is missing). Then check again.',
        'Change nothing else. Finish with one line per command: already there, installed, or failed (and why).',
      ].join('\n\n'),
      maxSteps: 30,
    });
    return { jobId: job.id };
  }

  /** A library skill's SKILL.md, or one of its other files. */
  async file(
    workspaceId: string,
    id: string,
    path?: string
  ): Promise<{ name: string; text: string } | null> {
    const item = await this.models.library.get(workspaceId, id);
    if (!item || item.kind !== 'skill') return null;
    if (!path) return { name: item.name, text: item.content };
    const file = storedFiles(item.files).find(f => f.path === path);
    return file ? { name: item.name, text: file.content } : null;
  }
}
