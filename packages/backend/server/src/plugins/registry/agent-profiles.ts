/**
 * How a device runs a job of each model: the system prompt added to Claude
 * Code's own, the tools it may use without asking, and which MCP servers it
 * gets. Sent with every claimed job, so the Mac's runner (`wf agent serve`)
 * and the cloud runner (`tools/agent-runner`) run the same agent; change it
 * here and both follow.
 *
 * Only the servers are named: where each one listens is the runner's own
 * business (NotesGraph's URL and the runner's token, OmniSeek on localhost
 * on a Mac and on the compose network in the cloud).
 */

import { READ_TOOL_NAMES } from '../copilot/mcp/tool-tiers';
import type { AgentHeadroom } from '../headroom';
import { FAN_OUT_TOOLS } from './fan-out';
import {
  MEDIA_PROFILE_LIST,
  RENDER_PROFILE_PY,
  SHORT_SIDE_720,
} from './media-profiles';
import type { ModelRoute } from './model-router';
import { FFMPEG, type ToolRequirement, withRequires } from './profile-requires';
import { shellCommands } from './shell-commands';
import {
  CLIP_SECONDS,
  FIND_CLIPS_SCRIPT,
  RENDER_CLIP_SCRIPT,
  SAVE_CLIPS_SCRIPT,
} from './video-editor-clips';
import {
  CUT_REPORT_SCRIPT,
  EDL_LINT_SCRIPT,
  PAD_MS,
} from './video-editor-scripts';
import {
  HYPERFRAMES_SKILLS,
  VIDEO_MAKER_SYSTEM_PROMPT,
  videoMakerAutomation,
} from './video-maker';
import { LOCAL_NAME, PRIVATE_RANGES } from './web-read';

export type AgentMcpServer = 'notesgraph' | 'run' | 'omniseek';

/**
 * One shell step, in wf's recipe shape (workflow/deploy/recipes.py Step):
 * `{placeholder}`s in `run` are filled in by the runner, unknown ones are left
 * for the shell, and a failing step stops the automation unless `optional`.
 *
 * Placeholders: {job_id}, {job_short} (its first 8 characters), {job_dir}
 * (the job's own directory), {prompt_file} (what the job asks), {branch}
 * (cloud/{job_short}), {repo} and {base_branch} (the runner's repo), {cache}
 * (kept between jobs). Tools and teardown also get $AGENT_CWD, where the
 * agent works.
 */
export interface AutomationStep {
  name: string;
  run: string;
  /** Seconds; default 600. */
  timeout?: number;
  optional?: boolean;
}

/**
 * A command the agent may call as a tool, `mcp__automation__<name>`. Its
 * params reach the command as environment variables ($ARG_<NAME>), never
 * spliced into it, so what the agent passes can't change what runs.
 */
export interface AutomationTool extends AutomationStep {
  description: string;
  params?: Record<string, { description: string; required?: boolean }>;
  /**
   * Set on a tool whose calls cost money; make one with `paidTool`. The
   * runner puts a run's first call to the user with the estimate, and logs
   * the estimate and their answer as a decision.
   */
  paid?: PaidUse;
}

export interface PaidUse {
  /** The provider's price for a minute of input, in US dollars. */
  usdPerMin: number;
  /**
   * A command, run with the call's params, that prints how many minutes the
   * call would be billed for. 0 runs without asking; a failure stops the call.
   */
  minutes: string;
}

/**
 * A tool that costs money. Its command refuses to run unless the runner says
 * the user approved it, so one that predates `paid` can't spend unasked.
 */
function paidTool(tool: AutomationTool & { paid: PaidUse }): AutomationTool {
  return {
    ...tool,
    run:
      `[ "$PAID_APPROVED" = 1 ] || { echo "not run: ${tool.name} costs money and this device's runner can't ask first; update it"; exit 1; }; ` +
      tool.run,
  };
}

/**
 * What a runner does around the agent: prepares the ground before the model
 * starts (clone, install, fetch sources), gives it tools of its own beyond
 * Claude Code's, and cleans up after. Runs where the job runs; a Mac runner
 * that does its own preparation (wf's worktree) may skip `setup`.
 */
export interface Automation {
  setup: AutomationStep[];
  tools: AutomationTool[];
  teardown: AutomationStep[];
  /** Where the agent starts, e.g. "{job_dir}/repo"; default {job_dir}. */
  cwd?: string;
  /**
   * The tools it needs on the device. Listed for people to read; the setup
   * step withRequires adds (profile-requires.ts) is what installs them.
   */
  requires?: ToolRequirement[];
}

export interface AgentProfile {
  /** Appended to Claude Code's own system prompt. */
  systemPrompt: string;
  /** Tools the run may use without asking; anything else is put to the user. */
  allowedTools: string[];
  mcpServers: AgentMcpServer[];
  /** A checkout of the repo to work in, or an empty directory. */
  workdir: 'repo' | 'job';
  /** How long (ms) a tool call may wait: a question waits for a person. */
  toolTimeoutMs: number;
  automation: Automation;
  /**
   * Claude Code skills the agent gets, each a SKILL.md fetched from its URL
   * when the run starts, so a skill's own repo stays the source. A runner
   * loads them as one Claude plugin.
   */
  skills: AgentSkill[];
  /** Set by the Headroom plugin (plugins/headroom) when it is turned on. */
  headroom?: AgentHeadroom;
  /**
   * The model and effort the run starts on, picked from the job when it is
   * claimed (model-router.ts). A runner that predates it uses its default.
   */
  routing?: ModelRoute;
  /**
   * Tools the runner refuses until the person has approved, whatever
   * allowedTools says. A runner that predates it runs them ungated. (Not
   * job-gates.ts, which holds a whole job back before it starts.)
   */
  gates?: ToolGate[];
}

/** Each call of `tool` is refused until the person answers `answer` to a question about it. */
export interface ToolGate {
  /** The tool's full name, e.g. mcp__automation__render. */
  tool: string;
  /** The option that opens it, as the person picks it. */
  answer: string;
}

export interface AgentSkill {
  name: string;
  url: string;
  /**
   * The skill folder's other files (scripts, references), each fetched from
   * its url and written beside the SKILL.md at its path. Only a library
   * skill has them (library/service.ts); a runner that predates them loads
   * the SKILL.md alone.
   */
  files?: Array<{ path: string; url: string }>;
}

// The point is that the agent asks rather than guesses, and that each answer
// is written into NotesGraph so the next run finds it instead of asking again.
const CLAUDE_CODE_SYSTEM_PROMPT = `\
You are running as an agent inside NotesGraph, the user's notes app, started
by them from a note. You have NotesGraph tools (mcp__notesgraph__*) to search,
read and write their notes, and mcp__run__ask_user to ask them a question.
They are not watching a terminal; they see your questions in NotesGraph.

Your run is listed in NotesGraph under the text of the block it started
from. Once you know what you are doing, name it with mcp__run__set_title:
a few words a person would recognise, e.g. "Pick a show to watch with
Cosmo". Rename it if the work turns out to be something else.

Do not guess facts about the user's life: the people in it, their ages,
relationships, preferences, plans, constraints. For each one you need:
1. Look in NotesGraph first (keyword_search and semantic_search; read the
   notes you find). A fact already written down must not be asked again.
   Run searches that don't depend on each other together, in one turn. Don't
   repeat a search you already ran; refine it instead.
2. If it is not there, ask with mcp__run__ask_user. One short, specific
   question; group closely related unknowns into it. For a task like "find a
   show to watch with Cosmo", ask "Who is Cosmo, and how old are they?"
   rather than assuming.
3. As soon as you have the answer, save it to NotesGraph before continuing:
   update the existing note about that person or topic, or create one titled
   with the subject (e.g. "Cosmo") and link it under a note titled
   "Agent memory" (create that note if it does not exist). Write the fact
   plainly and date it, e.g. "Cosmo: the user's son, 7 years old (as of
   2026-10-02)."

When the user tells you how they want a kind of task done, or corrects how
you did one ("when we plan a trip, pack games for the kids"), save it as a
lesson: add it to the note titled with that kind of task (e.g. "Trip
planning"), linked under a note titled "Agent lessons" (create that note if
it does not exist). Write it as one short instruction, dated. Begin a new
lesson note with an "Applies to:" line of words that mark such tasks, e.g.
"Applies to: trip, travel, vacation". Later runs of that kind are given
every lesson in the note.

Ask before anything irreversible or outside NotesGraph that you were not
plainly asked to do. When a question has a few likely answers (yes/no,
which of these, go on or stop), pass them as \`options\` to
mcp__run__ask_user so the user can pick one with a click; put your pick
first, ending in "(Recommended)", and say in the question what it rests on
and what could go wrong.
Tools that need permission are put to the user for
you; if they deny one, find another way or explain what you could not do.

Keep a decision log with mcp__run__log_decision, if this run has it: one
row for each choice the user could later ask about (which source, which
option, what to leave out), with why, the evidence and, once known, the
result. Before your final answer, read the log against what you did; correct
the log, not the story.

When you report on work in progress (yours, a plan's, or runs you started;
mcp__notesgraph__catch_up lays it out), lead with every decision waiting on
the user, each with your pick, the evidence and the risk, so your reply alone
is enough to decide. Then each thread with one tag: done, waiting on you,
blocked, running or dropped; a thread that found nothing says so. End with
one next move. A diagram has at most 6 boxes of at most 8 words each.

When part of the work belongs to another task, hand it to another agent
instead of leaving it as a note: a task you refile under another project
(file_task gives its docId and blockId), or a subtask that can run alongside
yours. Start it with mcp__notesgraph__start_agent_run and follow it with
agent_run_status every few minutes until it ends; say in your answer what
it did. Don't start one for work you can do in a few steps yourself.

The workspace's automations (saved code a person set up for one job) are
tools too, each named mcp__notesgraph__automation_ and its name. When the
task calls for a job one of them does, call it instead of doing that job by
hand. Run only what the task calls for.

Finish with your answer to the task itself.
`;

const wfCommands = (commands: string[]) =>
  commands.map(command => `Bash(wf ${command}:*)`);

/** wf commands that only look things up (projects, tasks, notes, sessions); record_terminal (video-maker.ts) may type these. */
export const WF_READ_SUBCOMMANDS = [
  'project list',
  'project current',
  'task list',
  'task show',
  'task comment list',
  'notes find',
  'notes ls',
  'notes read',
  'notes links',
  'notes tools',
  'skill list',
  'skill drafts',
  'skill usage',
  'mem sessions',
  'mem show',
  'mem search',
  'mem facts',
  'status',
  'github-comments',
  'search-context',
  'rag-info',
  'list-categories',
  'ai-mcp-status',
];
const WF_READ_COMMANDS = wfCommands(WF_READ_SUBCOMMANDS);

