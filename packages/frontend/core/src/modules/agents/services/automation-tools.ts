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

/** Whether any of its tools says how to bring itself up to date. */
export const hasUpdates = (automation: Automation) =>
  hasTools(automation) && !!automation.requires?.some(r => r.update);

/**
 * The list as the editor shows it, one tool a line:
 * "command: install command; update: update command", either part optional.
 */
export const requiresToText = (requires: AutomationRequirement[] = []) =>
  requires
    .map(r => {
      const how = [r.install, r.update ? `update: ${r.update}` : '']
        .filter(Boolean)
        .join('; ');
      return how ? `${r.command}: ${how}` : r.command;
    })
    .join('\n');

const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
/** What sets the update command off from the install command on a line. */
const UPDATE_MARK = /(?:^|;)\s*update:\s*/;

/**
 * The editor's text as a list. `problem` names the first line that isn't a
 * command name, optionally followed by ": ", how to install it and
 * "; update: " with how to update it.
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
    const how = colon < 0 ? '' : line.slice(colon + 1).trim();
    const mark = UPDATE_MARK.exec(how);
    const install = (mark ? how.slice(0, mark.index) : how).trim();
    const update = mark ? how.slice(mark.index + mark[0].length).trim() : '';
    if (!COMMAND_NAME.test(command)) {
      problem ??= `"${command}" is not a command name. Write one a line, like "yt-dlp: brew install yt-dlp; update: brew upgrade yt-dlp".`;
      continue;
    }
    if (requires.some(r => r.command === command)) continue;
    requires.push({
      command,
      ...(install ? { install } : {}),
      ...(update ? { update } : {}),
    });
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

export interface ToolsUpdate {
  updated: string[];
  failed: { command: string; error: string }[];
  /** Not on the device, so not updated. */
  missing: AutomationRequirement[];
}

export function toolsUpdate(run: AutomationRun): ToolsUpdate {
  const output = (run.output ?? {}) as Record<string, unknown>;
  return {
    updated: names(output.updated),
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
 * What the person is asked before anything is updated: the exact commands
 * that would run on the device.
 */
export function updateQuestion(
  automationName: string,
  deviceName: string,
  requires: AutomationRequirement[] = []
): { title: string; description: string } {
  const updatable = requires.filter(r => r.update);
  const rest = requires.filter(r => !r.update);
  return {
    title: `Update ${updatable.map(r => r.command).join(', ')} on ${deviceName}?`,
    description: [
      `Runs on ${deviceName}: ${updatable.map(r => r.update).join('; ')}.`,
      rest.length
        ? `${rest.map(r => r.command).join(', ')} ${rest.length > 1 ? 'have' : 'has'} no update command and ${rest.length > 1 ? 'are' : 'is'} left as ${rest.length > 1 ? 'they are' : 'it is'}.`
        : '',
      `Do this when ${automationName} fails in a tool that has gone out of date.`,
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/** How an update went, in a sentence. `ok` is false when any failed. */
export function updateSummary(
  deviceName: string,
  result: ToolsUpdate
): { ok: boolean; title: string; message: string } {
  const updated = result.updated.join(', ');
  const notThere = result.missing.length
    ? `Not on ${deviceName}, so not updated: ${result.missing.map(r => r.command).join(', ')}. Check tools installs them.`
    : '';
  if (result.failed.length) {
    return {
      ok: false,
      title: `Couldn't update ${result.failed.map(f => f.command).join(', ')} on ${deviceName}`,
      message: [
        updated ? `Updated ${updated}.` : '',
        ...result.failed.map(f => `${f.command}: ${f.error}`),
        notThere,
      ]
        .filter(Boolean)
        .join(' '),
    };
  }
  return {
    ok: true,
    title: updated
      ? `Updated ${updated} on ${deviceName}`
      : `Nothing to update on ${deviceName}`,
    message: notThere,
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
