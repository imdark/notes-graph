# video-agents Specification

## Purpose

Two agent profiles that work on video on a person's own device. The video editor (`video-editor`) cuts linked footage by its transcript: it transcribes, saves a cut list (EDL), checks every cut against the spoken words, renders previews and finals, and cuts vertical teaser clips. The video maker (`video-maker`) composes videos with a pinned HyperFrames CLI and records web pages and terminal sessions as footage. Each tool is a shell command the runner exposes to the agent as `mcp__automation__<name>`, with its parameters passed as `$ARG_<NAME>`. A plugin and two agent templates start these agents from the app.

## Requirements

### Requirement: Video editor profile and its setup

The `video-editor` profile SHALL require `ffmpeg` and `python3`, work in the run's job folder and load the `video-use` skill at a pinned commit. Its setup runs the `tools` step, then `video-use` within 1,800 seconds: when the runner's cache has no video-use folder, it links a checkout at `~/code/video-use` that has the render helper, else clones the pinned commit; it then builds a Python environment. If the local transcription models cannot be installed, the step MUST still succeed, with a note.

#### Scenario: Tools come first

- **WHEN** the profile's setup steps are read
- **THEN** the first is `tools` and the required commands are `ffmpeg` and `python3`

#### Scenario: Local models fail to install

- **WHEN** the setup step cannot install the local transcription extras
- **THEN** it ends successfully and prints "note: local transcription models not installed; only transcribe_hosted (paid, needs ELEVENLABS_API_KEY) works here"

### Requirement: Linking footage for the editor

The editor's `link_footage` tool SHALL link the folder given as `path` into the run as `footage`, replacing an earlier link, and list its clips with their facts, counting files ending .mp4, .mov, .mkv, .m4v or .webm, then print "N clips". A `path` that is not a folder MUST fail with "not a folder on this machine: <path>", and a folder with no clip with "no video files (.mp4/.mov/.mkv/.m4v/.webm) in <path>". The `inventory` tool lists the linked clips again. Both are limited to 120 seconds.

#### Scenario: A folder with no video

- **WHEN** `link_footage` is called with a folder holding only text files
- **THEN** it fails with "no video files (.mp4/.mov/.mkv/.m4v/.webm) in" followed by the path

#### Scenario: Not a folder

- **WHEN** `link_footage` is called with a path that does not exist
- **THEN** it exits 1 with "not a folder on this machine:" followed by the path

### Requirement: Local transcription

The `transcribe` tool SHALL run the pinned skill's local transcriber over the `footage` folder, with no API key and no paid service, so that transcripts land under `edit/transcripts/`, then pack them into `edit/takes_packed.md` and print that file. It takes the optional parameters `num_speakers` and `language`, is not a paid tool, and is limited to 3,600 seconds.

#### Scenario: A transcription run

- **WHEN** `transcribe` runs with `language` set to `en`
- **THEN** the transcriber is called with that language, `edit/takes_packed.md` is written and its text is the end of the tool's output

### Requirement: Hosted transcription is a paid tool

`transcribe_hosted` SHALL be the only paid tool of the two profiles, priced at USD 0.20 per hour of audio. Its estimate prints, to four decimals, the minutes of the clips that have no transcript yet. While any such clip remains it MUST fail when the device has no API key for the service, so nobody is asked to approve nothing; with no footage linked it fails too. An approved call requests the model `scribe_v2` and packs whatever transcripts came back, even when a clip failed.

#### Scenario: The estimate shrinks as transcripts exist

- **WHEN** two clips of 1.5 minutes each have no transcript
- **THEN** the estimate is `3.0000` minutes, `1.5000` once one has a transcript, and `0.0000` once both have

#### Scenario: No API key

- **WHEN** the estimate runs on a device with no key for the service and two clips have no transcript
- **THEN** it exits non-zero with "ELEVENLABS_API_KEY not found"

#### Scenario: The request names the priced model

- **WHEN** an approved call runs with `num_speakers` 2
- **THEN** the request carries `model_id: scribe_v2` and `diarize: true`

### Requirement: A paid tool does not run unasked