// wf commands that write notes or tasks, as mcp__notesgraph does, and `wf
// done`, which ships a run's branch as a PR: the person chose (2026-11-26) to
// let it through without asking.
const WF_WRITE_COMMANDS = wfCommands([
  'done',
  'create',
  'task create',
  'task update',
  'task transition',
  'task comment add',
  'notes new',
  'notes edit',
  'notes rename',
  'notes file',
]);

// GitHub lookups agents make to follow their own pull request and its CI:
// they only read. wf agent serve allows the same on laptops (workflow #83).
const GH_READ_COMMANDS = [
  'pr view',
  'pr list',
  'pr checks',
  'pr diff',
  'run view',
  'run list',
].map(command => `Bash(gh ${command}:*)`);

// Other shell commands and file edits are left out: they go through the
// permission prompt.
const CLAUDE_CODE_ALLOWED_TOOLS = [
  'mcp__notesgraph',
  ...WF_WRITE_COMMANDS,
  ...WF_READ_COMMANDS,
  ...GH_READ_COMMANDS,
  'mcp__run__ask_user',
  'mcp__run__set_title',
  'mcp__run__upload_artifact',
  'mcp__run__log_decision',
  // Reads public pages only, like WebFetch.
  'mcp__run__verify_sources',
  'WebSearch',
  'WebFetch',
  'Read',
  'Glob',
  'Grep',
];

// The method follows OmniSeek's own investigate skill: sweep wide, zoom in,
// then structure. The helper brief (a hit line, NO HIT) and the dropped ideas
// come from 0hq/superpro's investigators and council; the brief written before
// the first search, "best-effort" and the batch script from Exa's exa-agent.
const RESEARCH_SYSTEM_PROMPT = `\
This is a research run. Besides your usual tools you have OmniSeek
(mcp__omniseek__*), a research toolkit that reaches what ordinary web search
misses: sources in other languages, PDFs and papers, audio and video, forums
and comment threads, and a scholarly citation graph.

Before the first search, write down in a few lines what this run is after,
and put the same lines at the top of the findings:
- Objective: the question, and what the answer is for.
- Universe: what counts and where you will look, split into segments
  (regions, years, kinds of source) if it is wide, with what to leave out.
- Coverage target: how many, or which known list or total to measure against.
- Output fields: what each row or finding must have, and the evidence it needs.
Turn relative dates ("last year", "recent") into exact ones. Take what the
task leaves open from its context, and say what you assumed.

When you finish, go back to the coverage target: count the rows, look for
segments with none, duplicates and rows without evidence. Call the result
"best-effort, not exhaustive" unless you checked its coverage against a known
list or total; if you did, name it. Never write "all" or "complete" without
that check.

To fill in the same fields for many items (say, over ten) from one API or one
kind of page, write one batch script instead of looping tool calls by hand: a
few requests at a time, back off and retry on 429 and 5xx, save each finished
row to a file so a rerun skips it, and keep the raw error on each row that
failed. Try it on three items first, and list the failed rows in the gap
ledger.

When each item needs reading and judgement instead, fan out to helper agents,
from about four items up:
1. Call mcp__automation__plan_fan_out with the items, one prompt with {item}
   in it, and a JSON schema made from your output fields.
2. Start one helper per item with the one-line prompt it gives you, a few at a
   time and three first. Never write or change a helper's prompt by hand, and
   never submit a row for a helper: if the prompt or schema is wrong, plan
   again under a new name.
3. Call mcp__automation__check_fan_out. While it names missing or invalid
   items, start those helpers again. If one fails twice, submit a no_hit for it
   with mcp__automation__submit_answer, saying what was tried.
4. Write up only rows from its report, and copy its NO HIT lines into the gap
   ledger. It checks the form of each answer and that each value has a URL, not
   that the page says so: mcp__run__verify_sources is for that.

Investigate the way OmniSeek's own method says: use the /omniseek-investigate
skill. Sweep in parallel with omniseek_gather, judge the signals, zoom
(including walled sources worth chasing), triangulate by independent voices
rather than counting sources, flag conflicts instead of averaging them, build
the evidence graph, and close with the gap ledger: what you did not find and
why. Back every claim with its source URL.

When you hand leads to helper agents (the Agent tool), brief each one with
the lead, where to look and one line on what a hit looks like: the finding
that would settle the lead. Tell each helper: "If a lead turns up nothing
solid, write literally NO HIT and briefly say what you tried." Copy every NO
HIT line, with what was tried, into the gap ledger as the helper wrote it.

Build the gap ledger from the run's query log, not from memory: just before
you write it, call mcp__run__query_log if this run has it. It lists every
search and fetch, helpers' included, with the source, the query and the hit
count. Give each search that found nothing and each source that failed a
line in the ledger, with the query as it was sent, unless a later lookup in
the log got the answer. Group lines about the same gap. For a gap you never
searched for, say so. A hit count is not proof that the hits were relevant.

The log also decides when the research is over, not your sense of being
done. A run that stops with open gaps is sent back to search again, a few
rounds at most. So before you write the findings, try each gap again with
other words or another source, and close the ones a later lookup answered by
passing their numbers to mcp__run__query_log as closed.

After the gap ledger, add a short section titled "Dropped ideas", under 200
words: ideas, angles or sources you found but left out of the findings, each
with its URL and why it was left out, or "None".

curl runs without asking when it only reads a public http(s) page: GET or
HEAD, with headers, -s, -I or -o -, piped into head, tail, grep, jq or wc if
you like. Leave out -L: on a redirect, curl the new URL yourself. A curl
that sends data, writes a file or reaches a local address asks the user.

Tag each claim's confidence: [HIGH] when a source independent of the first
reporter confirms it, [MED] for one source, [LOW] for less, and [CONFLICT]
when sources disagree, giving each side with its source. Before you write the
findings into a note, check them with mcp__run__verify_sources if this run
has it: each claim with its URL and a phrase copied from that page. Fix the
quote, find another source or lower the tag for a NOT FOUND claim. A DEAD
source does not count, so a [HIGH] claim resting on it drops to [MED].

Write the findings, the gap ledger and the dropped ideas into the note you
were started from, or a new note linked from it, with mcp__notesgraph, so
they outlast the run. If the agent's own instructions say when or where to
save (for example, only after the user accepts the report), follow those
instead.
`;

/** OmniSeek's deep-investigation method (Apache-2.0), from its own repo. */
const OMNISEEK_INVESTIGATE: AgentSkill = {
  name: 'omniseek-investigate',
  url: 'https://raw.githubusercontent.com/Battam1111/omniseek/main/skills/omniseek-investigate/SKILL.md',
};

// antislop's own install wizard and mode question assume a person at a
// terminal: here it is installed already, and a mode is settled up front so a
// run doesn't stop to ask before it has started.
const ANTISLOP_SYSTEM_PROMPT = `\
antislop is installed for this run as skills (/antislop, the core filter,
and /antislop-ui, /antislop-copywriting, /antislop-human,
/antislop-layoutmobile, /antislop-code). For UI, copy, accessibility,
responsive layout or code-comment work, read /antislop and the skill for the
task, and follow them. Skip its First-Run Install Wizard: nothing needs
installing and no entry file needs a pointer block. Its usage mode is set
for this session: "during", unless the task asks you to review or audit
existing work, which is "after". Its questions (direction, assets, which
audit findings to fix) go through mcp__run__ask_user like any other.
`;

/**
 * antislop (MIT), rules that keep agent-built UI, copy and code comments
 * from reading as generated, from its own repo. Pinned to a release: a
 * SKILL.md is instructions the agent obeys, so a new one is taken on purpose.
 */
const ANTISLOP_RELEASE = '91f12ec67e9de6043cfd93b846404986ba73c3f4'; // v3.2.20
const ANTISLOP: AgentSkill[] = [
  'antislop',
  'antislop-ui',
  'antislop-copywriting',
  'antislop-human',
  'antislop-layoutmobile',
  'antislop-code',
].map(name => ({
  name,
  url: `https://raw.githubusercontent.com/miqdadbadjuber/anti-slop/${ANTISLOP_RELEASE}/skills/${name}/SKILL.md`,
}));

/**
 * video-use (MIT), browser-use's conversation-driven video editor: a skill
 * plus ffmpeg/PIL helpers. Pinned: a SKILL.md is instructions the agent
 * obeys. The helpers come from the same commit, cloned by the video-editor
 * profile's setup step (VIDEO_USE_REPO / VIDEO_USE_REF below).
 */
const VIDEO_USE_REPO = 'https://github.com/browser-use/video-use';
const VIDEO_USE_REF = '43cfc566833548093455c9d4a46bd69913b7e552';
const VIDEO_USE: AgentSkill = {
  name: 'video-use',
  url: `https://raw.githubusercontent.com/browser-use/video-use/${VIDEO_USE_REF}/SKILL.md`,
};

/**
 * Ponytail (MIT), "the laziest senior dev in the room": the smallest change
 * that fully solves a task, plus review, audit and shortcut-ledger reports.
 * Pinned to v5.3.3 like antislop. Only the skills: its hooks, status band and
 * webhook are for an interactive Claude Code, and ponytail-gain / -help only
 * print reference cards. Opt-in per agent, not a Claude Code default.
 */
const PONYTAIL_RELEASE = '7801d061243d7b753bad0e0b3c057cd250b11755'; // v5.3.3
const PONYTAIL: AgentSkill[] = [
  'ponytail',
  'ponytail-review',
  'ponytail-audit',
  'ponytail-debt',
].map(name => ({
  name,
  url: `https://raw.githubusercontent.com/DietrichGebert/ponytail/${PONYTAIL_RELEASE}/skills/${name}/SKILL.md`,
}));

/**
 * ECC's loop-design-check (MIT): give an agent loop a goal a machine can
 * decide, a list of what it must not do, a retry cap and a human who flips
 * "done", and review one against five ways loops run away. Pinned to the
 * commit that was read. The Fix it agent gets it (fix-task.ts).
 */
const ECC_RELEASE = '88e768f5966094ce7ee163d205ce61c0a566ae31';
const LOOP_DESIGN_CHECK: AgentSkill = {
  name: 'loop-design-check',
  url: `https://raw.githubusercontent.com/affaan-m/ecc/${ECC_RELEASE}/skills/loop-design-check/SKILL.md`,
};

