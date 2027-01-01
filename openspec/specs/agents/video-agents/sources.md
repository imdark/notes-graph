# video-agents: sources

## Code

- `packages/backend/server/src/plugins/registry/agent-profiles.ts`: the `video-editor` profile: `VIDEO_AUTOMATION` (setup step `video-use` and the tools `link_footage`, `inventory`, `transcribe`, `transcribe_hosted`, `timeline_view`, `save_edl`, `render`, `find_clips`, `save_clips`, `render_clips`, `grade`, `media_info`, `publish_pack`), `paidTool`, `SCRIBE_USD_PER_MIN`, `SCRIBE_MINUTES_SCRIPT`, `PAID_TOOLS` and `alwaysAsks`, the gates, the system prompt, and `WF_READ_SUBCOMMANDS` used by the terminal recorder.
- `packages/backend/server/src/plugins/registry/video-editor-scripts.ts`: `EDL_LINT_SCRIPT` (the cut-list check, `PAD_MS`, the silence threshold) and `CUT_REPORT_SCRIPT` (filmstrips, duration, loudness).
- `packages/backend/server/src/plugins/registry/video-editor-clips.ts`: the `find_clips` scoring, the `save_clips` checks and files, the `render_clips` crop, click following, framing lines and frame sheet, `CLIP_SECONDS`.
- `packages/backend/server/src/plugins/registry/media-profiles.ts`: the platform profiles, `profileOf`, `profileProblems`, `RENDER_PROFILE_PY` (the editor's render wrapper), `SHORT_SIDE_720`, the recorder viewports.
- `packages/backend/server/src/plugins/registry/video-maker.ts`: the `video-maker` profile: `HYPERFRAMES_TAG`, `HYPERFRAMES_VERSION`, the pinned skills, the setup steps `hyperframes` and `recorders`, the tools `hyperframes`, `preview`, `record_web`, `record_terminal`, `link_footage`, `media_info`, `publish_pack`, and the system prompt.
- `packages/backend/server/src/plugins/registry/video-publish.ts`: `PUBLISH_SCRIPT` (chapters, captions, the YouTube limits, the printed section) and the `publish_pack` tool of each profile.
- `packages/backend/server/src/plugins/registry/video-maker-scripts.ts`: `RECORD_WEB_SCRIPT` (`demoUrl`, `parseSteps`), `recordTerminalScript` (`allowedCommand`, `parseCommands`, `tape`), `HF_SCRIPT` (`checkArgs`, `withProfile`, `compositionInfo`, the preview branch).
- `packages/backend/server/src/plugins/registry/profile-requires.ts`: `withRequires` and the `tools` setup step that both profiles get first.
- `tools/plugin-template/video-editor/index.js`: the plugin: the three commands, the project note's sections, `ensureAgent`, `pickDevice`, `installAgent`, the panel with its device choice and project list.
- `tools/plugin-template/video-editor/manifest.json`: the plugin's id, version, permissions and command ids.
- `packages/frontend/core/src/modules/agents/services/agent-templates.ts`: the `video-editor` and `video-maker` templates and their step limits.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/agent-editor.tsx`: the two harness options, the `enable_video_maker` check and the cloud-device warning.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/index.tsx`: lists the video maker template only with the flag on.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the `video-editor` and `video-maker` model ids a remote agent runs as.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the `enable_video_maker` flag, off by default.
- `docs/reference/video-editor-agent.md`: the design note for the video editor; see Open questions.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/video-editor-render.spec.ts`: the render gates, the cut-list check (word edges, padding, hold, sources outside the footage folder, missing transcripts, malformed ranges, unlinked footage), the cut report, and a profile keeping both.
- `packages/backend/server/src/plugins/registry/__tests__/video-editor-clips.spec.ts`: `find_clips` ordering and click listing, `save_clips` files and refusals, `render_clips` checks, the 9:16 crop, click following, the caption check, one failing clip.
- `packages/backend/server/src/plugins/registry/__tests__/media-profiles.spec.ts`: renders with `reels`, `square` and `linkedin`, the too-long cut, the unknown profile, `fit` without a profile.
- `packages/backend/server/src/plugins/registry/__tests__/paid-tools.spec.ts`: the one paid tool and its price, "Allow all" not covering it, the estimate, the missing key, the refusal without approval, the model sent.
- `packages/backend/server/src/plugins/registry/__tests__/video-maker.spec.ts`: the profile and its skills, telemetry off, the device scripts, the terminal allow-list, the HyperFrames allow-list, demo mode and step parsing, profiles on init and render.
- `packages/backend/server/src/plugins/registry/__tests__/profile-requires.spec.ts`: the `tools` step first and the required commands of both profiles.
- `packages/backend/server/src/plugins/registry/__tests__/video-publish.spec.ts`: `publish_pack` in both profiles: chapter times, joining and names, captions moved to the cut, the text limits, a final of another cut, clips, refused chapters and captions.
- `tools/plugin-template/video-editor/index.spec.tsx`: the plugin's commands and panel, the project note, no open note, installing once, reusing an agent, the device pick.

## Related specs

- `agents/agent-definitions`: profiles, their setup and tools as `mcp__automation__<name>`, the `tools` step that installs missing commands, templates and harnesses.
- `agents/run-questions-and-approvals`: how a gated tool waits for "Approve", how a paid tool asks with its estimate, and "Allow all".
- `agents/agent-run-lifecycle`: starting, following and ending the run the video agents work in.
- `agents/run-review`: the artifacts a run uploads, which is how previews reach the person.
- `runners/runner-credentials-and-guards`: the runner side of asking before a paid tool and setting `PAID_APPROVED`.
- `apps/plugin-platform`: how the video editor plugin is loaded and what its permissions allow.
- `platform/feature-flags`: the `enable_video_maker` flag.
- `runners/runner-protocol`: the contract by which a device's runner receives a job with its profile's setup steps and tools.
- `runners/cloud-agent-runner`: the cloud runner, which the agent editor warns has no ffmpeg or Chrome for video.

## Requirements with no test

- Video editor profile and its setup: the `video-use` step itself; only the `tools` step and the required commands are tested.
- Linking footage for the editor.
- Local transcription.
- Hosted transcription is a paid tool: the failure when no footage is linked is not tested.
- Saving the cut list.
- Render outputs: the default paths are used by tests; the 40 MB rule, the 720p copy, `edl` and `subtitles` are not tested.
- Other editor tools.
- What a clip render reports: the framing lines and the silent-clip line are tested; the sheet of 8 frames is not.
- What a vertical clip shows: the 0.6 s pan and 0.15 s lead are checked through positions only; the silent audio track through the output text; a click log for a wider picture is not tested.
- Video maker profile and pinned HyperFrames: the version check in the setup step is not run by a test.
- Draft previews of a composition.
- Recording a web page: step parsing and the address check are tested; the recording itself, the file names and the frame rate are not.
- A failed step keeps what was filmed.
- Recording a terminal: the command checks and the tape are tested; the recording and the missing `vhs` failure are not.
- Footage and file facts for the maker.
- Publish section for a finished video: uploading the SRT file and writing the section into the note are instructions to the agent, not tested.
- Video agents in the agent editor.
- Installing the agent from the plugin: the notices are not tested; the device pick through this command is.
- Video editor panel.

## Open questions

- `docs/reference/video-editor-agent.md` is marked as a design. It lists a `footage` setup step, `pack` and `upload_artifact` automation tools and a `git pull --ff-only` in setup. The code has none of these: footage is linked by the `link_footage` tool, packing happens inside `transcribe`, uploads go through the run's own upload tool, and setup clones only when the folder is missing. Should the document be brought up to date or marked as history?
- The same document says the profile's allowed tools are the general allow-list plus `mcp__automation`. In the code the profile's allowed tools are the general list alone, and the cloud runner adds `mcp__automation` itself when a profile has tools (`tools/agent-runner/src/run-job.ts`). Whether the wf runner does the same is in the workflow repository and was not checked.
- The `video-editor` template's instructions in `agent-templates.ts` tell the agent to use a `pack` tool. The profile defines no such tool.
- `transcribe` is described to the agent as cached per clip. The caching is the pinned video-use helper's behaviour and nothing in this repository checks it.
- The plugin also lives under `tools/notesgraph-plugin-server/data/plugins/com.notesgraph.video-editor/0.1.0/`, with the same `index.js` today. Which copy is the source, and what keeps them the same?
- The wf runner is what runs a profile's setup steps and tools on a device. Its capability name in the workflow repository was not looked up, so it is not listed under Related specs.
- The maker's `preview` frame sheet holds 16 frames at one every 2 seconds, so it shows the first 32 seconds only. Is a longer video meant to be covered?
- The editor's `link_footage` accepts upper-case `.MP4`, `.MOV` and `.MKV` but not `.M4V` or `.WEBM`, while the clips tools accept any case. Should they agree?