The `transcribe_hosted` command MUST refuse to run unless the runner marks the call as approved with `PAID_APPROVED=1`, and a standing "allow all" answer MUST NOT cover it: the person is asked for this tool every time the rule applies.

#### Scenario: A runner that does not ask

- **WHEN** the command runs without `PAID_APPROVED=1`
- **THEN** it exits 1 with "not run: transcribe_hosted costs money and this device's runner can't ask first; update it" and sends nothing

#### Scenario: Allow all

- **WHEN** the person has answered "Allow all" and the agent calls `mcp__automation__transcribe_hosted`
- **THEN** the permission request is still shown, while `mcp__automation__transcribe` is covered

### Requirement: Saving the cut list

The `save_edl` tool SHALL write the cut list given as `json` to `edit/edl.json` only when it has `sources` whose paths are absolute and exist, and a non-empty `ranges` list in which every range ends after it starts and names one of the sources. On success it prints "saved <file>: N ranges, S s of picture". It does not check that a source is inside the footage folder; `render` does. It is limited to 60 seconds.

#### Scenario: A range that ends before it starts

- **WHEN** `save_edl` is given a range with `start` 5 and `end` 4
- **THEN** it fails and `edit/edl.json` is not replaced

### Requirement: Renders wait for the person's approval

The profile SHALL declare `mcp__automation__render` and `mcp__automation__render_clips` as gated tools that proceed only on the answer `Approve`, and the gates MUST stay in place at the read access level. The runner opens a gate for one call at a time, so the preview, each re-render and the final each need an approval, and the instructions SHALL tell the agent to make the call first and ask after it is refused.

#### Scenario: Render is gated

- **WHEN** the profile's gates are read
- **THEN** they are `mcp__automation__render` and `mcp__automation__render_clips`, each with the answer `Approve`

### Requirement: The cut list is checked before anything renders

Before rendering, the `render` tool SHALL check the cut list and render nothing when it fails, printing "EDL refused, nothing rendered" with every problem. It MUST refuse when no footage is linked, when a source is not an absolute existing path inside the `footage` folder (a clip that is itself a link there counts as inside), when a range is malformed, and when a range with sound has no transcript. A range whose loudest sample is under −60 dB counts as silent and needs none.

#### Scenario: Footage not linked

- **WHEN** `render` runs before `link_footage`
- **THEN** it prints "EDL refused, nothing rendered: no footage is linked. Call link_footage first" and writes no video

#### Scenario: A source elsewhere on the disk

- **WHEN** a range's source is a file outside the `footage` folder
- **THEN** the render is refused, naming the source as outside the footage folder

#### Scenario: Sound without a transcript

- **WHEN** a range of a clip with sound has no transcript
- **THEN** the render is refused and the message says to run `transcribe`

### Requirement: A cut never lands inside a word

The cut-list check MUST refuse a range whose start or end falls between the start and end of a transcribed word, naming the word and its times.

#### Scenario: Cutting into "hello"

- **WHEN** the transcript has "hello" at 1.0–1.4 s and a range starts at 1.2 s
- **THEN** the render is refused with `cuts inside "hello" (1.000-1.400)`

### Requirement: Padding around kept words

Each range edge SHALL leave 30 to 200 ms, both ends included, between itself and the nearest kept word, and a range outside that MUST be refused with a suggested range. A range with a non-empty `hold` text may exceed 200 ms, but not go under 30 ms. A range that keeps no words is not held to the padding. A passing check prints "EDL ok: N ranges, no word cut, padding within 30-200 ms or held, sources in footage/".

#### Scenario: Padding within the limits

- **WHEN** words run "hello" 1.0–1.4, "there" 1.5–2.0, "goodbye" 4.0–4.6 and the ranges are 0.95–2.08 and 3.9–4.7
- **THEN** the check passes

#### Scenario: Too little padding

- **WHEN** a range runs 0.99–2.02 around the same words, leaving 10 ms before and 20 ms after
- **THEN** the render is refused for both edges

#### Scenario: A pause kept on purpose

- **WHEN** a range ends 1,200 ms after "there" and carries `hold: "let the laugh land"`
- **THEN** the check passes and notes `holds 1200 ms after "there"`

