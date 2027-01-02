import { z } from 'zod';

import { defineModuleConfig } from '../../base';

export interface RegistryConfig {
  /** Turns the /api/registry endpoints on. Off by default. */
  enabled: boolean;
  /** Upper bound on devices per workspace, to keep a looping CLI honest. */
  maxDevicesPerWorkspace: number;
  /**
   * Firebase service-account key (the whole JSON file, as a string) used to
   * push "an agent is waiting on you" to phones. Empty turns push off; the
   * questions still wait in the app.
   */
  fcmServiceAccount: string;
  /**
   * After an agent run, keep what it learned about the user in the "Agent
   * memory" notes, and hand those facts to the next run. Needs copilot.
   */
  agentMemory: boolean;
  /**
   * Hold what Agent memory saves as "said" to the user's own words: a fact
   * is said only with a quote from the user's turns (task, answers, messages
   * sent), so text a tool returned saves as inferred; and a said fact is
   * overwritten, ended or merged away only by another said one.
   */
  agentMemoryQuotes: boolean;
  /**
   * After a run writes a research note, have three short read-only runs review
   * it and add their findings to the note. Each run costs up to $0.90.
   */
  researchReviews: boolean;
  /**
   * How long a run waits on an unanswered question before its runner may
   * suspend it (jobs.ts suspend). 0 keeps every waiting run on its slot.
   */
  suspendWaitingMinutes: number;
  /**
   * GitHub token the Deployments screen's releases use when a workspace has
   * no GITHUB_TOKEN secret of its own. Empty: only the secret is used.
   */
  githubToken: string;
  /**
   * Most agent runs that may wait for one device. A start past it is refused.
   * 0 for no limit.
   */
  maxWaitingRuns: number;
  /**
   * Longest an agent run waits for a free slot before it is refused, in
   * minutes. A run that has started is never stopped by it. 0 for no limit.
   */
  maxWaitMinutes: number;
}

export const WAITING_LIMITS = {
  maxWaitingRuns: 100,
  maxWaitMinutes: 24 * 60,
};

declare global {
  interface AppConfigSchema {
    registry: {
      enabled: ConfigItem<boolean>;
      maxDevicesPerWorkspace: ConfigItem<number>;
      fcmServiceAccount: ConfigItem<string>;
      agentMemory: ConfigItem<boolean>;
      agentMemoryQuotes: ConfigItem<boolean>;
      researchReviews: ConfigItem<boolean>;
      suspendWaitingMinutes: ConfigItem<number>;
      githubToken: ConfigItem<string>;
      maxWaitingRuns: ConfigItem<number>;
      maxWaitMinutes: ConfigItem<number>;
    };
  }
}

/**
 * Both settings carry an `env` mapping so a self-hosted instance is configured
 * the way the rest of the stack is - in `.env` next to NOTESGRAPH_INDEXER_*.
 *
 * Note the precedence: AppConfigService.setup() applies database overrides
 * from `app_configs` AFTER env parsing, so a stored row wins over the
 * variable. If a row exists for one of these keys, the env var below is
 * ignored - delete the row rather than fighting it.
 */
// Pre-rename variable names, still read so an existing `.env` keeps working.
for (const [legacy, current] of [
  ['NOTESGRAPH_INVENTORY_ENABLED', 'NOTESGRAPH_REGISTRY_ENABLED'],
  ['NOTESGRAPH_INVENTORY_MAX_DEVICES', 'NOTESGRAPH_REGISTRY_MAX_DEVICES'],
]) {
  if (process.env[current] === undefined && process.env[legacy] !== undefined) {
    process.env[current] = process.env[legacy];
  }
}

defineModuleConfig('registry', {
  enabled: {
    desc: 'Enable the device registry API for deployment and agent targets.',
    default: false,
    schema: z.boolean(),
    env: ['NOTESGRAPH_REGISTRY_ENABLED', 'boolean'],
  },
  maxDevicesPerWorkspace: {
    desc: 'Maximum number of registry devices a single workspace may hold.',
    default: 500,
    schema: z.number().int().positive(),
    env: ['NOTESGRAPH_REGISTRY_MAX_DEVICES', 'integer'],
  },
  fcmServiceAccount: {
    desc: 'Firebase service-account JSON for pushing agent questions to phones. Empty disables push.',
    default: '',
    schema: z.string(),
    env: ['NOTESGRAPH_FCM_SERVICE_ACCOUNT', 'string'],
  },
  agentMemory: {
    desc: 'Save what agent runs learn about the user into the "Agent memory" notes, and recall it into later runs.',
    default: true,
    schema: z.boolean(),
    env: ['NOTESGRAPH_AGENT_MEMORY', 'boolean'],
  },
  agentMemoryQuotes: {
    desc: "Save an Agent memory fact as said only when it quotes the user's own words; facts from tool output (web, email, files) save as inferred, and never overwrite or retire a said fact.",
    default: true,
    schema: z.boolean(),
    env: ['NOTESGRAPH_AGENT_MEMORY_QUOTES', 'boolean'],
  },
  researchReviews: {
    desc: 'After an agent run writes a research note, start three short read-only runs that review it (sources, new to us, already in code) and add their findings to the note.',
    default: true,
    schema: z.boolean(),
    env: ['NOTESGRAPH_RESEARCH_REVIEWS', 'boolean'],
  },
  suspendWaitingMinutes: {
    desc: 'Minutes an agent run waits on an unanswered question before its runner closes the session and frees the slot; answering resumes it. 0 never suspends.',
    default: 10,
    schema: z.number().min(0),
    env: ['NOTESGRAPH_AGENT_SUSPEND_WAITING_MINUTES', 'float'],
  },
  githubToken: {
    desc: "GitHub token (Contents, Actions and Pull requests: read and write) the Deployments screen uses to read and release a workspace's repo when the workspace has no GITHUB_TOKEN secret. Empty: the secret only.",
    default: '',
    schema: z.string(),
    env: ['NOTESGRAPH_GITHUB_TOKEN', 'string'],
  },
  maxWaitingRuns: {
    desc: 'Most agent runs that may wait for one device; a start past it is refused. 0 for no limit.',
    default: WAITING_LIMITS.maxWaitingRuns,
    schema: z.number().int().nonnegative(),
    env: ['NOTESGRAPH_REGISTRY_MAX_WAITING_RUNS', 'integer'],
  },
  maxWaitMinutes: {
    desc: 'Longest an agent run waits for a free slot on its device before it is refused, in minutes. Runs that have started are not affected. 0 for no limit.',
    default: WAITING_LIMITS.maxWaitMinutes,
    schema: z.number().int().nonnegative(),
    env: ['NOTESGRAPH_REGISTRY_MAX_WAIT_MINUTES', 'integer'],
  },
});
