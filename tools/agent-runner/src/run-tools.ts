/**
 * The run's own tools: asking the person who started it something, naming
 * it, and putting a tool call to them for permission. The cloud twin of wf's
 * agent_mcp.py, in-process instead of a stdio MCP server.
 */
import { basename } from 'node:path';

import {
  type CanUseTool,
  createSdkMcpServer,
  type Options,
  tool,
} from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { FileTooLarge, type JobFiles, ownFiles } from './agent-user';
import {
  isLostClaim,
  type NotesGraphApi,
  NotesGraphError,
  type Question,
  type Steer,
} from './api';
import type { ApprovalGate } from './approval-gate';
import { localOnlyReason } from './local-only';
import type { QueryLog } from './query-log';
import {
  type OpenQuestion,
  sameCall,
  type Suspender,
  type ToolCall,
} from './suspend';
import { report, verifyClaims } from './verify-urls';

/** Matches the server's cap on a question's detail (registry jobs.ts MAX_DETAIL). */
const MAX_DETAIL = 200_000;
/** Matches the server's cap on one artifact (registry jobs.ts MAX_ARTIFACT_BYTES). */
const MAX_ARTIFACT_BYTES = 100 * 1_048_576;

export class JobCancelled extends Error {}

/** A refused claim as the end of the run it is; any other error as it was. */
export const orCancelled = (err: unknown) =>
  isLostClaim(err)
    ? new JobCancelled('the job was claimed again by another run')
    : err;