### Requirement: Render outputs

`render` SHALL render `edit/edl.json`, or the file named by `edl`, to `edit/preview.mp4` when `preview` is 1 and `edit/final.mp4` otherwise, unless `output` names another path, within 3,600 seconds. `subtitles` 1 builds and burns subtitles. A preview larger than 40 MB (41,943,040 bytes) also gets a copy with a 720-pixel short side, named as the output with `.720p.mp4` in place of its extension, which is the one to upload. `fit` given without `profile` MUST fail with "fit needs a profile".

#### Scenario: A large preview

- **WHEN** a preview render to `edit/preview.mp4` comes out at 60 MB
- **THEN** `edit/preview.720p.mp4` is written and the output says "preview over 40 MB; upload the 720p copy:"

#### Scenario: Fit alone

- **WHEN** `render` is called with `fit=pad` and no `profile`
- **THEN** it fails with "fit needs a profile"

### Requirement: Cut report after a render

After a render the tool SHALL print a report: one filmstrip image per cut at `edit/verify/<name>_cut_NN.png` showing 1.5 s either side, the rendered length against the cut list's (marked CHECK when they differ by more than 0.1 s plus 0.05 s per range), and loudness against a target of −14 LUFS and −1 dBFS true peak (marked CHECK when more than 1 LU from the target or when the peak is above −0.5 dBFS). A problem in the report, or the report failing, MUST NOT fail the render.

#### Scenario: A good two-range cut

- **WHEN** a two-range cut list renders
- **THEN** the output lists one filmstrip for the cut, the duration line and the loudness line, and the exit code is 0

#### Scenario: A render that is off

- **WHEN** a cut list of 1.93 s renders to 0.40 s at −20.0 LUFS and the filmstrip cannot be drawn
- **THEN** the cut line says "NO FILMSTRIP", the duration and loudness lines carry CHECK, and the exit code is 0

#### Scenario: A single range

- **WHEN** the cut list has one range
- **THEN** the filmstrip section reads "none: the EDL is a single range"

### Requirement: Platform profiles

The platform profiles SHALL be: `landscape` 1920×1080 with no limits; `shorts` (alias `reels`) 1080×1920, at most 180 s and 300 MB; `square` 1080×1080, at most 180 s and 300 MB; `linkedin` 1920×1080, at most 600 s and 5,000 MB, where 1 MB is 1,000,000 bytes. An unknown name MUST fail with "unknown profile: <name> (use one of …)".

#### Scenario: A file just over the limit

- **WHEN** a 1080×1920 file of 180 s and 301,000,000 bytes is checked against `shorts`
- **THEN** it does not fit, while the same file at 300,000,000 bytes fits

#### Scenario: An unknown profile

- **WHEN** a render names the profile `toString`
- **THEN** it fails with "unknown profile"

### Requirement: A profile on the editor's render

With `profile` set, the editor's `render` MUST refuse a cut longer than the profile allows before rendering anything, fit the picture to the profile's frame by `fit` (`crop`, the default, or `pad`; anything else fails with "unknown fit"), check the frame size and length of the result, and check the file size on the final only. The cut-list check and the cut report still run.

#### Scenario: A cut too long for shorts

- **WHEN** a 200-second cut is rendered with profile `shorts`
- **THEN** it is refused with "runs 200.00 s, shorts takes at most 180 s: cut 20.00 s or use another profile"

#### Scenario: A square preview, padded

- **WHEN** a preview renders with profile `square` and `fit=pad`
- **THEN** `edit/preview.mp4` is 1080×1080, the picture is padded, and the output says "the file size is checked on the final"

#### Scenario: A final for reels

- **WHEN** a final renders with profile `reels`
- **THEN** `edit/final.mp4` is 1080×1920, cropped to fit

#### Scenario: An unknown profile on render

- **WHEN** `render` is called with profile `vine`
- **THEN** it fails with "unknown profile: vine"

### Requirement: Other editor tools

