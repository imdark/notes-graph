import type {
  Automation,
  AutomationRequirement,
  AutomationRun,
} from './automations';

/**
 * The tools a `shell` automation needs on its device: how the editor reads
 * and writes the list, and how the app reads the runs that check for them
 * and install them (plugins/automations/requires.ts on the server).
 */

/** Whether the automation has tools to check: only `sh` can check them. */
export const hasTools = (automation: Automation) =>
  automation.runtime === 'shell' && !!automation.requires?.length;

/** The list as the editor shows it: one "command: install command" a line. */
export const requiresToText = (requires: AutomationRequirement[] = []) =>
  requires
    .map(r => (r.install ? `${r.command}: ${r.install}` : r.command))
    .join('\n');

const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/**
 * The editor's text as a list. `problem` names the first line that isn't a
 * command name, optionally followed by ": " and how to install it.
 */
export function requiresFromText(text: string): {
  requires: AutomationRequirement[];
  problem: string | null;
} {
  const requires: AutomationRequirement[] = [];
  let problem: string | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    const command = (colon < 0 ? line : line.slice(0, colon)).trim();
    const install = colon < 0 ? '' : line.slice(colon + 1).trim();
    if (!COMMAND_NAME.test(command)) {
      problem ??= `"${command}" is not a command name. Write one a line, like "yt-dlp: brew install yt-dlp".`;
      continue;
    }
    if (requires.some(r => r.command === command)) continue;
    requires.push(install ? { command, install } : { command });
  }
  return { requires, problem };
}

export interface ToolsCheck {
  missing: AutomationRequirement[];
  found: string[];
}

export interface ToolsInstall {
  installed: string[];
  missing: AutomationRequirement[];
  failed: { command: string; error: string }[];
}

const requirements = (value: unknown): AutomationRequirement[] =>
  Array.isArray(value)
    ? value.filter(
        (r): r is AutomationRequirement => typeof r?.command === 'string'
      )
    : [];
const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(v => typeof v === 'string') : [];

/** Why a check or install run has no answer, or null when it has one. */
export function toolsRunError(run: AutomationRun): string | null {
  if (run.status === 'succeeded') return null;
  return (
    run.error ||
    (run.status === 'timed_out'
      ? 'The device did not answer in time.'
      : `The run ended ${run.status}.`)
  );
}

export function toolsCheck(run: AutomationRun): ToolsCheck {
  const output = (run.output ?? {}) as Record<string, unknown>;
  return { missing: requirements(output.missing), found: names(output.found) };
}

export function toolsInstall(run: AutomationRun): ToolsInstall {
  const output = (run.output ?? {}) as Record<string, unknown>;
  return {
    installed: names(output.installed),
    missing: requirements(output.missing),
    failed: Array.isArray(output.failed)
      ? output.failed.filter(
          (f): f is { command: string; error: string } =>
            typeof f?.command === 'string'
        )
      : [],
  };
}

/**
 * What the person is asked before anything is installed: what is missing,
 * and the exact commands that would run on the device.
 */
export function installQuestion(
  automationName: string,
  deviceName: string,
  missing: AutomationRequirement[]
): { title: string; description: string; canInstall: boolean } {
  const installable = missing.filter(r => r.install);
  const byHand = missing.filter(r => !r.install);
  const list = missing.map(r => r.command).join(', ');
  const parts = [`${automationName} needs ${list}, missing on ${deviceName}.`];
  if (installable.length) {
    parts.push(
      `Installing runs on ${deviceName}: ${installable.map(r => r.install).join('; ')}.`
    );
  }
  if (byHand.length) {
    parts.push(
      `${byHand.map(r => r.command).join(', ')} ${byHand.length > 1 ? 'have' : 'has'} no install command: install ${byHand.length > 1 ? 'them' : 'it'} on the device.`
    );
  }
  return {
    title: installable.length
      ? `Install ${installable.map(r => r.command).join(', ')} on ${deviceName}?`
      : `${deviceName} is missing ${list}`,
    description: parts.join(' '),
    canInstall: installable.length > 0,
  };
}

/** How an install went, in a sentence. `ok` is false while any is missing. */
export function installSummary(
  deviceName: string,
  result: ToolsInstall
): { ok: boolean; title: string; message: string } {
  const installed = result.installed.join(', ');
  if (!result.missing.length) {
    return {
      ok: true,
      title: `Installed ${installed || 'everything'} on ${deviceName}`,
      message: '',
    };
  }
  const reasons = result.missing.map(r => {
    const failure = result.failed.find(f => f.command === r.command);
    return failure
      ? `${r.command}: ${failure.error}`
      : r.install
        ? `${r.command}: installed, but the command is still not found`
        : `${r.command}: no install command`;
  });
  return {
    ok: false,
    title: `Still missing on ${deviceName}: ${result.missing.map(r => r.command).join(', ')}`,
    message: [installed ? `Installed ${installed}.` : '', ...reasons]
      .filter(Boolean)
      .join(' '),
  };
}
