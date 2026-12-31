import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { RegistryJob, RegistryJobQuestion } from '@prisma/client';
import { GoogleAuth } from 'google-auth-library';

import { Config, URLHelper } from '../../base';
import { Models } from '../../models';
import type { AiSession } from './ai-sessions';
import {
  decide,
  digestDue,
  digestText,
  type PushEvent,
  REPEAT_WINDOW_MS,
  type SentPush,
  type Severity,
} from './push-policy';

/** How long the push log keeps what went out; past the repeat window, nothing reads it. */
const PUSH_LOG_DAYS = 7;

/** FCM caps a message's data at 4 KB; leave room for keys and the envelope. */
const MAX_DATA_BYTES = 3_500;
const MAX_PUSH_TEXT = 600;
const MAX_PUSH_DETAIL = 1_200;
const MAX_PUSH_OPTION = 80;
const MAX_PUSH_REASON = 300;

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

const bytes = (data: Record<string, string>) =>
  Buffer.byteLength(JSON.stringify(data), 'utf8');

/**
 * Why the agent wants a tool, in its own words: Claude Code's Bash and Task
 * calls carry a one-line `description` of what they are for. The detail is
 * the tool input as JSON, but a runner clips it to the server's cap, and
 * clipped JSON no longer parses, so the field is then read out on its own.
 * Empty when the tool gave no reason (Edit, Write, most MCP tools).
 */
export function permissionReason(detail: string | null | undefined): string {
  if (!detail) return '';
  let description: unknown;
  try {
    const input: unknown = JSON.parse(detail);
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      description = (input as Record<string, unknown>).description;
    }
  } catch {
    const literal = /"description"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(detail)?.[1];
    if (literal) {
      try {
        description = JSON.parse(literal);
      } catch {
        description = undefined;
      }
    }
  }
  return typeof description === 'string' ? description.trim() : '';
}

/**
 * What the phone needs to show a question and answer it from the
 * notification without opening the app. Data-only (no `notification` key) so
 * the app builds the notification itself, with Allow / Deny / Reply buttons,
 * whether or not it is running.
 */
export function questionPushData(
  serverBaseUrl: string,
  job: Pick<
    RegistryJob,
    'id' | 'workspaceId' | 'agentName' | 'docId' | 'blockId' | 'title'
  >,
  question: Pick<
    RegistryJobQuestion,
    'id' | 'kind' | 'text' | 'detail' | 'options'
  >
): Record<string, string> {
  const data: Record<string, string> = {
    type: 'agent-question',
    server: serverBaseUrl,
    workspaceId: job.workspaceId,
    jobId: job.id,
    docId: job.docId ?? '',
    // The block the run started from, so opening the note scrolls to it.
    blockId: job.blockId ?? '',
    questionId: question.id,
    kind: question.kind,
    agentName: job.agentName,
    // What the run is on (its block's text, or the agent's own name for it),
    // so the notification says which task asks, not only which agent.
    title: clip(job.title ?? '', 200),
    text: clip(question.text, MAX_PUSH_TEXT),
    // Why a permission is asked for, so the notification says what the
    // command is for and not only which tool wants to run.
    reason:
      question.kind === 'permission'
        ? clip(permissionReason(question.detail), MAX_PUSH_REASON)
        : '',
    detail: clip(question.detail ?? '', MAX_PUSH_DETAIL),
    options: JSON.stringify(
      (question.options ?? []).map(option => clip(option, MAX_PUSH_OPTION))
    ),
  };
  // The tool input is the first thing to give up: the phone can still open
  // the run to see it in full. The reason outlasts it, being what a person
  // decides on from the notification.
  if (bytes(data) > MAX_DATA_BYTES) data.detail = '';
  if (bytes(data) > MAX_DATA_BYTES) data.options = '[]';
  if (bytes(data) > MAX_DATA_BYTES) data.text = clip(data.text, 200);
  if (bytes(data) > MAX_DATA_BYTES) data.title = clip(data.title, 80);
  if (bytes(data) > MAX_DATA_BYTES) data.reason = clip(data.reason, 120);
  return data;
}

export type RunOutcome = 'done' | 'review' | 'deployed' | 'blocked' | 'failed';

/**
 * Where a run ended, as the user would act on it: what still needs them
 * (blocked, review) outranks what shipped, so a run that left one task
 * blocked reads as blocked even if another deployed.
 */
export function runOutcome(
  jobStatus: string,
  taskStatuses: Record<string, string>
): RunOutcome {
  if (jobStatus === 'error') return 'failed';
  const statuses = new Set(
    Object.values(taskStatuses).map(s => s.toUpperCase())
  );
  if (statuses.has('BLOCKED')) return 'blocked';
  if (statuses.has('COMMITTED') || statuses.has('MERGED')) return 'review';
  if (statuses.has('DEPLOYED')) return 'deployed';
  return 'done';
}