The editor SHALL also offer `timeline_view` (a picture of one source between `start` and `end`, written under `edit/verify/`, 300 s), `grade` (a colour grade of `input` to `output` by `preset` or `filter`, 1,800 s) and `media_info` (the facts of one file, 600 s).

#### Scenario: Looking at a stretch of a clip

- **WHEN** `timeline_view` is called with a source, `start` 10 and `end` 20
- **THEN** a PNG for that stretch is written under `edit/verify/`

### Requirement: Finding teaser passages

`find_clips` SHALL list passages of the transcripts that start and end between sentences, `count` of them (default 8, 1 to 30), each between `min_s` (default 12) and `max_s` (default 45) seconds within 3 to 180, best first and not overlapping. A passage opening with a question, a number, strong words or "you" ranks higher; one that leans on what came before ranks lower. For a source with a click log beside it, it also prints up to 60 of the clicks.

#### Scenario: A hook beats a continuation

- **WHEN** one passage opens "Why do most backups fail" and another opens by leaning on the sentence before it
- **THEN** the passage with the question is listed first

#### Scenario: What it prints can be rendered

- **WHEN** the ranges `find_clips` prints are saved as clips
- **THEN** they pass the same cut-list check `render_clips` makes

### Requirement: Saving teaser clips

`save_clips` SHALL take 1 to 30 clips, each with a unique name of at most 41 lowercase letters, digits and hyphens and non-empty ranges whose `source` is a clip's name in `footage` without its extension. It writes one cut list per clip at `edit/clips/<name>/edl.json` with aspect 9:16, plus `edit/clips/clips.txt` naming the set, which replaces the set saved before. With any problem it MUST save nothing and print "Nothing saved. Fix these:" with each one. A clip over 60 s is saved with a note.

#### Scenario: A later save replaces the set

- **WHEN** clips `one` and `two` are saved and then `two` alone
- **THEN** `edit/clips/clips.txt` holds only `two`

#### Scenario: Bad clips

- **WHEN** a set holds a clip named `../out`, the name `good` twice, a range from a source `gone`, a range ending where it starts, a `crop` of 1.5 and a clip with no ranges
- **THEN** it exits 1, every one of these problems is listed and no `edit/clips` folder is written

### Requirement: Rendering teaser clips

`render_clips` SHALL render the clips named in `names`, or all saved ones, to `edit/clips/<name>/<name>.mp4` at 1080×1920, or `<name>-preview.mp4` at 720×1280 with `preview` 1. It MUST check every named clip's cut list first and render none when one fails, refuse names that are not in the saved set, and refuse `subtitles` before any work when the device's ffmpeg cannot burn them. One clip that fails while rendering does not stop the others.

#### Scenario: No clips saved

- **WHEN** `render_clips` runs before `save_clips`
- **THEN** it fails with "no clips are saved. Call save_clips first"

#### Scenario: One clip cuts into a word

- **WHEN** one of two clips has a range that cuts into a word
- **THEN** the output says "No clip was rendered" and neither file exists

#### Scenario: One render fails

- **WHEN** the render of clip `one` fails and clip `two` succeeds
- **THEN** `two` is rendered and the output ends with "Failed to render: one"

#### Scenario: A name that was not saved

- **WHEN** clips `one` and `two` are saved and `render_clips` is called with `names` set to `three`
- **THEN** it fails with "no saved clip three. There are: one two"

#### Scenario: Captions the device cannot burn

- **WHEN** `render_clips` is called with `subtitles` 1 on a device whose ffmpeg has no subtitles filter
- **THEN** it exits 1 saying the ffmpeg "was built without libass" and no clip file is written

### Requirement: What a clip render reports

For each clip it renders, `render_clips` SHALL print the rendered file with its frame size (marked CHECK when it is not the expected size), one "framing of range N" line saying how each range was framed, the path of a sheet of 8 frames across the clip at `<output>-frames.png`, and then the same cut report as `render`, with filmstrips under `edit/clips/<name>/verify/`. When every range's source has no sound it MUST say the whole clip is silent and that the loudness CHECK is expected.

#### Scenario: A silent screen recording