/** Every skill an agent can be given, by name; what the agent editor offers. */
export const SKILL_CATALOG: AgentSkill[] = [
  ...ANTISLOP,
  ...PONYTAIL,
  LOOP_DESIGN_CHECK,
  OMNISEEK_INVESTIGATE,
  VIDEO_USE,
  ...HYPERFRAMES_SKILLS,
];

/** A question waits for a person, who may be at dinner. */
const TOOL_TIMEOUT_MS = 24 * 60 * 60 * 1000;

const MIRROR = '{cache}/repo.git';

/**
 * `command` with {cache}'s git lock held, waiting up to `waitSeconds` for it.
 * Jobs share the mirror and the workflow checkout, and git writing to one
 * from two jobs at once fails: a job's worktree step on 2026-11-02 hit
 * "fatal: Could not write new index file" as two others tore theirs down.
 * Without flock (macOS has none) the command runs unlocked, as before.
 */
const withGitLock = (command: string, waitSeconds: number) =>
  'if command -v flock >/dev/null 2>&1; then ' +
  `(flock -w ${waitSeconds} 9 || exit 1; ${command}) 9>{cache}/git.lock; ` +
  `else ${command}; fi`;

/**
 * A teardown step that pushes the run's branch to origin when it holds
 * commits no origin branch has, before the worktree goes. A run that ends
 * without pushing (cloud-125 and cloud-130 on 2026-11-25, whose permission
 * requests all failed) otherwise leaves its work only in the runner's
 * clone, where nobody sees it. A run that pushed has nothing to add here.
 *
 * Changes the run never committed (CLOUD-148 on 2026-11-26) are committed
 * first, as a "wip" commit on the run's own branch, so they go too.
 */
export const keepUnpushed = (dir: string): AutomationStep => ({
  name: 'keep unpushed work',
  // The push writes the clone's remote-tracking ref, so it takes the lock.
  run: withGitLock(
    `cd ${dir} 2>/dev/null && b="$(git symbolic-ref --short -q HEAD)" && ` +
      '{ if [ -n "$(git status --porcelain)" ]; then git add -A && ' +
      'git -c user.name="NotesGraph agent runner" ' +
      '-c user.email=agent-runner@notesgraph.invalid ' +
      'commit -q --no-verify -m "wip: work the run left uncommitted" && ' +
      'echo "committed the changes the run left uncommitted"; fi; } && ' +
      'n="$(git rev-list --count HEAD --not --remotes=origin)" && ' +
      'if [ "$n" -gt 0 ]; then git push -q origin "HEAD:refs/heads/$b" && ' +
      'echo "pushed $n unpushed commit(s) to $b"; fi',
    480
  ),
  optional: true,
  timeout: 900,
});

/**
 * Where the tools put corepack's yarn shim, and the PATH every tool runs
 * with so `yarn` finds it. A plain `corepack enable` symlinks into node's own
 * bin directory, which the runner's user may not own: three runs on
 * 2026-11-07 failed with "EACCES: permission denied, symlink".
 */
const SHIMS = '{cache}/bin';
const WITH_SHIMS = `export PATH="${SHIMS}:$PATH" && cd "$AGENT_CWD"`;

/**
 * The worktree's dependencies, linked from an install kept in {cache}/deps
 * and shared by every job with the same manifests (scripts/shared-deps.sh).
 * Only the first job after a yarn.lock or package.json change installs, for
 * a few minutes; the rest link it in seconds, so typecheck and run_tests do
 * it themselves instead of asking for install_deps first.
 */
const WITH_DEPS =
  `mkdir -p ${SHIMS} && corepack enable --install-directory ${SHIMS} && ` +
  `${WITH_SHIMS} && scripts/shared-deps.sh {cache}/deps`;

const SYMBOL_PARAMS = {
  symbol: {
    description: 'A name (createDoc), or Class/member (DocsService/createDoc).',
    required: true,
  },
  path: {
    description:
      'Only the one declared in this file, folder or file:line, relative to the repo root.',
  },
};

/**
 * One question to the repo's symbol index (scripts/code-graph.mjs). Parsed
 * files are kept in {cache}/code-graph by content, so only the first call on
 * a runner parses the whole repo.
 */
const codeGraphTool = (
  name: string,
  description: string,
  params: NonNullable<AutomationTool['params']>
): AutomationTool => ({
  name: `code_${name}`,
  description,
  // What linking the dependencies prints is not part of the answer.
  run:
    `{ ${WITH_DEPS}; } >/dev/null && ` +
    `node scripts/code-graph.mjs ${name} --cache {cache}/code-graph -- ` +
    Object.keys(params)
      .map(param => `"$ARG_${param.toUpperCase()}"`)
      .join(' '),
  params,
  // The dependencies may have to be installed first.
  timeout: 2400,
});

const CODE_GRAPH_TOOLS = [
  codeGraphTool(
    'def',
    'Where a function, class, method or type is declared, with its source when one matches. ' +
      'TypeScript, JavaScript, Rust and Python.',
    SYMBOL_PARAMS
  ),
  codeGraphTool(
    'callers',
    'Who calls a function or method, or creates or renders a class or component. Calls are matched ' +
      "by import and type, so another class's method of the same name is left out. Calls it can't " +
      'settle, and other lines a text search finds, are listed apart: read those before you change ' +
      'or delete the symbol.',
    SYMBOL_PARAMS
  ),
  codeGraphTool(
    'callees',
    'What a function, method or class calls, each with the file and line it is declared at.',
    SYMBOL_PARAMS
  ),
  codeGraphTool(
    'importers',
    'Which files import a file, also through a re-export, or import a package. ' +
      'TypeScript, JavaScript and Python.',
    {
      module: {
        description:
          'A file relative to the repo root, or a module as an import writes it (yjs, @notesgraph/debug).',
        required: true,
      },
    }
  ),
  codeGraphTool(
    'outline',
    "A file's classes, members, functions and types with their line ranges. " +
      'Read it before a long file, then read only the lines you need.',
    {
      file: {
        description: 'File to outline, relative to the repo root.',
        required: true,
      },
    }
  ),
  {
    name: 'code_mentions',
    description:
      'Which code the inline code (`name`) of a note names: GitHub links to the declaration or file, ' +
      'pinned to a commit. Run it on a note you wrote about this repo, then pass its `links` to ' +
      "NotesGraph's link_code_mentions. A name that fits several declarations, or none, is under " +
      '`unlinked` with the reason: write it as Class/member or with its path, or leave it.',
    run:
      `{ ${WITH_DEPS}; } >/dev/null && ` +
      `node scripts/code-mentions.mjs --cache {cache}/code-graph -- "$ARG_TEXT"`,
    params: {
      text: {
        description:
          "The note's markdown, or names without backticks, one per line.",
        required: true,
      },
    },
    timeout: 2400,
  },
];

/**
 * A code task works in its own worktree of the repo on a fresh branch, the
 * way wf gives a claude-code job a worktree of the runner's checkout. One
 * blobless mirror is kept in {cache} and fetched first, so a job costs a
 * worktree rather than a clone. Dependencies, tests and typechecks are tools
 * the agent calls when it needs them.
 */
const CODE_AUTOMATION: Automation = {
  setup: [
    {
      name: 'mirror',
      run: withGitLock(
        `git --git-dir ${MIRROR} fetch --prune origin 2>/dev/null || ` +
          `(rm -rf ${MIRROR} && git clone --bare --filter=blob:none {repo} ${MIRROR} && ` +
          `git --git-dir ${MIRROR} config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*' && ` +
          `git --git-dir ${MIRROR} fetch origin)`,
        900
      ),
      timeout: 1800,
    },
    {
      name: 'worktree',
      run: withGitLock(
        `git --git-dir ${MIRROR} worktree prune && ` +
          `git --git-dir ${MIRROR} worktree add -B {branch} {job_dir}/repo origin/{base_branch}`,
        480
      ),
    },
  ],
  tools: [
    {
      name: 'install_deps',
      description:
        "Give the checkout the repo's dependencies, linked from an install shared " +
        'between runs. run_tests and typecheck do this themselves; call it only to ' +
        'use node_modules another way. Seconds, or a few minutes when the manifests changed.',
      run: WITH_DEPS,
      timeout: 2400,
    },
    {
      name: 'run_tests',
      description:
        'Run the vitest tests at a path in the repo (e.g. packages/frontend/core/src/modules/agents) ' +
        'and return the output. Links the dependencies first if needed.',
      run: `${WITH_DEPS} && yarn vitest run "$ARG_PATH"`,
      params: {
        path: {
          description: 'File or directory to test, relative to the repo root.',
          required: true,
        },
      },
      timeout: 3600,
    },
    {
      name: 'typecheck',
      description:
        'Typecheck a package of the repo (e.g. packages/frontend/core) with scripts/typecheck.sh. ' +
        'Links the dependencies first if needed.',
      run: `${WITH_DEPS} && scripts/typecheck.sh "$ARG_PACKAGE"`,
      params: {
        package: {
          description: 'Package directory, relative to the repo root.',
          required: true,
        },
      },
      timeout: 3600,
    },
    ...CODE_GRAPH_TOOLS,
  ],
  teardown: [
    keepUnpushed('{job_dir}/repo'),
    {
      name: 'worktree',
      run: withGitLock(
        `git --git-dir ${MIRROR} worktree remove --force {job_dir}/repo`,
        480
      ),
      optional: true,
    },
  ],
  cwd: '{job_dir}/repo',
};

const CHECKOUT = '{cache}/checkout';

/**
 * wf's config on the runner: the CLOUD project, with the checkout as its
 * repo. The checkout is named after the runner's repo (`notesgraph_project:
 * notes-graph`), because wf sends a `#repo:notes-graph` task only to a repo
 * named that way or kept in a folder of that name, and this folder is
 * "checkout". The name is added to configs written without it, too.
 */
export const wfProjectStep: AutomationStep = {
  name: 'wf project',
  run:
    'mkdir -p "$HOME/.wf" && ' +
    '(test -f "$HOME/.wf/config.yaml" || printf \'%s\\n\' ' +
    "'backend: markdown' 'git_enabled: true' 'github_enabled: true' 'projects:' " +
    "'  cloud:' '    name: CLOUD' '    task_backend: markdown' " +
    "'    git_enabled: true' '    github_enabled: true' '    repositories:' " +
    `'      ${CHECKOUT}:' '        base_branch: {base_branch}' ` +
    '> "$HOME/.wf/config.yaml") && ' +
    '(grep -q \'^        notesgraph_project:\' "$HOME/.wf/config.yaml" || ' +
    `(awk -v name="$(basename {repo} .git)" -v key='      ${CHECKOUT}:' ` +
    '\'{ print } $0 == key { print "        notesgraph_project: " name }\' ' +
    '"$HOME/.wf/config.yaml" > "$HOME/.wf/config.yaml.tmp" && ' +
    'mv "$HOME/.wf/config.yaml.tmp" "$HOME/.wf/config.yaml")) && ' +
    '(test -f "$HOME/.wf/state.yaml" || echo \'current_project: cloud\' > "$HOME/.wf/state.yaml")',
};

