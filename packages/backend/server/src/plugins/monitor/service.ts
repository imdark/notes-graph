import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Monitor, Prisma } from '@prisma/client';

import {
  ActionForbidden,
  BadRequest,
  EventBus,
  JobQueue,
  NotFound,
  OnEvent,
  OnJob,
  safeFetch,
} from '../../base';
import { DocWriter } from '../../core/doc';
import { NotificationService } from '../../core/notification/service';
import { PermissionAccess } from '../../core/permission';
import { DocMode, Models } from '../../models';
import { AutomationService } from '../automations/service';
import { AgentPushService, RegistryJobService } from '../registry';
import {
  blockLine,
  type Condition,
  evaluate,
  extract,
  type ExtractSpec,
  MAX_VALUE_CHARS,
} from './extract';
import { PageChangeJudge } from './judge';
import {
  baselineKey,
  diffPages,
  type PageBaseline,
  type PageDiff,
  pageText,
} from './page-diff';

declare global {
  interface Jobs {
    'monitor.run': { monitorId: string };
  }
  interface Events {
    /** A monitor found a value (automations can trigger on it). */
    'monitor.reading': {
      workspaceId: string;
      monitorId: string;
      value: string;
      previous: string | null;
      changed: boolean;
      alerted: boolean;
    };
  }
}

export type MonitorKind = 'check' | 'agent';
export type MonitorSource = 'url' | 'command' | 'automation';

export interface MonitorSpec {
  url?: string;
  command?: string;
  /**
   * automation: the workspace automation each run starts. Its deployed code
   * runs on its own device; the run's output is the result `extract` reads
   * (a `summary` field via jsonpath, say).
   */
  automationId?: string;
  extract?: ExtractSpec;
  /**
   * agent: what to do each run, and the device harness to do it with. The run
   * reports a number with NotesGraph's report_monitor_value tool.
   */
  instructions?: string;
  model?: string;
  tools?: string[];
  /**
   * agent: skills assigned to the run (catalog names, or `note:<docId>` for
   * a "Skill: <name>" note), in place of the model's defaults. None
   * assigned keeps the defaults.
   */
  skills?: string[];
}

export interface MonitorAlerts {
  inApp?: boolean;
  push?: boolean;
  email?: boolean;
}

/** A check is cheap; an agent run costs model time, so it goes less often. */
export const MIN_INTERVAL_MINUTES: Record<MonitorKind, number> = {
  check: 5,
  agent: 60,
};
/** After this many failures in a row a monitor pauses itself. */
export const MAX_FAILURES = 5;
/** A device job that hasn't reported back in this long is given up on. */
const PENDING_STALE_MS = 2 * 60 * 60_000;
/** How much of a page or API response is read. */
const MAX_FETCH_BYTES = 5 * 1024 * 1024;
/** Everything but a URL check, which the server reads itself, runs elsewhere. */
export const runsElsewhere = (monitor: {
  kind: string;
  source?: string | null;
}) => !(monitor.kind === 'check' && monitor.source === 'url');
/** Who the block's "Edited by" stamp names. */
const editorName = (monitor: Pick<Monitor, 'name'>) =>
  `Monitor: ${monitor.name}`;

/**
 * Runs monitors and keeps their blocks current.
 *
 * A url check runs here. A command check and an agent run are device jobs:
 * this queues them and picks the result up when the device reports
 * (`registry.job.finished`), so nothing waits on a device in between.
 */
@Injectable()
export class MonitorService {
  private readonly logger = new Logger(MonitorService.name);

  constructor(
    private readonly models: Models,
    private readonly writer: DocWriter,
    private readonly notifications: NotificationService,
    private readonly ac: PermissionAccess,
    private readonly jobs: RegistryJobService,
    private readonly queue: JobQueue,
    @Optional() private readonly push?: AgentPushService,
    @Optional() private readonly event?: EventBus,
    @Optional() private readonly automations?: AutomationService,
    @Optional() private readonly judge?: PageChangeJudge
  ) {}

