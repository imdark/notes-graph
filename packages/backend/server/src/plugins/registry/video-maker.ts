/**
 * The video-maker agent: makes a short video (an intro, a launch film, a
 * walkthrough) from a note's brief and script, with HyperFrames (HeyGen,
 * Apache-2.0), which turns HTML compositions into MP4 on the machine with
 * headless Chrome and FFmpeg. It records its own footage of the NotesGraph
 * web app (in demo mode) and of wf in a terminal, and sends each preview to
 * the person's phone as a question with the video attached, like the video
 * editor (agent-profiles.ts) whose rails it runs on.
 *
 * Mac first: the cloud runner's image has no FFmpeg or Chrome for this.
 * See "Intro video tools research (2026-12-25)" in NotesGraph for why
 * HyperFrames and not Remotion.
 */
import type { AgentSkill, Automation } from './agent-profiles';
import { MEDIA_PROFILE_LIST } from './media-profiles';
import {
  BREW_PATH,
  FFMPEG,
  type ToolRequirement,
  withRequires,
} from './profile-requires';
import {
  HF_SCRIPT,
  RECORD_WEB_SCRIPT,
  recordTerminalScript,
} from './video-maker-scripts';
import { makerPublishTool } from './video-publish';

/**
 * HyperFrames, pinned: its SKILL.md files are instructions the agent obeys,
 * and its CLI is what renders. The skills load from these URLs; the setup
 * step checks the same tag out for the references and launcher they name.
 */
export const HYPERFRAMES_REPO = 'https://github.com/heygen-com/hyperframes';
export const HYPERFRAMES_TAG = 'v0.10.75';
export const HYPERFRAMES_VERSION = '0.10.75';
const HYPERFRAMES_REF = '66d3055dbf854e28baa6567b6c9781dfc1a25957';

export const HYPERFRAMES_SKILLS: AgentSkill[] = [
  'hyperframes',
  'hyperframes-cli',
  'media-use',
  'hyperframes-registry',
].map(name => ({
  name,
  url: `https://raw.githubusercontent.com/heygen-com/hyperframes/${HYPERFRAMES_REF}/skills/${name}/SKILL.md`,
}));

const HF_DIR = '{cache}/hyperframes';
const TOOLS_DIR = '{cache}/video-maker';
// Pinned with the repo's own Playwright, so one browser build serves both.
const PLAYWRIGHT_VERSION = '1.58.2';

/** Where every tool starts: the CLI pinned, telemetry off, the run's video/. */
const ENV =
  `${BREW_PATH}; export HF_SKILLS="${HF_DIR}/skills" HF_VERSION="${HYPERFRAMES_VERSION}" ` +
  `HYPERFRAMES_NO_TELEMETRY=1 PLAYWRIGHT_BROWSERS_PATH="${TOOLS_DIR}/browsers"; ` +
  'mkdir -p {job_dir}/video && cd {job_dir}/video &&';

/** A file written by the setup step, from text that never meets a shell. */
/** A clip name: becomes a file under footage/, so no slashes or dots. */
const CHECK_NAME =
  'case "$ARG_NAME" in ""|*[!a-z0-9-]*) echo "name: lowercase letters, digits and - only"; exit 1;; esac; ';

const writeFile = (file: string, text: string) =>
  `printf '%s' '${Buffer.from(text).toString('base64')}' | base64 -d > "${file}"`;