- **WHEN** a clip made of one range of a recording with no sound and a click log is rendered
- **THEN** the output says "range 1: follows the click log, 2 moves; the source has no sound" and "the whole clip is silent: the loudness CHECK below is expected, nothing to fix"

### Requirement: What a vertical clip shows

Each range of a clip SHALL be cropped to 9:16 at full height. A numeric `crop` between 0 and 1 holds that position. With `crop` "auto" and a click log for the source, the view stays still unless a click falls in the outer 20% of it, then pans for 0.6 s to arrive 0.15 s before the click. With no click log, or one made for a wider picture, the crop is centred. A source already 9:16 or narrower keeps its full width, and a silent source gets a silent audio track.

#### Scenario: Centre and a named crop

- **WHEN** a 1920×1080 source is cut with no crop named and then with a crop at the right edge
- **THEN** the crop filters are `crop=606:1080` centred and `crop=606:1080:1314.0:0`

#### Scenario: Following clicks

- **WHEN** a 1920-wide source has clicks at x 300 (1 s), 400 (12 s), 1000 (14 s), 1050 (17 s), 1900 (19 s) and 100 (40 s), and the clip runs 10–20 s
- **THEN** the view's left edge is 0 until after 13.2 s, 697 at 14 s and 17 s, and 1314 at 19 s and 20 s

### Requirement: Video maker profile and pinned HyperFrames

The `video-maker` profile SHALL require Node 22.19 or newer, `ffmpeg` and `python3`, with `vhs` optional, and pin HyperFrames to version 0.10.75 for both its skills and its CLI. After the `tools` step, setup runs two steps limited to 900 seconds each: `hyperframes` fetches the skills at the release tag and MUST fail when they are not that version, and `recorders` installs the page recorder and writes the device scripts. Every tool runs with `HYPERFRAMES_NO_TELEMETRY=1`.

#### Scenario: Required tools

- **WHEN** the profile's requirements are read
- **THEN** they are `node`, `ffmpeg` and `python3` as required and `vhs` as optional, and the first setup step is `tools`

#### Scenario: Skills of another version

- **WHEN** the fetched skills' manifest names a version other than 0.10.75
- **THEN** the setup step fails with "the HyperFrames skills at <folder> are not 0.10.75"

#### Scenario: Telemetry is off

- **WHEN** any of the profile's tool commands is read
- **THEN** it sets `HYPERFRAMES_NO_TELEMETRY=1` and the pinned CLI version

### Requirement: The HyperFrames tool stays on the machine

The `hyperframes` tool SHALL run the CLI in the run's `video/<project>/` folder with `args` given as a JSON list of strings, within 1,800 seconds. The project name is at most 41 lowercase letters, digits and hyphens. Only local subcommands are allowed (among them init, lint, check, snapshot, render, add, tts, transcribe, doctor), and any flag starting `--cloud`, `--share`, `--publish`, `--upload` or `--docker` MUST be refused. `init` must name the project, and no other command runs before it.

#### Scenario: Commands that leave the machine

- **WHEN** the args are `["share"]`, `["auth", "login"]` or `["feedback", "--rating", "5"]`
- **THEN** each is refused with "not a local HyperFrames command here"

#### Scenario: A cloud render

- **WHEN** the args are `["render", "--cloud"]`
- **THEN** it is refused with "refused: --cloud sends work off this machine"

#### Scenario: No project yet

- **WHEN** `["lint"]` runs for project `intro` before `init`
- **THEN** it fails with "no project intro yet: run init first"

#### Scenario: Init into another folder

- **WHEN** the args are `["init", "../elsewhere"]` for project `intro`
- **THEN** it is refused with "init makes the project folder: pass the project name, init intro"

### Requirement: A profile on init and render

With `profile` set, `hyperframes` SHALL add the matching `--resolution` to `init` (`portrait` for shorts and reels, `square`, `landscape` otherwise) and, on `render`, require an output file, refuse `--background`, `--batch` and `--resolution`, check the composition's stated size and length before rendering and the file after. A profile on any other subcommand MUST be refused.

#### Scenario: Init for reels

- **WHEN** the args are `["init", "intro"]` with profile `reels`
- **THEN** the CLI runs `init intro --resolution portrait`

