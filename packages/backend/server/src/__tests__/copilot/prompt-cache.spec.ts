import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { Logger } from '@nestjs/common';
import test from 'ava';
import Sinon from 'sinon';
import { z } from 'zod';

import type { LlmRequest } from '../../native';
import type {
  ExecutionPlan,
  ExecutionPlanForKind,
} from '../../plugins/copilot/runtime/execution-plan';
import { NativeExecutionEngine } from '../../plugins/copilot/runtime/native-execution-engine';
import { defineTool } from '../../plugins/copilot/tools/tool';
import {
  nativeAssistantText,
  nativeMessages,
  nativeUserText,
  singleUserPromptMessages,
} from './prompt-test-helper';

// These go through the real native module to a local server that answers like
// Anthropic, so they fail if a chat path stops sending cache marks.

const MODEL = 'claude-sonnet-4-6';
const PROVIDER = 'anthropic-main';
const USAGE = {
  input_tokens: 100,
  cache_read_input_tokens: 5000,
  cache_creation_input_tokens: 600,
  output_tokens: 7,
};
const PROMPT_TOKENS = 5700;

type Body = {
  stream?: boolean;
  tools?: unknown[];
  system?: unknown[];
  messages: { role: string; content: unknown[] }[];
};

function sse(events: { type: string; [key: string]: unknown }[]) {
  return events
    .map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');
}

function streamedReply(block: 'text' | 'tool_use') {
  const isTool = block === 'tool_use';
  return sse([
    {
      type: 'message_start',
      message: { id: 'msg_1', role: 'assistant', model: MODEL, usage: USAGE },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: isTool
        ? { type: 'tool_use', id: 'call_1', name: 'answer', input: {} }
        : { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: isTool
        ? { type: 'input_json_delta', partial_json: '{"value":"x"}' }
        : { type: 'text_delta', text: 'ok' },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: isTool ? 'tool_use' : 'end_turn' },
      usage: USAGE,
    },
    { type: 'message_stop' },
  ]);
}

/** Answers with text, or with one tool call first when the request has tools. */
async function startAnthropic() {
  const bodies: Body[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => (raw += chunk));
    req.on('end', () => {
      const body = JSON.parse(raw) as Body;
      bodies.push(body);
      if (!body.stream) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            model: MODEL,
            content: [{ type: 'text', text: 'ok' }],
            stop_reason: 'end_turn',
            usage: USAGE,
          })
        );
        return;
      }
      res.setHeader('content-type', 'text/event-stream');
      res.end(
        streamedReply(body.tools && bodies.length === 1 ? 'tool_use' : 'text')
      );
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { bodies, server, baseUrl: `http://127.0.0.1:${port}` };
}

function chatPlan<TKind extends 'text' | 'streamText'>(
  baseUrl: string,
  kind: TKind,
  hasTools: boolean
): ExecutionPlanForKind<TKind> {
  const request: LlmRequest = {
    model: MODEL,
    messages: nativeMessages(
      { role: 'system', content: [{ type: 'text', text: 'rules' }] },
      nativeUserText('one'),
      nativeAssistantText('two'),
      nativeUserText('three')
    ),
    stream: kind === 'streamText',
    ...(hasTools
      ? {
          tools: [
            {
              name: 'answer',
              description: 'Answer',
              parameters: {
                type: 'object',
                properties: { value: { type: 'string' } },
              },
            },
          ],
        }
      : {}),
  };
  const config = { base_url: baseUrl, auth_token: 'test-key' };
  return {
    nativeDispatch: {
      chat: {
        routes: [
          {
            provider_id: PROVIDER,
            protocol: 'anthropic' as const,
            model: MODEL,
            config,
            request,
          },
        ],
        prepared: {
          route: {
            providerId: PROVIDER,
            protocol: 'anthropic' as const,
            model: MODEL,
            backendConfig: config,
          },
          request,
          tools: hasTools
            ? {
                answer: defineTool({
                  description: 'Answer',
                  inputSchema: z.object({ value: z.string() }),
                  execute: async () => ({ found: true }),
                }),
              }
            : {},
          maxSteps: 4,
          postprocess: { nodeTextMiddleware: [] },
        },
        hasTools,
      },
    },
    request: {
      kind,
      cond: { modelId: MODEL },
      messages: singleUserPromptMessages('three'),
      options: undefined,
    },
    routePolicy: { fallbackOrder: [PROVIDER] },
    runtimePolicy: {},
    attachmentPolicy: { materializeRemoteAttachments: true },
    responsePostprocess: { mode: kind },
    hostPersistence: { persistAssistantTurn: true, outputKind: kind },
    hostContext: { currentMessages: singleUserPromptMessages('three') },
  } as ExecutionPlan as ExecutionPlanForKind<TKind>;
}