export const VIDEO_MAKER_SYSTEM_PROMPT = `\
This is a video making run: you make a short video from the note you were
started from, with HyperFrames. Follow the /hyperframes skill (and
/hyperframes-cli, /media-use, /hyperframes-registry when it sends you there).
Here <SKILLS> is $HF_SKILLS (${HF_DIR}/skills): read the references there.

Run HyperFrames only through mcp__automation__hyperframes, never npx or the
shell. It runs the pinned release (${HYPERFRAMES_VERSION}) on this machine,
(its skills' plugin manifest pins it), in this run's video/<project>/ folder; pass the arguments as a list, e.g.
["check", "--json"]. Telemetry is off: skip the skill's usage note, and never
run events, feedback, auth, cloud, share or publish (the tool refuses them).

The note holds the brief. Read all of it first: what the video is for and who
watches it, the script (one beat per line, often grouped under a heading per
tool), and any Footage, Recording, Lexicon or Video log sections from earlier
runs. Continue from a Video log rather than starting again. Ask with
mcp__run__ask_user for what the note doesn't say and you need: the audience,
the length, voice or captions only. One short question at a time, with
options.

Pronunciation: HyperFrames' changelog-video skill writes each technical term
twice, a spoken form for the voice and a display form for captions. Do the
same. Use the note's Lexicon section; for each term not in it (product names
like wf or Gale, abbreviations), ask how it is said, then add it to the
Lexicon so the next run doesn't ask.

Footage, real screens only (never a mockup of the app):
- record_web records the NotesGraph web app, always in demo mode with
  made-up notes, at 30 fps, with a visible cursor. It writes
  a .clicks.json beside each video: use it to zoom in on each click. Plan
  the steps from what the script shows; if a selector misses, the tool says
  which step, and the video holds what came before.
- record_terminal records wf commands typed in a terminal (read-only ones and
  help screens only). Their output is the person's real data: prefer help
  screens and project lists, and say in the preview question what the
  recording shows.
- link_footage takes a folder of recordings the person made (Gale, their
  phone): ask for one when the script needs a screen you can't record.
Record into video/footage/; the compositions use the files from there.

Where it will be posted decides the frame. The profiles are
${MEDIA_PROFILE_LIST}.
If the note doesn't say, ask. Pass the profile to the recorders, to
hyperframes for init (it sets the frame size) and render, and to preview.
A render that is the wrong size, too long or too large for its profile
fails and says why: shorten the video, don't squeeze it. In shorts, keep text
out of the bottom third, which the apps cover. A second platform with
another frame is its own project.

Show, don't describe: after lint and check pass and you have read the
snapshots, run preview, upload the preview and the frame sheet with
mcp__run__upload_artifact, and ask with both keys as attachments and options
like ["Approve", "Revise"]. The person is on their phone. Revise and
preview again until they approve. If the note asks for more than one version
(say a polished cut and a raw one), make each its own project and send each
for approval.

When a version is approved: render it with ["render", "--quality",
"delivery", "-o", "final.mp4"] and its profile, check it with media_info (duration and size
match the composition's data-duration, data-width and data-height), upload it
and link it in the note's Deliverables section (create it at the end if
missing) with mcp__notesgraph (update_document). Over 100 MB, leave it on the
machine and give its path. Then append to the note's Video log a "## Session
N, <date>" section: what was made, the choices and why, what is left.
Finish with one line: what was delivered and where.

Publish section: for each version rendered as final.mp4, call publish_pack
with a title, a description and, when it is long enough for three, chapters
at the times its scenes start in the composition. Say only what the note or
the video says, in the video's language. If a voice speaks, make captions
first: ["transcribe", "final.mp4", "--dir", "captions", "--model",
"small.en"] (another language: "--model", "small", "--language", "<code>").
Keep that --dir: without it the composition's own captions are rewritten.
Correct captions/transcript.json where it misheard a word, writing Lexicon
terms in their display form and leaving the times alone, and pass it as
captions. Upload the SRT file the tool names, put its url in place of
SRT_URL, and write the section into the note as printed. Keep one Publish
section, each version under its own heading; a new final replaces its part.
This is text for the person to paste; never post it.
`;

/** The read-only wf commands record_terminal may type (agent-profiles.ts). */
/** What the video maker needs on the device; the run installs what is missing. */
export const VIDEO_MAKER_REQUIRES: ToolRequirement[] = [
  {
    command: 'node',
    also: ['npm', 'npx'],
    minVersion: '22.19',
    apt: 'nodejs',
    for: 'HyperFrames and the recorders',
  },
  FFMPEG,
  {
    command: 'python3',
    brew: 'python@3.12',
    apt: 'python3',
    for: 'the publish pack',
  },
  {
    command: 'vhs',
    for: 'recording wf in a terminal',
    // Only record_terminal needs it.
    optional: true,
  },
];

