/**
 * What a library item needs to run, as an agent run works it out from the
 * item's own text when it is imported: the commands it calls and how to
 * install them, the systems it runs on, whether it fits the cloud runner or
 * needs a device, the secrets it reads, and the Claude Code permission rules
 * it will ask for. Stored on the item, so a person can pick where to run it,
 * install what it needs on a device ahead of the first run, and approve its
 * permissions once instead of on every run.
 */
import { parseRequires, type Requirement } from '../../automations/requires';
import { permissionAlwaysAsks } from '../agent-profiles';

/** The agent profile of a run that analyzes an item (agent-profiles.ts). */
export const ANALYZE_AGENT_MODEL = 'analyze-library';
/** Where analysis runs go: the server's own runner. */
export const ANALYZE_DEVICE = 'cloud';

export const PLATFORMS = ['macos', 'linux', 'windows'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLACEMENTS = ['any', 'cloud', 'device'] as const;
export type Placement = (typeof PLACEMENTS)[number];

export interface LibraryAnalysis {
  /** One sentence on what it does. */
  summary: string;
  /** Commands it runs, each with how to install it. */
  dependencies: Requirement[];
  /**
   * The operating systems it works on, when it needs particular ones (a
   * macOS-only tool like osascript, a Windows-only one like PowerShell);
   * empty when any will do.
   */
  platforms: Platform[];
  /** What ties it to those systems, in one sentence; '' when nothing does. */
  platformReason: string;
  /**
   * Where it can run: `cloud` (the server's Linux runner is enough),
   * `device` (it needs a person's machine: a GUI app, local files, a
   * browser signed in, hardware), or `any`.
   */
  placement: Placement;
  placementReason: string;
  /** Network, a browser, a GPU. */
  needs: { network: boolean; browser: boolean; gpu: boolean };
  /** Names of the secrets (env vars) it reads. */
  secrets: string[];
  /** Claude Code permission rules it will ask for: `Bash(ffmpeg:*)`, `WebFetch`. */
  permissions: string[];
  /** Anything a person should know first: costs, accounts, side effects. */
  notes: string;
}

export const MAX_PERMISSIONS = 40;
const MAX_TEXT = 600;
const PERMISSION_RULE =
  /^(?:[A-Z][A-Za-z]+|mcp__[A-Za-z0-9_-]+(?:__[A-Za-z0-9_-]+)?)(?:\([^()\n]{1,200}\))?$/;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

const text = (value: unknown, max = MAX_TEXT) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const pick = <T extends string>(
  values: readonly T[],
  value: unknown,
  fallback: T
): T =>
  (values as readonly unknown[]).includes(value) ? (value as T) : fallback;

const OS_NAMES: Record<Platform, string> = {
  macos: 'macOS',
  linux: 'Linux',
  windows: 'Windows',
};

/** A system as people write it. */
export const osName = (platform: Platform) => OS_NAMES[platform];

/** A permission rule as Claude Code writes them, or null. */
export function cleanPermission(value: unknown): string | null {
  const rule = String(value ?? '').trim();
  return PERMISSION_RULE.test(rule) ? rule : null;
}

/**
 * An analysis as stored: what the run sent, checked field by field. Bad
 * entries are dropped rather than failing the whole analysis, since a run
 * that got most of it right is still worth keeping.
 */
export function cleanAnalysis(raw: unknown): LibraryAnalysis {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const dependencies: Requirement[] = [];
  for (const entry of Array.isArray(input.dependencies)
    ? input.dependencies
    : []) {
    try {
      const [requirement] = parseRequires([entry]);
      if (
        requirement &&
        !dependencies.some(d => d.command === requirement.command)
      ) {
        dependencies.push(requirement);
      }
    } catch {
      // Not a command name, or a bad install line: left out.
    }
  }
  const needs = (input.needs ?? {}) as Record<string, unknown>;
  const permissions = new Set<string>();
  for (const rule of Array.isArray(input.permissions)
    ? input.permissions
    : []) {
    const clean = cleanPermission(rule);
    if (clean) permissions.add(clean);
  }
  const secrets = new Set<string>();
  for (const name of Array.isArray(input.secrets) ? input.secrets : []) {
    const clean = String(name ?? '').trim();
    if (SECRET_NAME.test(clean)) secrets.add(clean);
  }
  const platforms = (Array.isArray(input.platforms) ? input.platforms : [])
    .map(p => String(p).toLowerCase())
    .filter((p): p is Platform => (PLATFORMS as readonly string[]).includes(p));
  const systems = [...new Set(platforms)];
  // Naming all three says nothing: it runs anywhere.
  const anyOs = systems.length === PLATFORMS.length;
  const placement = pick(PLACEMENTS, input.placement, 'any');
  // The Cloud runner is Linux: something that needs another system runs on a device.
  const offLinux = !anyOs && systems.length > 0 && !systems.includes('linux');
  return {
    summary: text(input.summary, 300),
    dependencies: dependencies.slice(0, 30),
    platforms: anyOs ? [] : systems,
    platformReason: anyOs ? '' : text(input.platformReason, 300),
    placement: offLinux ? 'device' : placement,
    placementReason:
      offLinux && placement !== 'device'
        ? `Needs ${systems.map(osName).join(' or ')}; the Cloud runner is Linux.`
        : text(input.placementReason, 300),
    needs: {
      network: needs.network === true,
      browser: needs.browser === true,
      gpu: needs.gpu === true,
    },
    secrets: [...secrets].slice(0, 30),
    permissions: [...permissions].slice(0, MAX_PERMISSIONS),
    notes: text(input.notes),
  };
}

/**
 * Which of an analysis's permissions a person may approve up front: not
 * one that deploys, spends, deletes or sends, or a whole shell, which keep
 * asking on every run whatever is approved.
 */
export function approvable(rule: string): boolean {
  return !!cleanPermission(rule) && !permissionAlwaysAsks(rule);
}

/** Most of an item's text an analyzing run is given. */
const MAX_CONTENT_CHARS = 60_000;

export interface AnalyzedItem {
  id: string;
  kind: string;
  name: string;
  content: string;
  files: Array<{ path: string; content: string }>;
  source: { repo?: string; url?: string };
}

/** The item's text as the run reads it: its main file, then its other files. */
export function analysisContext(item: AnalyzedItem): string {
  const parts = [
    `${item.kind === 'agent' ? 'Agent file' : 'SKILL.md'}:\n${item.content}`,
    ...item.files.map(f => `--- ${f.path} ---\n${f.content}`),
  ];
  let out = '';
  for (const part of parts) {
    if (out.length + part.length > MAX_CONTENT_CHARS) {
      out += `\n\n… (cut: ${parts.length} files in all; the rest left out)`;
      break;
    }
    out += `${out ? '\n\n' : ''}${part}`;
  }
  return out;
}

/** The body `RegistryJobService.enqueue` takes for an analyzing run. */
export function analysisJobBody(item: AnalyzedItem): Record<string, unknown> {
  const what = item.kind === 'agent' ? 'agent' : 'skill';
  return {
    agentId: 'analyze-library',
    agentName: 'Analyze library item',
    model: ANALYZE_AGENT_MODEL,
    title: `Analyze ${what} "${item.name}"`.slice(0, 120),
    instructions: [
      `The ${what} "${item.name}" (library item ${item.id}) was imported into this workspace's skill library from ${item.source.url ?? item.source.repo ?? 'git'}. Its files are below. Work out what it needs to run, so a person can choose where to run it, install what it needs ahead of time, and approve its permissions once. Save the result with mcp__notesgraph__save_library_analysis {itemId: "${item.id}", analysis}.`,
      [
        'The analysis has these fields:',
        '- summary: one sentence on what it does.',
        '- dependencies: every command-line program it runs that is not part of a usual macOS or Linux system (ffmpeg, yt-dlp, gh, jq, python3 packages run as commands, node CLIs), as [{command, install, update?}]. `command` is what `command -v` finds; `install` is one shell line that installs it on macOS with Homebrew where it can (`brew install ffmpeg`), else pip/npm/pipx (`pipx install yt-dlp`). Leave out sh, git, curl, grep and other base tools.',
        '- platforms: the operating systems it works on, of "macos", "linux", "windows", when it needs particular ones: a macOS-only tool (osascript, pbcopy, open, Shortcuts, Xcode, a Homebrew cask, an app in /Applications), a Windows-only one (PowerShell, winget, a .exe), a Linux-only one (apt, systemd), or paths and commands of one system. [] when it does not care. platformReason: what ties it to them, in one sentence, or "".',
        '- placement: "cloud" when a Linux server with network is enough, "device" when it needs a person\'s own machine (a GUI app, their files, a signed-in browser, a phone, local hardware), "any" when both work. placementReason: why, in one sentence.',
        '- needs: {network, browser, gpu} as true/false.',
        '- secrets: the names of environment variables or API keys it reads (OPENAI_API_KEY), [] if none.',
        '- permissions: the Claude Code permission rules a run using it will ask for, written as Claude Code writes them: "Bash(ffmpeg:*)" for a command and its arguments, "Bash(python3 scripts/render.py:*)" for a script of its own, "WebFetch", "WebSearch", "Write", "Edit", "mcp__<server>__<tool>". Name each command it runs rather than "Bash" alone. Include the commands that delete or publish too; they keep asking whatever is approved, and listing them tells the person.',
        '- notes: anything a person should know before using it (costs, accounts it needs, side effects), or "".',
      ].join('\n'),
      'Base every field on the files; when they do not say, leave the field empty rather than guessing. You may search the web to find how a named program is installed. Do not run anything, install anything, or change any note. Finish with the analysis as your answer once it is saved.',
    ].join('\n\n'),
    context: analysisContext(item),
    maxSteps: 12,
  };
}
