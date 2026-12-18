/**
 * How a job names a library skill among its skills (`library:<id>`), where
 * the server serves its files, and what a job's library refs give its run.
 * Kept apart from service.ts so jobs.ts can use it without an import cycle.
 */
import type { LibraryItem } from '../../../models';
import type { AgentSkill } from '../agent-profiles';
import { approvable } from './analysis';

const LIBRARY_REF = 'library:';

export const librarySkillRef = (id: string) => `${LIBRARY_REF}${id}`;

export function libraryRefId(ref: unknown): string | null {
  return typeof ref === 'string' &&
    ref.startsWith(LIBRARY_REF) &&
    ref.length > LIBRARY_REF.length
    ? ref.slice(LIBRARY_REF.length)
    : null;
}

const base = (workspaceId: string, id: string) =>
  `/api/registry/workspaces/${encodeURIComponent(workspaceId)}/library/${encodeURIComponent(id)}`;

/** Where a library skill's SKILL.md is served, as a path on the server. */
export const librarySkillPath = (workspaceId: string, id: string) =>
  `${base(workspaceId, id)}/SKILL.md`;

/** Where one of its other files is served. */
export const libraryFilePath = (
  workspaceId: string,
  id: string,
  path: string
) => `${base(workspaceId, id)}/file?path=${encodeURIComponent(path)}`;

export interface StoredFile {
  path: string;
  content: string;
}

export const storedFiles = (raw: unknown): StoredFile[] =>
  Array.isArray(raw)
    ? raw.filter(
        (f): f is StoredFile =>
          !!f &&
          typeof (f as StoredFile).path === 'string' &&
          typeof (f as StoredFile).content === 'string'
      )
    : [];

/** What a job's library refs give its run. */
export interface LibraryGrant {
  skills: Array<{ ref: string; skill: AgentSkill }>;
  /** Approved permission rules of every library item the job names. */
  permissions: string[];
}

/** The library skills and permissions among a job's skill refs. */
export function grantFor(
  workspaceId: string,
  refs: readonly unknown[],
  items: LibraryItem[]
): LibraryGrant {
  const byId = new Map(items.map(item => [item.id, item]));
  const skills: LibraryGrant['skills'] = [];
  const permissions = new Set<string>();
  for (const ref of refs) {
    const id = libraryRefId(ref);
    const item = id ? byId.get(id) : undefined;
    if (!id || !item || skills.some(s => s.ref === ref)) continue;
    for (const rule of item.approvedPermissions) {
      if (approvable(rule)) permissions.add(rule);
    }
    if (item.kind !== 'skill') continue;
    skills.push({
      ref: String(ref),
      skill: {
        name: item.name,
        url: librarySkillPath(workspaceId, item.id),
        files: storedFiles(item.files).map(f => ({
          path: f.path,
          url: libraryFilePath(workspaceId, item.id, f.path),
        })),
      },
    });
  }
  return { skills, permissions: [...permissions] };
}