export function videoMakerAutomation(readCommands: string[]): Automation {
  return withRequires(VIDEO_MAKER_REQUIRES, {
    setup: [
      {
        name: 'hyperframes',
        // Only the skills folder: the CLI itself comes from npm, pinned.
        run:
          `${BREW_PATH}; d="${HF_DIR}"; if [ "$(git -C "$d" describe --tags 2>/dev/null)" != "${HYPERFRAMES_TAG}" ]; then ` +
          'rm -rf "$d" && mkdir -p "$(dirname "$d")" && ' +
          `git clone -q --depth 1 --filter=blob:none --sparse --branch ${HYPERFRAMES_TAG} ${HYPERFRAMES_REPO} "$d" && ` +
          'git -C "$d" sparse-checkout set skills; fi && ' +
          // The skills' plugin manifest pins the CLI to its own release, and the
          // launcher then refuses --cli-version: check it names ours.
          `grep -q '"version": "${HYPERFRAMES_VERSION}"' "$d/skills/.claude-plugin/plugin.json" || ` +
          `{ echo "the HyperFrames skills at $d are not ${HYPERFRAMES_VERSION}"; exit 1; } && ` +
          'export HYPERFRAMES_NO_TELEMETRY=1 && cd "$HOME" && node "$d/skills/hyperframes/scripts/plugin-cli.mjs" browser ensure && ' +
          `echo "HyperFrames ${HYPERFRAMES_VERSION} ready"`,
        timeout: 900,
      },
      {
        name: 'recorders',
        run:
          `${BREW_PATH}; d="${TOOLS_DIR}"; mkdir -p "$d" && cd "$d" && ` +
          `if [ "$(node -p 'try{require("playwright/package.json").version}catch{""}' 2>/dev/null)" != "${PLAYWRIGHT_VERSION}" ]; then ` +
          `printf '{"private":true,"type":"module"}' > package.json && npm install -s --no-audit --no-fund playwright@${PLAYWRIGHT_VERSION}; fi && ` +
          `PLAYWRIGHT_BROWSERS_PATH="$d/browsers" npx -y playwright@${PLAYWRIGHT_VERSION} install chromium >/dev/null && ` +
          `${writeFile('record-web.mjs', RECORD_WEB_SCRIPT)} && ` +
          `${writeFile('record-terminal.mjs', recordTerminalScript(readCommands))} && ` +
          `${writeFile('hf.mjs', HF_SCRIPT)} && ` +
          'mkdir -p {job_dir}/video/footage && ' +
          'echo "recorders ready"',
        timeout: 900,
      },
    ],
    tools: [
      {
        name: 'hyperframes',
        description:
          'Run the pinned HyperFrames CLI in video/<project>/ (init makes that folder). ' +
          'args is a JSON list such as ["init", "intro-polished"], ["lint"], ["check", "--json"], ' +
          '["snapshot", "--at", "1,4,8"], ["tts", "...", "-o", "voice.wav"] or ' +
          '["render", "--quality", "delivery", "-o", "final.mp4"]. Local commands only.',
        run: `${ENV} node ${TOOLS_DIR}/hf.mjs --project "$ARG_PROJECT" --args "$ARG_ARGS" --profile "\${ARG_PROFILE:-}"`,
        params: {
          project: {
            description:
              'The project folder under video/, a short lowercase name such as intro-polished.',
            required: true,
          },
          args: {
            description:
              'The command and its arguments, as a JSON list of strings.',
            required: true,
          },
          profile: {
            description: `For init and render, where the video will be posted: init makes the composition that size, render checks the file against the limits. One of: ${MEDIA_PROFILE_LIST}.`,
          },
        },
        timeout: 1800,
      },
      {
        name: 'preview',
        description:
          'Render a draft of the project and make a 720p preview MP4 plus a frame sheet ' +
          '(one frame every 2 s). Prints both paths, to upload with mcp__run__upload_artifact.',
        run: `${ENV} node ${TOOLS_DIR}/hf.mjs --project "$ARG_PROJECT" --preview --profile "\${ARG_PROFILE:-}"`,
        params: {
          project: {
            description: 'The project folder under video/.',
            required: true,
          },
          profile: {
            description: `Check size and length against where it will be posted. One of: ${MEDIA_PROFILE_LIST}.`,
          },
        },
        timeout: 1800,
      },
      {
        name: 'record_web',
        description:
          'Record the NotesGraph web app in demo mode (made-up notes) at 30 fps, ' +
          'with a visible cursor, into video/footage/<name>.mp4 plus <name>.clicks.json. ' +
          'steps is a JSON list; each step is one of {"goto": "/path"}, {"click": "<selector>"}, ' +
          '{"hover": "<selector>"}, {"type": "text"}, {"press": "Enter"}, {"scroll": 400}, ' +
          '{"wait": 1.5}, optionally with "beat" (seconds after it, default 0.6). Selectors are ' +
          'Playwright\'s: "text=Projects", "[data-testid=new-page-button]", "role=button[name=\\"New\\"]".',
        run:
          `${ENV} ${CHECK_NAME}node ${TOOLS_DIR}/record-web.mjs --steps "$ARG_STEPS" ` +
          '--out "footage/$ARG_NAME.mp4" ${ARG_URL:+--url "$ARG_URL"} --profile "${ARG_PROFILE:-}"',
        params: {
          name: {
            description:
              'File name for the clip, without extension, e.g. notes-graph-journal.',
            required: true,
          },
          steps: { description: 'The steps, as a JSON list.', required: true },
          url: {
            description:
              'Where to start (default https://app.notesgraph.com/).',
          },
          profile: {
            description: `The frame to record for (default landscape; the narrow ones show the narrow layout). One of: ${MEDIA_PROFILE_LIST}.`,
          },
        },
        timeout: 600,
      },
      {
        name: 'record_terminal',
        description:
          'Record wf commands typed in a terminal (30 fps) into ' +
          'video/footage/<name>.mp4 with VHS. commands is a JSON list of strings or ' +
          '{"run": "wf task list", "wait": 3}. Only read-only wf commands, wf help screens ' +
          'and clear; no shell operators.',
        run:
          `${ENV} ${CHECK_NAME}node ${TOOLS_DIR}/record-terminal.mjs --commands "$ARG_COMMANDS" ` +
          '--out "footage/$ARG_NAME.mp4" --profile "${ARG_PROFILE:-}"',
        params: {
          name: {
            description: 'File name for the clip, without extension.',
            required: true,
          },
          commands: {
            description: 'The commands, as a JSON list.',
            required: true,
          },
          profile: {
            description: `The frame to record for (default landscape). One of: ${MEDIA_PROFILE_LIST}.`,
          },
        },
        timeout: 600,
      },
      {
        name: 'link_footage',
        description:
          'Use recordings the person made: links the folder on this machine as ' +
          'video/footage/<name> and lists each clip with its duration, size and frame rate.',
        run:
          `${ENV} [ -d "$ARG_PATH" ] || { echo "not a folder on this machine: $ARG_PATH"; exit 1; }; ` +
          'n="${ARG_NAME:-recordings}"; case "$n" in *[!a-z0-9-]*) echo "name: lowercase letters, digits and -"; exit 1;; esac; ' +
          'rm -f "footage/$n" && ln -s "$ARG_PATH" "footage/$n" && ' +
          'for f in "footage/$n"/*; do case "$f" in *.mp4|*.MP4|*.mov|*.MOV|*.m4v|*.webm|*.png|*.jpg) ' +
          'echo "== $f"; ffprobe -v error -show_entries format=duration:stream=width,height,r_frame_rate -of default=nw=1 "$f" | tr "\\n" " "; echo;; esac; done',
        params: {
          path: {
            description: 'Absolute path of the folder holding the recordings.',
            required: true,
          },
          name: {
            description: 'Name for it under footage/ (default recordings).',
          },
        },
        timeout: 120,
      },
      {
        name: 'media_info',
        description:
          'Duration, size, frame rate and loudness (integrated LUFS) of a file under video/.',
        run:
          `${ENV} f="$ARG_PATH"; case "$f" in /*|*..*) echo "give a path under video/"; exit 1;; esac; ` +
          '[ -f "$f" ] || { echo "no such file: video/$f"; exit 1; }; ' +
          'ffprobe -v error -show_entries format=duration,size:stream=codec_type,width,height,r_frame_rate -of default=nw=1 "$f"; ' +
          'ffmpeg -nostats -i "$f" -af ebur128 -f null - 2>&1 | grep -E "^ +I:" | tail -1 || true',
        params: {
          path: {
            description:
              'The file, relative to video/, e.g. intro-polished/final.mp4.',
            required: true,
          },
        },
        timeout: 300,
      },
      makerPublishTool(ENV),
    ],
    teardown: [],
    cwd: '{job_dir}/video',
  });
}
