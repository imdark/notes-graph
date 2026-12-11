import { describe, expect, test } from 'vitest';

import {
  automationHandOffInput,
  automationRunsByHand,
  blockTextWithLinks,
  modelTextWithLinks,
} from './automation-hand-off';
import type { Automation, AutomationTrigger } from './automations';

const automation = (changes: Partial<Automation> = {}): Automation => ({
  id: 'a1',
  name: 'Turn YouTube links into transcript notes',
  docId: null,
  blockId: null,
  runtime: 'shell',
  triggers: [{ type: 'interval', minutes: 15 }, { type: 'webhook' }],
  secrets: [],
  timeoutSeconds: 3600,
  maxRetries: 0,
  enabled: true,
  hasWebhook: true,
  nextRunAt: null,
  lastRunAt: null,
  deployments: [{ target: 'mac', versionId: 'v1', deployedAt: 1 }],
  ...changes,
});

describe('automationRunsByHand', () => {
  test('a deployed, enabled automation is offered', () => {
    expect(automationRunsByHand(automation())).toBe(true);
  });

  test('one with no trigger runs only by hand, so it is offered', () => {
    expect(automationRunsByHand(automation({ triggers: [] }))).toBe(true);
    expect(
      automationRunsByHand(automation({ triggers: [{ type: 'manual' }] }))
    ).toBe(true);
  });

  test('a disabled or undeployed one is not', () => {
    expect(automationRunsByHand(automation({ enabled: false }))).toBe(false);
    expect(automationRunsByHand(automation({ deployments: [] }))).toBe(false);
  });

  test('one that only wraps agent runs or follows events is not', () => {
    const hook: AutomationTrigger = { type: 'hook', hook: 'prestart' };
    const event: AutomationTrigger = { type: 'event', event: 'run.failed' };
    expect(automationRunsByHand(automation({ triggers: [hook] }))).toBe(false);
    expect(automationRunsByHand(automation({ triggers: [hook, event] }))).toBe(
      false
    );
    expect(
      automationRunsByHand(automation({ triggers: [hook, { type: 'manual' }] }))
    ).toBe(true);
  });
});

describe('automationHandOffInput', () => {
  test('carries the note, the blocks, their text and the first link', () => {
    expect(
      automationHandOffInput(
        'palette',
        'doc1',
        ['b1', 'b2'],
        'watch (https://youtu.be/dQw4w9WgXcQ) later\nhttps://example.com/2'
      )
    ).toEqual({
      source: 'palette',
      docId: 'doc1',
      blockIds: ['b1', 'b2'],
      text: 'watch (https://youtu.be/dQw4w9WgXcQ) later\nhttps://example.com/2',
      url: 'https://youtu.be/dQw4w9WgXcQ',
    });
  });

  test('text with no link has no url', () => {
    expect(automationHandOffInput('capture', 'doc1', [], 'an idea')).toEqual({
      source: 'capture',
      docId: 'doc1',
      blockIds: [],
      text: 'an idea',
    });
  });
});

describe('blockTextWithLinks', () => {
  test('adds the address of a titled link', () => {
    expect(
      blockTextWithLinks({
        text: 'that talk',
        linkTargets: ['https://youtu.be/dQw4w9WgXcQ', undefined],
      })
    ).toBe('that talk\nhttps://youtu.be/dQw4w9WgXcQ');
  });

  test('a link already spelled out is not repeated', () => {
    expect(
      blockTextWithLinks({
        text: 'see https://example.com/a',
        linkTargets: ['https://example.com/a'],
      })
    ).toBe('see https://example.com/a');
  });

  test('a bookmark block is its address', () => {
    expect(blockTextWithLinks({ linkTargets: ['https://example.com/a'] })).toBe(
      'https://example.com/a'
    );
  });
});

describe('modelTextWithLinks', () => {
  const text = (words: string, links: (string | undefined)[] = []) => ({
    toString: () => words,
    toDelta: () => links.map(link => ({ attributes: link ? { link } : {} })),
  });

  test('a line of text with a titled link gives the words, then the address', () => {
    expect(
      modelTextWithLinks({
        text: text('Watch this talk', [undefined, 'https://youtu.be/abc']),
        props: {},
      })
    ).toBe('Watch this talk\nhttps://youtu.be/abc');
  });

  test('a bookmark or embed block gives its address', () => {
    expect(modelTextWithLinks({ props: { url: 'https://youtu.be/abc' } })).toBe(
      'https://youtu.be/abc'
    );
  });

  test('a block with neither gives nothing', () => {
    expect(modelTextWithLinks({})).toBe('');
    expect(modelTextWithLinks({ props: { url: 7 } })).toBe('');
  });
});

test('a line hands over its note, its block and the first link', () => {
  expect(
    automationHandOffInput('line', 'd1', ['b1'], 'see https://youtu.be/abc')
  ).toEqual({
    source: 'line',
    docId: 'd1',
    blockIds: ['b1'],
    text: 'see https://youtu.be/abc',
    url: 'https://youtu.be/abc',
  });
});
