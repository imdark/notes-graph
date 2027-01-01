import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import test from 'ava';

import { llmResolveModelRegistryVariant } from '../../native';
import type { CopilotModelBackendKind } from '../../plugins/copilot/runtime/contracts';

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url));
const PROMPTS = 'packages/backend/native/src/llm/assets/prompts/built-in.json';
const SKILL = '.claude/skills/upgrade-model/SKILL.md';

// A record, so a backend kind added to the registry has to be added here.
const BACKENDS: Record<CopilotModelBackendKind, true> = {
  anthropic: true,
  anthropic_vertex: true,
  cloudflare_workers_ai: true,
  fal: true,
  gemini_api: true,
  gemini_vertex: true,
  openai_chat: true,
  openai_responses: true,
};

/**
 * Models we moved off because the provider stopped serving them. The registry
 * still resolves them, so only this list keeps a merge from bringing one back.
 */
const RETIRED = ['claude-sonnet-4@20250514', 'claude-sonnet-4-5@20250929'];

/** Names of tokenizers, not of models we call. */
const TOKENIZERS = new Set(['gpt-4']);

const MODEL_ID =
  /\b(?:claude-(?:(?:opus|sonnet|haiku|fable|mythos)-)?|gpt-(?:image-)?|gemini-(?:embedding-)?|text-embedding-(?:ada-)?)\d(?:[\w.@-]*\w)?/g;

const SOURCE = /\.(?:[cm]?[jt]sx?|rs|json|ya?ml|sh|py|kt|swift|toml)$/;
const TEST_FILE =
  /(?:^|\/)(?:__tests__|tests|test|dist)\/|\.(?:spec|test)\.|\/tests\.rs$/;

const variantsOf = (modelId: string) =>
  (Object.keys(BACKENDS) as CopilotModelBackendKind[]).flatMap(
    backendKind =>
      llmResolveModelRegistryVariant({ backendKind, modelId }).variant ?? []
  );

const RETIRED_KEYS = new Set(
  RETIRED.flatMap(id => variantsOf(id).map(variant => variant.canonicalKey))
);

/** Why an ID can't be used, or nothing when it can. */
const problemWith = (modelId: string) => {
  const variants = variantsOf(modelId);
  if (!variants.length) return 'not in the model registry';
  return variants.some(variant => RETIRED_KEYS.has(variant.canonicalKey))
    ? 'retired by its provider'
    : undefined;
};

interface Prompt {
  name: string;
  model: string;
  optionalModels?: string[];
  config?: { proModels?: string[] };
}

/** Each source file that names a model ID, with the IDs. */
const idsBySourceFile = () => {
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  ).split('\n');
  const found = new Map<string, string[]>();
  for (const file of files) {
    if (!SOURCE.test(file) || TEST_FILE.test(file)) continue;
    const path = join(ROOT, file);
    if (!existsSync(path)) continue;
    let text = readFileSync(path, 'utf8');
    // Rust keeps its unit tests at the end of the file they test.
    if (file.endsWith('.rs')) text = text.split(/^#\[cfg\(test\)\]/m)[0];
    const ids = [...new Set(text.match(MODEL_ID) ?? [])];
    if (ids.length) found.set(file, ids);
  }
  return found;
};

// Read from disk: the native addon holds the prompts it was built with.
test('every model a built-in prompt names is in the registry and not in RETIRED', t => {
  const prompts: Prompt[] = JSON.parse(
    readFileSync(join(ROOT, PROMPTS), 'utf8')
  );
  // A workflow prompt's `model` is the name of the recipe it runs.
  const recipes = new Set(prompts.map(prompt => prompt.name));
  const problems = prompts.flatMap(prompt =>
    [
      ...(recipes.has(prompt.model) ? [] : [prompt.model]),
      ...(prompt.optionalModels ?? []),
      ...(prompt.config?.proModels ?? []),
    ].flatMap(id => {
      const problem = problemWith(id);
      return problem ? [`${prompt.name}: ${id} is ${problem}`] : [];
    })
  );

  t.true(prompts.length > 0);
  t.deepEqual(problems, []);
});

test('every model ID in the source is in the registry, and its file is in the upgrade-model skill', t => {
  const skill = readFileSync(join(ROOT, SKILL), 'utf8');
  const found = idsBySourceFile();
  const problems = [...found].flatMap(([file, ids]) => [
    ...ids
      .filter(id => !TOKENIZERS.has(id))
      .flatMap(id => {
        const problem = problemWith(id);
        return problem ? [`${file}: ${id} is ${problem}`] : [];
      }),
    ...(skill.includes(`\`${file}\``) ? [] : [`${file} is not in ${SKILL}`]),
  ]);

  t.true(found.has(PROMPTS));
  t.deepEqual(problems, []);
});
