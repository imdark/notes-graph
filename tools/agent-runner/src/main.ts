/**
 * The cloud agent runner: runs NotesGraph agent jobs on the server the way
 * `wf agent serve` runs them on a Mac. See scripts/prod/agent-runner.md.
 */
import { mkdir, readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';

import { getSessionInfo, query } from '@anthropic-ai/claude-agent-sdk';

import { NotesGraphApi } from './api';
import { allowHosts, parsePolicy } from './credential-policy';
import {
  cachedReader,
  CredentialProxy,
  keychainReader,
} from './credential-proxy';
import { canStartWorkflows, ghCli, repoFromUrl } from './github';
import { LoginRouter } from './login-router';
import { serve } from './serve';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`agent-runner: ${name} is required`);
    process.exit(2);
  }
  return value;
}

/**
 * An Anthropic API key, or else a Claude subscription token; one is
 * required. The key wins when both are set: task runs are billed to the API,
 * and go to the token while the key is out of credit (login-router.ts).
 */
function claudeLogin() {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  const oauth = process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim();
  if (key || oauth) {
    const logins = {
      ...(key ? { anthropicApiKey: key } : {}),
      ...(oauth ? { claudeOauthToken: oauth } : {}),
    };
    return { ...logins, logins: new LoginRouter(logins) };
  }
  console.error(
    'agent-runner: ANTHROPIC_API_KEY (or CLAUDE_CODE_OAUTH_TOKEN, from `claude setup-token`) is required'
  );
  process.exit(2);
}

const api = new NotesGraphApi(
  required('RUNNER_NG_URL'),
  required('RUNNER_NG_TOKEN')
);
const workspaces = required('RUNNER_WORKSPACES')
  .split(',')
  .map(w => w.trim())
  .filter(Boolean);
const deviceKey = process.env.RUNNER_DEVICE_KEY?.trim() || 'cloud';
const log = (line: string) =>
  console.log(`${new Date().toISOString()} ${line}`);

// HOME may be on the work volume (the image puts it there), fresh on first start.
if (process.env.HOME) await mkdir(process.env.HOME, { recursive: true });

// The device agents pick to run here. Registering is idempotent; it also
// keeps the name and the agent-target opt-in as they should be.
for (const workspaceId of workspaces) {
  await api.register(workspaceId, {
    key: deviceKey,
    name: process.env.RUNNER_DEVICE_NAME?.trim() || 'Cloud (server)',
    kind: 'machine',
    agentTarget: true,
    labels: { runner: 'cloud' },
  });
}

const stop = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log(`${signal}: finishing running jobs`);
    stop.abort();
  });
}

const ghToken = process.env.GH_TOKEN?.trim() || undefined;
const runnerRepo = repoFromUrl(process.env.RUNNER_REPO?.trim());
if (ghToken && runnerRepo) {
  // A deploy asked for from the Deployments screen starts a GitHub workflow;
  // say so now rather than when an agent run reports nothing shipped.
  const allowed = await canStartWorkflows(ghCli(ghToken), runnerRepo);
  if (allowed === 'no') {
    log(
      `warning: GH_TOKEN can't start workflows in ${runnerRepo}, so deploys from this runner will fail. ` +
        'Give the token "Actions: Read and write" on GitHub (see scripts/prod/agent-runner.md).'
    );
  } else if (allowed === 'unknown') {
    log(
      `warning: couldn't check whether GH_TOKEN can start workflows in ${runnerRepo}`
    );
  }
}

const workRoot = process.env.RUNNER_WORK_ROOT?.trim() || '/work';
const omniseekUrl = process.env.OMNISEEK_URL?.trim() || undefined;

/**
 * The credential proxy, off unless RUNNER_CREDENTIAL_PROXY names a policy
 * file (credential-policy.ts). NotesGraph's and OmniSeek's hosts are allowed
 * through untouched: Claude Code reaches their MCP endpoints through it too.
 */
async function credentialProxy(): Promise<CredentialProxy | undefined> {
  const file = process.env.RUNNER_CREDENTIAL_PROXY?.trim();
  if (!file) return undefined;
  const policy = allowHosts(
    parsePolicy(JSON.parse(await readFile(file, 'utf8'))),
    [api.url, omniseekUrl]
  );
  if (process.platform !== 'darwin') {
    log(
      'warning: the credential proxy reads keys from the macOS Keychain; on this host every injected request will get 503'
    );
  }
  const proxy = new CredentialProxy({
    policy,
    dir: join(workRoot, 'credential-proxy'),
    readSecret: cachedReader(keychainReader),
    log,
  });
  await proxy.start();
  log(
    `credential proxy on ${proxy.url}: ${policy.rules.length} host rule(s); ` +
      'runs that ignore HTTPS_PROXY are not stopped'
  );
  return proxy;
}
const proxy = await credentialProxy();

log(`serving ${deviceKey} for ${workspaces.length} workspace(s)`);
await serve({
  api,
  workspaces,
  deviceKey,
  runnerId: `cloud-${hostname()}-${Math.floor(Date.now() / 1000)}`,
  query,
  findSession: async (sessionId, dir) =>
    !!(await getSessionInfo(sessionId, { dir })),
  // One at a time: two typechecks don't fit in the runner's 4 GB.
  maxJobs: Number(process.env.RUNNER_MAX_JOBS ?? 1),
  // Automations run workspace code here; RUNNER_AUTOMATIONS=0 turns them off.
  automations: process.env.RUNNER_AUTOMATIONS?.trim() !== '0',
  // Beside the agent run, in their own lane: they are short and light.
  automationJobs: Number(process.env.RUNNER_AUTOMATION_JOBS ?? 1),
  settings: {
    workRoot,
    repo: process.env.RUNNER_REPO?.trim() || undefined,
    repoBranch: process.env.RUNNER_REPO_BRANCH?.trim() || 'main',
    omniseekUrl,
    omniseekToken: process.env.OMNISEEK_TOKEN?.trim() || undefined,
    ...claudeLogin(),
    ghToken,
    headroomUrl: process.env.RUNNER_HEADROOM_URL?.trim() || undefined,
  },
  credentialProxy: proxy,
  log,
  signal: stop.signal,
});
await proxy?.close();
log('stopped');