export interface RunContext {
  api: NotesGraphApi;
  workspaceId: string;
  jobId: string;
  /** How often to look for an answer. */
  pollMs?: number;
  signal?: AbortSignal;
  /** Closes the run when a question stays open too long (suspend.ts). */
  suspender?: Suspender;
  /** The call the person allowed while the run was suspended: good once. */
  granted?: ToolCall | null;
  /** Paid tools the person said yes to: each yes lasts the whole run. */
  paidApproved?: Set<string>;
  /** Rows in the decision log so far, the agent's and the paid gate's. */
  decisions?: number;
  /** Reads the files the agent names, as whoever the job runs as. */
  files?: JobFiles;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * Post a question and wait until it is answered; throws if the run stops.
 * Never settles once the run is suspended on it: any result, an error too,
 * would go into the session as the call's answer.
 */
export async function ask(
  ctx: RunContext,
  kind: 'question' | 'permission',
  text: string,
  extra: {
    detail?: string | null;
    options?: string[];
    attachments?: string[];
    /** In a plan: the role to ask, or 'user'. */
    to?: string;
  } = {},
  about: Pick<OpenQuestion, 'tool' | 'push' | 'approves'> & {
    /** Asked as the agent ends its turn, so no tool call is open. */
    atEnd?: boolean;
  } = {}
): Promise<Question> {
  const { atEnd, ...kept } = about;
  const askedAt = Date.now();
  const question = await ctx.api
    .ask(ctx.workspaceId, ctx.jobId, { kind, text, ...extra })
    .catch(err => {
      throw orCancelled(err);
    });
  if (question.answeredAt) return question; // allowed by "Allow all"
  for (;;) {
    if (ctx.signal?.aborted) throw new JobCancelled('the run was stopped');
    await sleep(ctx.pollMs ?? 2000, ctx.signal);
    let current: { question: Question; jobStatus: string };
    try {
      current = await ctx.api.getQuestion(
        ctx.workspaceId,
        ctx.jobId,
        question.id
      );
    } catch (err) {
      // A server blip while someone is thinking is not an answer; keep waiting.
      if (err instanceof NotesGraphError && err.status === undefined) continue;
      throw err;
    }
    if (current.question.answeredAt) return current.question;
    if (current.jobStatus !== 'running') {
      throw new JobCancelled(`the run is ${current.jobStatus}`);
    }
    if (
      ctx.suspender?.suspend(
        {
          id: question.id,
          kind,
          text,
          ...(extra.to ? { to: extra.to } : {}),
          ...kept,
        },
        Date.now() - askedAt,
        atEnd ? 0 : 1
      )
    ) {
      return await new Promise<never>(() => {});
    }
  }
}

/** How instructions sent mid-run are put to the model (wf's steer_hook.py words them alike). */
export const steerNote = (steers: Steer[]) =>
  steers.length === 1
    ? `The user sent a new instruction while you were working: ${steers[0].text}\n` +
      'Take it into account from here on.'
    : 'The user sent new instructions while you were working:\n' +
      steers.map(s => `- ${s.text}`).join('\n') +
      '\nTake them into account from here on.';

/**
 * The instructions waiting for this run, worded for the model; null when
 * there are none. A failed read is no reason to stop the run: they wait on
 * the server for the next step.
 */
export async function takeSteerNote(ctx: RunContext): Promise<string | null> {
  try {
    const steers = await ctx.api.takeSteers(ctx.workspaceId, ctx.jobId);
    return steers.length ? steerNote(steers) : null;
  } catch {
    return null;
  }
}

/**
 * Deliver instructions sent mid-run: after every tool call as context the
 * model reads with the result, and at the end of the run by sending it back
 * to work instead of stopping.
 */
export function steerHooks(ctx: RunContext): Options['hooks'] {
  return {
    PostToolUse: [
      {
        hooks: [
          async () => {
            const note = await takeSteerNote(ctx);
            return note
              ? {
                  hookSpecificOutput: {
                    hookEventName: 'PostToolUse',
                    additionalContext: note,
                  },
                }
              : {};
          },
        ],
      },
    ],
    Stop: [
      {
        hooks: [
          async () => {
            const note = await takeSteerNote(ctx);
            return note ? { decision: 'block', reason: note } : {};
          },
        ],
      },
    ],
  };
}

const text = (value: string, isError = false) => ({
  content: [{ type: 'text' as const, text: value }],
  isError,
});

/** A tool's own result, with any instructions sent meanwhile after it. */
const withSteers = async (ctx: RunContext, value: string) => {
  const note = await takeSteerNote(ctx);
  return text(note ? `${value}\n\n${note}` : value);
};

export interface DecisionRow {
  decision: string;
  why: string;
  evidence?: string;
  result?: string;
}

/**
 * Add a row to the run's decision log. `count` is how many rows this run
 * logged before; the reply numbers the new one so a correction can name it.
 */
export async function logDecision(
  ctx: RunContext,
  row: DecisionRow,
  count: number
) {
  const clean = (value?: string) => value?.trim() || undefined;
  const decision = clean(row.decision);
  const why = clean(row.why);
  if (!decision) return text('decision is required', true);
  if (!why) return text('why is required', true);
  try {
    await ctx.api.logDecision(ctx.workspaceId, ctx.jobId, {
      decision,
      why,
      evidence: clean(row.evidence),
      result: clean(row.result),
    });
  } catch (thrown) {
    const err = orCancelled(thrown);
    if (err instanceof JobCancelled) return stopOr(err);
    return text(`Could not log the decision (${err}); carry on.`, true);
  }
  return withSteers(ctx, `Logged as decision ${count + 1}.`);
}

/**
 * The `run` MCP server: mcp__run__ask_user, set_title, upload_artifact,
 * verify_sources and log_decision, plus query_log on a run that keeps one.
 * `approvals` says which held call a question is about and hears its answer.
 */
export function runServer(
  ctx: RunContext,
  queryLog?: QueryLog,
  approvals?: ApprovalGate
) {
  return createSdkMcpServer({
    name: 'run',
    version: '1',
    tools: [
      tool(
        'ask_user',
        'Ask the person who started this run a question and wait for their ' +
          'answer. Use it whenever you need a fact you could not find in ' +
          'NotesGraph or a decision only they can make. Ask one short, ' +
          'specific question; group closely related unknowns into it. When ' +
          'the answer is one of a few choices (yes/no, which of these, go on ' +
          'or stop), pass them as options so they can pick with one click; ' +
          'put your pick first, ending in "(Recommended)". They can still ' +
          'type something else. In a plan, your instructions say whom your ' +
          'role may ask: pass another role as `to` and a run of that role ' +
          'answers; a question to anyone your role may not ask is refused.',
        {
          question: z
            .string()
            .describe('The question, as you would ask it in person.'),
          options: z
            .array(z.string())
            .optional()
            .describe(
              'Optional short choices, e.g. ["Yes, open the PR", "No, stop here"]. At most 10.'
            ),
          attachments: z
            .array(z.string())
            .optional()
            .describe(
              'Keys of files you sent with upload_artifact to show with the ' +
                'question (a preview video, a filmstrip). At most 6.'
            ),
          to: z
            .string()
            .optional()
            .describe(
              'In a plan: the role to ask (e.g. "planner"), or "user" (the default).'
            ),
        },
        async ({ question, options, attachments, to }) => {
          const asked = question.trim();
          if (!asked) return text('question is required', true);
          try {
            const choices = (options ?? []).map(o => o.trim()).filter(Boolean);
            const held = approvals?.asking(choices, to);
            const answer = await ask(
              ctx,
              'question',
              asked,
              {
                options: choices,
                ...(held ? { detail: held.detail } : {}),
                ...(attachments?.length
                  ? {
                      attachments: attachments
                        .map(a => a.trim())
                        .filter(Boolean),
                    }
                  : {}),
                ...(to?.trim() ? { to: to.trim() } : {}),
              },
              held ? { approves: held.approves } : {}
            );
            approvals?.answered(answer.answer, held?.approves, to);
            return await withSteers(ctx, answer.answer ?? '');
          } catch (err) {
            return stopOr(err);
          }
        }
      ),
      tool(
        'upload_artifact',
        'Send a file this run produced to NotesGraph: a preview video, a ' +
          'filmstrip PNG, a final render, a subtitle file. It is listed on ' +
          'the run and can be shown with a question: pass the returned key in ' +
          'ask_user\'s attachments, with options like ["Approve", "Revise", ' +
          '"Try another take"], so the person sees the preview where they ' +
          'answer. Files are capped at 100 MB; render previews at 720p.',
        {
          path: z
            .string()
            .describe('Absolute path of the file on this machine.'),
          name: z
            .string()
            .optional()
            .describe('The name to show; defaults to the file name.'),
        },
        async ({ path, name }) => {
          const localOnly = localOnlyReason(path);
          if (localOnly) return text(localOnly, true);
          let bytes: Uint8Array;
          try {
            bytes = await (ctx.files ?? ownFiles).read(
              path,
              MAX_ARTIFACT_BYTES
            );
          } catch (err) {
            if (err instanceof FileTooLarge) {
              return text(
                `${path} is ${Math.round(err.size / 1_048_576)} MB; the cap is 100 MB. ` +
                  'Render a shorter or lower-resolution preview (render.py --preview) and send that.',
                true
              );
            }
            return text(`Could not read ${path}: ${err}`, true);
          }
          try {
            const artifact = await ctx.api.uploadArtifact(
              ctx.workspaceId,
              ctx.jobId,
              name?.trim() || basename(path),
              bytes
            );
            return await withSteers(
              ctx,
              `Uploaded ${artifact.name} (${Math.round(artifact.size / 1024)} KB, ${artifact.mime}).\n` +
                `key: ${artifact.key}\nurl: ${artifact.url}\n` +
                'Pass the key in ask_user attachments to show it with a question.'
            );
          } catch (thrown) {
            const err = orCancelled(thrown);
            if (err instanceof JobCancelled) return stopOr(err);
            return text(`Upload failed: ${err}`, true);
          }
        }
      ),
      tool(
        'verify_sources',
        'Check research claims against the pages they cite, before you write ' +
          'them into a note. For each claim give its URL and a short phrase ' +
          'copied from that page that the claim rests on. Each comes back ' +
          'SUPPORTED (the phrase is in the page text), NOT FOUND (the page ' +
          'loads but the phrase is not there) or DEAD (gone, a soft 404, a ' +
          'sign-in wall, or a redirect to the home page). Up to 30 claims.',
        {
          claims: z
            .array(
              z.object({
                url: z.string().describe('The source URL, as cited.'),
                quote: z
                  .string()
                  .describe(
                    'A phrase from the page, a few words to a sentence, as the page has it.'
                  ),
                claim: z
                  .string()
                  .optional()
                  .describe('The claim, as you will write it.'),
              })
            )
            .describe('The claims to check.'),
        },
        async ({ claims }) => {
          if (!claims.length) return text('claims is required', true);
          const checks = await verifyClaims(claims);
          return await withSteers(ctx, report(checks));
        }
      ),
      tool(
        'set_title',
        "Name this run in NotesGraph's run list, which until then shows the " +
          'text of the block it started from. Call it once you know what you ' +
          'are doing, with a few words a person would recognise; call it ' +
          'again if the work turns out to be something else.',
        {
          title: z
            .string()
            .describe('A short title, e.g. "Pick a show to watch with Cosmo".'),
        },
        async ({ title }) => {
          const name = title.split(/\s+/).filter(Boolean).join(' ');
          if (!name) return text('title is required', true);
          try {
            const kept = await ctx.api.setTitle(
              ctx.workspaceId,
              ctx.jobId,
              name
            );
            return await withSteers(ctx, `Run renamed to: ${kept}`);
          } catch (thrown) {
            const err = orCancelled(thrown);
            if (err instanceof JobCancelled) return stopOr(err);
            return text(`Could not rename the run (${err}); carry on.`, true);
          }
        }
      ),
      tool(
        'log_decision',
        "Add a row to this run's decision log, one per choice someone could " +
          'later ask about: what you picked, why, the evidence it rests on, ' +
          'and what came of it once you know. The log only grows: to correct ' +
          'a row, log a new one that names it ("Decision 2 was wrong: ..."). ' +
          'Before your final answer, read your rows against what you actually ' +
          'did and correct the log, not the story.',
        {
          decision: z
            .string()
            .describe('What you decided, e.g. "Use the 2024 price list".'),
          why: z.string().describe('Why, in a sentence.'),
          evidence: z
            .string()
            .optional()
            .describe('What it rests on: a note, a URL, a test, a command.'),
          result: z
            .string()
            .optional()
            .describe('What came of it, once known.'),
        },
        async row => {
          const reply = await logDecision(ctx, row, ctx.decisions ?? 0);
          if (!reply.isError) ctx.decisions = (ctx.decisions ?? 0) + 1;
          return reply;
        }
      ),
      ...(queryLog
        ? [
            tool(
              'query_log',
              'Every search and fetch this run has made so far, helper ' +
                "agents' included: the source, the query or URL, and how many " +
                'hits came back or why it failed. The ones that found nothing ' +
                'or failed come first. Recorded as they happen, so read it ' +
                'before you write the gap ledger and build the ledger from it. ' +
                'A lookup that got nothing stays an open gap until a later ' +
                'one of the same query or URL works, or you name the later ' +
                'lookup that answered it in `closed`.',
              {
                closed: z
                  .array(
                    z.object({ gap: z.number().int(), by: z.number().int() })
                  )
                  .optional()
                  .describe(
                    'Gaps answered since: the number of the lookup that got ' +
                      'nothing, and of the later one that answered it.'
                  ),
              },
              async ({ closed }) => {
                const refused = queryLog.close(closed ?? []);
                const note = refused.length
                  ? `Not closed:\n${refused.map(r => `- ${r}`).join('\n')}\n\n`
                  : '';
                return withSteers(ctx, note + queryLog.render());
              }
            ),
          ]
        : []),
    ],
  });
}

function stopOr(err: unknown) {
  if (err instanceof JobCancelled) {
    return text(`Stop: ${err.message}. Do not continue the task.`, true);
  }
  return text(`Could not reach NotesGraph to ask: ${err}`, true);
}

/**
 * A tool the profile doesn't pre-approve goes to the person, as on the Mac:
 * NotesGraph shows it under "Needs you" (and on their phone), with the input.
 */
export function permissionPrompt(ctx: RunContext): CanUseTool {
  return async (toolName, input) => {
    const call = { name: toolName, input };
    if (ctx.granted && sameCall(ctx.granted, call)) {
      ctx.granted = null;
      return { behavior: 'allow', updatedInput: input };
    }
    let answer: Question;
    try {
      answer = await ask(
        ctx,
        'permission',
        `Allow ${toolName}?`,
        {
          // Compact and uncut up to the server's cap: NotesGraph parses it to
          // show an edit as a diff, and clipped JSON does not parse.
          detail: JSON.stringify(input).slice(0, MAX_DETAIL),
        },
        { tool: call }
      );
    } catch (err) {
      return {
        behavior: 'deny',
        message:
          err instanceof JobCancelled
            ? `Stop: ${err.message}.`
            : `Could not ask: ${err}`,
        interrupt: err instanceof JobCancelled,
      };
    }
    if (answer.allowed) return { behavior: 'allow', updatedInput: input };
    const note = answer.answer ?? '';
    return {
      behavior: 'deny',
      message: 'The user denied this.' + (note ? ` They said: ${note}` : ''),
    };
  };
}
