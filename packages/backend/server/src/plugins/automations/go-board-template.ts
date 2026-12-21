/**
 * Go boards from photos and videos, as an automation for a wf device (a
 * Mac). Run from a line holding a photo or video of a Go board, it
 * downloads the file, reads the board with go-ai's detection (its
 * board_detect and video reader, imported from go-ai's own folder and
 * Python, which it does not change), and writes the result under the line
 * as an sgf code block, which the editor shows as a board.
 *
 * What NotesGraph adds to go-ai lives here, in READ_BOARD_PY: the smoothing
 * of a video's per-frame readings for any board size (go-ai's
 * segment_periods assumes 19×19) and the SGF it writes, one setup node per
 * position.
 *
 * Tested by running it under node against a fake sh, fetch and server
 * (__tests__/go-board-template.spec.ts). Keep the code free of template
 * literals and backticks: it is embedded in String.raw below.
 */

/** The reader the automation writes to the device and runs with go-ai's Python. */
export const READ_BOARD_PY = String.raw`"""Read a Go board from an image or a video into SGF, for a NotesGraph
automation. Uses go-ai's board detection (goai.video.board_detect and the
video reader in goai.video.pipeline) without changing go-ai: run it with
go-ai's Python, from go-ai's folder (its stone classifier's weights are
found from there), with go-ai's src on the path.

    python read_board.py <file> [--fps 0.5] [--max-positions 60]

Prints one JSON object: {"kind", "size", "positions", "sgf", "notes"}.
A video becomes one SGF node per position it shows for a while (flicker
smoothed out first), each a setup of the stones added and removed since
the one before, its comment the time it was on screen.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np

VIDEO_SUFFIXES = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"}
LETTERS = "abcdefghijklmnopqrs"


def sgf_point(row: int, col: int) -> str:
    return LETTERS[col] + LETTERS[row]


def setup_props(prev: np.ndarray | None, cur: np.ndarray) -> str:
    """AB/AW for stones that appeared or changed colour since 'prev', AE for
    the ones that went."""
    add_b, add_w, clear = [], [], []
    size = cur.shape[0]
    for r in range(size):
        for c in range(size):
            before = 0 if prev is None else int(prev[r, c])
            now = int(cur[r, c])
            if now == before:
                continue
            if now == 1:
                add_b.append(sgf_point(r, c))
            elif now == -1:
                add_w.append(sgf_point(r, c))
            else:
                clear.append(sgf_point(r, c))
    out = ""
    if clear:
        out += "AE" + "".join(f"[{p}]" for p in clear)
    if add_b:
        out += "AB" + "".join(f"[{p}]" for p in add_b)
    if add_w:
        out += "AW" + "".join(f"[{p}]" for p in add_w)
    return out


def escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("]", "\\]")


def stamp(seconds: float) -> str:
    s = int(round(seconds))
    return f"{s // 60}:{s % 60:02d}"


def to_sgf(size: int, nodes: list[tuple[np.ndarray, str]], source: str) -> str:
    """One setup node per position; the first on the root."""
    parts = [f"(;GM[1]FF[4]CA[UTF-8]SZ[{size}]GN[{escape(source)}]"]
    prev = None
    for i, (state, comment) in enumerate(nodes):
        props = setup_props(prev, state)
        note = f"C[{escape(comment)}]" if comment else ""
        parts.append(("" if i == 0 else "\n;") + props + note)
        prev = state
    parts.append(")")
    return "".join(parts)


def majority(run: list[np.ndarray]) -> np.ndarray:
    """Per point, the colour most of the frames agree on (any board size)."""
    stack = np.stack(run)
    black = (stack == 1).sum(axis=0)
    white = (stack == -1).sum(axis=0)
    empty = (stack == 0).sum(axis=0)
    out = np.zeros(stack.shape[1:], dtype=int)
    out[(black >= white) & (black > empty)] = 1
    out[(white > black) & (white > empty)] = -1
    return out


def periods(states, times, radius=2, min_frames=2):
    """Stable positions over time: flicker voted out over a sliding window,
    then runs of the same position of at least 'min_frames' frames.
    (goai.video.states.segment_periods, for any board size.)"""
    n = len(states)
    smooth = [majority(states[max(0, i - radius): min(n, i + radius + 1)]) for i in range(n)]
    out = []
    run, run_times = [smooth[0]], [times[0]]
    for state, t in zip(smooth[1:], times[1:]):
        if np.array_equal(state, run[-1]):
            run.append(state)
            run_times.append(t)
            continue
        if len(run) >= min_frames:
            out.append((run[-1], run_times[0], run_times[-1]))
        run, run_times = [state], [t]
    if len(run) >= min_frames:
        out.append((run[-1], run_times[0], run_times[-1]))
    return out


def read_image(path: Path) -> dict:
    from goai.video.board_detect import detect_board

    frame = cv2.imread(str(path))
    if frame is None:
        raise SystemExit(f"could not open the image {path.name}")
    board, grid = detect_board(frame)
    board = np.asarray(board, dtype=int)
    stones = int((board != 0).sum())
    return {
        "kind": "image",
        "size": int(grid.size),
        "positions": 1,
        "stones": stones,
        "sgf": to_sgf(int(grid.size), [(board, "")], path.name),
        "notes": [] if stones else ["No stones were found: is the whole board in the picture?"],
    }


def read_video(path: Path, fps: float, max_positions: int) -> dict:
    from goai.video.pipeline import calibrate_reader, sample_frames

    frames = sample_frames(path, fps)
    if not frames:
        raise SystemExit(f"could not read frames from {path.name}")
    reader = calibrate_reader(frames)
    states = [np.asarray(reader(f), dtype=int) for f in frames]
    times = [i / fps for i in range(len(frames))]
    found = periods(states, times)
    notes = []
    if not found:
        found = [(majority(states), times[0], times[-1])]
        notes.append("The board never held still for long; this is the position most frames agree on.")
    if len(found) > max_positions:
        notes.append(f"The video shows {len(found)} positions; the first {max_positions} are kept.")
        found = found[:max_positions]
    size = int(found[0][0].shape[0])
    nodes = [(state, f"{stamp(start)}–{stamp(end)}") for state, start, end in found]
    return {
        "kind": "video",
        "size": size,
        "positions": len(nodes),
        "frames": len(frames),
        "sgf": to_sgf(size, nodes, path.name),
        "notes": notes,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("file", type=Path)
    ap.add_argument("--kind", choices=["image", "video"], default=None)
    ap.add_argument("--fps", type=float, default=0.5)
    ap.add_argument("--max-positions", type=int, default=60)
    args = ap.parse_args()
    kind = args.kind or ("video" if args.file.suffix.lower() in VIDEO_SUFFIXES else "image")
    result = read_video(args.file, args.fps, args.max_positions) if kind == "video" else read_image(args.file)
    json.dump(result, sys.stdout)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
`;