  /**
   * A command, an agent and an automation run on someone's machine or with
   * the workspace's secrets, so they need the right that starting one
   * directly does, and not only edit access to the note.
   */
  async assertCanRunElsewhere(workspaceId: string, userId: string) {
    const allowed = await this.ac
      .user(userId)
      .workspace(workspaceId)
      .can('Workspace.Settings.Update');
    if (!allowed) {
      throw new ActionForbidden(
        "A monitor that runs a command, an agent or an automation needs the right to change this workspace's settings"
      );
    }
  }

  /** Queue a run now (the cron and "Run now" both come through here). */
  async schedule(monitorId: string) {
    await this.queue.add('monitor.run', { monitorId }, { jobId: monitorId });
  }

  @OnJob('monitor.run')
  async run({ monitorId }: Jobs['monitor.run']) {
    const monitor = await this.models.monitor.get(monitorId);
    if (!monitor) return;

    const now = new Date();
    // Book the next run first, so a slow or failing one never runs back to back.
    await this.models.monitor.update(monitor.id, {
      nextRunAt: new Date(now.getTime() + monitor.intervalMinutes * 60_000),
    });

    if (monitor.pendingJobId) {
      const stale =
        monitor.lastRunAt &&
        now.getTime() - monitor.lastRunAt.getTime() > PENDING_STALE_MS;
      if (!stale) {
        this.logger.debug(
          `monitor ${monitor.id} still waiting on job ${monitor.pendingJobId}`
        );
        return;
      }
      await this.models.monitor.update(monitor.id, { pendingJobId: null });
    }

    const spec = monitor.spec as MonitorSpec;
    try {
      if (monitor.kind === 'check' && monitor.source === 'url') {
        const body = await this.fetch(spec.url ?? '');
        if (spec.extract?.type === 'diff') {
          await this.checkPage(monitor, body);
          return;
        }
        await this.record(
          monitor,
          extract(body, spec.extract ?? { type: 'number' })
        );
        return;
      }
      // Asked at every run: its maker may have lost the right since.
      await this.assertCanRunElsewhere(monitor.workspaceId, monitor.createdBy);
      if (monitor.kind === 'check' && monitor.source === 'command') {
        await this.queueDeviceJob(monitor, {
          model: 'command',
          instructions: spec.command ?? '',
          agentName: monitor.name,
        });
        return;
      }
      if (monitor.kind === 'check' && monitor.source === 'automation') {
        await this.startAutomation(monitor, spec);
        return;
      }
      if (monitor.kind === 'agent') {
        await this.queueDeviceJob(monitor, {
          model: spec.model ?? 'claude-code',
          instructions: agentInstructions(monitor, spec),
          tools: spec.tools ?? [],
          skills: monitorSkills(spec),
          agentName: monitor.name,
        });
        return;
      }
      throw new Error(`Unknown monitor kind ${monitor.kind}/${monitor.source}`);
    } catch (err) {
      await this.fail(monitor, err);
    }
  }

