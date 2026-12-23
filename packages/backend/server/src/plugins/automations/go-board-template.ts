/**
 * Go boards from photos and videos, as an automation for a wf device (a
 * Mac). Run from a line holding a photo or video of a Go board, it
 * downloads the file, reads the board, and writes the result under the line
 * as an sgf code block, which the editor shows as a board.
 *
 * A picture is read by READ_BOARD_PY's photo reader: a real board at any
 * camera angle, part of it maybe out of frame (go-ai's reader assumes a
 * board seen square-on, as in a screen recording). A picture with no wooden
 * board grid falls back to go-ai's board_detect. A video is read by go-ai's
 * video reader. go-ai is used from its own folder and Python, unchanged;
 * what NotesGraph adds lives here: the photo reader, the smoothing of a
 * video's per-frame readings for any board size (go-ai's segment_periods
 * assumes 19×19) and the SGF, one setup node per position.
 *
 * Tested by running it under node against a fake sh, fetch and server
 * (__tests__/go-board-template.spec.ts). Keep the code free of template
 * literals and backticks: it is embedded in String.raw below.
 */

/** The reader the automation writes to the device and runs with go-ai's Python. */
export const READ_BOARD_PY = String.raw`"""Read a Go board from an image or a video into SGF, for a NotesGraph
automation. A picture goes to the photo reader below, which needs only
OpenCV and NumPy; one with no wooden board grid, and every video, goes to
go-ai's readers (goai.video.board_detect and goai.video.pipeline), used
without changing go-ai: run it with go-ai's Python, from go-ai's folder (its
stone classifier's weights are found from there), with go-ai's src on the
path.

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


# The photo reader: a real board seen at an angle, part of it maybe out of
# frame. It finds the thin dark grid lines on the wood, numbers them through
# the camera's perspective, fits that perspective to every line crossing,
# flattens the board and tells black, white and empty apart by lightness and
# colour. Screenshots of a wooden board read the same way.

SIZES = (9, 13, 19)
WORK = 1600  # the longer side the photo is scaled to


class PhotoError(Exception):
    pass


def _line(x1, y1, x2, y2):
    l = np.cross([x1, y1, 1.0], [x2, y2, 1.0])
    return l / np.hypot(l[0], l[1])


def _masks(img):
    """Pixels of thin dark lines on wood."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    wood = cv2.inRange(hsv, (5, 50, 80), (40, 255, 255))
    wood = cv2.morphologyEx(
        wood, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    )
    if wood.mean() < 255 * 0.05:
        raise PhotoError("no wooden board in the picture")
    count, labels, stats, _ = cv2.connectedComponentsWithStats(wood)
    biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    contour = cv2.findContours(
        ((labels == biggest) * 255).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
    )[0]
    outline = np.zeros_like(wood)
    cv2.fillPoly(outline, [cv2.convexHull(max(contour, key=cv2.contourArea))], 255)
    out = np.zeros_like(gray)
    for kernel in ((1, 11), (11, 1)):
        bh = cv2.morphologyEx(
            gray, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_RECT, kernel)
        )
        bh = cv2.bitwise_and(bh, wood)
        thr = max(5.0, float(np.percentile(bh[wood > 0], 90)))
        out |= ((bh > thr) * 255).astype(np.uint8)
    return out, wood, outline


def _families(mask):
    """Line segments, split into the board's two directions."""
    s = cv2.HoughLinesP(mask, 1, np.pi / 360, threshold=50, minLineLength=50, maxLineGap=8)
    if s is None or len(s) < 10:
        raise PhotoError("no grid lines found")
    s = s.reshape(-1, 4).astype(float)
    length = np.hypot(s[:, 2] - s[:, 0], s[:, 3] - s[:, 1])
    ang = np.degrees(np.arctan2(s[:, 3] - s[:, 1], s[:, 2] - s[:, 0])) % 180
    hist = np.zeros(180)
    for a, L in zip(ang, length):
        hist[int(a) % 180] += L
    smooth = np.array([hist[(np.arange(i - 4, i + 5)) % 180].sum() for i in range(180)])
    p1 = int(np.argmax(smooth))
    dist = lambda a, b: np.minimum(np.abs(a - b) % 180, 180 - np.abs(a - b) % 180)
    far = dist(np.arange(180), p1) >= 50
    p2 = int(np.argmax(np.where(far, smooth, -1)))
    fams = []
    for p in (p1, p2):
        keep = dist(ang, p) <= 30
        fams.append(s[keep])
    if min(len(f) for f in fams) < 4:
        raise PhotoError("the grid lines run only one way")
    return fams


def _lines(segs, shape):
    """Group a family's segments into whole lines, by where they cross a
    line through the middle of the picture, across the family."""
    h, w = shape
    centre = np.array([w / 2, h / 2])
    d = segs[:, 2:] - segs[:, :2]
    d = d / np.linalg.norm(d, axis=1, keepdims=True)
    d[d[:, 0] < 0] *= -1
    u = np.median(d, axis=0)
    n = np.array([-u[1], u[0]])
    items = []
    for x1, y1, x2, y2 in segs:
        l = _line(x1, y1, x2, y2)
        den = l[:2] @ n
        if abs(den) < 1e-6:
            continue
        t = -(l[:2] @ centre + l[2]) / den
        items.append((t, (x1, y1, x2, y2), np.hypot(x2 - x1, y2 - y1)))
    items.sort(key=lambda it: it[0])
    groups, cur = [], [items[0]]
    for it in items[1:]:
        if it[0] - cur[-1][0] < 6:
            cur.append(it)
        else:
            groups.append(cur)
            cur = [it]
    groups.append(cur)
    lines = []
    for g in groups:
        pts = []
        for _, (x1, y1, x2, y2), L in g:
            for t in np.linspace(0, 1, max(2, int(L // 10))):
                pts.append((x1 + t * (x2 - x1), y1 + t * (y2 - y1)))
        vx, vy, x0, y0 = cv2.fitLine(
            np.float32(pts), cv2.DIST_HUBER, 0, 0.01, 0.01
        ).ravel()
        lines.append((_line(x0, y0, x0 + vx, y0 + vy), sum(it[2] for it in g)))
    support = np.array([s for _, s in lines])
    top = np.sort(support)[::-1][: max(3, len(support) // 2)]
    cut = 0.25 * np.median(top)
    return [l for l, s in lines if s >= cut], [s for l, s in lines if s >= cut]


def _vanishing(lines, support):
    A = np.array([l * np.sqrt(s) for l, s in zip(lines, support)])
    return np.linalg.svd(A)[2][-1]


def _numbered(lines, affine):
    """Each line's number along its family, once the perspective is gone
    (the lines are then parallel and evenly spaced)."""
    inv = np.linalg.inv(affine).T
    rect = [inv @ l for l in lines]
    rect = [l / np.hypot(l[0], l[1]) for l in rect]
    n0 = rect[0][:2]
    pos = np.array([-(1 if l[:2] @ n0 > 0 else -1) * l[2] for l in rect])
    order = np.argsort(pos)
    p = pos[order]
    gaps = np.diff(p)
    gaps = gaps[gaps > 1e-6]
    if not len(gaps):
        raise PhotoError("too few grid lines")
    base = np.median(np.sort(gaps)[: max(1, len(gaps) // 2)])
    best = None
    for step in np.linspace(base * 0.8, base * 1.25, 91):
        k = (p - p[0]) / step
        err = np.abs(k - np.round(k)).mean()
        if best is None or err < best[0]:
            best = (err, step)
    if best[0] > 0.15:
        raise PhotoError("the grid lines are not evenly spaced")
    k = np.round((p - p[0]) / best[1]).astype(int)
    out = np.empty(len(lines), int)
    out[order] = k
    # Lines that land on the same number: keep the first.
    return out


def _edge(G, side, cols, rows, lines_mask, wood, shape):
    """Whether the outermost line on one side is the board's edge (wood with
    no grid beyond it), the grid goes on (more lines beyond it), or the
    photo ends there."""
    h, w = shape
    c0, c1 = cols
    r0, r1 = rows
    pts = []
    if side in ("left", "right"):
        c = c0 - 0.5 if side == "left" else c1 + 0.5
        pts = [(c, r) for r in np.linspace(r0, r1, 4 * (r1 - r0) + 1)]
        nxt = [(c - 0.5 if side == "left" else c + 0.5, r) for _, r in pts]
    else:
        r = r0 - 0.5 if side == "top" else r1 + 0.5
        pts = [(c, r) for c in np.linspace(c0, c1, 4 * (c1 - c0) + 1)]
        nxt = [(c, r - 0.5 if side == "top" else r + 0.5) for c, _ in pts]
    seen = lines_hit = on_wood = 0
    for (a, b), (a2, b2) in zip(pts, nxt):
        p = G @ [a, b, 1]
        q = G @ [a2, b2, 1]
        x, y = p[:2] / p[2]
        x2, y2 = q[:2] / q[2]
        if not (2 <= x < w - 2 and 2 <= y < h - 2 and 2 <= x2 < w - 2 and 2 <= y2 < h - 2):
            continue
        seen += 1
        on_wood += wood[int(y), int(x)] > 0
        # A line one more step out, across this one: the grid goes on.
        xi, yi = int(round(x2)), int(round(y2))
        lines_hit += lines_mask[max(0, yi - 2): yi + 3, max(0, xi - 2): xi + 3].any()
    if seen < max(3, 0.15 * len(pts)):
        return "cut"
    if lines_hit > 0.5 * seen:
        return "grid"
    return "edge" if on_wood > 0.5 * seen else "cut"


def _hit_rate(G, pts, lines_mask, shape):
    """Of the grid points 'pts' that fall inside the picture, the share
    with a line drawn on the board there."""
    h, w = shape
    seen = hit = 0
    for c, r in pts:
        p = G @ [c, r, 1]
        if abs(p[2]) < 1e-9:
            continue
        x, y = p[:2] / p[2]
        if not (2 <= x < w - 2 and 2 <= y < h - 2):
            continue
        seen += 1
        xi, yi = int(round(x)), int(round(y))
        hit += bool(lines_mask[yi - 2: yi + 3, xi - 2: xi + 3].any())
    return (hit / seen) if seen >= 3 else None


def _outer_lines(G, cols, rows, lines_mask, shape, most):
    """The grid's outermost lines checked against the picture. A real grid
    line has the lines across it running up to it, so an outer line they
    don't reach (the board's wooden edge, its shadow) is dropped. A line the
    line finder missed beyond the last one (far off to one side, where the
    lines are faint and slanted) is added when the lines across carry on
    past the last one and a line shows where the next should be, while the
    board has room for it."""
    c0, c1 = cols
    r0, r1 = rows

    def reached(axis, k, inward):
        # Halfway from line k to its neighbour: the lines across pass there.
        if axis == "c":
            return _hit_rate(G, [(k + inward * 0.5, r) for r in range(r0, r1 + 1)], lines_mask, shape)
        return _hit_rate(G, [(c, k + inward * 0.5) for c in range(c0, c1 + 1)], lines_mask, shape)

    def drawn(axis, k):
        # Along line k, between the lines across (not on the crossings).
        if axis == "c":
            return _hit_rate(G, [(k, r + 0.5) for r in range(r0, r1)], lines_mask, shape)
        return _hit_rate(G, [(c + 0.5, k) for c in range(c0, c1)], lines_mask, shape)

    for _ in range(2 * most):
        changed = False
        for axis in ("c", "r"):
            lo, hi = (c0, c1) if axis == "c" else (r0, r1)
            if hi - lo >= 4:
                rate = reached(axis, hi, -1)
                if rate is not None and rate < 0.3:
                    hi -= 1
                    changed = True
                rate = reached(axis, lo, 1)
                if rate is not None and rate < 0.3:
                    lo += 1
                    changed = True
            for end, step in ((hi, 1), (lo, -1)):
                if hi - lo + 1 >= most:
                    break
                past = reached(axis, end, step)
                line = drawn(axis, end + step)
                if past is not None and line is not None and past >= 0.5 and line >= 0.5:
                    if step > 0:
                        hi += 1
                    else:
                        lo -= 1
                    changed = True
            if axis == "c":
                c0, c1 = lo, hi
            else:
                r0, r1 = lo, hi
        if not changed:
            break
    return (c0, c1), (r0, r1)


def read_photo(image):
    h0, w0 = image.shape[:2]
    scale = WORK / max(h0, w0)
    img = cv2.resize(image, (round(w0 * scale), round(h0 * scale)), interpolation=cv2.INTER_AREA)
    shape = img.shape[:2]
    lines_mask, wood, outline = _masks(img)
    fam_a, fam_b = _families(lines_mask)
    la, sa = _lines(fam_a, shape)
    lb, sb = _lines(fam_b, shape)
    if min(len(la), len(lb)) < 4:
        raise PhotoError("too few grid lines")
    horizon = np.cross(_vanishing(la, sa), _vanishing(lb, sb))
    if abs(horizon[2]) < 1e-12:
        raise PhotoError("could not work out the camera angle")
    affine = np.array([[1, 0, 0], [0, 1, 0], horizon / horizon[2]], float)
    ka = _numbered(la, affine)
    kb = _numbered(lb, affine)
    # Family a is the columns if its lines run more up-down in the picture.
    def updown(lines):
        return np.median([abs(l[0]) for l in lines])  # normal mostly horizontal
    if updown(la) < updown(lb):
        la, ka, lb, kb = lb, kb, la, ka
    src, dst = [], []
    for lr, r in zip(lb, kb):
        for lc, c in zip(la, ka):
            p = np.cross(lr, lc)
            if abs(p[2]) < 1e-9:
                continue
            src.append((c, r))
            dst.append(p[:2] / p[2])
    G, inliers = cv2.findHomography(np.float32(src), np.float32(dst), cv2.RANSAC, 4.0)
    if G is None or inliers.sum() < 0.5 * len(src):
        raise PhotoError("the grid lines do not fit one board")
    # The grid as the picture shows it: columns left to right, rows top down.
    def at(c, r):
        p = G @ [c, r, 1]
        return p[:2] / p[2]
    cols = (int(ka.min()), int(ka.max()))
    rows = (int(kb.min()), int(kb.max()))
    flip_c = at(cols[1], np.mean(rows))[0] < at(cols[0], np.mean(rows))[0]
    flip_r = at(np.mean(cols), rows[1])[1] < at(np.mean(cols), rows[0])[1]
    if flip_c:
        G = G @ np.array([[-1, 0, cols[0] + cols[1]], [0, 1, 0], [0, 0, 1]], float)
    if flip_r:
        G = G @ np.array([[1, 0, 0], [0, -1, rows[0] + rows[1]], [0, 0, 1]], float)
    cols, rows = _outer_lines(G, cols, rows, lines_mask, shape, SIZES[-1])
    nc, nr = cols[1] - cols[0] + 1, rows[1] - rows[0] + 1
    longest = max(nc, nr)
    if longest > SIZES[-1]:
        raise PhotoError("found %d lines one way: more than a board has" % longest)
    size = next(s for s in SIZES if s >= longest)
    notes = []
    sides = {
        s: _edge(G, s, cols, rows, lines_mask, wood, shape)
        for s in ("left", "right", "top", "bottom")
    }

    def offset(n, low, high, low_name, high_name):
        if n == size:
            return 0
        if sides[low] == "edge":
            return 0
        if sides[high] == "edge":
            return size - n
        notes.append(
            "Only %d of the board's %d lines %s are in the photo and neither end is the board's edge: the position may be shifted."
            % (n, size, "across" if low == "left" else "down")
        )
        return 0

    oc = offset(nc, "left", "right", "left", "right")
    orow = offset(nr, "top", "bottom", "top", "bottom")
    # Board point (i, j) -> grid numbers (cols[0] - oc + i, rows[0] - orow + j).
    B = G @ np.array([[1, 0, cols[0] - oc], [0, 1, rows[0] - orow], [0, 0, 1]], float)

    # Flatten the board, 40 px a cell, one cell of margin.
    cell = 40
    T = np.array([[1 / cell, 0, -1], [0, 1 / cell, -1], [0, 0, 1]], float)
    flat_size = (size + 1) * cell
    flat = cv2.warpPerspective(img, B @ T, (flat_size, flat_size), flags=cv2.WARP_INVERSE_MAP)
    # Points seen: in the photo and on the board's wood, not on something
    # lying over or beside it.
    seen = cv2.warpPerspective(
        outline, B @ T, (flat_size, flat_size), flags=cv2.WARP_INVERSE_MAP
    )

    # Stones stand up, so the camera sees each one a little toward the far
    # side of its point; how far depends on how slanted the view is.
    def cell_px(c, r):
        return np.linalg.norm(at(c + 1, r) - at(c, r)) + np.linalg.norm(at(c, r + 1) - at(c, r))
    mc, mr = np.mean(cols), np.mean(rows)
    sizes = {
        (0, -1): cell_px(mc, rows[0]), (0, 1): cell_px(mc, rows[1] - 1),
        (-1, 0): cell_px(cols[0], mr), (1, 0): cell_px(cols[1] - 1, mr),
    }
    far = min(sizes, key=sizes.get)
    near = (-far[0], -far[1])
    ratio = sizes[near] / max(sizes[far], 1e-6)
    shift = 0.18 if ratio > 1.3 else 0.1 if ratio > 1.1 else 0.0

    lab = cv2.cvtColor(flat, cv2.COLOR_BGR2LAB).astype(float)
    light = lab[:, :, 0]
    chroma = np.hypot(lab[:, :, 1] - 128, lab[:, :, 2] - 128)
    feats = np.zeros((size, size, 3))
    hw = int(0.2 * cell)
    for j in range(size):
        for i in range(size):
            x = cell * (i + 1) + int(far[0] * shift * cell)
            y = cell * (j + 1) + int(far[1] * shift * cell)
            sl = (slice(y - hw, y + hw + 1), slice(x - hw, x + hw + 1))
            feats[j, i] = (np.median(light[sl]), np.median(chroma[sl]), (seen[sl] > 0).mean())
    inside = feats[:, :, 2] >= 0.7
    if inside.sum() < 0.3 * size * size:
        raise PhotoError("most of the board is outside the photo")
    # Wood is the only coloured thing on a board: its lightness, from the
    # most coloured points, works however many stones there are.
    wood_c = np.percentile(feats[inside][:, 1], 75)
    woody = inside & (feats[:, :, 1] > 0.6 * wood_c)
    if woody.sum() < 5:
        raise PhotoError("no wood seen between the stones")
    wood_l = np.median(feats[woody][:, 0])
    board = [[0] * size for _ in range(size)]
    outside = 0
    for j in range(size):
        for i in range(size):
            l, ch, vis = feats[j, i]
            if vis < 0.7:
                outside += 1
            elif l < 0.5 * wood_l and ch < 0.6 * wood_c:
                board[j][i] = 1
            elif ch < 0.45 * wood_c and l > 0.75 * wood_l:
                board[j][i] = -1
    if outside:
        notes.append(
            "%d points were outside the photo; they are left empty." % outside
        )
    return {
        "board": board,
        "size": size,
        "outside": outside,
        "seen": inside.tolist(),
        "notes": notes,
        "flat": flat,
    }


def read_image(path: Path) -> dict:
    frame = cv2.imread(str(path))
    if frame is None:
        raise SystemExit(f"could not open the image {path.name}")
    try:
        found = read_photo(frame)
        board = np.asarray(found["board"], dtype=int)
        size = int(found["size"])
        notes = list(found["notes"])
    except PhotoError as err:
        # No wooden board grid: a screen capture of another kind of board,
        # which go-ai's reader is made for.
        from goai.video.board_detect import detect_board

        board, grid = detect_board(frame)
        board = np.asarray(board, dtype=int)
        size = int(grid.size)
        notes = ["Read as a screen capture (" + str(err) + ")."]
    stones = int((board != 0).sum())
    if not stones:
        notes.append("No stones were found: is the board in the picture?")
    return {
        "kind": "image",
        "size": size,
        "positions": 1,
        "stones": stones,
        "sgf": to_sgf(size, [(board, "")], path.name),
        "notes": notes,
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
      "Run it from a line holding a photo or video of a Go board (Ctrl+K, or the line's Assign menu). It reads the stones on this device and puts the position under the line as an sgf block, shown as a board you can step through. A photo of a real board can be taken at an angle and leave part of the board out (those points are left empty); a video becomes one position per stretch the board held still, with the time it was on screen. Reading is by machine, so check the stones. Deploy it to a wf device with go-ai checked out at ~/code/go-ai (uv sync) and ffmpeg.",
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