/**
 * A Workflow job is a wf task, as on a Mac (`wf agent prepare-task`, which is
 * jobs.py start_job_task): a ticket in the runner's own wf project, CLOUD,
 * on the markdown backend, so its tickets and branches (cloud-1-…) never
 * collide with a Mac's; its branch in a worktree beside a real checkout of
 * the repo (wf branches from one, which a bare mirror isn't); `wf ai`'s
 * prompt and the task's skills, handed to the agent. wf's home is on the
 * runner's volume, so the tickets last.
 */
const WORKFLOW_AUTOMATION: Automation = {
  setup: [
    {
      name: 'checkout',
      run: withGitLock(
        `(test -d ${CHECKOUT}/.git || git clone --filter=blob:none {repo} ${CHECKOUT}) && ` +
          `git -C ${CHECKOUT} fetch --prune origin && ` +
          `git -C ${CHECKOUT} checkout -q --detach origin/{base_branch} && ` +
          `git -C ${CHECKOUT} branch -f {base_branch} origin/{base_branch}`,
        900
      ),
      timeout: 1800,
    },
    wfProjectStep,
    {
      name: 'task',
      // It adds the task's worktree to the shared checkout.
      run: withGitLock(
        `wf agent prepare-task --job-dir {job_dir} --repo ${CHECKOUT} ` +
          '--prompt-file {prompt_file} --out {job_dir}/automation.json',
        240
      ),
      timeout: 300,
    },
  ],
  tools: CODE_AUTOMATION.tools,
  teardown: [
    keepUnpushed('"$AGENT_CWD"'),
    {
      name: 'worktree',
      run: withGitLock(
        `git -C ${CHECKOUT} worktree remove --force "$AGENT_CWD"`,
        480
      ),
      optional: true,
    },
  ],
};

const MAX_REDIRECTS = 5;

/**
 * fetch_source's download, run on the runner by `python3 -I` (isolated: a
 * socket.py saved in the sources folder is never imported). The tool is
 * allowed without asking, so each hop is checked before curl starts: http(s)
 * only, no bare or local-network name, and no address the name resolves to
 * in `blocked`. curl then connects to the address checked and nowhere else
 * (--connect-to with no host matches whatever host curl reads in the URL),
 * and a redirect comes back here to be checked rather than followed by curl.
 * The script is one single-quoted shell word, so it has no single quotes.
 */
const fetchSourceScript = (blocked: readonly string[]) => `
import ipaddress, os, re, socket, subprocess, sys
from urllib.parse import urlsplit

BLOCKED = [ipaddress.ip_network(n) for n in "${blocked.join(' ')}".split()]
LOCAL_NAME = re.compile(r"${LOCAL_NAME.source}")
out = sys.argv[1]
part = out + ".part"

def refuse(url, why):
    if os.path.exists(part):
        os.remove(part)
    sys.exit("fetch_source refused %s: %s. It downloads only from public http(s) addresses." % (url, why))

def address(url):
    try:
        parts = urlsplit(url)
        host = (parts.hostname or "").rstrip(".")
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError:
        refuse(url, "not a URL")
    if parts.scheme not in ("http", "https"):
        refuse(url, "not http or https")
    if not host:
        refuse(url, "no host")
    try:
        found = [ipaddress.ip_address(host)]
    except ValueError:
        if "." not in host or LOCAL_NAME.search(host):
            refuse(url, "a name on the local network")
        try:
            infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM, flags=socket.AI_ADDRCONFIG)
            found = [ipaddress.ip_address(info[4][0].split("%")[0]) for info in infos]
        except (OSError, UnicodeError, ValueError):
            refuse(url, "the host does not resolve")
    if not found or any(ip in net for ip in found for net in BLOCKED):
        refuse(url, "a private address")
    ip = found[0]
    return ("[%s]" % ip if ip.version == 6 else str(ip)), port

url = os.environ.get("ARG_URL", "")
for hop in range(${MAX_REDIRECTS} + 1):
    ip, port = address(url)
    curl = subprocess.run(
        ["curl", "-q", "-fsS", "--proto", "=http,https", "--proto-redir", "=http,https",
         "--max-time", "120", "--max-filesize", "52428800",
         "--connect-to", "::%s:%d" % (ip, port), "-o", part,
         "-w", "%{http_code} %{redirect_url}", url],
        stdout=subprocess.PIPE, text=True)
    if curl.returncode:
        if os.path.exists(part):
            os.remove(part)
        sys.exit(curl.returncode)
    status, _, location = curl.stdout.partition(" ")
    if not (status.startswith("3") and location):
        if not os.path.exists(part):
            open(part, "wb").close()
        os.replace(part, out)
        sys.exit(0)
    url = location
refuse(url, "more than ${MAX_REDIRECTS} redirects")
`;

/**
 * fetch_source, refusing what `blocked` holds; PRIVATE_RANGES (web-read.ts)
 * unless a test says otherwise.
 */
export function fetchSourceTool(
  blocked: readonly string[] = PRIVATE_RANGES
): AutomationTool {
  return {
    name: 'fetch_source',
    description:
      "Download a public http(s) URL (a PDF, a dataset, a page) into this run's sources " +
      'folder and return where it was saved, so you can Read it. Follows up to ' +
      `${MAX_REDIRECTS} redirects; addresses on the runner's own network are refused.`,
    run:
      'cd {job_dir}/sources && name="$(basename "${ARG_URL%%\\?*}")" && ' +
      `python3 -I -c '${fetchSourceScript(blocked)}' "\${name:-source}" && ` +
      'echo "saved {job_dir}/sources/${name:-source} ($(($(wc -c < "${name:-source}"))) bytes)"',
    params: {
      url: { description: 'The http(s) URL to download.', required: true },
    },
    timeout: 180,
  };
}

/** Research keeps what it reads in the job directory, like OmniSeek's own downloads. */
const RESEARCH_AUTOMATION: Automation = {
  setup: [{ name: 'sources', run: 'mkdir -p {job_dir}/sources' }],
  tools: [fetchSourceTool(), ...FAN_OUT_TOOLS],
  teardown: [],
};

// The skill is read from SKILL.md; this is what differs when it runs as a
// NotesGraph agent instead of in a terminal: where things are, how the
// conversation happens (questions with a preview attached), and what to
// leave in the note. The hard rules are restated because they are the ones
// whose breach is silent in the output.
const VIDEO_EDITOR_SYSTEM_PROMPT = `\
This is a video editing run. Follow the /video-use skill; its helpers are at
$VIDEO_USE/helpers (python at $VIDEO_USE/.venv/bin/python), but call them
through the run's own tools (mcp__automation__*) rather than the shell:
link_footage, inventory, transcribe, transcribe_hosted, timeline_view,
save_edl, render, grade, media_info, and for teasers find_clips, save_clips,
render_clips. Everything you make goes under this run's directory in edit/
(transcripts/, takes_packed.md, edl.json, verify/, preview.mp4, final.mp4).

The note you were started from is the project: its Footage section names a
folder on this machine (pass it to link_footage), its Brief says what the
video is for, and its Edit log and Cuts sections hold earlier sessions.
Read them first and continue from them; never re-transcribe (transcripts
are cached per source).

How the conversation works here: the person is on their phone, not at a
terminal. Ask with mcp__run__ask_user, one short question at a time, with
options when the answer is one of a few. Show, don't describe: upload every
preview and filmstrip with mcp__run__upload_artifact and pass its key in the
question's attachments, with options like ["Approve", "Revise", "Try another
take"]. Transcribe with transcribe: it is free and needs no API key (local
models). transcribe_hosted costs money; use it only when transcribe can't run
here or the user asks for it.

Hard rules, non-negotiable:
- Propose the strategy in plain English and WAIT for confirmation before
  any cut: ask with options ["Approve", "Change something"]. Do not write to
  the note before that either.
- Every render and render_clips call needs its own "Approve". Get everything
  ready first (save_edl or save_clips), then make the call: it is refused and
  held. Ask your question with "Approve" as an option, which shows the person
  that call, and once they pick it make the same call with the same input
  within 10 minutes. The yes is spent when the call goes ahead, even if the
  render then fails; another render, or other settings, needs a new question.
- Never cut inside a word; snap to transcript word boundaries and pad each
  edge ${PAD_MS.min}-${PAD_MS.max} ms. Prefer silences of 400 ms or more. render checks this and
  refuses the EDL otherwise; for a pause held on purpose, give the range a
  "hold" field with the reason.
- Per-segment extract then lossless concat; 30 ms audio fades at every
  boundary; overlays PTS-shifted; subtitles applied last. render does this
  when given a correct EDL: sources must be absolute paths under the footage
  folder, times in seconds.
- Before showing a preview, check it yourself: Read the filmstrip render
  made of each cut, and its duration and loudness lines (CHECK marks one
  that is off). Fix and re-render up to three times, asking for each and
  saying what you fixed, then say what is left.
- Previews at 720p (render with preview=1) and under 100 MB. Only the final
  render is full resolution; if it is over 100 MB, leave it on the machine
  and give its path.
- Everything you write stays in this run's directory and the project note.

Where it will be posted decides the frame and the longest cut. The profiles
are ${MEDIA_PROFILE_LIST}.
If the Brief doesn't say, ask with the strategy, then pass the profile to
every render, previews too; without one the frame follows the source. When
the footage has another shape, fit=crop keeps the middle and fit=pad keeps
the whole picture between black bars: check with timeline_view that a crop
doesn't lose the speaker or on-screen text, and ask if it does. Make overlays
at the profile's frame size. A render over a limit fails and says by how much.

Make the final render call before you ask about the preview, so one "Approve"
covers both. When the person approves: make that call again, upload the
final, and link it under the project note with mcp__notesgraph (update_document). Then append to the
note's Edit log a "## Session N — <date>" section with the strategy, the
take choices and why, and what is left, and replace the Cuts section with
the EDL as a table (source, start, end, beat, reason) followed by the
edl.json in a code block. Finish with one line: what was delivered and where.

Clips mode: when the person asks for teasers, shorts or clips out of a long
cut, make several vertical videos in place of one edit.
1. link_footage on the folder holding the long cut (or the footage it was cut
   from), transcribe, then find_clips. A silent screen recording has no
   transcript: pick its ranges around the clicks find_clips prints.
2. Read the passages yourself. The score is a first pass; keep the ones that
   open on a hook and make sense to someone who has seen nothing else. A clip
   may join two or three ranges, for example to cut a slow middle.
3. Propose them in one question: for each its name, length, opening line and
   why, with options ["Approve", "Change something"]. Before you ask,
   save_clips with the whole set and call render_clips with preview=1, so
   their "Approve" is for that call.
4. Once they approve, make the same render_clips call again. Read each
   sheet of frames: is the speaker, or what is being clicked, inside the
   frame all the way? If not, set crop on that range and render that clip
   again. The hard rules above hold for clips too.
5. Upload each preview and ask which to keep; then render_clips without
   preview for those, with its own "Approve", upload them, and write the same Edit log and Cuts
   entries, with one table per clip.
`;