const GO_BOARD_CODE = String.raw`// Reads a Go board from the photo or video on the line it is run from
// (Ctrl+K or the line's Assign menu) and puts it under the line as an sgf
// block, which shows as a board. A video becomes one board position per
// stretch the position held still, each with the time it was on screen.
// The reading is go-ai's (github: the go-ai project): its board detection
// and video reader, used from its own folder and Python without changing
// it. Video frames are sampled with ffmpeg.
// APP_URL is where this device reaches the app (the notes API and the
// workspace's files, with the run's own token).
const APP_URL = 'https://app.notesgraph.com';
// Where go-ai is checked out on this device, with its .venv set up (uv sync).
const GO_AI_DIR = '$HOME/code/go-ai';
// Frames read per second of video; one every 2 s catches a position a
// reviewer stays on.
const VIDEO_FPS = 0.5;
// A long review shows many positions; the board keeps the first ones.
const MAX_POSITIONS = 60;
const PATH_FIX = 'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"; ';
const READ_BOARD_PY = __READ_BOARD_PY__;

const token = secrets.NOTESGRAPH_TOKEN;
const ws = secrets.NOTESGRAPH_WORKSPACE;
if (!token || !ws) {
  throw new Error('this run has no NotesGraph identity (NOTESGRAPH_TOKEN): it must be started by the server');
}

async function api(path, init) {
  const options = init || {};
  const headers = { Authorization: 'Bearer ' + token };
  let body;
  if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(APP_URL + path, { method: options.method || 'GET', headers, body });
  const text = await res.text();
  if (!res.ok) throw new Error((options.method || 'GET') + ' ' + path.split('?')[0] + ' answered ' + res.status + ' ' + text.slice(0, 200));
  return text ? JSON.parse(text) : null;
}

// The line it was run from.
const origin =
  input && typeof input === 'object' && typeof input.docId === 'string' && Array.isArray(input.blockIds) && typeof input.blockIds[0] === 'string'
    ? { docId: input.docId, blockId: input.blockIds[0] }
    : null;
if (!origin) {
  throw new Error('no line was picked: put the cursor on the line with the photo or video of a Go board (or click the photo), then run it from Ctrl+K or the line\'s Assign menu');
}
const docPath = '/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(origin.docId) + '/blocks/' + encodeURIComponent(origin.blockId);

async function writeUnder(items) {
  await api(docPath + '/children', { method: 'POST', body: { items } });
}

const VIDEO_NAME = /\.(mp4|mov|m4v|webm|mkv|avi)$/i;
const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;
function kindOf(file) {
  if (file.flavour === 'image') return 'image';
  const type = file.type || '';
  if (type.startsWith('video/') || VIDEO_NAME.test(file.name || '')) return 'video';
  if (type.startsWith('image/') || IMAGE_NAME.test(file.name || '')) return 'image';
  return null;
}

const { files } = await api(docPath + '/files');
const file = files.find(f => kindOf(f));
if (!file) {
  await writeUnder([{ text: 'No Go board read: there is no photo or video on this line or under it.' }]);
  return { read: false, reason: 'no photo or video on the line' };
}
const kind = kindOf(file);
const label = file.name || (kind === 'image' ? 'the photo' : 'the video');

const haveGoAi = await sh('test -x "' + GO_AI_DIR + '/.venv/bin/python" && test -d "' + GO_AI_DIR + '/src/goai/video"', { check: false });
if (haveGoAi.code !== 0) {
  throw new Error('go-ai is not set up at ' + GO_AI_DIR + ' on this device (clone it there and run uv sync)');
}

const tmp = (await sh('mktemp -d')).output.trim();
try {
  const ext = (/\.[A-Za-z0-9]{1,5}$/.exec(file.name || '') || [kind === 'image' ? '.png' : '.mp4'])[0];
  const media = tmp + '/board' + ext;
  // The token goes in through the environment, not the command line.
  await sh('curl -fsSL -H "Authorization: Bearer $NG_TOKEN" "$NG_URL" -o "' + media + '"', {
    env: { NG_TOKEN: token, NG_URL: APP_URL + '/api/workspaces/' + ws + '/blobs/' + encodeURIComponent(file.key) },
  });
  await sh('printf \'%s\' "$READ_BOARD_PY" > "' + tmp + '/read_board.py"', { env: { READ_BOARD_PY } });
  const read = await sh(
    PATH_FIX + 'cd "' + GO_AI_DIR + '" && PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=src .venv/bin/python "' + tmp + '/read_board.py" "' + media + '" --kind ' + kind + ' --fps ' + VIDEO_FPS + ' --max-positions ' + MAX_POSITIONS,
    { check: false }
  );
  const lines = read.output.trim().split('\n');
  let result = null;
  try { result = JSON.parse(lines[lines.length - 1]); } catch (e) { result = null; }
  if (read.code !== 0 || !result || !result.sgf) {
    const why = lines.slice(-3).join(' ').slice(0, 300) || 'it printed nothing';
    await writeUnder([{ text: 'No Go board read from ' + label + ': ' + why }]);
    return { read: false, reason: why };
  }
  const what = result.kind === 'video'
    ? result.positions + ' position' + (result.positions === 1 ? '' : 's') + ' from ' + label + ' (' + result.size + '×' + result.size + ')'
    : 'The position in ' + label + ' (' + result.size + '×' + result.size + ', ' + result.stones + ' stones)';
  const items = [{ text: what + ', read by machine: check the stones.' }];
  for (const note of result.notes || []) items.push({ text: note });
  items.push({ code: { text: result.sgf, language: 'sgf' } });
  await writeUnder(items);
  return { read: true, kind: result.kind, size: result.size, positions: result.positions, file: label };
} finally {
  await sh('rm -rf "' + tmp + '"', { check: false });
}
`;

export const GO_BOARD_TEMPLATE = GO_BOARD_CODE.replace(
  '__READ_BOARD_PY__',
  () => JSON.stringify(READ_BOARD_PY)
);

export const GO_BOARD_TEMPLATES = [
  {
    id: 'go-board-from-media',
    name: 'Read a Go board from a photo or video',
    description:
      "Run it from a line holding a photo or video of a Go board (Ctrl+K, or the line's Assign menu). It reads the stones with go-ai's board detection on this device and puts the position under the line as an sgf block, shown as a board you can step through; a video becomes one position per stretch the board held still, with the time it was on screen. Reading is by machine, so check the stones: dense positions can gain or lose a few. Deploy it to a wf device with go-ai checked out at ~/code/go-ai (uv sync) and ffmpeg.",
    runtime: 'shell' as const,
    requires: [
      {
        command: 'ffmpeg',
        install: 'brew install ffmpeg',
      },
      {
        command: 'ffprobe',
        install: 'brew install ffmpeg',
      },
    ],
    triggers: [{ type: 'manual' as const }],
    code: GO_BOARD_TEMPLATE,
    timeoutSeconds: 30 * 60,
  },
];