  /** The page or API response, through the SSRF guard. */
  private async fetch(url: string): Promise<string> {
    if (!/^https?:\/\//i.test(url))
      throw new Error('The URL must start with http(s)://');
    const response = await safeFetch(
      url,
      {
        headers: {
          // Some shops refuse a bare fetch; look like a browser asking for a page.
          'user-agent':
            'Mozilla/5.0 (compatible; NotesGraphMonitor/1.0; +https://notesgraph.com)',
          accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
        },
      },
      { timeoutMs: 20_000, maxBytes: MAX_FETCH_BYTES }
    );
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return await response.text();
  }

  private async queueDeviceJob(
    monitor: Monitor,
    body: {
      model: string;
      instructions: string;
      agentName: string;
      tools?: string[];
      skills?: string[];
    }
  ) {
    if (!monitor.deviceKey) throw new Error('No device chosen to run this on');
    const job = await this.jobs.enqueue(
      monitor.workspaceId,
      monitor.createdBy,
      monitor.deviceKey,
      {
        ...body,
        agentId: monitorAgentId(monitor.id),
        title: monitor.name,
        targetKind: 'block',
        docId: monitor.docId,
        blockId: monitor.blockId,
        context: `Monitor "${monitor.name}" on block ${monitor.blockId} of doc ${monitor.docId}.`,
      }
    );
    await this.models.monitor.update(monitor.id, {
      pendingJobId: job.id,
      reportedValue: null,
      lastRunAt: new Date(),
    });
  }

  /**
   * Start the automation's deployed code as the monitor's creator. Its run
   * is a registry job like a command check's, so the result comes back
   * through onJobFinished below.
   */
  private async startAutomation(monitor: Monitor, spec: MonitorSpec) {
    if (!this.automations) throw new Error('Automations are not available');
    if (!spec.automationId) throw new Error('No automation chosen to run');
    const automation = await this.automations.getOwned(
      monitor.workspaceId,
      spec.automationId
    );
    const run = await this.automations.start(automation, {
      type: 'manual',
      by: monitor.createdBy,
    });
    if (!run.jobId) throw new Error('The automation run has no job');
    await this.models.monitor.update(monitor.id, {
      pendingJobId: run.jobId,
      reportedValue: null,
      lastRunAt: new Date(),
    });
  }

  /** A device job ended: if a monitor was waiting on it, take its result. */
  @OnEvent('registry.job.finished')
  async onJobFinished(event: Events['registry.job.finished']) {
    const monitor = await this.models.monitor.findByPendingJob(event.jobId);
    if (!monitor) return;
    await this.models.monitor.update(monitor.id, {
      pendingJobId: null,
      reportedValue: null,
    });
    try {
      if (event.status !== 'done') {
        throw new Error(event.error || `The device job was ${event.status}`);
      }
      const result = event.result ?? '';
      if (monitor.kind === 'agent') {
        // The agent wrote the block itself. The reading is the number it
        // reported with report_monitor_value, never one read out of its prose.
        if (monitor.reportedValue !== null) {
          await this.record(monitor, monitor.reportedValue, { write: false });
          return;
        }
        if (isNumeric(monitor.condition as unknown as Condition)) {
          throw new Error(
            'The agent finished without reporting its number with report_monitor_value'
          );
        }
        // Not watching a number: its closing answer is the reading.
        const summary = result.trim() || '(no summary)';
        await this.record(monitor, summary.slice(0, MAX_VALUE_CHARS), {
          write: false,
        });
        return;
      }
      const spec = monitor.spec as MonitorSpec;
      await this.record(
        monitor,
        extract(result, spec.extract ?? { type: 'text' })
      );
    } catch (err) {
      await this.fail(monitor, err);
    }
  }

  /**
   * A page-change check: compare the page's text with the baseline the last
   * run kept and report what changed. The first run (and the first after the
   * URL or instructions change) only takes the baseline. With instructions,
   * a model reads the diff, and nothing else, to decide whether to report
   * it; an unchanged page asks it nothing.
   */
  async checkPage(monitor: Monitor, body: string) {
    const spec = monitor.spec as MonitorSpec;
    const instructions = spec.extract?.instructions?.trim() ?? '';
    const text = pageText(body);
    if (!text) throw new Error('The page has no text');
    const baseline = monitor.baseline as PageBaseline | null;
    const next: PageBaseline = {
      key: baselineKey(spec),
      text,
      at: new Date().toISOString(),
    };
    const quiet = { alert: false, reason: '' };

    if (!baseline || baseline.key !== next.key) {
      const lines = text.split('\n').length;
      await this.record(
        monitor,
        baseline
          ? `New baseline (${lines} lines): the URL or instructions changed`
          : `Baseline taken (${lines} lines)`,
        { verdict: quiet, changed: false, baseline: next }
      );
      return;
    }

    const change = diffPages(baseline.text, text);
    if (change.kind === 'same') {
      await this.record(monitor, monitor.lastValue ?? 'No change', {
        verdict: quiet,
        changed: false,
      });
      return;
    }
    if (change.kind === 'too-large') {
      // Said, not swallowed: a page rewritten whole may be what was awaited.
      await this.record(
        monitor,
        `Changed too much to compare (${change.reason}); new baseline taken`,
        {
          verdict: { alert: true, reason: 'page changed too much to compare' },
          changed: true,
          baseline: next,
        }
      );
      return;
    }

    let value = changeLine(change);
    let verdict = { alert: true, reason: 'changed' };
    if (instructions) {
      try {
        if (!this.judge) throw new Error('No model is set up');
        const answer = await this.judge.judge({
          instructions,
          diff: change.diff,
          url: spec.url ?? '',
          workspaceId: monitor.workspaceId,
          userId: monitor.createdBy,
        });
        if (answer.matches) {
          value = answer.summary || value;
          verdict = { alert: true, reason: 'a change you asked about' };
        } else {
          value = monitor.lastValue ?? 'No change worth reporting';
          verdict = quiet;
        }
      } catch (err) {
        // Better a change reported unfiltered than one lost.
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`monitor ${monitor.id} gate failed: ${message}`);
        verdict = {
          alert: true,
          reason: `changed (the instructions couldn't be checked: ${message.slice(0, 120)})`,
        };
      }
    }
    await this.record(monitor, value, {
      verdict,
      changed: true,
      diff: change.diff,
      baseline: next,
    });
  }