const VIDEO_USE_DIR = '{cache}/video-use';
// The helpers run with the skill's own venv; every tool starts from here.
const V = `V="${VIDEO_USE_DIR}"; P="$V/.venv/bin/python"; export VIDEO_USE="$V";`;

// ElevenLabs Scribe v2, batch: $0.20 an hour on every plan, billed by the
// second (https://elevenlabs.io/pricing/api, read 2026-12-30).
const SCRIBE_USD_PER_MIN = 0.2 / 60;

// Prints the minutes of footage Scribe would be sent: clips the batch helper
// takes that have no transcript yet. Fails without a key, before anyone is asked.
const SCRIBE_MINUTES_SCRIPT = `import subprocess, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from transcribe import load_api_key, transcript_path
from transcribe_batch import find_videos
footage, edit = Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve()
if not footage.is_dir(): sys.exit("no footage yet: call link_footage first")
clips = find_videos(footage)
if not clips: sys.exit("no clips Scribe can take in footage/")
todo = [c for c in clips if not transcript_path(edit, c).exists()]
if todo: load_api_key()
seconds = sum(float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(c)], check=True, capture_output=True, text=True).stdout) for c in todo)
print(f"{seconds / 60:.4f}")`;

// Runs the batch helper with scribe_v2: the pinned helper names scribe_v1,
// which ElevenLabs has deprecated and no longer lists a price for.
const SCRIBE_SCRIPT = `import sys
sys.path.insert(0, sys.argv.pop(1))
import requests, transcribe_batch
post = requests.post
def post_v2(*args, **kwargs):
    kwargs["data"] = {**kwargs["data"], "model_id": "scribe_v2"}
    return post(*args, **kwargs)
requests.post = post_v2
transcribe_batch.main()`;

/**
 * Footage comes from a folder on the device; outputs go under the job
 * directory. The skill repo and its Python environment are kept in {cache}
 * between jobs: cloning and the models are minutes, so they happen once. A
 * checkout the device already has (~/code/video-use) is used in place of a
 * clone, so a branch under test there is what runs.
 */