#### Scenario: A landscape composition rendered as shorts

- **WHEN** a composition stating 1920×1080 and 200.5 s is rendered with profile `shorts`
- **THEN** it is refused with two problems, the frame and the length

#### Scenario: A profile on lint

- **WHEN** the args are `["lint"]` with profile `shorts`
- **THEN** it is refused, saying a profile is for init and render

### Requirement: Draft previews of a composition

The `preview` tool SHALL render a draft of the project to `previews/draft-<stamp>.mp4`, a copy with a 720-pixel short side at `previews/preview-<stamp>.mp4`, and a sheet `previews/frames-<stamp>.png` holding one frame every 2 seconds up to 16 frames, within 1,800 seconds. The stamp is the UTC time to the minute. With `profile` set, the composition's stated size and length are checked before the draft and the draft's frame and length after, and a misfit MUST fail; its file size is not checked.

#### Scenario: A preview of a project

- **WHEN** `preview` runs for project `intro`
- **THEN** the three files appear under `video/intro/previews/` with the same stamp

### Requirement: Recording a web page

`record_web` SHALL film a browser following `steps`, a JSON list of 1 to 200 steps, each one of goto, click, hover, type, press, scroll or wait (0 to 30 s), with a pause after each step of 0.6 s unless `beat` says otherwise. Only http and https pages are recorded. It writes `video/footage/<name>.mp4` at 30 frames per second in the profile's frame size, default `landscape`, and `<name>.clicks.json` beside it with each click's time, position and target, within 600 seconds.

#### Scenario: Steps are parsed

- **WHEN** the steps are `[{"click": "text=Projects", "beat": 1}, {"wait": 2}]`
- **THEN** they become a click with a 1 s pause and a 2 s wait with a 0.6 s pause

#### Scenario: Bad steps

- **WHEN** the steps are `[]`, `[{"eval": "x"}]`, `[{"wait": 90}]` or `[{"click": ""}]`
- **THEN** each is refused: "non-empty", "needs one of", "0 to 30", "takes text"

#### Scenario: Not a web page

- **WHEN** the address is a `file:` or `javascript:` URL
- **THEN** it is refused with "only http(s) pages can be recorded"

### Requirement: The product is filmed in demo mode

When `record_web` opens an address whose host is the product's app host, the product's site host or `localhost`, at the start or in a `goto` step, it MUST set `demo=1` on the address, replacing any other value, so real notes are not filmed. With no `url` it starts at the product's app. Any other host, a numeric loopback address included, is opened as given.

#### Scenario: The product's app

- **WHEN** a step goes to the product's workspace page with `?demo=0`
- **THEN** the page is opened with `?demo=1`

#### Scenario: Another site

- **WHEN** the address is `https://example.com/a`
- **THEN** it is opened unchanged

### Requirement: A failed step keeps what was filmed

When a step of `record_web` fails, the recording MUST stop there, keep the video of the steps before it, and exit non-zero naming the step.

#### Scenario: The third step cannot find its target

- **WHEN** step 3 of 5 times out
- **THEN** the output says "stopped at step 3" with the reason, then "the video holds what came before it", and the exit code is 1

### Requirement: Recording a terminal

`record_terminal` SHALL type `commands`, a JSON list of 1 to 30 items, each a string or `{run, wait}` with `wait` from 0 to 20 s (default 2), into a recorded terminal and write `video/footage/<name>.mp4` at 30 frames per second, within 600 seconds. Only `clear`, the wf help screens and read-only wf subcommands may be typed, and text with shell operators MUST be refused. On a device without `vhs` it fails, saying to use a recording the person makes.

#### Scenario: Allowed commands

- **WHEN** the commands are `wf --help`, `wf task list`, `wf notes find "intro video"`, `wf start --help` and `clear`
- **THEN** all are accepted

#### Scenario: Commands that change something

- **WHEN** the commands are `wf task create x` or `wf start PERSONAL-1`
- **THEN** each is refused with "not a read-only wf command"

#### Scenario: Not a wf command

- **WHEN** a command is `rm -rf build`
- **THEN** it is refused with "only wf commands can be recorded"

