import { describe, expect, test } from 'vitest';

import { billingDrift, modelDrift } from '../model-check';
import { Narrator } from '../narrate';

const route = {
  model: 'opus',
  effort: 'high' as const,
  fallbackModel: 'sonnet',
};

describe('model check', () => {
  test('a run on its routed model says nothing', () => {
    expect(
      modelDrift(route, 'claude-opus-5-5', [
        'claude-opus-5-5',
        'claude-haiku-5-5',
      ])
    ).toBeNull();
  });

  test('a run started on another model is named, fallback marked', () => {
    expect(modelDrift(route, 'claude-sonnet-5-5', [])).toBe(
      'this run was routed to opus but started on claude-sonnet-5-5 (its fallback).'
    );
  });

  test('a run whose answers all came from the fallback is named', () => {
    expect(
      modelDrift(route, 'claude-opus-5-5', [
        'claude-sonnet-5-5',
        'claude-haiku-5-5',
      ])
    ).toBe(
      'this run was routed to opus, but every answer came from claude-sonnet-5-5 (its fallback).'
    );
  });

  test("haiku's background use alone is not drift", () => {
    expect(
      modelDrift(route, 'claude-opus-5-5', ['claude-haiku-5-5'])
    ).toBeNull();
    expect(
      modelDrift({ model: 'haiku', effort: 'low' }, 'claude-haiku-5-5', [
        'claude-haiku-5-5',
      ])
    ).toBeNull();
  });

  test('no route or no init, nothing to compare', () => {
    expect(modelDrift(undefined, 'claude-sonnet-5-5', [])).toBeNull();
    expect(modelDrift(route, null, [])).toBeNull();
  });

  test('a subscription runner billed to an API key is named', () => {
    expect(billingDrift(true, 'ANTHROPIC_API_KEY')).toContain('API key');
    expect(billingDrift(true, 'none')).toBeNull();
    expect(billingDrift(false, 'ANTHROPIC_API_KEY')).toBeNull();
  });

  test('the narrator keeps the started model, sign-in and models that answered', () => {
    const narrator = new Narrator(() => {});
    narrator.feed({
      type: 'system',
      subtype: 'init',
      model: 'claude-opus-5-5',
      apiKeySource: 'none',
      cwd: '/w',
      mcp_servers: [],
    } as never);
    narrator.feed({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'ok',
      num_turns: 2,
      total_cost_usd: 0.1,
      modelUsage: {
        'claude-opus-5-5': { inputTokens: 10, outputTokens: 5 },
        'claude-sonnet-5-5': { inputTokens: 10, outputTokens: 0 },
      },
    } as never);
    expect(narrator.model).toBe('claude-opus-5-5');
    expect(narrator.apiKeySource).toBe('none');
    expect(narrator.modelsUsed).toEqual(['claude-opus-5-5']);
  });
});
