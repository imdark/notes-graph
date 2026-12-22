import {
  AgentExecutorService,
  type AgentRun,
  AgentRunLogsStore,
  AgentRunsStore,
  askTranscript,
  runChatMessages,
  RunContinueService,
} from '@notesgraph/core/modules/agents';
import { useService } from '@notesgraph/infra';
import { useCallback, useMemo, useRef } from 'react';

import {
  AgentSideChat,
  type SideChatFollowUp,
  type SideChatRecord,
} from './agent-side-chat';

/**
 * Ask about a run that has ended — what it did, why it failed, what is left —
 * in a chat seeded with its input, transcript and answer (see run-chat.ts).
 *
 * The record is read when the first question is sent, so it is the run's
 * whole transcript: a device job's from the server, an in-tab run's from
 * this browser, where the executor saved it as the run ended.
 */
export const AgentRunChat = ({
  run,
  output,
  resumeAskId,
  onClose,
  fill,
}: {
  run: AgentRun;
  /** The run's full answer when the caller has it; the row keeps a summary. */
  output?: string;
  /** The chat to go on with; the run's newest one when not given. */
  resumeAskId?: string;
  onClose?: () => void;
  /** Fill the dialog instead of sitting in a box; see AgentSideChat. */
  fill?: boolean;
}) => {
  const logsStore = useService(AgentRunLogsStore);
  const runsStore = useService(AgentRunsStore);
  const executor = useService(AgentExecutorService);
  const runContinue = useService(RunContinueService);

  // Asked of the agent that ran it, on the same runtime — a run on a device's
  // Claude Code is asked there, not on the server's model.
  const openModel = useCallback(async () => {
    const agent = await runContinue.agentOf(run);
    if (!agent) {
      throw new Error(
        `The agent that ran this (${run.agentName}) no longer exists, so there is no one to ask.`
      );
    }
    return executor.chatFor(agent);
  }, [executor, run, runContinue]);

  const opening = useCallback(
    async () => runChatMessages(run, await runContinue.recordOf(run, output)),
    [output, run, runContinue]
  );

  // An ended run's session is gone, so it is carried on by a new one rebuilt
  // from its transcript: the agent, the task, what it did and what the reader
  // asks. Most often the run died (failed or was stopped), but a finished one
  // can be taken further the same way.
  const followUp = useMemo<SideChatFollowUp | undefined>(
    () =>
      run.status !== 'running'
        ? {
            label: 'Continue the run',
            title:
              'Start a new run of the agent on this task, given this run’s transcript, this chat and what you typed',
            start: async (message, chat) => {
              const { resumed, started } = await runContinue.continue(
                run,
                message,
                { chat, output }
              );
              // An on-device run can wait its turn, so the note says it has
              // started without waiting for its record.
              started.catch(console.error);
              return resumed
                ? `Continued in ${run.agentName}'s own session on ${run.deviceKey}, with what you typed: it has the run's work and history. It is in the run list and in the note's Agents panel.`
                : `Continued in a new run of ${run.agentName}, given this run's transcript and this chat. It is in the run list and in the note's Agents panel.`;
            },
          }
        : undefined,
    [output, run, runContinue]
  );

  // The chat is a row of its own beside the runs, made as it is first asked,
  // so its turns and errors can be found in the run list and gone on with.
  const askId = useRef<string | null>(
    resumeAskId ?? runsStore.latestAsk(run.id)?.id ?? null
  );
  const record = useMemo<SideChatRecord>(
    () => ({
      key: () => askId.current,
      load: async () =>
        askId.current
          ? ((await logsStore.getChat(askId.current)) ?? null)
          : null,
      asking: () => {
        if (askId.current && runsStore.resumeAsk(askId.current)) return;
        askId.current = runsStore.startAsk(run);
      },
      ended: (chat, turn, outcome) => {
        const id = askId.current;
        if (!id) return;
        const steps = chat.turns.filter(
          t => t.role === 'assistant' && !t.error
        ).length;
        const last = chat.turns.at(-1);
        const error =
          outcome.status === 'error'
            ? outcome.error
            : outcome.status === 'cancelled'
              ? 'Stopped before the answer came.'
              : undefined;
        // The log only grows, so an error stays in it after a later answer.
        // It is written before the row ends, which is when the Log tab reads.
        (async () => {
          const log = (await logsStore.get(id)) ?? '';
          await logsStore.put(id, log + askTranscript(turn, error));
          await logsStore.putChat(id, chat);
        })()
          .catch(() => {
            // The row still says how it ended; only the turns are lost.
          })
          .finally(() =>
            runsStore.finish(
              id,
              outcome.status === 'done'
                ? {
                    status: 'done',
                    steps,
                    output: last?.role === 'assistant' ? last.content : '',
                  }
                : outcome.status === 'error'
                  ? { status: 'error', steps, error: outcome.error }
                  : { status: 'cancelled', steps }
            )
          );
      },
    }),
    [logsStore, run, runsStore]
  );

  return (
    <AgentSideChat
      title="Ask about this run"
      hint={
        followUp
          ? "A chat with what the run was given, what it did and how it ended. Asking only explains. To carry on the work, type what to do and press Continue the run: a new run picks up from this one's transcript."
          : "A chat with what the run was given, what it did and how it ended. It can explain, not act: the agent doesn't see it and nothing changes in the note."
      }
      placeholder={
        run.status === 'error'
          ? 'Why did it fail? Or what should a new run do?'
          : run.status === 'cancelled'
            ? 'What did it get done? Or what should a new run do?'
            : 'What did it change? What is left to do?'
      }
      opening={opening}
      openModel={openModel}
      record={record}
      followUp={followUp}
      onClose={onClose}
      fill={fill}
      testId="agent-run-chat"
    />
  );
};