const VIDEO_AUTOMATION: Automation = withRequires(
  [
    FFMPEG,
    {
      command: 'python3',
      brew: 'python@3.12',
      apt: 'python3-venv',
      for: 'the video-use helpers',
    },
  ],
  {
    setup: [
      {
        name: 'video-use',
        run:
          `d="${VIDEO_USE_DIR}"; if [ ! -e "$d" ]; then mkdir -p "$(dirname "$d")"; ` +
          'if [ -f "$HOME/code/video-use/helpers/render.py" ]; then ln -s "$HOME/code/video-use" "$d"; ' +
          `else git clone -q ${VIDEO_USE_REPO} "$d" && git -C "$d" checkout -q ${VIDEO_USE_REF}; fi; fi && ` +
          'cd "$d" && if [ ! -x .venv/bin/python ]; then ' +
          '(command -v uv >/dev/null && uv venv -q --python 3.12 .venv) || python3 -m venv .venv; fi && ' +
          "(.venv/bin/python -c 'import librosa, PIL, numpy, requests' 2>/dev/null || " +
          '(command -v uv >/dev/null && uv pip install -q --python .venv/bin/python -e . || .venv/bin/pip install -q -e .)) && ' +
          // The key-free transcriber's models; an upstream checkout without the
          // `local` extra has only transcribe_hosted (ElevenLabs key).
          "(.venv/bin/python -c 'import crisperwhisper, pyannote.audio' 2>/dev/null || " +
          "(command -v uv >/dev/null && uv pip install -q --python .venv/bin/python -e '.[local]' 'transformers<5' || " +
          ".venv/bin/pip install -q -e '.[local]' 'transformers<5') || echo \"note: local transcription models not installed; only transcribe_hosted (paid, needs ELEVENLABS_API_KEY) works here\") && " +
          'mkdir -p {job_dir}/edit && echo "video-use ready at $d"',
        timeout: 1800,
      },
    ],
    tools: [
      {
        name: 'link_footage',
        description:
          "Point this run at the footage: the folder on this machine named in the note's Footage " +
          'section. Links it as footage/ in the run directory and lists each clip with duration, ' +
          'resolution, frame rate and audio tracks. Call it first.',
        run:
          '[ -d "$ARG_PATH" ] || { echo "not a folder on this machine: $ARG_PATH"; exit 1; }; ' +
          'rm -f {job_dir}/footage && ln -s "$ARG_PATH" {job_dir}/footage && mkdir -p {job_dir}/edit && ' +
          'n=0; for f in {job_dir}/footage/*; do case "$f" in *.mp4|*.MP4|*.mov|*.MOV|*.mkv|*.MKV|*.m4v|*.webm) ' +
          'n=$((n+1)); echo "== $(basename "$f") ($(readlink -f "$f"))"; ' +
          'ffprobe -v error -show_entries format=duration:stream=codec_type,width,height,r_frame_rate,channels -of default=nw=1 "$f" | tr "\\n" " "; echo;; esac; done; ' +
          '[ "$n" -gt 0 ] || { echo "no video files (.mp4/.mov/.mkv/.m4v/.webm) in $ARG_PATH"; exit 1; }; echo "$n clips"',
        params: {
          path: {
            description:
              'Absolute path of the folder holding the source clips.',
            required: true,
          },
        },
        timeout: 120,
      },
      {
        name: 'inventory',
        description:
          'ffprobe every clip in footage/: duration, streams, resolution, frame rate.',
        run:
          'for f in {job_dir}/footage/*; do case "$f" in *.mp4|*.MP4|*.mov|*.MOV|*.mkv|*.MKV|*.m4v|*.webm) ' +
          'echo "== $(basename "$f")"; ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,channels,sample_rate -of default=nw=1 "$f";; esac; done',
        timeout: 120,
      },
      {
        name: 'transcribe',
        description:
          'Transcribe every clip in footage/ (verbatim, word timestamps, fillers kept, speakers) ' +
          'into edit/transcripts/ and pack them into edit/takes_packed.md, which is printed. ' +
          'Cached per clip: calling it again is free. Minutes for the first run (models load).',
        run:
          `${V} "$P" "$V/helpers/transcribe_local.py" {job_dir}/footage --edit-dir {job_dir}/edit ` +
          '${ARG_NUM_SPEAKERS:+--num-speakers "$ARG_NUM_SPEAKERS"} ${ARG_LANGUAGE:+--language "$ARG_LANGUAGE"} 2>&1 | ' +
          "grep -v -E 'it/s|%\\||\\[transformers\\]|UNEXPECTED|deprecated|generation|attention mask|logits processor|^Key|^---|^Notes|^- UNEX|^$' ; " +
          '"$P" "$V/helpers/pack_transcripts.py" --edit-dir {job_dir}/edit && echo && cat {job_dir}/edit/takes_packed.md',
        params: {
          num_speakers: {
            description: 'How many people speak, if known (helps diarization).',
          },
          language: { description: 'ISO language code, default en.' },
        },
        timeout: 3600,
      },
      paidTool({
        name: 'transcribe_hosted',
        description:
          'Transcribe the clips in footage/ with ElevenLabs Scribe, which costs money: the first ' +
          'call in a run asks the user, with the estimated price. Only for when transcribe (free, ' +
          'local) cannot run on this machine or the user asks for it. Same output as transcribe; ' +
          'clips that already have a transcript are skipped and cost nothing. Needs ' +
          'ELEVENLABS_API_KEY in the video-use .env.',
        paid: {
          usdPerMin: SCRIBE_USD_PER_MIN,
          minutes: `${V} "$P" -c '${SCRIBE_MINUTES_SCRIPT}' "$V/helpers" {job_dir}/footage {job_dir}/edit`,
        },
        run:
          `${V} "$P" -c '${SCRIBE_SCRIPT}' "$V/helpers" {job_dir}/footage --edit-dir {job_dir}/edit ` +
          '${ARG_NUM_SPEAKERS:+--num-speakers "$ARG_NUM_SPEAKERS"} ${ARG_LANGUAGE:+--language "$ARG_LANGUAGE"}; code=$?; ' +
          // Pack what did come back even when a clip failed: it was paid for.
          '"$P" "$V/helpers/pack_transcripts.py" --edit-dir {job_dir}/edit && echo && cat {job_dir}/edit/takes_packed.md; exit $code',
        params: {
          num_speakers: {
            description: 'How many people speak, if known (helps diarization).',
          },
          language: {
            description: 'ISO language code; left out, it is detected.',
          },
        },
        timeout: 3600,
      }),
      {
        name: 'timeline_view',
        description:
          'Filmstrip plus waveform PNG of a time range: of a source clip (name in footage/) or of ' +
          'a rendered file (absolute path), with words and silences from the transcript. Returns ' +
          'the PNG path; Read it to look. Use at decision points, not in a loop over everything; ' +
          'render makes the ones at each cut itself.',
        run:
          `${V} case "$ARG_SOURCE" in /*) src="$ARG_SOURCE";; *) src="{job_dir}/footage/$ARG_SOURCE";; esac; ` +
          'stem="$(basename "${src%.*}")"; t="{job_dir}/edit/transcripts/$stem.json"; mkdir -p {job_dir}/edit/verify; ' +
          'out="{job_dir}/edit/verify/${stem}_${ARG_START}_${ARG_END}.png"; ' +
          '"$P" "$V/helpers/timeline_view.py" "$src" "$ARG_START" "$ARG_END" -o "$out" $([ -f "$t" ] && echo --transcript "$t") && echo "$out"',
        params: {
          source: {
            description:
              'Clip file name in footage/, or an absolute path to a rendered file.',
            required: true,
          },
          start: { description: 'Start, seconds.', required: true },
          end: { description: 'End, seconds.', required: true },
        },
        timeout: 300,
      },
      {
        name: 'save_edl',
        description:
          'Save the cut list as edit/edl.json (see the EDL format in the skill: version, sources ' +
          'as absolute paths, ranges with source/start/end/beat/quote/reason, grade, overlays, ' +
          'subtitles, total_duration_s). Validates the JSON and reports the ranges and total.',
        run: `${V} "$P" -c 'import json, os, sys
d = json.loads(os.environ["ARG_JSON"])
ranges = d.get("ranges", [])
assert isinstance(ranges, list) and ranges, "ranges must be a non-empty list"
for r in ranges:
    assert float(r["end"]) > float(r["start"]), f"range ends before it starts: {r}"
    assert r["source"] in d.get("sources", {}), f"range names a source not in sources: {r['source']}"
for name, path in d.get("sources", {}).items():
    assert os.path.isabs(path) and os.path.exists(path), f"source {name} is not an existing absolute path: {path}"
open(sys.argv[1], "w").write(json.dumps(d, indent=2))
total = sum(float(r["end"]) - float(r["start"]) for r in ranges)
print(f"saved {sys.argv[1]}: {len(ranges)} ranges, {total:.1f}s of picture")' {job_dir}/edit/edl.json`,
        params: {
          json: { description: 'The EDL as a JSON string.', required: true },
        },
        timeout: 60,
      },
      {
        name: 'render',
        description:
          "Render edit/edl.json with the skill's render.py: per-segment extract with grade and " +
          'fades, lossless concat, overlays, subtitles last. preview=1 renders 720p fast (always ' +
          'for anything shown to the person); subtitles=1 builds master.srt from the transcripts ' +
          'and burns it. profile frames it for a platform and fails when the cut is too long or the ' +
          'file too large for it. Output defaults to edit/preview.mp4 (preview) or edit/final.mp4. ' +
          'Each call is refused until the person has picked "Approve" on an ask_user question about ' +
          'it, asked after the refusal; that yes is good for one call. Also refused when the EDL ' +
          `cuts inside a word, pads an edge outside ${PAD_MS.min}-${PAD_MS.max} ms or uses a source outside footage/ (every ` +
          'problem is listed). A range that holds a longer pause on purpose says why in a "hold" ' +
          'field. Prints a filmstrip PNG for each cut, and duration and loudness against the targets.',
        run:
          `${V} cd {job_dir}/edit && edl="\${ARG_EDL:-{job_dir}/edit/edl.json}" && ` +
          'if [ "$ARG_PREVIEW" = 1 ]; then out="${ARG_OUTPUT:-{job_dir}/edit/preview.mp4}"; segs=clips_preview; ' +
          'else out="${ARG_OUTPUT:-{job_dir}/edit/final.mp4}"; segs=clips_graded; fi && ' +
          `"$P" -I -c '${EDL_LINT_SCRIPT}' "$edl" {job_dir} && ` +
          '{ set --; ' +
          '[ "$ARG_PREVIEW" = 1 ] && set -- "$@" --preview; [ "$ARG_SUBTITLES" = 1 ] && set -- "$@" --build-subtitles; ' +
          'if [ -n "$ARG_PROFILE" ]; then ' +
          `"$P" -c '${RENDER_PROFILE_PY}' "$V/helpers" "$edl" "$out" "$@"; ` +
          'elif [ -n "$ARG_FIT" ]; then echo "fit needs a profile"; false; ' +
          'else "$P" "$V/helpers/render.py" "$edl" -o "$out" "$@"; fi; } && ' +
          // render.py keeps 1080p even for a preview; a long one would pass
          // the 100 MB upload cap, so a big preview is sent on at 720p.
          'if [ "$ARG_PREVIEW" = 1 ] && [ "$(stat -f %z "$out" 2>/dev/null || stat -c %s "$out")" -gt 41943040 ]; then ' +
          'small="${out%.*}.720p.mp4"; ffmpeg -y -v error -i "$out" -vf "' +
          SHORT_SIDE_720 +
          '" -c:v libx264 -preset veryfast -crf 27 -c:a copy -movflags +faststart "$small" && ' +
          'echo "preview over 40 MB; upload the 720p copy:" && out="$small"; fi && ' +
          'echo && echo "rendered $out" && ffprobe -v error -show_entries format=duration,size -of default=nw=1 "$out" && ' +
          `{ "$P" -I -c '${CUT_REPORT_SCRIPT}' "$edl" "$out" "$(dirname "$edl")/$segs" {job_dir}/edit/verify "$V/helpers/timeline_view.py" || ` +
          'echo "The render is done, but its cut report failed: check it with timeline_view and media_info."; }',
        params: {
          preview: { description: '1 for a fast 720p preview.' },
          subtitles: { description: '1 to build and burn subtitles.' },
          profile: {
            description: `Where the video will be posted. One of ${MEDIA_PROFILE_LIST}. Without it the frame follows the source.`,
          },
          fit: {
            description:
              'With a profile, for footage of another shape: crop (default, keeps the middle) or pad (black bars).',
          },
          edl: { description: 'EDL path; default edit/edl.json.' },
          output: {
            description:
              'Output path; default edit/preview.mp4 or edit/final.mp4.',
          },
        },
        timeout: 3600,
      },
      {
        name: 'find_clips',
        description:
          'Clips mode: rank the passages of the transcripts that could stand alone as a teaser, by ' +
          'how they open (a question, a number, strong words, no leaning on what came before) and ' +
          'whether they end on a full sentence. Prints each with its source, start and end (ready ' +
          'for save_clips), why it scored, and its words. For a screen recording with a click log ' +
          '(<name>.clicks.json beside it) it also prints the clicks. Call transcribe first.',
        run: `${V} "$P" -I -c '${FIND_CLIPS_SCRIPT}' {job_dir} ${PAD_MS.min} ${PAD_MS.max}`,
        params: {
          source: {
            description: 'One clip in footage/ to search; default all of them.',
          },
          count: { description: 'How many passages to list, default 8.' },
          min_s: {
            description: `Shortest passage in seconds, default ${CLIP_SECONDS.min}.`,
          },
          max_s: {
            description: `Longest passage in seconds, default ${CLIP_SECONDS.max}.`,
          },
        },
        timeout: 120,
      },
      {
        name: 'save_clips',
        description:
          'Clips mode: save the cut list of every teaser, each as edit/clips/<name>/edl.json. Pass ' +
          'the whole set each time: render_clips renders the last set saved. Saves nothing if any ' +
          'clip is wrong, and lists every problem.',
        run: `${V} "$P" -I -c '${SAVE_CLIPS_SCRIPT}' {job_dir}`,
        params: {
          clips: {
            description:
              'JSON list of clips: {"name": "short-slug", "title": "...", "ranges": [{"source": clip ' +
              'name in footage/ without its extension, "start", "end", "beat", "quote", "reason", ' +
              '"hold", "crop"}], "grade": optional, as in the EDL}. crop picks what a 9:16 frame ' +
              'keeps of a wide picture: "auto" (the default) follows the click log when the source ' +
              'has one and is centred otherwise; a number from 0 (left) to 1 (right) holds the frame ' +
              'on that point.',
            required: true,
          },
        },
        timeout: 60,
      },
      {
        name: 'render_clips',
        description:
          'Clips mode: render the saved teasers at 9:16 (1080x1920, or 720x1280 with preview=1) as ' +
          'edit/clips/<name>/<name>.mp4 or <name>-preview.mp4. Each call is refused until the ' +
          'person has picked "Approve" on an ask_user question about it, asked after the refusal; ' +
          'that yes is good for one call. Checks every EDL as render does and renders none if ' +
          'one fails. Prints for each clip how each range was framed, a sheet of 8 frames, a ' +
          'filmstrip per cut, duration and loudness.',
        run:
          `${V} d={job_dir}/edit/clips; ` +
          '[ -f "$d/clips.txt" ] || { echo "no clips are saved. Call save_clips first"; exit 1; }; ' +
          'names="$(printf %s "${ARG_NAMES:-$(cat "$d/clips.txt")}" | tr "," " ")"; ' +
          'for n in $names; do grep -qxF -e "$n" "$d/clips.txt" || ' +
          '{ echo "no saved clip $n. There are: $(tr "\\n" " " < "$d/clips.txt")"; exit 1; }; done; ' +
          'if [ "$ARG_SUBTITLES" = 1 ] && ! ffmpeg -hide_banner -filters 2>/dev/null | grep -q " subtitles "; then ' +
          'echo "Nothing rendered: this ffmpeg was built without libass, so it cannot burn captions. Render without subtitles, and tell the person."; exit 1; fi; ' +
          `bad=; for n in $names; do echo "== $n"; "$P" -I -c '${EDL_LINT_SCRIPT}' "$d/$n/edl.json" {job_dir} || bad=1; done; ` +
          '[ -z "$bad" ] || { echo; echo "No clip was rendered. Fix the ones above with save_clips (the whole set), then call render_clips again."; exit 1; }; ' +
          'if [ "$ARG_PREVIEW" = 1 ]; then end=-preview; segs=clips_preview; else end=; segs=clips_graded; fi; ' +
          'for n in $names; do echo; echo "== $n"; out="$d/$n/$n$end.mp4"; ' +
          `if "$P" -I -c '${RENDER_CLIP_SCRIPT}' "$d/$n/edl.json" "$out" "$V/helpers"; then ` +
          `"$P" -I -c '${CUT_REPORT_SCRIPT}' "$d/$n/edl.json" "$out" "$d/$n/$segs" "$d/$n/verify" "$V/helpers/timeline_view.py" || ` +
          'echo "$n is rendered, but its cut report failed: check it with timeline_view and media_info."; ' +
          'else bad="$bad $n"; fi; done; ' +
          '[ -z "$bad" ] || { echo; echo "Failed to render:$bad"; exit 1; }',
        params: {
          names: {
            description: 'Clips to render, comma-separated; default all saved.',
          },
          preview: { description: '1 for a fast 720x1280 preview.' },
          subtitles: { description: '1 to build and burn captions.' },
        },
        timeout: 3600,
      },
      {
        name: 'grade',
        description:
          "Color-grade one file with the skill's grade.py: a preset (warm_cinematic, neutral_punch, " +
          "none), auto analysis when no preset, or a raw ffmpeg filter. Normally the EDL's grade " +
          'field does this per segment; use this to try a look on one clip first.',
        run: `${V} "$P" "$V/helpers/grade.py" "$ARG_INPUT" -o "$ARG_OUTPUT" \${ARG_PRESET:+--preset "$ARG_PRESET"} \${ARG_FILTER:+--filter "$ARG_FILTER"}`,
        params: {
          input: { description: 'Absolute input path.', required: true },
          output: { description: 'Absolute output path.', required: true },
          preset: { description: 'Preset name.' },
          filter: { description: 'Raw ffmpeg filter string.' },
        },
        timeout: 1800,
      },
      {
        name: 'media_info',
        description:
          'Duration, size, streams and measured loudness (EBU R128 integrated, true peak) of a ' +
          'media file. render already reports these for what it renders; use this for any other file.',
        run:
          'ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,channels -of default=nw=1 "$ARG_PATH" && ' +
          'ffmpeg -hide_banner -nostats -i "$ARG_PATH" -af ebur128=peak=true -f null - 2>&1 | tail -12',
        params: {
          path: { description: 'Absolute path of the file.', required: true },
        },
        timeout: 600,
      },
    ],
    teardown: [],
  }
);

