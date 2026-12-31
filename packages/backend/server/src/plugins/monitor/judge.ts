import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import {
  buildStructuredResponseFromSchemaJson,
  type RequiredStructuredOutputContract,
} from '../copilot/runtime/contracts';
import { PromptRuntime } from '../copilot/runtime/prompt-runtime';
import { MAX_VALUE_CHARS } from './extract';

/** The built-in prompt (native llm assets), on a small, cheap model. */
const PROMPT = 'Judge a page change for a monitor';

export const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    matches: { type: 'boolean' },
    summary: { type: 'string' },
  },
  required: ['matches', 'summary'],
  additionalProperties: false,
};

export interface PageChangeVerdict {
  matches: boolean;
  /** One line saying what changed. */
  summary: string;
}

/** What the model is shown: the instructions and the diff, never the page. */
export function judgeContent(input: {
  instructions: string;
  url: string;
  diff: string;
}) {
  return [
    `Report a change when: ${input.instructions}`,
    `Page: ${input.url}`,
    '',
    'Diff (lines starting "-" were removed, "+" were added):',
    input.diff,
  ].join('\n');
}

/** The model's reply, or a thrown error saying why it can't be used. */
export function parseVerdict(value: unknown): PageChangeVerdict {
  const reply = value as Partial<PageChangeVerdict> | null;
  if (typeof reply?.matches !== 'boolean') {
    throw new Error('The model gave no yes or no');
  }
  const summary = String(reply.summary ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_VALUE_CHARS);
  return { matches: reply.matches, summary };
}

/**
 * Whether a page's change is one its monitor's instructions ask about: one
 * structured call to the copilot provider, made only when the page changed.
 */
@Injectable()
export class PageChangeJudge {
  private contract: RequiredStructuredOutputContract | undefined;

  constructor(private readonly ref: ModuleRef) {}

  async judge(input: {
    instructions: string;
    diff: string;
    url: string;
    workspaceId: string;
    userId: string;
  }): Promise<PageChangeVerdict> {
    const { value } = await this.ref
      .get(PromptRuntime, { strict: false })
      .runStructured(
        PROMPT,
        { content: judgeContent(input) },
        {
          responseContract: this.responseContract(),
          providerOptions: { user: input.userId, workspace: input.workspaceId },
        }
      );
    return parseVerdict(value);
  }

  private responseContract(): RequiredStructuredOutputContract {
    if (!this.contract) {
      const { responseSchemaJson, schemaHash } =
        buildStructuredResponseFromSchemaJson(VERDICT_SCHEMA);
      if (!responseSchemaJson || !schemaHash) {
        throw new Error('Page change verdict contract is required');
      }
      this.contract = { responseSchemaJson, schemaHash };
    }
    return this.contract;
  }
}