  /**
   * A new value: write the block, keep a reading, and alert if the condition
   * says so. `write: false` when something else (an agent) already wrote it.
   * A page-change check passes its own verdict, the diff to keep with the
   * reading and the text to compare the next run with.
   */
  async record(
    monitor: Monitor,
    value: string,
    {
      write = true,
      verdict: given,
      changed: givenChanged,
      diff,
      baseline,
    }: {
      write?: boolean;
      verdict?: { alert: boolean; reason: string };
      changed?: boolean;
      diff?: string;
      baseline?: PageBaseline;
    } = {}
  ) {
    const previous = monitor.lastValue;
    const now = new Date();
    const verdict =
      given ??
      evaluate(monitor.condition as unknown as Condition, value, previous);

    if (write) {
      const allowed = await this.ac
        .user(monitor.createdBy)
        .workspace(monitor.workspaceId)
        .doc(monitor.docId)
        .can('Doc.Update');
      if (!allowed) {
        throw new Error('You no longer have edit access to the monitored note');
      }
      await this.writer.updateBlock(
        monitor.workspaceId,
        monitor.docId,
        monitor.blockId,
        blockLine(monitor.name, value, previous, now),
        editorName(monitor),
        monitor.createdBy
      );
    }

    const alerted = verdict.alert
      ? await this.alert(monitor, value, previous, verdict.reason)
      : false;
    const changed = givenChanged ?? (previous !== null && previous !== value);
    await this.models.monitor.addReading(monitor.id, {
      value,
      changed,
      alerted,
      ...(diff !== undefined ? { diff } : {}),
    });
    await this.models.monitor.update(monitor.id, {
      lastValue: value,
      lastRunAt: now,
      lastError: null,
      failureCount: 0,
      ...(baseline
        ? { baseline: baseline as unknown as Prisma.InputJsonValue }
        : {}),
    });
    this.event?.emit('monitor.reading', {
      workspaceId: monitor.workspaceId,
      monitorId: monitor.id,
      value,
      previous,
      changed,
      alerted,
    });
  }

  private async fail(monitor: Monitor, err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const failures = monitor.failureCount + 1;
    const pause = failures >= MAX_FAILURES;
    this.logger.warn(`monitor ${monitor.id} failed (${failures}): ${message}`);
    await this.models.monitor.addReading(monitor.id, {
      value: null,
      error: message.slice(0, 1000),
      changed: false,
      alerted: false,
    });
    await this.models.monitor.update(monitor.id, {
      lastError: message.slice(0, 1000),
      lastRunAt: new Date(),
      failureCount: failures,
      ...(pause ? { enabled: false } : {}),
    });
    if (pause) {
      // Always in the bell: a monitor that stopped itself must not go unnoticed.
      await this.alert(
        { ...monitor, alerts: { inApp: true } },
        null,
        monitor.lastValue,
        `paused after ${MAX_FAILURES} failures: ${message.slice(0, 120)}`
      );
    }
  }

