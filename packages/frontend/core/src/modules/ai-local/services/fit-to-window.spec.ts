import { describe, expect, test } from 'vitest';

import { fitToWindow, isContextWindowError } from './fit-to-window';
import type { LocalChatMessage } from './local-llm';

const sys = (content: string): LocalChatMessage => ({
  role: 'system',
  content,
});
const user = (content: string): LocalChatMessage => ({ role: 'user', content });
const bot = (content: string): LocalChatMessage => ({
  role: 'assistant',
  content,
});
const chars = (messages: LocalChatMessage[]) =>
  messages.reduce((n, m) => n + m.content.length, 0);

describe('fitToWindow', () => {
  test('a conversation that fits is left alone', () => {
    const messages = [sys('rules'), user('hi')];
    expect(fitToWindow(messages, 100, 1)).toBe(messages);
  });

  test('drops the turns between the opening and the newest, oldest first', () => {
    const messages = [
      sys('rules'),
      user('record '.repeat(10)),
      bot('a'.repeat(40)),
      user('b'.repeat(40)),
      bot('c'.repeat(10)),
      user('question?'),
    ];
    const out = fitToWindow(messages, 130, 1);
    expect(out.map(m => m.content)).toEqual([
      'rules',
      'record '.repeat(10),
      'c'.repeat(10),
      'question?',
    ]);
  });

  test("cuts the middle of a run's record that alone is too long", () => {
    const record = `START ${'x'.repeat(5_000)} END`;
    const out = fitToWindow(
      [sys('rules'), user(record), user('why?')],
      1_000,
      1
    );
    expect(chars(out)).toBeLessThanOrEqual(1_000);
    expect(out[0].content).toBe('rules');
    expect(out[1].content.startsWith('START')).toBe(true);
    expect(out[1].content.endsWith('END')).toBe(true);
    expect(out[1].content).toContain('cut to fit');
    expect(out[2].content).toBe('why?');
  });

  test('the system prompt is cut only when nothing else is left', () => {
    const out = fitToWindow(
      [sys('s'.repeat(500)), user('u'.repeat(500))],
      600,
      1
    );
    expect(out[0].content).toBe('s'.repeat(500));
    expect(chars(out)).toBeLessThanOrEqual(600);

    const tight = fitToWindow([sys('s'.repeat(500)), user('u')], 100, 1);
    expect(chars(tight)).toBeLessThanOrEqual(100);
  });

  test('counts characters per token', () => {
    const messages = [sys('rules'), user('y'.repeat(3_000))];
    expect(chars(fitToWindow(messages, 1_000, 3))).toBeLessThanOrEqual(3_000);
    expect(chars(fitToWindow(messages, 1_000, 2))).toBeLessThanOrEqual(2_000);
  });

  test("doesn't change the messages it was given", () => {
    const messages = [sys('rules'), user('z'.repeat(1_000))];
    fitToWindow(messages, 100, 1);
    expect(messages[1].content).toBe('z'.repeat(1_000));
  });
});

test("isContextWindowError knows WebLLM's message", () => {
  expect(
    isContextWindowError(
      new Error(
        'Prompt tokens exceed context window size: number of prompt tokens: 4625; context window size: 4096'
      )
    )
  ).toBe(true);
  expect(isContextWindowError(new Error('Model load failed'))).toBe(false);
});