/**
 * Whether a finished job is worth a phone notification. Not when the user
 * cancelled it, not a monitor's run (its alert is its own push), not the
 * Deployments screen asking GitHub (the screen shows the answer), not a turn
 * of a side chat asked on a device (the chat shows the answer), and not a
 * health check that passed: those run on a schedule, and only a failure is
 * news. A failed one still pushes. The same goes for an automation's job,
 * such as a prestart hook that keeps the Mac awake: its result is the code's
 * JSON output, not something to read on a phone, and the agent run it goes
 * with sends its own push. A research note's reviewers don't push either way:
 * the note says what each found, or that it didn't finish.
 */
export function pushesWhenFinished(job: {
  createdBy: string | null;
  status: string;
  agentId: string;
  kind?: string;
}): boolean {
  if (!job.createdBy || job.status === 'cancelled') return false;
  if (job.kind === 'automation' && job.status === 'done') return false;
  if (job.agentId.startsWith('monitor:')) return false;
  if (job.agentId.startsWith('github:')) return false;
  if (job.agentId.startsWith('chat:')) return false;
  if (job.agentId.startsWith('research-review:')) return false;
  if (job.agentId.startsWith('health:') && job.status === 'done') return false;
  return true;
}

/** How urgent a finished run's push is: what needs the user ranks above what shipped. */
export function outcomeSeverity(outcome: RunOutcome): Severity {
  if (outcome === 'failed' || outcome === 'blocked') return 'high';
  if (outcome === 'review') return 'medium';
  return 'low';
}

/** The phone's monitor alert, reused for the digest: no note to open, so it opens the app. */
export function digestPushData(
  serverBaseUrl: string,
  titles: string[]
): Record<string, string> {
  return {
    type: 'monitor-alert',
    server: serverBaseUrl,
    monitorId: 'push-digest',
    name:
      titles.length === 1
        ? '1 notification waited'
        : `${titles.length} notifications waited`,
    value: '',
    reason: digestText(titles),
    workspaceId: '',
    docId: '',
    blockId: '',
  };
}

/** A run ended: enough for the phone to say how, and open its note at its block. */
export function finishedPushData(
  serverBaseUrl: string,
  job: Pick<
    RegistryJob,
    | 'id'
    | 'workspaceId'
    | 'agentName'
    | 'docId'
    | 'blockId'
    | 'title'
    | 'result'
    | 'error'
  >,
  outcome: RunOutcome
): Record<string, string> {
  const text = outcome === 'failed' ? job.error : job.result;
  return {
    type: 'agent-finished',
    server: serverBaseUrl,
    workspaceId: job.workspaceId,
    jobId: job.id,
    docId: job.docId ?? '',
    blockId: job.blockId ?? '',
    agentName: job.agentName,
    title: clip(job.title ?? '', 200),
    outcome,
    text: clip((text ?? '').trim(), MAX_PUSH_DETAIL),
  };
}

/**
 * Tells the phones of whoever started an agent run that it is waiting on
 * them, through Firebase Cloud Messaging.
 *
 * Best effort throughout: a push that never lands leaves the question
 * waiting in the app exactly as before, so nothing here may fail the ask or
 * the answer it rides on.
 */
@Injectable()
export class AgentPushService {
  private readonly logger = new Logger(AgentPushService.name);
  private auth: { raw: string; client: GoogleAuth; projectId: string } | null =
    null;
  /** The clock quiet hours and the daily count are read against; tests set it. */
  now = () => new Date();

  constructor(
    private readonly config: Config,
    private readonly models: Models,
    private readonly url: URLHelper
  ) {}

  private credentials() {
    const raw = this.config.registry.fcmServiceAccount?.trim();
    if (!raw) return null;
    if (this.auth?.raw === raw) return this.auth;
    try {
      const key = JSON.parse(raw) as { project_id?: string };
      if (!key.project_id) throw new Error('no project_id');
      this.auth = {
        raw,
        projectId: key.project_id,
        client: new GoogleAuth({
          credentials: key,
          scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
        }),
      };
      return this.auth;
    } catch (err) {
      this.logger.warn(
        `registry.fcmServiceAccount is not a usable key: ${err}`
      );
      return null;
    }
  }

  /** A run asked something: tell its starter's phones. */
  async questionAsked(
    job: RegistryJob,
    question: RegistryJobQuestion
  ): Promise<void> {
    if (!job.createdBy) return;
    await this.send(
      job.createdBy,
      questionPushData(this.url.baseUrl, job, question)
    );
  }

