/**
 * The "Available here" block that ends a run's system prompt: what the run
 * has to work with, checked on this machine once setup is done, so the agent
 * plans around a missing tool or secret instead of finding out half way.
 *
 * It holds names only. A secret's value is never read into it.
 */
import type { RunSurroundings, ToolRequirement } from './api';
import { runCommand, type ShellEnv } from './automation';

const PROBE_SECONDS = 10;
const TOOL_LIST_MS = 10_000;
/** The same names the server accepts (profile-requires.ts); these go into a shell. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9@._+-]{0,63}$/;
const AUTOMATION_PREFIX = 'automation_';

export interface ToolState {
  command: string;
  present: boolean;
  /** What it is for, or which skills call it. */
  for: string;
  /** Present, but older than the version needed. */
  tooOld?: { found: string | null; needed: string };
}

export interface Available {
  device?: RunSurroundings['device'];
  tools: ToolState[];
  /** The servers the run is started with. */
  servers: string[];
  /** NotesGraph's own tools by name; null when the list couldn't be read. */
  notesTools?: string[] | null;
  /** The profile's own commands, `mcp__automation__<name>`. */
  profileTools: string[];
  secrets: Array<RunSurroundings['secrets'][number] & { set: boolean }>;
}

const oneLine = (text: string, max = 120) =>
  text.replace(/\s+/g, ' ').trim().slice(0, max);

/** Whether version `found` is `needed` or later, number by number. */
export function atLeast(found: string, needed: string): boolean {
  const [a, b] = [found, needed].map(v => v.split('.').map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return diff > 0;
  }
  return true;
}

async function probe(
  command: string,
  why: string,
  minVersion: string | undefined,
  shell: ShellEnv
): Promise<ToolState> {
  const state = { command, for: why };
  const found = await runCommand(
    `command -v ${command} >/dev/null`,
    PROBE_SECONDS,
    shell
  );
  if (found.code !== 0) return { ...state, present: false };
  if (!minVersion) return { ...state, present: true };
  const { output } = await runCommand(
    `${command} --version`,
    PROBE_SECONDS,
    shell
  );
  const version = /\d+(?:\.\d+)+/.exec(output)?.[0] ?? null;
  return version && atLeast(version, minVersion)
    ? { ...state, present: true }
    : {
        ...state,
        present: true,
        tooOld: { found: version, needed: minVersion },
      };
}

/** Look for each command the profile requires and the run's skills call. */
export async function probeTools(
  requires: ToolRequirement[],
  commands: RunSurroundings['commands'],
  shell: ShellEnv
): Promise<ToolState[]> {
  const wanted = new Map<string, { why: string; minVersion?: string }>();
  for (const req of requires) {
    for (const command of [req.command, ...(req.also ?? [])]) {
      wanted.set(command, {
        why: req.for,
        minVersion: command === req.command ? req.minVersion : undefined,
      });
    }
  }
  for (const { command, skills } of commands) {
    if (!wanted.has(command)) {
      wanted.set(command, { why: `skill ${skills.join(', ')}` });
    }
  }
  return Promise.all(
    [...wanted]
      .filter(([command]) => NAME.test(command))
      .map(([command, { why, minVersion }]) =>
        probe(command, why, minVersion, shell)
      )
  );
}

/**
 * The names of the tools NotesGraph offers this run. Asked of the server
 * itself, since they depend on the token, the run's access and which
 * automations can run now. Null when it can't say.
 */
export async function listNotesTools(
  server: { url: string; headers?: Record<string, string> },
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<string[] | null> {
  try {
    const res = await fetchImpl(server.url, {
      method: 'POST',
      headers: {
        ...server.headers,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(TOOL_LIST_MS)]),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      result?: { tools?: Array<{ name?: unknown }> };
    };
    const tools = body.result?.tools;
    return Array.isArray(tools)
      ? tools.map(t => t.name).filter((n): n is string => typeof n === 'string')
      : null;
  } catch {
    return null;
  }
}

/** Each declared secret, with whether the run's environment has it. */
export const secretStates = (
  secrets: RunSurroundings['secrets'],
  env: Record<string, string | undefined>
): Available['secrets'] =>
  secrets.map(secret => ({ ...secret, set: !!env[secret.name] }));

function toolText(tool: ToolState): string {
  const why = `(${oneLine(tool.for)})`;
  if (!tool.present) return `${tool.command} MISSING ${why}`;
  if (!tool.tooOld) return `${tool.command} present`;
  const { found, needed } = tool.tooOld;
  return `${tool.command} TOO OLD: ${found ?? 'version unknown'}, needs ${needed} or later ${why}`;
}

function secretText(secret: Available['secrets'][number]): string {
  const who = `(${secret.skills.map(s => oneLine(s)).join(', ')})`;
  if (secret.set) return `${secret.name} set ${who}`;
  return secret.saved
    ? `${secret.name} NOT SET ${who}: saved in the workspace, but agent runs are not given workspace secrets`
    : `${secret.name} NOT SET ${who}`;
}

function serverText(server: string, notesTools: Available['notesTools']) {
  if (server !== 'notesgraph' || notesTools === undefined) return server;
  return notesTools
    ? `notesgraph (${notesTools.length} tools)`
    : 'notesgraph (its tool list could not be read)';
}

/** The block, as the agent reads it. */
export function availableBlock(here: Available): string {
  const lines: string[] = [];
  const add = (label: string, items: string[], separator = ', ') => {
    if (items.length) lines.push(`- ${label}: ${items.join(separator)}`);
  };
  if (here.device) {
    const { key, name } = here.device;
    add('Device', [name && name !== key ? `${oneLine(name)} (${key})` : key]);
  }
  add('Command-line tools', here.tools.map(toolText), '; ');
  add(
    'MCP servers',
    here.servers.map(server => serverText(server, here.notesTools))
  );
  add(
    "This agent's own commands",
    here.profileTools.map(name => `mcp__automation__${name}`)
  );
  add(
    'Workspace automations you can start',
    (here.notesTools ?? [])
      .filter(
        name =>
          name.startsWith(AUTOMATION_PREFIX) && name !== 'automation_run_status'
      )
      .map(name => `mcp__notesgraph__${name}`)
  );
  add('Secrets your skills read', here.secrets.map(secretText), '; ');
  return [
    '## Available here',
    '',
    'Checked on this device as the run started. Plan around anything missing before you begin: use another way, or say what is needed.',
    '',
    ...lines,
  ].join('\n');
}

/** One transcript line naming what is missing, or null when nothing is. */
export function missingLine(here: Available): string | null {
  const missing = [
    ...here.tools
      .filter(tool => !tool.present || tool.tooOld)
      .map(tool => (tool.present ? `${tool.command} (too old)` : tool.command)),
    ...here.secrets.filter(s => !s.set).map(s => `${s.name} (not set)`),
  ];
  return missing.length ? `  Missing here: ${missing.join(', ')}` : null;
}