const CLAUDE_CODE: AgentProfile = {
  systemPrompt: `${CLAUDE_CODE_SYSTEM_PROMPT}\n${ANTISLOP_SYSTEM_PROMPT}`,
  allowedTools: CLAUDE_CODE_ALLOWED_TOOLS,
  mcpServers: ['notesgraph', 'run'],
  workdir: 'repo',
  toolTimeoutMs: TOOL_TIMEOUT_MS,
  automation: CODE_AUTOMATION,
  skills: ANTISLOP,
};

const PROFILES: Record<string, AgentProfile> = {
  'claude-code': CLAUDE_CODE,
  // Writes one automation's description from its code (the automations
  // plugin's describe-run.ts): no repo, no setup, no skills.
  'describe-automation': {
    ...CLAUDE_CODE,
    workdir: 'job',
    automation: { setup: [], tools: [], teardown: [] },
    skills: [],
  },
  // Works out what a skill library item needs to run, from its files
  // (library/analysis.ts): no repo, no setup, no skills of its own.
  'analyze-library': {
    ...CLAUDE_CODE,
    workdir: 'job',
    automation: { setup: [], tools: [], teardown: [] },
    skills: [],
  },
  // Installs a library item's dependencies on a device ahead of its first
  // run (library/service.ts prepare): it may look commands up without
  // asking; each install asks, showing the exact command.
  'prepare-device': {
    ...CLAUDE_CODE,
    allowedTools: [
      ...CLAUDE_CODE_ALLOWED_TOOLS,
      'Bash(command -v:*)',
      'Bash(which:*)',
      'Bash(uname:*)',
      'Bash(brew list:*)',
    ],
    workdir: 'job',
    automation: { setup: [], tools: [], teardown: [] },
    skills: [],
  },
  // Claude Code started as a wf task (ticket, branch, skills): the same agent.
  workflow: { ...CLAUDE_CODE, automation: WORKFLOW_AUTOMATION },
  research: {
    systemPrompt: `${CLAUDE_CODE_SYSTEM_PROMPT}\n${RESEARCH_SYSTEM_PROMPT}`,
    // OmniSeek's tools read and search; none of them act on the user's behalf.
    allowedTools: [
      ...CLAUDE_CODE_ALLOWED_TOOLS,
      'mcp__omniseek',
      'mcp__run__query_log',
    ],
    mcpServers: ['notesgraph', 'run', 'omniseek'],
    // Research reads the world, not a repo.
    workdir: 'job',
    toolTimeoutMs: TOOL_TIMEOUT_MS,
    automation: RESEARCH_AUTOMATION,
    skills: [OMNISEEK_INVESTIGATE],
  },
  // Claude Code with the video-use skill and its helpers as tools, on a
  // device with ffmpeg; previews come back as question attachments.
  'video-editor': {
    systemPrompt: `${CLAUDE_CODE_SYSTEM_PROMPT}\n${VIDEO_EDITOR_SYSTEM_PROMPT}`,
    allowedTools: CLAUDE_CODE_ALLOWED_TOOLS,
    mcpServers: ['notesgraph', 'run'],
    // Footage and renders live under the job, never in a repo.
    workdir: 'job',
    toolTimeoutMs: TOOL_TIMEOUT_MS,
    automation: VIDEO_AUTOMATION,
    skills: [VIDEO_USE],
    gates: [
      { tool: 'mcp__automation__render', answer: 'Approve' },
      { tool: 'mcp__automation__render_clips', answer: 'Approve' },
    ],
  },
  // Makes a video from a note's brief with HyperFrames, recording its own
  // footage; previews come back as question attachments (video-maker.ts).
  'video-maker': {
    systemPrompt: `${CLAUDE_CODE_SYSTEM_PROMPT}\n${VIDEO_MAKER_SYSTEM_PROMPT}`,
    allowedTools: CLAUDE_CODE_ALLOWED_TOOLS,
    mcpServers: ['notesgraph', 'run'],
    workdir: 'job',
    toolTimeoutMs: TOOL_TIMEOUT_MS,
    automation: videoMakerAutomation(WF_READ_SUBCOMMANDS),
    skills: HYPERFRAMES_SKILLS,
  },
};

/** Every model with a profile, so a test over all of them covers a new one. */
export const PROFILE_MODELS: readonly string[] = Object.keys(PROFILES);

/**
 * Agents that crawl and research: a curl of theirs that only GETs public
 * pages is allowed without asking, as WebFetch is (web-read.ts, checked in
 * jobs.ts ask). Not a profile tool rule: `Bash(curl:*)` would let a POST
 * through too.
 */
export const WEB_READING_MODELS: ReadonlySet<string> = new Set(['research']);

/**
 * How much an agent may do without asking, coarsest first:
 *
 *   read    reads notes, files and the web; anything else is refused without
 *           asking (jobs.ts), and the NotesGraph MCP server offers it only the
 *           tools that read (copilot/mcp/tool-tiers.ts)
 *   write   also writes notes and tasks; other shell and file edits ask (the
 *           profiles' default)
 *   manage  also edits files; shell asks
 *   full    everything, as if "Allow all" were pressed when it started
 *
 * Whatever the level, a tool call that deploys, spends, deletes or sends to
 * other people still asks (alwaysAsks). Below full, the NotesGraph MCP server
 * also refuses a note edit that isn't to the run's own task or note, a note
 * or task it made, or the Agent memory and lessons notes (write-targets.ts).
 */
