/**
 * What the server knows of the place a run starts in: its device, and what
 * the library items it was given say they need. Sent in the claimed job's
 * profile; the runner checks it against the machine and tells the agent in
 * the "Available here" block (tools/agent-runner/src/available.ts).
 */
import type { LibraryItem } from '../../models';
import { cleanAnalysis } from './library/analysis';

export interface RunSurroundings {
  device: { key: string; name?: string };
  /** Commands the run's library items call, and which items do. */
  commands: Array<{ command: string; skills: string[] }>;
  /** Secrets (env vars) they read. Names only, never a value. */
  secrets: Array<{
    name: string;
    skills: string[];
    /** Saved in the workspace; null when that couldn't be read. */
    saved: boolean | null;
  }>;
}

export type DeclaredNeeds = Record<
  'commands' | 'secrets',
  Map<string, string[]>
>;

/** What the items' analyses declare; an item not analyzed declares nothing. */
export function declaredNeeds(items: LibraryItem[]): DeclaredNeeds {
  const needs: DeclaredNeeds = { commands: new Map(), secrets: new Map() };
  const add = (to: Map<string, string[]>, key: string, skill: string) =>
    to.set(key, [...new Set([...(to.get(key) ?? []), skill])]);
  for (const item of items) {
    if (!item.analysis) continue;
    const analysis = cleanAnalysis(item.analysis);
    for (const { command } of analysis.dependencies) {
      add(needs.commands, command, item.name);
    }
    for (const name of analysis.secrets) add(needs.secrets, name, item.name);
  }
  return needs;
}

export function surroundings(
  device: RunSurroundings['device'],
  needs: DeclaredNeeds,
  saved: ReadonlySet<string> | null
): RunSurroundings {
  return {
    device,
    commands: [...needs.commands].map(([command, skills]) => ({
      command,
      skills,
    })),
    secrets: [...needs.secrets].map(([name, skills]) => ({
      name,
      skills,
      saved: saved && saved.has(name),
    })),
  };
}
