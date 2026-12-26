/**
 * The device-side helpers of the video-maker profile (video-maker.ts). The
 * setup step writes them into {cache}/video-maker, so whichever machine runs
 * the job has them without a checkout of this repo. They are kept as plain
 * Node ESM in raw strings: no backticks and no template placeholders inside,
 * so String.raw leaves them exactly as written.
 */

/**
 * Records a web page following a list of steps, as a 30 fps constant-frame
 * MP4 at 1920x1080 (a 1536x864 viewport at a 1.25 device scale, which is
 * the 125% zoom demo mode is laid out for), with a large visible cursor and
 * a clicks.json beside the video so a scene can zoom in on each click.
 *
 *   node record-web.mjs --steps '<json>' --out <file.mp4> [--url <start url>]
 *
 * A step is one of {goto}, {click}, {hover}, {type}, {press}, {scroll},
 * {wait}; selectors are Playwright's ("text=Projects", "[data-testid=x]").
 * NotesGraph is always opened in demo mode (?demo=1), so made-up notes are
 * what gets recorded, never the person's own.
 */
export const RECORD_WEB_SCRIPT = String.raw`import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { chromium } from 'playwright';

const argv = process.argv.slice(2);
const arg = name => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const fail = message => {
  console.error(message);
  process.exit(1);
};

const DEMO_HOSTS = ['app.notesgraph.com', 'notesgraph.com', 'localhost'];
const ACTIONS = ['goto', 'click', 'hover', 'type', 'press', 'scroll', 'wait'];

export function demoUrl(raw, base) {
  let url;
  try {
    url = new URL(raw, base);
  } catch {
    throw new Error('not a URL: ' + raw);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('only http(s) pages can be recorded: ' + raw);
  }
  if (DEMO_HOSTS.includes(url.hostname)) url.searchParams.set('demo', '1');
  return url.toString();
}

export function parseSteps(text) {
  let steps;
  try {
    steps = JSON.parse(text);
  } catch (err) {
    throw new Error('steps is not JSON: ' + err.message);
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error('steps must be a non-empty list');
  }
  if (steps.length > 200) throw new Error('at most 200 steps');
  return steps.map((step, i) => {
    const keys = step && typeof step === 'object' ? Object.keys(step) : [];
    const action = keys.find(key => ACTIONS.includes(key));
    if (!action) {
      throw new Error('step ' + (i + 1) + ' needs one of ' + ACTIONS.join(', '));
    }
    const value = step[action];
    if (action === 'wait' || action === 'scroll') {
      if (typeof value !== 'number' || !isFinite(value)) {
        throw new Error('step ' + (i + 1) + ': ' + action + ' takes a number');
      }
      if (action === 'wait' && (value < 0 || value > 30)) {
        throw new Error('step ' + (i + 1) + ': wait is 0 to 30 seconds');
      }
    } else if (typeof value !== 'string' || !value) {
      throw new Error('step ' + (i + 1) + ': ' + action + ' takes text');
    }
    return { action, value, beat: typeof step.beat === 'number' ? step.beat : 0.6 };
  });
}

// A cursor people can see: Playwright's own pointer is never drawn.
const CURSOR = [
  "addEventListener('DOMContentLoaded', () => {",
  "  const c = document.createElement('div');",
  "  c.id = '__video_cursor';",
  "  c.style.cssText = 'position:fixed;left:0;top:0;width:28px;height:28px;margin:-6px 0 0 -4px;z-index:2147483647;pointer-events:none;transition:transform .12s;' +",
  "    'background:no-repeat center/contain url(\"data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22><path d=%22M4 2l16 9-7 2-3 7z%22 fill=%22black%22 stroke=%22white%22 stroke-width=%221.5%22/></svg>\")';",
  "  document.body.appendChild(c);",
  "  addEventListener('mousemove', e => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);",
  "  addEventListener('mousedown', () => { c.style.transform = 'scale(.8)'; }, true);",
  "  addEventListener('mouseup', () => { c.style.transform = ''; }, true);",
  '});',
].join('\n');

async function main() {
  const out = arg('out');
  if (!out || !out.endsWith('.mp4')) fail('--out must name an .mp4 file');
  let steps;
  let start;
  try {
    steps = parseSteps(arg('steps') ?? '');
    start = demoUrl(arg('url') ?? 'https://app.notesgraph.com/');
  } catch (err) {
    fail(err.message);
  }

  const dir = path.dirname(path.resolve(out));
  const raw = path.join(dir, '.raw-' + path.basename(out, '.mp4'));
  rmSync(raw, { recursive: true, force: true });
  mkdirSync(raw, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1536, height: 864 },
    deviceScaleFactor: 1.25,
    // At the page's own size: a bigger canvas only pads it with grey. The
    // encode below scales it to 1920x1080.
    recordVideo: { dir: raw, size: { width: 1536, height: 864 } },
  });
  await context.addInitScript(CURSOR);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  // The video starts with the page; the clip starts once the app has drawn.
  const opened = Date.now();
  let began = opened;
  const clicks = [];
  let failed = null;

  try {
    await page.goto(start, { waitUntil: 'load', timeout: 60000 });
    await page
      .waitForFunction(() => (document.body?.innerText ?? '').trim().length > 80, null, { timeout: 30000 })
      .catch(() => console.log('note: the page showed little text after 30 s; recording anyway'));
    await page.waitForTimeout(800);
    began = Date.now();
    for (const [i, step] of steps.entries()) {
      const label = 'step ' + (i + 1) + ' (' + step.action + ')';
      try {
        if (step.action === 'goto') {
          await page.goto(demoUrl(step.value, page.url()), { waitUntil: 'domcontentloaded' });
        } else if (step.action === 'click' || step.action === 'hover') {
          const target = page.locator(step.value).first();
          await target.waitFor({ state: 'visible' });
          const box = await target.boundingBox();
          if (!box) throw new Error('not on screen: ' + step.value);
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          await page.mouse.move(x, y, { steps: 25 });
          if (step.action === 'click') {
            clicks.push({
              t: (Date.now() - began) / 1000,
              x: Math.round(x * 1.25),
              y: Math.round(y * 1.25),
              box: [box.x, box.y, box.width, box.height].map(v => Math.round(v * 1.25)),
              selector: step.value,
            });
            await page.mouse.down();
            await page.mouse.up();
          }
        } else if (step.action === 'type') {
          await page.keyboard.type(step.value, { delay: 60 });
        } else if (step.action === 'press') {
          await page.keyboard.press(step.value);
        } else if (step.action === 'scroll') {
          await page.mouse.wheel(0, step.value);
        } else if (step.action === 'wait') {
          await page.waitForTimeout(step.value * 1000);
        }
        await page.waitForTimeout(step.beat * 1000);
        console.log('ok   ' + label + ': ' + step.value);
      } catch (err) {
        failed = label + ': ' + String(err.message).split('\n')[0];
        break;
      }
    }
  } finally {
    await context.close();
    await browser.close();
  }

  const webm = readdirSync(raw).find(name => name.endsWith('.webm'));
  if (!webm) fail('the browser wrote no video');
  // A constant 30 fps: HyperFrames slows or cuts clips with a variable rate.
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-ss', ((began - opened) / 1000).toFixed(2), '-i', path.join(raw, webm),
    '-vf', 'scale=1920:1080:flags=lanczos,fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-an', out,
  ]);
  rmSync(raw, { recursive: true, force: true });
  const clicksFile = out.replace(/\.mp4$/, '.clicks.json');
  writeFileSync(clicksFile, JSON.stringify(clicks, null, 2));
  const seconds = execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', out,
  ]).toString().trim();
  console.log('wrote ' + out + ' (' + Number(seconds).toFixed(1) + ' s, 1920x1080, 30 fps) and ' + clicksFile + ' (' + clicks.length + ' clicks)');
  if (failed) fail('stopped at ' + failed + '; the video holds what came before it');
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main().catch(err => fail(String(err.stack || err)));
}
`;