  /** Send the alerts the monitor asks for; true if any went out. */
  private async alert(
    monitor: Pick<
      Monitor,
      | 'id'
      | 'name'
      | 'workspaceId'
      | 'createdBy'
      | 'docId'
      | 'blockId'
      | 'alerts'
    >,
    value: string | null,
    previous: string | null,
    reason: string
  ): Promise<boolean> {
    const alerts = (monitor.alerts ?? {}) as MonitorAlerts;
    if (!alerts.inApp && !alerts.push && !alerts.email) return false;
    try {
      if (alerts.inApp || alerts.email) {
        const meta = await this.models.doc.getMeta(
          monitor.workspaceId,
          monitor.docId,
          {
            select: { title: true },
          }
        );
        await this.notifications.createMonitorAlert(
          {
            userId: monitor.createdBy,
            body: {
              workspaceId: monitor.workspaceId,
              createdByUserId: monitor.createdBy,
              monitorId: monitor.id,
              name: monitor.name,
              value,
              previous,
              reason,
              doc: {
                id: monitor.docId,
                title: meta?.title ?? '',
                mode: DocMode.page,
                blockId: monitor.blockId,
              },
            },
          },
          { email: !!alerts.email }
        );
      }
      if (alerts.push) {
        await this.push?.monitorAlert(monitor.createdBy, {
          monitorId: monitor.id,
          name: monitor.name,
          value: value ?? '',
          reason,
          workspaceId: monitor.workspaceId,
          docId: monitor.docId,
          blockId: monitor.blockId,
        });
      }
      return true;
    } catch (err) {
      // An alert that can't go out is no reason to lose the reading.
      this.logger.warn(
        `monitor ${monitor.id} alert failed: ${(err as Error).message}`
      );
      return false;
    }
  }

  /** Check a definition before it is saved; throws a BadRequest saying what's wrong. */
  validate(input: {
    kind: string;
    source?: string | null;
    deviceKey?: string | null;
    spec: MonitorSpec;
    intervalMinutes: number;
  }) {
    const kind = input.kind as MonitorKind;
    if (kind !== 'check' && kind !== 'agent') {
      throw new BadRequest("kind must be 'check' or 'agent'");
    }
    const minimum = MIN_INTERVAL_MINUTES[kind];
    if (
      !Number.isInteger(input.intervalMinutes) ||
      input.intervalMinutes < minimum
    ) {
      throw new BadRequest(`A ${kind} runs at most every ${minimum} minutes`);
    }
    if (kind === 'check') {
      if (input.source === 'url') {
        if (!/^https?:\/\//i.test(input.spec.url ?? '')) {
          throw new BadRequest('A URL check needs an http(s):// URL');
        }
      } else if (input.source === 'command') {
        if (!input.spec.command?.trim())
          throw new BadRequest('A command check needs a command');
        if (!input.deviceKey)
          throw new BadRequest('A command check needs a device');
      } else if (input.source === 'automation') {
        if (!input.spec.automationId?.trim())
          throw new BadRequest('An automation check needs an automation');
      } else {
        throw new BadRequest(
          "A check's source must be 'url', 'command' or 'automation'"
        );
      }
      const type = input.spec.extract?.type ?? 'number';
      if (!['number', 'regex', 'jsonpath', 'text', 'diff'].includes(type)) {
        throw new BadRequest(
          'extract.type must be number, regex, jsonpath, text or diff'
        );
      }
      if (type === 'diff' && input.source !== 'url') {
        throw new BadRequest('A page-change check needs a URL');
      }
      if (
        (type === 'regex' || type === 'jsonpath') &&
        !input.spec.extract?.pattern
      ) {
        throw new BadRequest(`A ${type} extractor needs a pattern`);
      }
    } else {
      if (!input.spec.instructions?.trim())
        throw new BadRequest('An agent monitor needs instructions');
      if (!input.deviceKey)
        throw new BadRequest('An agent monitor needs a device');
    }
  }