  /**
   * Questions were answered (on any device): take them off the other phones,
   * so nobody is left holding an Allow button for something already decided.
   */
  async questionsClosed(
    job: RegistryJob,
    questionIds: string[]
  ): Promise<void> {
    if (!job.createdBy || questionIds.length === 0) return;
    await this.send(job.createdBy, {
      type: 'agent-question-closed',
      jobId: job.id,
      questionIds: questionIds.join(','),
    });
  }

  /**
   * A run ended, done or failed: tell its starter's phones, saying whether
   * its tasks wait on a review, shipped, or got stuck. A cancelled run was
   * the user's own doing and pushes nothing; a monitor's check runs on a
   * schedule and has its own alert push for what it finds.
   */
  async runFinished(
    job: RegistryJob,
    taskStatuses: Record<string, string>
  ): Promise<void> {
    if (!pushesWhenFinished(job) || !job.createdBy) return;
    const outcome = runOutcome(job.status, taskStatuses);
    await this.notice(
      job.createdBy,
      { storyKey: `run:${job.id}`, severity: outcomeSeverity(outcome) },
      `${job.title || job.agentName}: ${outcome}`,
      finishedPushData(this.url.baseUrl, job, outcome)
    );
  }

  /**
   * A monitor's alert, to its owner's phones; opening it goes to the block.
   * The story is the monitor and its value unless the caller names one:
   * the same reading pushed again within 72 hours stays quiet unless it
   * got more severe.
   */
  async monitorAlert(
    userId: string,
    alert: {
      monitorId: string;
      name: string;
      value: string;
      reason: string;
      workspaceId: string;
      docId: string;
      blockId: string;
    },
    {
      severity = 'medium',
      storyKey = `monitor:${alert.monitorId}:${alert.value}`,
    }: { severity?: Severity; storyKey?: string } = {}
  ): Promise<void> {
    await this.notice(
      userId,
      { storyKey, severity },
      [alert.name, alert.value, alert.reason].filter(Boolean).join(': '),
      { type: 'monitor-alert', server: this.url.baseUrl, ...alert }
    );
  }

  /**
   * A `wf ai` session's agent waits on its person, or is done: tell them,
   * unless they turned that off. Waiting is a decision, as a question is, and
   * goes out whatever the hour; done goes through the policy. Rides on the
   * monitor alert, which every installed app shows (a newer one about the
   * same session takes the older's place) and which opens the Agents page.
   */
  async aiSessionState(
    session: Pick<
      AiSession,
      | 'id'
      | 'workspaceId'
      | 'userId'
      | 'state'
      | 'stateMessage'
      | 'stateAt'
      | 'title'
      | 'taskTitle'
      | 'harness'
      | 'number'
    >
  ): Promise<void> {
    if (!session.userId) return;
    if (session.state !== 'needs-input' && session.state !== 'done') return;
    const settings = await this.models.userSettings.get(session.userId);
    const wanted = settings.pushPolicy?.agentSessions ?? {};
    const waiting = session.state === 'needs-input';
    if ((waiting ? wanted.needsInput : wanted.done) === false) return;
    const name = clip(
      session.title ||
        session.taskTitle ||
        `${session.harness} ${session.number}`,
      120
    );
    const value = waiting ? 'needs your input' : 'is done';
    const reason = clip(session.stateMessage ?? '', MAX_PUSH_REASON);
    await this.notice(
      session.userId,
      {
        storyKey: `session:${session.id}:${session.state}:${session.stateAt ?? ''}`,
        severity: waiting ? 'high' : 'medium',
      },
      [name, value, reason].filter(Boolean).join(': '),
      {
        type: 'monitor-alert',
        server: this.url.baseUrl,
        monitorId: `session:${session.id}`,
        name,
        value,
        reason,
        workspaceId: session.workspaceId,
        docId: '',
        blockId: '',
      },
      waiting ? 'decision' : 'notice'
    );
  }

  /**
   * A running job went wrong without failing (job-watch.ts): tell its
   * starter, once per job and kind of trouble. Rides on the monitor alert,
   * which opens the run's note at its block.
   */
  async jobTrouble(
    userId: string,
    job: {
      id: string;
      workspaceId: string;
      title: string | null;
      agentName: string;
      docId: string | null;
      blockId: string | null;
    },
    kind: string,
    text: string,
    severity: Severity
  ): Promise<void> {
    await this.monitorAlert(
      userId,
      {
        monitorId: `watch:${job.id}`,
        name: clip(job.title || job.agentName, 120),
        value: '',
        reason: text,
        workspaceId: job.workspaceId,
        docId: job.docId ?? '',
        blockId: job.blockId ?? '',
      },
      { severity, storyKey: `watch:${job.id}:${kind}` }
    );
  }