/**
 * Records commands typed into a terminal with VHS, as an MP4. The agent
 * gives the commands, never a tape: a tape can type anything into a shell,
 * and the run's tools are allowed without asking. So each command must be a
 * read-only wf command (the same list the profiles let runs use freely), a
 * wf help screen, or clear, with no shell operators.
 *
 *   node record-terminal.mjs --commands '<json>' --out <file.mp4> [--title <text>]
 *
 * commands: ["wf --help", {"run": "wf task list", "wait": 3}]
 */
export const recordTerminalScript = (readCommands: string[]) =>
  String.raw`import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const READ = ` +
  JSON.stringify(readCommands) +
  String.raw`;

const argv = process.argv.slice(2);
const arg = name => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const fail = message => {
  console.error(message);
  process.exit(1);
};

// Words, paths, flags and quoted phrases; nothing a shell acts on.
const PLAIN = /^[A-Za-z0-9 ._:\/=@,+'"-]+$/;

export function allowedCommand(command) {
  const text = String(command).trim().replace(/\s+/g, ' ');
  if (!text) return 'an empty command';
  if (!PLAIN.test(text)) return 'shell operators or odd characters in: ' + text;
  if (text === 'clear') return null;
  const words = text.split(' ');
  if (words[0] !== 'wf') return 'only wf commands can be recorded: ' + text;
  const rest = words.slice(1);
  // A help screen: wf --help, wf help, or wf <subcommand words> --help.
  if (rest.length === 1 && (rest[0] === '--help' || rest[0] === 'help')) return null;
  if (rest.length > 1 && rest[rest.length - 1] === '--help' &&
      rest.slice(0, -1).every(word => /^[a-z][a-z-]*$/.test(word))) {
    return null;
  }
  const sub = rest.join(' ');
  if (READ.some(read => sub === read || sub.startsWith(read + ' '))) return null;
  return 'not a read-only wf command: ' + text;
}

export function parseCommands(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch (err) {
    throw new Error('commands is not JSON: ' + err.message);
  }
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('commands must be a non-empty list');
  }
  if (list.length > 30) throw new Error('at most 30 commands');
  return list.map(item => {
    const run = typeof item === 'string' ? item : item && item.run;
    const wait = item && typeof item.wait === 'number' ? item.wait : 2;
    const why = allowedCommand(run ?? '');
    if (why) throw new Error(why);
    if (wait < 0 || wait > 20) throw new Error('wait is 0 to 20 seconds');
    return { run: String(run).trim().replace(/\s+/g, ' '), wait };
  });
}

export function tape(commands, out) {
  const tick = String.fromCharCode(96);
  const lines = [
    'Output ' + JSON.stringify(out),
    'Set Shell "bash"',
    'Set FontSize 26',
    'Set Width 1920',
    'Set Height 1080',
    'Set Framerate 30',
    'Set Padding 40',
    'Set TypingSpeed 55ms',
    'Hide',
    'Type ' + tick + "export PS1='$ '; clear" + tick,
    'Enter',
    'Sleep 500ms',
    'Show',
  ];
  for (const command of commands) {
    lines.push('Type ' + tick + command.run + tick, 'Sleep 400ms', 'Enter', 'Sleep ' + command.wait + 's');
  }
  lines.push('Sleep 1s');
  return lines.join('\n') + '\n';
}

function main() {
  const out = arg('out');
  if (!out || !out.endsWith('.mp4')) fail('--out must name an .mp4 file');
  let commands;
  try {
    commands = parseCommands(arg('commands') ?? '');
  } catch (err) {
    fail(err.message);
  }
  try {
    execFileSync('vhs', ['--version'], { stdio: 'ignore' });
  } catch {
    fail('VHS is not installed on this machine and the run could not install it (see the tools step). Use a recording the person makes instead (link_footage).');
  }
  const file = path.resolve(out);
  mkdirSync(path.dirname(file), { recursive: true });
  const tapeFile = file.replace(/\.mp4$/, '.tape');
  const raw = file.replace(/\.mp4$/, '.vhs.mp4');
  writeFileSync(tapeFile, tape(commands, raw));
  execFileSync('vhs', [tapeFile], { stdio: 'inherit' });
  // VHS 2 writes 25 fps whatever the tape says; the other footage is 30.
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-r', '30', '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p', '-crf', '18', '-an', file], { stdio: 'inherit' });
  rmSync(raw, { force: true });
  console.log('wrote ' + file + ' (' + commands.length + ' commands, 1920x1080, 30 fps)');
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main();
}
`;