  /** A url check run once without saving anything, for "Test now". */
  async test(spec: MonitorSpec): Promise<string> {
    if (!spec.url) throw new BadRequest('Only a URL check can be tested here');
    try {
      const body = await this.fetch(spec.url);
      if (spec.extract?.type === 'diff') {
        const text = pageText(body);
        if (!text) throw new Error('The page has no text');
        const lines = text.split('\n');
        return `${lines.length} lines of text, starting "${lines[0].slice(0, 120)}"`;
      }
      return extract(body, spec.extract ?? { type: 'number' });
    } catch (err) {
      throw new BadRequest((err as Error).message);
    }
  }

  async getOwned(workspaceId: string, userId: string, id: string) {
    const monitor = await this.models.monitor.get(id);
    if (
      !monitor ||
      monitor.workspaceId !== workspaceId ||
      monitor.createdBy !== userId
    ) {
      throw new NotFound('No such monitor');
    }
    return monitor;
  }
}

/** The agent id a monitor's device jobs run as, so its runs can be found. */
export const monitorAgentId = (monitorId: string) => `monitor:${monitorId}`;

/** A page change in one line: how many lines moved, and the first new one. */
export function changeLine(change: Extract<PageDiff, { kind: 'changed' }>) {
  const counts = `+${change.added.length} −${change.removed.length} lines`;
  const first = change.added[0]
    ? `: ${change.added[0]}`
    : change.removed[0]
      ? `, removed: ${change.removed[0]}`
      : '';
  const line = `${counts}${first}`;
  return line.length > MAX_VALUE_CHARS
    ? `${line.slice(0, MAX_VALUE_CHARS - 1)}…`
    : line;
}

/** An above/below condition compares a number, so the run must report one. */
const isNumeric = (condition: Condition | null) =>
  condition?.type === 'above' || condition?.type === 'below';

/** The skills assigned to an agent monitor, or undefined for none. */
export function monitorSkills(spec: MonitorSpec): string[] | undefined {
  if (!Array.isArray(spec.skills)) return undefined;
  const skills = spec.skills.filter(
    (skill): skill is string => typeof skill === 'string' && !!skill.trim()
  );
  return skills.length ? skills : undefined;
}

/**
 * What an agent monitor is told each run: its own instructions, to keep the
 * one block current through NotesGraph's update_block tool, and to report
 * the number it watches with report_monitor_value.
 */
export function agentInstructions(
  monitor: Pick<Monitor, 'id' | 'docId' | 'blockId' | 'name' | 'condition'>,
  spec: MonitorSpec
) {
  const condition = monitor.condition as unknown as Condition | null;
  return [
    (spec.instructions ?? '').trim(),
    '',
    `This is a scheduled run of the monitor "${monitor.name}". Keep one block`,
    `up to date: block ${monitor.blockId} in doc ${monitor.docId}. When you`,
    "have the answer, replace that block's text with a short summary of it",
    '(one line, with the key numbers and the source) using the NotesGraph',
    'update_block tool.',
    isNumeric(condition)
      ? `This monitor alerts when its number goes ${condition?.type} ${condition?.value}, so ` +
        `you must report that number with the NotesGraph report_monitor_value tool ` +
        `(monitorId ${monitor.id}): the bare number, in the unit the instructions use.`
      : `If what you watch is a single number (a price, a count, a rate), report it ` +
        `with the NotesGraph report_monitor_value tool (monitorId ${monitor.id}).`,
    'Do not ask questions; work with what you can find.',
    'Finish with that same one-line summary.',
  ].join('\n');
}