#### Scenario: Shell operators

- **WHEN** a command is `wf task list; rm -rf ~`, `wf task list | sh` or `wf notes read $(whoami)`
- **THEN** it is refused with "shell operators or odd characters in"

#### Scenario: Waits

- **WHEN** the commands are `["wf --help", {"run": "wf status", "wait": 3}]`
- **THEN** the first waits 2 s and the second 3 s

### Requirement: Footage and file facts for the maker

The maker's `link_footage` SHALL link a folder on the device as `video/footage/<name>` (default `recordings`; lowercase letters, digits and hyphens) and list its video and image files within 120 seconds, failing with "not a folder on this machine: <path>" otherwise. Its `media_info`, limited to 300 seconds, takes a path under `video/` and MUST refuse an absolute path or one containing `..` with "give a path under video/", and a missing file with "no such file: video/<path>".

#### Scenario: A path outside the run

- **WHEN** `media_info` is called with `/etc/hosts` or `../x.mp4`
- **THEN** it answers "give a path under video/"

### Requirement: Publish section for a finished video

Both profiles SHALL offer `publish_pack`, which takes a `title` and a `description`, prints a "Publish" section as Markdown (title, description with chapter lines, captions link) and writes captions as `<video>.srt` beside the final render, within 120 seconds. It needs no approval, costs nothing and MUST NOT post anything. The instructions tell the agent to call it after the approved final render, upload the SRT file and write the section into the note, replacing an earlier one.

#### Scenario: Nothing was said

- **WHEN** the video has no spoken words
- **THEN** the section says "Captions: none", no SRT file is written, and a note gives the reason

### Requirement: Title and description YouTube accepts

`publish_pack` SHALL refuse a title over 100 characters, a description that is over 5,000 bytes with its chapters, `<` or `>` in either, and a description that already has chapter times.

#### Scenario: A title that is too long

- **WHEN** the title has 101 characters
- **THEN** it fails with "the title has 101 characters, YouTube takes 100" and no section is printed

### Requirement: Chapters YouTube accepts

Chapters SHALL start at 0:00, be listed in order in whole seconds, and number at least 3 of at least 10 seconds each. A shorter chapter is joined to the one before it, and a short first one to the next, each with a printed note. With fewer than 3 left, the description has no chapter lines and a note says why.

#### Scenario: A short closing chapter

- **WHEN** chapters start at 0, 20, 40 and 60 s in a 65 s video
- **THEN** the lines are for 0:00, 0:20 and 0:40, and a note says the last is part of the third

#### Scenario: Too few chapters

- **WHEN** the cut has two beats
- **THEN** no chapter lines are added and a note says YouTube needs 3

### Requirement: The editor's captions come from the cut

For the video editor, captions SHALL be the transcripts' words moved to where the cut plays them, at most two lines of 42 characters, with no cue shared by two speakers.

#### Scenario: Words from a later take played first

- **WHEN** the first range is 100 to 112 s of the source and a word is spoken at 100.1 s
- **THEN** its caption starts at 0.1 s

### Requirement: The editor's chapters come from the cut

For the video editor, `publish_pack` SHALL take a chapter from each beat of the EDL at the time it plays in the final render, and name it from `titles` (an object of beat to name) or the beat itself. Ranges in a row with one name are one chapter, and a range with no beat belongs to the one before. It MUST refuse a final render whose length does not match the EDL. `clip` makes the section for one teaser, under its own heading.

#### Scenario: A final of another cut

- **WHEN** the final runs 50 s and the EDL's ranges add up to 67 s
- **THEN** it fails, saying the final was rendered from another cut

#### Scenario: A name for a beat that is not there

- **WHEN** `titles` names "Outro" and no range has that beat
- **THEN** it fails and lists the beats the EDL has

### Requirement: The maker's chapters and captions are given

For the video maker, `publish_pack` SHALL take `chapters` (a JSON list of `start` and `title`) and `captions`, a transcript or an SRT file in the project folder, and use the final render `final.mp4` unless `video` names another. Chapters MUST start at 0, go up and start before the video ends. A captions file that is missing, outside the project folder, out of order or longer than the video is refused, never dropped.