/**
 * Runs the pinned HyperFrames CLI through its skills' launcher with the
 * arguments as a list, never through a shell, and only the subcommands
 * that make and check a video on this machine. Signing in, hosted renders,
 * sharing, publishing and telemetry are refused: a run must not send the
 * person's work or usage anywhere they didn't ask for.
 *
 *   node hf.mjs --project <name> --args '<json list>'   (cwd: the run's video/ folder)
 *   node hf.mjs --project <name> --preview              (draft render + frame sheet)
 */
export const HF_SCRIPT = String.raw`import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = name => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const fail = message => {
  console.error(message);
  process.exit(1);
};

const ALLOWED = [
  'init', 'capture', 'info', 'compositions', 'timeline', 'docs', 'lint',
  'check', 'snapshot', 'keyframes', 'compare', 'audio', 'measure', 'catalog',
  'add', 'media-treatment', 'grade-compare', 'remove-background', 'tts',
  'transcribe', 'beats', 'normalize-audio', 'render', 'browser', 'doctor',
];
const REFUSED_FLAGS = /^--(cloud|share|publish|upload|docker)/;

export function checkArgs(args, { project }) {
  if (!Array.isArray(args) || args.length === 0) return 'args must be a non-empty list';
  if (!args.every(a => typeof a === 'string')) return 'every arg must be text';
  const [command] = args;
  if (!ALLOWED.includes(command)) {
    return 'not a local HyperFrames command here: ' + command + ' (allowed: ' + ALLOWED.join(', ') + ')';
  }
  const flag = args.find(a => REFUSED_FLAGS.test(a));
  if (flag) return 'refused: ' + flag + ' sends work off this machine';
  if (command === 'init' && args[1] !== project) {
    return 'init makes the project folder: pass the project name, init ' + project;
  }
  return null;
}

const project = arg('project') ?? '';
if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(project)) {
  fail('project must be a short lowercase name, like intro-polished');
}
const skills = process.env.HF_SKILLS;
if (!skills) fail('HF_SKILLS is not set (the tools set it)');
const launcher = path.join(skills, 'hyperframes', 'scripts', 'plugin-cli.mjs');
const root = process.cwd();
const dir = path.join(root, project);
const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' };

const hf = (args, cwd) =>
  spawnSync('node', [launcher, ...args], {
    cwd,
    env,
    stdio: 'inherit',
  }).status ?? 1;

if (argv.includes('--preview')) {
  if (!existsSync(dir)) fail('no project ' + project + ' yet: run init first');
  mkdirSync(path.join(dir, 'previews'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
  const full = path.join(dir, 'previews', 'draft-' + stamp + '.mp4');
  const small = path.join(dir, 'previews', 'preview-' + stamp + '.mp4');
  const sheet = path.join(dir, 'previews', 'frames-' + stamp + '.png');
  if (hf(['render', '--quality', 'draft', '-o', full], dir) !== 0) fail('the draft render failed');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', full, '-vf', 'scale=-2:720', '-c:v', 'libx264', '-crf', '26', '-c:a', 'aac', '-b:a', '128k', small]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', full, '-vf', 'fps=1/2,scale=480:-1,tile=4x4', '-frames:v', '1', sheet]);
  console.log('preview: ' + small);
  console.log('frame sheet (one frame every 2 s): ' + sheet);
  process.exit(0);
}

let args;
try {
  args = JSON.parse(arg('args') ?? '');
} catch (err) {
  fail('args is not JSON: ' + err.message);
}
const why = checkArgs(args, { project });
if (why) fail(why);
if (args[0] !== 'init' && !existsSync(dir)) fail('no project ' + project + ' yet: run init first');
process.exit(hf(args, args[0] === 'init' ? root : dir));
`;