  /**
   * A plan run needs its starter (a gate to answer) or has ended. Rides on
   * the monitor alert, which opens the run's note at its block. `moment`
   * tells one such push of a run from the next: a gate asked again after a
   * change is new.
   */
  async planNotice(
    run: {
      id: string;
      workspaceId: string;
      name: string;
      createdBy: string;
      docId: string | null;
      blockId: string | null;
    },
    moment: string,
    text: string,
    severity: Severity = 'high'
  ): Promise<void> {
    await this.monitorAlert(
      run.createdBy,
      {
        monitorId: `plan:${run.id}`,
        name: clip(run.name, 120),
        value: '',
        reason: text,
        workspaceId: run.workspaceId,
        docId: run.docId ?? '',
        blockId: run.blockId ?? '',
      },
      { severity, storyKey: `plan:${run.id}:${moment}` }
    );
  }

  /**
   * Send a push that isn't a question through the user's push policy: now,
   * held for the next digest, or dropped as a repeat. Each is logged, so
   * the next one can count and spot repeats.
   */
  private async notice(
    userId: string,
    event: Omit<PushEvent, 'kind'>,
    title: string,
    data: Record<string, string>,
    kind: PushEvent['kind'] = 'notice'
  ) {
    const now = this.now();
    const [settings, sent] = await Promise.all([
      this.models.userSettings.get(userId),
      this.recentlySent(userId, now),
    ]);
    const verdict = decide(
      { kind, ...event },
      settings.pushPolicy ?? {},
      sent,
      now
    );
    const status =
      verdict.action === 'send'
        ? 'sent'
        : verdict.action === 'hold'
          ? 'held'
          : 'dropped';
    await this.models.userPushLog.record({ userId, ...event, status, title });
    if (verdict.action === 'send') await this.send(userId, data);
  }

  private async recentlySent(userId: string, now: Date): Promise<SentPush[]> {
    const rows = await this.models.userPushLog.pushedSince(
      userId,
      new Date(now.getTime() - REPEAT_WINDOW_MS)
    );
    return rows.map(row => ({
      storyKey: row.storyKey,
      severity: row.severity,
      at: row.createdAt,
      own: row.status === 'sent',
    }));
  }

  /**
   * Every five minutes: each user whose quiet hours are over (and whose
   * daily limit has room) gets what waited as one push. Then the log is
   * pruned.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sendDigests(now = this.now()): Promise<number> {
    let digests = 0;
    for (const userId of await this.models.userPushLog.usersWithHeld()) {
      try {
        const [settings, sent] = await Promise.all([
          this.models.userSettings.get(userId),
          this.recentlySent(userId, now),
        ]);
        if (!digestDue(settings.pushPolicy ?? {}, sent, now)) continue;
        const held = await this.models.userPushLog.listHeld(userId);
        if (held.length === 0) continue;
        await this.models.userPushLog.markDigested(held.map(row => row.id));
        await this.models.userPushLog.record({
          userId,
          storyKey: `digest:${now.toISOString()}`,
          severity: 'low',
          status: 'sent',
          title: `digest of ${held.length}`,
        });
        await this.send(
          userId,
          digestPushData(
            this.url.baseUrl,
            held.map(row => row.title)
          )
        );
        digests++;
      } catch (err) {
        this.logger.warn(`push digest for ${userId} failed: ${err}`);
      }
    }
    await this.models.userPushLog
      .pruneBefore(new Date(now.getTime() - PUSH_LOG_DAYS * 24 * 3_600_000))
      .catch(err => this.logger.warn(`pruning the push log failed: ${err}`));
    return digests;
  }

  private async send(userId: string, data: Record<string, string>) {
    const auth = this.credentials();
    if (!auth) return;
    const tokens = await this.models.userPushToken.listForUser(userId);
    if (tokens.length === 0) return;

    const accessToken = await auth.client.getAccessToken();
    const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(auth.projectId)}/messages:send`;
    const gone: string[] = [];
    await Promise.all(
      tokens.map(async ({ token }) => {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              data,
              // High priority is what wakes a phone in Doze; a question an
              // hour old is better read in the app than as a stale alert.
              android: { priority: 'high', ttl: '3600s' },
            },
          }),
        });
        if (response.ok) return;
        const body = await response.text();
        // 404 / UNREGISTERED: the install is gone. Anything else is ours or
        // FCM's to fix, and the token may still be good.
        if (response.status === 404 || body.includes('UNREGISTERED')) {
          gone.push(token);
        } else {
          this.logger.warn(
            `FCM send failed (${response.status}): ${body.slice(0, 300)}`
          );
        }
      })
    );
    await this.models.userPushToken.removeTokens(gone);
  }
}