#### Scenario: Captions of a longer version

- **WHEN** an SRT file runs to 70 s and the video is 60 s
- **THEN** it fails with "they are of another version"

#### Scenario: Neither is given

- **WHEN** it is called without `chapters` and `captions`
- **THEN** the section has the title and description only, and two notes say what was not given

### Requirement: Video agents in the agent editor

The agent editor SHALL offer the harness "Video editor (video-use)" and a `video-editor` template with a limit of 80 steps. The harness "Video maker (HyperFrames)" and the `video-maker` template (120 steps) are offered only while the flag `enable_video_maker` is on; an agent already saved as a video maker keeps its option. When a video agent's device is the cloud runner, the editor MUST warn that the server's runner has no ffmpeg or Chrome for video and to pick a Mac.

#### Scenario: Flag off

- **WHEN** `enable_video_maker` is off and a new agent is made
- **THEN** "Video maker (HyperFrames)" is not among the harnesses and its template is not listed

#### Scenario: Cloud device

- **WHEN** a video editor agent is set to run on the cloud device
- **THEN** the warning about ffmpeg and Chrome is shown

### Requirement: Video editor plugin

The plugin `com.notesgraph.video-editor` SHALL add the commands `video-editor:new-project`, `video-editor:install-agent` and `video-editor:edit-current`, and a panel "Video editor". The first creates a note titled "Video: new project" with the sections Footage, Brief, Edit log, Cuts and Deliverables. The last starts a run of the video editor agent on the open note, installing the agent once and reusing one the workspace has. Without an open note it MUST only say "Open a project note first".

#### Scenario: No open note

- **WHEN** `video-editor:edit-current` runs with no note open
- **THEN** a notice titled "Open a project note first" shows and no run starts

#### Scenario: The agent exists already

- **WHEN** the workspace already has an agent on the `video-editor` model
- **THEN** that agent is used and none is installed

### Requirement: Which device the plugin gives the agent

When the plugin installs the video editor agent, it SHALL set the agent's device to the one stored as chosen in its panel. With none stored it uses the only device when there is one, else the first device that is not `cloud`, and then MUST tell the person which device it picked. With no device at all the agent is installed without one. An agent that already exists keeps its device.

#### Scenario: Cloud and a laptop, none chosen

- **WHEN** the devices are `cloud` and a laptop, none is stored, and the agent is installed
- **THEN** the agent is installed on the laptop and a notice titled "Video editor runs on <device>" shows

#### Scenario: A stored choice

- **WHEN** a device is stored as chosen and the agent is installed
- **THEN** the agent is installed on that device and no notice about a pick shows

### Requirement: Installing the agent from the plugin

The command `video-editor:install-agent` SHALL install the video editor agent from the `video-editor` template when the workspace has no agent on the `video-editor` model, and show a notice titled `Installed "<agent name>"`, or `"<agent name>" is already installed` when one exists. The notice names the agent's device, or says "No device chosen yet: pick one in Settings → Agents." A failure MUST show "Could not install the Video editor agent" with the reason.

#### Scenario: Already installed

- **WHEN** the command runs in a workspace that has an agent named "Video editor" on the `video-editor` model
- **THEN** no agent is installed and the notice is titled `"Video editor" is already installed`

### Requirement: Video editor panel

The "Video editor" panel SHALL offer a "Runs on" choice of the workspace's devices, with "Pick a device when installing" for none, and store the choice for the plugin. It has the buttons "New project" and "Edit this video", and lists under "Projects" the notes whose title starts with "Video:", most recently changed first, each with an "Edit" button that starts a run on that note. With no such note it says `No project notes yet (titles starting with "Video:").`

#### Scenario: A project note in the list

- **WHEN** the workspace has notes titled "Video: launch film" and "Meeting notes"
- **THEN** the panel lists only "Video: launch film", and its "Edit" button starts a run of the video editor agent on it

#### Scenario: Starting a run

- **WHEN** a run is started from the panel or from `video-editor:edit-current`
- **THEN** a notice titled "Run started" shows, or "Could not start the edit" with the reason when it fails