/** Where the marks are, as `place:index` of the marked block. */
function marks(body: Body) {
  const marked = (place: string, blocks: unknown[] = []) =>
    blocks.flatMap((block, index) =>
      (block as { cache_control?: { type: string } }).cache_control?.type ===
      'ephemeral'
        ? [`${place}:${index}`]
        : []
    );
  return [
    ...marked('tools', body.tools),
    ...marked('system', body.system),
    ...body.messages.flatMap((message, index) =>
      marked(`messages[${index}]`, message.content)
    ),
  ];
}

function setup(t: { teardown: (fn: () => void) => void }) {
  const metrics = {
    recordDispatch: Sinon.stub(),
    recordPromptTokens: Sinon.stub(),
  };
  const engine = new NativeExecutionEngine(
    {
      recordUsage: Sinon.stub().resolves(),
      recordProviderFailure: Sinon.stub().resolves(),
    } as never,
    metrics as never
  );
  const log = Sinon.stub(Logger.prototype, 'log');
  t.teardown(() => log.restore());
  const cacheLines = () =>
    log
      .getCalls()
      .map(call => String(call.args[0]))
      .filter(line => line.startsWith('Prompt cache:'));
  return { engine, metrics, cacheLines };
}

async function collect(stream: AsyncIterable<unknown>) {
  const chunks: unknown[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return chunks.join('');
}

function cacheLine(kind: string) {
  return `Prompt cache: read 5000 of ${PROMPT_TOKENS} input tokens (kind=${kind} provider=${PROVIDER} model=${MODEL})`;
}

test.serial(
  'should mark the cache and log what was read for a plain reply',
  async t => {
    const { bodies, server, baseUrl } = await startAnthropic();
    t.teardown(() => server.close());
    const { engine, metrics, cacheLines } = setup(t);

    const text = await engine.execute(chatPlan(baseUrl, 'text', false));

    t.is(text, 'ok');
    t.deepEqual(bodies.map(marks), [['system:0', 'messages[1]:0']]);
    t.deepEqual(cacheLines(), [cacheLine('text')]);
    Sinon.assert.calledOnceWithExactly(
      metrics.recordPromptTokens,
      'text',
      MODEL,
      PROMPT_TOKENS,
      5000
    );
  }
);

test.serial(
  'should mark the cache and log what was read for a streamed reply',
  async t => {
    const { bodies, server, baseUrl } = await startAnthropic();
    t.teardown(() => server.close());
    const { engine, metrics, cacheLines } = setup(t);

    const text = await collect(
      engine.executeStream(chatPlan(baseUrl, 'streamText', false))
    );

    t.is(text, 'ok');
    t.deepEqual(bodies.map(marks), [['system:0', 'messages[1]:0']]);
    t.deepEqual(cacheLines(), [cacheLine('streamText')]);
    Sinon.assert.calledOnceWithExactly(
      metrics.recordPromptTokens,
      'streamText',
      MODEL,
      PROMPT_TOKENS,
      5000
    );
  }
);

for (const kind of ['text', 'streamText'] as const) {
  test.serial(
    `should mark the cache and log every round of a tool loop (${kind})`,
    async t => {
      const { bodies, server, baseUrl } = await startAnthropic();
      t.teardown(() => server.close());
      const { engine, metrics, cacheLines } = setup(t);

      const text =
        kind === 'text'
          ? await engine.execute(chatPlan(baseUrl, kind, true))
          : await collect(engine.executeStream(chatPlan(baseUrl, kind, true)));

      t.true(String(text).endsWith('ok'));
      t.deepEqual(bodies.map(marks), [
        ['tools:0', 'system:0', 'messages[1]:0'],
        ['tools:0', 'system:0', 'messages[1]:0', 'messages[4]:0'],
      ]);
      t.deepEqual(cacheLines(), [cacheLine(kind), cacheLine(kind)]);
      t.is(metrics.recordPromptTokens.callCount, 2);
    }
  );
}