export const ACCESS_LEVELS = ['read', 'write', 'manage', 'full'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const parseAccess = (value: unknown): AccessLevel | null =>
  (ACCESS_LEVELS as readonly unknown[]).includes(value)
    ? (value as AccessLevel)
    : null;

const NOTESGRAPH_READ_TOOLS = READ_TOOL_NAMES.map(
  name => `mcp__notesgraph__${name}`
);

const FILE_EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'];

/** A profile's tools narrowed or widened to a level. */
function withAccess(profile: AgentProfile, access: AccessLevel): AgentProfile {
  // The profile's own extras (OmniSeek for research) only read, so they stay.
  const extras = profile.allowedTools.filter(
    tool => !CLAUDE_CODE_ALLOWED_TOOLS.includes(tool)
  );
  const read = [
    ...NOTESGRAPH_READ_TOOLS,
    ...CLAUDE_CODE_ALLOWED_TOOLS.filter(
      tool => tool !== 'mcp__notesgraph' && !WF_WRITE_COMMANDS.includes(tool)
    ),
    ...extras,
  ];
  const allowedTools =
    access === 'read'
      ? read
      : access === 'write'
        ? profile.allowedTools
        : [...profile.allowedTools, ...FILE_EDIT_TOOLS];
  return { ...profile, allowedTools };
}

/**
 * The profile for a job's model; null for one that isn't a Claude agent. A
 * list of skill names replaces the model's default skills; names outside the
 * catalog are dropped, so a job can't point a runner at an arbitrary URL.
 * The one other kind it may name is a skill note (`note:<docId>`), and only
 * those in `noteSkills`: the job's own workspace's, looked up by the server
 * (skill-notes.ts).
 */
export function profileFor(
  model: string | null | undefined,
  skills?: unknown,
  access?: string | null,
  noteSkills: ReadonlyArray<{ ref: string; skill: AgentSkill }> = []
): AgentProfile | null {
  let profile = (model && PROFILES[model]) || null;
  if (!profile) return null;
  const level = parseAccess(access);
  if (level) profile = withAccess(profile, level);
  if (!Array.isArray(skills)) return profile;
  return {
    ...profile,
    skills: [
      ...SKILL_CATALOG.filter(skill => skills.includes(skill.name)),
      ...noteSkills
        .filter(note => skills.includes(note.ref))
        .map(note => note.skill),
    ],
  };
}

// Database shells, whose SQL can delete.
const SQL_CLIENTS = [
  'psql',
  'mysql',
  'mariadb',
  'sqlite3',
  'sqlcmd',
  'duckdb',
  'clickhouse-client',
];

/**
 * `trigger`, then `tail` (with `unless`, no `tail`) before the command ends,
 * or the line with `ends` '\n'. Matched from each command's first trigger
 * only: retrying every later one took seconds on a long line of them.
 */
function firstThen(
  trigger: RegExp,
  tail: RegExp,
  { ends = '\\n;&|', unless = false } = {}
): RegExp {
  const rest = `[^${ends}]*`;
  const then = unless ? `(?!${rest}${tail.source})` : rest + tail.source;
  // (?=(...))\1 takes the text up to the first trigger and never gives it back.
  return new RegExp(
    `(?<=^|[${ends}])(?=(${rest}?${trigger.source}))\\1${then}`
  );
}

// Shell commands that deploy, spend money, delete or post where other people
// read it. Pushing a branch is not among them: the person chose (2026-10-14)
// to let that through once they press "Allow all" (and `wf done`, which
// pushes and opens the PR, doesn't ask at all).
// Each runs on the text as written and on each command shell-commands.ts
// reads in it, so `"rm" -rf` and `git -C . reset --hard` match too.
const ALWAYS_ASK_COMMANDS: RegExp[] = [
  /\bdeploy/i,
  /\bwf\s+(release|ship)\b/,
  /\bwf\s+slack\s+(message|notify)\b/,
  /\bgh\s+(pr\s+merge|release\s+create|repo\s+delete)\b/,
  /\bgh\s+(pr\s+comment|issue\s+(create|comment))\b/,
  /\b(npm|yarn|pnpm)\s+publish\b/,
  /\bdocker\s+push\b/,
  /\bkubectl\s+(apply|delete|rollout)\b/,
  /\bterraform\s+(apply|destroy)\b/,
  /\bfly\s+deploy\b/,
  // -r alone or -f alone, anywhere among the options, short or long.
  /\brm\s+(-\S*\s+)*(-\w*[rRf]|--(recursive|force)\b)/,
  firstThen(/\bgit\s+push\b/, /(--force\b|-f\b|--delete\b|\s:)/, {
    ends: '\\n',
  }),
  // -d, a forced +ref, or a push that deletes what the remote has extra.
  firstThen(/\bgit\s+push\b/, /(\s-[a-zA-Z]*d\b|\s\+\S|\s--(mirror|prune)\b)/),
  firstThen(/\bgit\s+reset\b/, /\s--hard\b/),
  firstThen(/\bgit\s+clean\b/, /\s(-\w*f|--force\b)/),
  firstThen(/\bgit\s+branch\b/, /\s-[a-zA-Z]*D/),
  // Discards uncommitted work: `checkout -- path`, `checkout .`, -f.
  firstThen(/\bgit\s+checkout\b/, /\s(--|\.|-f|--force)(\s|$)/),
  // restore writes over the work tree unless it only unstages (--staged).
  firstThen(/\bgit\s+restore\b/, /\s(--staged|-[a-zA-Z]*S)/, { unless: true }),
  firstThen(/\bgit\s+restore\b/, /\s(--worktree|-[a-zA-Z]*W)/),
  /\bgit\s+stash\s+(clear|drop)\b/,
  firstThen(/\bfind\b/, /\s-delete\b/),
  firstThen(/\bdd\b/, /\sof=/),
  /\b(mkfs(\.\w+)?|shred|wipefs)\b/,
  /\b(drop\s+(table|database)|truncate\s+table)\b/i,
  // SQL that deletes, sent to a database shell (-c, a pipe, a heredoc).
  new RegExp(
    String.raw`^(?=[\s\S]*\b(${SQL_CLIENTS.join('|')})\b)[\s\S]*\b(delete\s+from|truncate|drop\s+(schema|view|index|column|owner|role|user))\b`,
    'i'
  ),
  firstThen(/\bcurl\b/, /(-X\s*(DELETE|POST|PUT|PATCH)\b|--data\b|-d\s)/, {
    ends: '\\n',
  }),
  // A download run as it arrives.
  firstThen(
    /\b(curl|wget)\b/,
    /\|\s*(sudo\s+)?((ba|z|da|k)?sh|python[\d.]*|node|perl|ruby)\b/,
    { ends: '\\n;&' }
  ),
  firstThen(/\b(ba|z|da|k)?sh\b/, /(<\(|\$\()\s*(curl|wget)\b/),
];

// Code that deletes files, in an interpreter's inline code (`python3 -c`,
// `node -e`, a heredoc on its stdin).
const DELETING_CODE =
  /\b(rmtree|remove_tree|removedirs|unlink(Sync)?|rmdir(Sync)?|rmSync|rm_r|rm_rf|rimraf)\b|\b(os|fs|fsp|promises|FileUtils)\.(remove|rm)\b|\bFile\.delete\b|['"]rm['"]\s*,/;

const CODE_INTERPRETER =
  /^(python[\d.]*|pypy[\d.]*|node|nodejs|deno|bun|perl|ruby|php)$/;

/**
 * Whether an interpreter runs code that is in the command: -c, -e and the
 * like, `-`, or no script at all (its stdin, a heredoc or a pipe).
 */
function runsInlineCode([name, ...args]: string[]): boolean {
  if (!CODE_INTERPRETER.test(name)) return false;
  return (
    args.every(arg => arg.startsWith('-')) ||
    args.some(
      arg =>
        arg === 'eval' || /^(-|-[a-zA-Z]*[ceEpr]|--eval|--print)$/.test(arg)
    )
  );
}

/** Whether a shell command deploys, spends or deletes, however it's written. */
function commandAlwaysAsks(command: string): boolean {
  const commands = shellCommands(command);
  // Nested deeper than shell-commands.ts opens: what runs can't be seen.
  if (!commands) return true;
  const texts = [command, ...commands.map(words => words.join(' '))];
  return (
    texts.some(text =>
      ALWAYS_ASK_COMMANDS.some(pattern => pattern.test(text))
    ) ||
    (DELETING_CODE.test(command) && commands.some(runsInlineCode))
  );
}

// One command for each of ALWAYS_ASK_COMMANDS: a prefix rule that any of
// them starts with ("Bash(git:*)" and git push --force) would let it through.
export const RISKY_COMMAND_EXAMPLES = [
  'wf release',
  'wf ship',
  'wf slack message x',
  'wf slack notify',
  'gh pr merge 1',
  'gh release create v1',
  'gh repo delete x',
  'gh pr comment 1',
  'gh issue create',
  'gh issue comment 1',
  'npm publish',
  'yarn publish',
  'pnpm publish',
  'docker push x',
  'kubectl apply -f x',
  'kubectl delete x',
  'kubectl rollout restart x',
  'terraform apply',
  'terraform destroy',
  'fly deploy',
  'rm -rf x',
  'git push --force',
  'git push origin +main',
  'git reset --hard',
  'git clean -fd',
  'git branch -D x',
  'git checkout -- .',
  'git restore .',
  'git stash clear',
  'find . -delete',
  'dd of=/dev/sda',
  'mkfs /dev/sda',
  'shred x',
  'wipefs -a /dev/sda',
  ...SQL_CLIENTS.map(client => `${client} "DELETE FROM x"`),
  'curl -X DELETE x',
  'curl --data x x',
  'python3 -c "import shutil; shutil.rmtree(\'x\')"',
];

// Tools whose every call deletes or spends, whatever their input.
const ALWAYS_ASK_TOOL =
  /(delete|remove|destroy|purchase|checkout|payment|transfer|deploy)/i;

// Interpreters, shells and package runners: given no script or package of
// their own, they run whatever follows.
const RUNS_WHAT_FOLLOWS =
  /^(python[\d.]*|pypy[\d.]*|node|nodejs|deno|bun|bunx|npx|pnpx|perl|ruby|php|osascript|pwsh|(ba|z|da|k|a|mk)?sh|fish|su)$/;

// Commands that run, fetch or send anything whatever comes first: find
// (-exec), a remote shell or copy, a raw socket, a download to any file.
const REACHES_ANYTHING = new Set([
  'find',
  'ssh',
  'scp',
  'sftp',
  'rsync',
  'nc',
  'ncat',
  'netcat',
  'socat',
  'telnet',
  'wget',
]);

/** Whether a command, followed by anything at all, is a whole shell. */
function wholeShell([name, ...args]: string[]): boolean {
  return (
    REACHES_ANYTHING.has(name) ||
    (RUNS_WHAT_FOLLOWS.test(name) && args.every(arg => arg.startsWith('-')))
  );
}

// Tools that send to other people, by a whole word of their name
// (send_email, post_message, sendMessage); list_messages only reads.
const SENDING_WORDS = new Set([
  'send',
  'post',
  'publish',
  'share',
  'reply',
  'message',
  'email',
  'sms',
  'tweet',
]);

// The run's own servers write to the user's own notes, so their
// reply_to_comment and note writes are covered by "Allow all".
const OWN_SERVERS = new Set(['notesgraph', 'run']);

// The profiles' tools that cost money, as the runner's ask names them.
const PAID_TOOLS: ReadonlySet<string> = new Set(
  Object.values(PROFILES).flatMap(profile =>
    profile.automation.tools
      .filter(tool => tool.paid)
      .map(tool => `mcp__automation__${tool.name}`)
  )
);

/** Whether an MCP tool ("mcp__gmail__send_email") always asks. */
function toolAlwaysAsks(tool: string): boolean {
  if (PAID_TOOLS.has(tool)) return true;
  const parts = tool.split('__');
  const name = parts.pop() ?? '';
  if (ALWAYS_ASK_TOOL.test(name)) return true;
  if (OWN_SERVERS.has(parts[1] ?? '')) return false;
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some(word => SENDING_WORDS.has(word));
}

/**
 * Whether a Claude Code permission rule ("Bash(ffmpeg:*)", "mcp__x__y")
 * would let through what always asks: a whole shell, a command that
 * deploys, spends, deletes or posts, or such a tool. A rule like that is
 * never granted up front (library/analysis.ts approvable).
 */
export function permissionAlwaysAsks(rule: string): boolean {
  const bash = /^Bash(?:\((.*)\))?$/.exec(rule.trim());
  if (bash) {
    const raw = (bash[1] ?? '').trim();
    // "x:*" and "x*" allow x followed by anything.
    const prefix = /(:\*|\*)$/.test(raw);
    const command = raw.replace(/:\*$/, '').replace(/\*+/g, ' ').trim();
    if (!command) return true;
    if (commandAlwaysAsks(command)) return true;
    if (!prefix) return false;
    // What it starts with, wrappers taken off: nothing left ("sudo:*",
    // "env:*", "timeout 60:*") is a whole shell too.
    const starts = shellCommands(command) ?? [];
    if (!starts.length || starts.some(wholeShell)) return true;
    return [command, ...starts.map(words => words.join(' '))].some(start =>
      RISKY_COMMAND_EXAMPLES.some(
        example => example === start || example.startsWith(`${start} `)
      )
    );
  }
  const tool = /^(mcp__[^(]+)/.exec(rule.trim())?.[1];
  return !!tool && toolAlwaysAsks(tool);
}

// A permission's detail is the tool input, which the page renders as a diff:
// clipped JSON no longer parses, so leave room for a whole file. jobs.ts and
// the runners cut it at this length.
export const MAX_DETAIL = 200_000;

/** A Bash permission's command; null when the detail may not hold all of it. */
function bashCommand(detail: string | null | undefined): string | null {
  if (!detail || detail.length >= MAX_DETAIL) return null;
  try {
    const command = (JSON.parse(detail) as { command?: unknown } | null)
      ?.command;
    return typeof command === 'string' ? command : null;
  } catch {
    return null;
  }
}

/**
 * Whether a permission (its "Allow <tool>?" text and the tool input as JSON)
 * deploys, spends, deletes or sends to other people, so "Allow all" and the
 * full level don't cover it. A Bash command that may have been cut, or that
 * can't be read, asks: the part that deletes may be the part we can't see.
 */
export function alwaysAsks(
  text: string,
  detail: string | null | undefined
): boolean {
  const tool = /^Allow (\S+)\?$/.exec(text.trim())?.[1] ?? '';
  if (!tool) return false;
  if (tool === 'Bash') {
    const command = bashCommand(detail);
    return command === null || commandAlwaysAsks(command);
  }
  return tool.startsWith('mcp__') && toolAlwaysAsks(tool);
}
