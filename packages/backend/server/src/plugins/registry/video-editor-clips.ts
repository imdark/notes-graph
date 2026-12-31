/**
 * The Python behind the video editor's clips mode: find_clips ranks the
 * passages of the transcripts that could open a teaser, save_clips writes one
 * EDL per clip, and render_clips renders each at 9:16.
 *
 * As in video-editor-scripts.ts these run as `python -c '...'` inside a shell
 * string: no single quotes, and no {placeholder} the runner would fill in.
 */

/** Teaser length in seconds, unless find_clips is told otherwise. */
export const CLIP_SECONDS = { min: 12, max: 45 } as const;

/**
 * footage_clips(job) and load_clicks(path). The click log is the one the
 * video maker's record_web writes beside its recording (<name>.clicks.json:
 * t in seconds, x the middle of what was clicked, in pixels of the recording).
 */
const FOOTAGE = String.raw`
import json, os

VIDEO = (".mp4", ".mov", ".mkv", ".m4v", ".webm")

def footage_clips(job):
    """Name without extension to the clips in footage/ that have it."""
    folder = os.path.join(job, "footage")
    if not os.path.isdir(folder):
        raise SystemExit("no footage is linked. Call link_footage first")
    clips = {}
    for name in sorted(os.listdir(folder)):
        stem, ext = os.path.splitext(name)
        if ext.lower() in VIDEO:
            clips.setdefault(stem, []).append(os.path.join(folder, name))
    return clips

def load_clicks(video):
    for path in (video, os.path.realpath(video)):
        log = os.path.splitext(path)[0] + ".clicks.json"
        if not os.path.isfile(log):
            continue
        try:
            with open(log) as f:
                clicks = [{"t": float(c["t"]), "x": float(c["x"]), "on":str(c.get("selector", ""))}
                          for c in json.load(f)]
        except (OSError, ValueError, KeyError, TypeError) as err:
            print("note: %s is not a click log, ignored (%s)" % (log, err))
            continue
        return sorted(clicks, key=lambda c: c["t"])
    return []
`;

/**
 * argv: job directory, shortest and longest pad in ms. Prints a ranked
 * shortlist. The score is a rule of thumb over the words, to spare the agent
 * a first pass over an hour of transcript; the agent picks.
 */
export const FIND_CLIPS_SCRIPT = String.raw`
import re, sys
${FOOTAGE}
job, PAD_MIN, PAD_MAX = sys.argv[1], int(sys.argv[2]) / 1000, int(sys.argv[3]) / 1000
PAD = 0.1
SENTENCE_GAP, LONG_PAUSE = 0.8, 1.5

def number(name, default, low, high):
    text = os.environ.get(name, "").strip()
    try:
        value = float(text) if text else float(default)
    except ValueError:
        value = -1.0
    if not low <= value <= high:
        raise SystemExit("%s must be a number from %g to %g" % (name[4:].lower(), low, high))
    return value

COUNT = int(number("ARG_COUNT", 8, 1, 30))
MIN_S = number("ARG_MIN_S", ${CLIP_SECONDS.min}, 3, 180)
MAX_S = number("ARG_MAX_S", ${CLIP_SECONDS.max}, 3, 180)
if MAX_S < MIN_S:
    raise SystemExit("max_s is shorter than min_s")

STRONG = set("""never always nobody everyone everybody secret mistake mistakes wrong truth actually best worst
stop imagine why how surprised surprising crazy insane problem hate love impossible finally biggest hardest
easiest only without instead free lost failed changed""".split())
NUMBERS = set("two three four five six seven eight nine ten hundred thousand million billion half twice".split())
LEANS = set("and so but because or also that this it he she they those these which um uh well anyway".split())

def plain(text):
    return re.sub(r"[^\w]+", "", text.lower().replace("\u2019", ""))

def load_words(stem):
    path = os.path.join(job, "edit", "transcripts", stem + ".json")
    if not os.path.isfile(path):
        return None
    with open(path) as f:
        words = json.load(f).get("words", [])
    return sorted((float(w["start"]), float(w["end"]), (w.get("text") or "").strip())
                  for w in words
                  if w.get("type", "word") == "word" and w.get("start") is not None and w.get("end") is not None
                  and (w.get("text") or "").strip())

def ends_sentence(text):
    return bool(re.search("[.?!\u2026\u3002\uff1f\uff01][\"\u201d\u2019)]*$", text))

def sentences(words):
    """Index pairs (first, last), split on closing punctuation or a pause."""
    found, first = [], 0
    for i, word in enumerate(words):
        last = i + 1 == len(words)
        if last or ends_sentence(word[2]) or words[i + 1][0] - word[1] >= SENTENCE_GAP:
            found.append((first, i))
            first = i + 1
    return found

def opening(words, first, last):
    text = [plain(w[2]) for w in words[first:last + 1]]
    score, why = 0, []
    if "?" in words[last][2]:
        score += 20
        why.append("opens with a question")
    strong = [w for w in text if w in STRONG]
    if strong:
        score += min(20, 10 * len(strong))
        why.append("strong words: " + ", ".join(sorted(set(strong))[:3]))
    if any(re.search(r"\d", w) or w in NUMBERS for w in text):
        score += 10
        why.append("a number")
    if any(w in ("you", "your", "youre") for w in text):
        score += 8
        why.append("speaks to the viewer")
    if 3 <= len(text) <= 14:
        score += 10
        why.append("short first sentence")
    if text[0] in LEANS:
        score -= 15
        why.append("BUT opens on \"%s\", which leans on what came before" % words[first][2])
    return score, why

def body(words, first, last, pause_after):
    score, why = 0, []
    if ends_sentence(words[last][2]):
        score += 15
        why.append("ends on a full sentence")
    if pause_after >= 0.4:
        score += 8
        why.append("a pause follows")
    spoken = words[first:last + 1]
    rate = len(spoken) / max(spoken[-1][1] - spoken[0][0], 0.1)
    if 2.2 <= rate <= 4.5:
        score += 10
    elif rate < 1.5:
        score -= 10
        why.append("BUT slow, %.1f words a second" % rate)
    pauses = sum(1 for a, b in zip(spoken, spoken[1:]) if b[0] - a[1] >= LONG_PAUSE)
    if pauses:
        score -= min(15, 5 * pauses)
        why.append("BUT %d pause%s over %.1f s to cut out" % (pauses, "" if pauses == 1 else "s", LONG_PAUSE))
    return score, why

def edge(gap):
    """How far to cut from a word with this much room, or None with too little."""
    return min(PAD, gap) if gap >= PAD_MIN else None

wanted = os.environ.get("ARG_SOURCE", "").strip()
clips = footage_clips(job)
if wanted:
    stem = wanted if wanted in clips else os.path.splitext(os.path.basename(wanted))[0]
    if stem not in clips:
        raise SystemExit("no clip %s in footage/. There are: %s" % (wanted, ", ".join(clips)))
    clips = {stem: clips[stem]}

found, notes = [], []
for stem, paths in clips.items():
    clicks = load_clicks(paths[0])
    if clicks:
        notes.append("%s has a click log, which its crop will follow:\n%s" % (
            stem, "\n".join("  %.2f s  %s" % (c["t"], c["on"]) for c in clicks[:60])))
    words = load_words(stem)
    if not words:
        notes.append("%s: %s, so nothing to rank. %s" % (
            stem, "no transcript" if words is None else "no words in its transcript",
            "Pick its ranges from the clicks above and timeline_view." if clicks else "Run transcribe if it has speech."))
        continue
    lines = sentences(words)
    for i, (first, opener_end) in enumerate(lines):
        before = edge(words[first][0] - (words[first - 1][1] if first else 0.0))
        if before is None:
            continue
        hook, hook_why = opening(words, first, opener_end)
        best = None
        for _, last in lines[i:]:
            start = words[first][0] - before
            if words[last][1] - start > MAX_S:
                break
            pause = words[last + 1][0] - words[last][1] if last + 1 < len(words) else 1.0
            after = edge(pause)
            if after is None or words[last][1] + after - start < MIN_S:
                continue
            score, why = body(words, first, last, pause)
            if best is None or score > best[0]:
                best = (score, why, last, start, words[last][1] + after)
        if best:
            score, why, last, start, end = best
            found.append((hook + score, stem, start, end, hook_why + why, " ".join(w[2] for w in words[first:last + 1])))

found.sort(key=lambda c: (-c[0], c[1], c[2]))
picked = []
for clip in found:
    if len(picked) == COUNT:
        break
    if all(clip[1] != other[1] or clip[3] <= other[2] or clip[2] >= other[3] for other in picked):
        picked.append(clip)

for n, (score, stem, start, end, why, text) in enumerate(picked, 1):
    print("%d. score %d  source %s  start %.3f  end %.3f  (%.1f s)" % (n, score, stem, start, end, end - start))
    print("   why: " + ("; ".join(why) or "nothing stands out"))
    print("   \"%s\"" % (text if len(text) <= 700 else text[:450] + " [...] " + text[-230:]))
if picked:
    print("\nThe score only reads words and pauses (its word list is English): read the passages and pick the ones that "
          "make sense alone. start and end already sit between words, padded within %d-%d ms." % (PAD_MIN * 1000, PAD_MAX * 1000))
else:
    print("no passage of %g-%g s starts and ends between sentences" % (MIN_S, MAX_S))
for note in notes:
    print("\n" + note)
`;

/**
 * argv: job directory. ARG_CLIPS is the whole list of clips; each becomes
 * edit/clips/<name>/edl.json, and clips.txt lists them for render_clips.
 * Every clip has its own folder because render.py keeps its working files
 * beside the EDL.
 */
export const SAVE_CLIPS_SCRIPT = String.raw`
import math, re, sys
${FOOTAGE}
job = sys.argv[1]
footage = footage_clips(job)
problems, saved, names = [], [], set()

try:
    clips = json.loads(os.environ.get("ARG_CLIPS", ""))
except ValueError as err:
    raise SystemExit("clips is not JSON: %s" % err)
if not isinstance(clips, list) or not clips or len(clips) > 30:
    raise SystemExit("clips must be a list of 1 to 30 clips")

def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)

for n, clip in enumerate(clips, 1):
    if not isinstance(clip, dict):
        problems.append("clip %d: must be an object with name and ranges" % n)
        continue
    name, ranges = clip.get("name"), clip.get("ranges")
    if not isinstance(name, str) or not re.fullmatch("[a-z0-9][a-z0-9-]{0,40}", name):
        problems.append("clip %d: name must be short, lowercase letters, digits and -" % n)
        continue
    if name in names:
        problems.append("clip %d: the name %s is used twice" % (n, name))
    names.add(name)
    if not isinstance(ranges, list) or not ranges:
        problems.append("clip %s: needs a non-empty list of ranges" % name)
        continue
    sources = {}
    for i, r in enumerate(ranges, 1):
        where = "clip %s, range %d" % (name, i)
        if not isinstance(r, dict) or not is_number(r.get("start")) or not is_number(r.get("end")) or not 0 <= r["start"] < r["end"]:
            problems.append(where + ": needs source, start and end in seconds, end after start")
            continue
        paths = footage.get(r.get("source")) if isinstance(r.get("source"), str) else None
        if not paths:
            problems.append("%s: no clip %s in footage/. There are: %s" % (where, r.get("source"), ", ".join(footage)))
        elif len(paths) > 1:
            problems.append("%s: footage/ has more than one %s (%s)" % (where, r["source"], ", ".join(map(os.path.basename, paths))))
        else:
            sources[r["source"]] = paths[0]
        crop = r.get("crop", "auto")
        if crop != "auto" and not (is_number(crop) and 0 <= crop <= 1):
            problems.append(where + ": crop is \"auto\" or a number from 0 (left edge) to 1 (right edge)")
    total = sum(r["end"] - r["start"] for r in ranges if isinstance(r, dict) and is_number(r.get("start")) and is_number(r.get("end")))
    saved.append((name, dict(clip, version=1, aspect="9:16", sources=sources, total_duration_s=round(total, 3)), total))

if problems:
    print("Nothing saved. Fix these:")
    for problem in problems:
        print("- " + problem)
    sys.exit(1)

root = os.path.join(job, "edit", "clips")
for name, edl, total in saved:
    folder = os.path.join(root, name)
    os.makedirs(folder, exist_ok=True)
    # render.py reads the words for captions from beside the EDL.
    link = os.path.join(folder, "transcripts")
    if not os.path.lexists(link):
        os.symlink(os.path.join("..", "..", "transcripts"), link)
    with open(os.path.join(folder, "edl.json"), "w") as f:
        json.dump(edl, f, indent=2)
    print("saved %s: %d range%s, %.1f s%s" % (os.path.join(folder, "edl.json"), len(edl["ranges"]), "" if len(edl["ranges"]) == 1 else "s",
                                             total, ", over the 60 s that suits a teaser" if total > 60 else ""))
with open(os.path.join(root, "clips.txt"), "w") as f:
    f.write("\n".join(name for name, _, _ in saved) + "\n")
`;

/**
 * argv: EDL, output file, the helpers folder of video-use. Runs its render.py
 * with one step replaced: each range is cropped to 9:16 as it is extracted,
 * so the crop is taken from the full-size source and the captions, which come
 * last, are not cropped. Then prints the framing and a sheet of 8 frames.
 */
export const RENDER_CLIP_SCRIPT = String.raw`
import math, subprocess, sys
${FOOTAGE}
edl_path, out, helpers = sys.argv[1:4]
preview = os.environ.get("ARG_PREVIEW") == "1"
captions = os.environ.get("ARG_SUBTITLES") == "1"
sys.path.insert(0, helpers)
import render

SIZE = (720, 1280) if preview else (1080, 1920)
# The camera is still unless a click falls in the outer fifth of the frame; it
# then takes PAN seconds and is there LEAD seconds before the click.
EDGE, PAN, LEAD, HOLD = 0.2, 0.6, 0.15, 0.2

with open(edl_path) as f:
    ranges = json.load(f)["ranges"]

def probe(path):
    done = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                           "stream=codec_type,width,height:stream_side_data=rotation", "-of", "json", str(path)],
                          stdout=subprocess.PIPE, check=True)
    streams = json.loads(done.stdout).get("streams") or []
    video = next(s for s in streams if s.get("codec_type") == "video")
    width, height = int(video["width"]), int(video["height"])
    turn = next((s["rotation"] for s in video.get("side_data_list") or [] if s.get("rotation") is not None), 0)
    if int(round(float(turn))) % 180 == 90:
        width, height = height, width
    return width, height, any(s.get("codec_type") == "audio" for s in streams)

def even(value):
    return max(2, int(value) // 2 * 2)

def camera(clicks, start, end, width, view):
    """Left edge of the view at the start, and its moves as (at, seconds, pixels)."""
    def aim(click):
        return min(max(click["x"] - view / 2, 0), width - view)
    before = [c for c in clicks if c["t"] < start + LEAD]
    during = [c for c in clicks if start + LEAD <= c["t"] < end]
    after = [c for c in clicks if c["t"] >= end]
    first = left = aim(before[-1] if before else (during or after)[0])
    moves, free = [], 0.0
    for click in during:
        at, to = click["t"] - start, aim(click)
        if not left + view * EDGE <= click["x"] <= left + view * (1 - EDGE) and abs(to - left) >= 1:
            begin = max(at - LEAD - PAN, free)
            moves.append((begin, max(at - LEAD - begin, 0.01), to - left))
            left = to
        free = at + HOLD
    return first, moves

def position(first, moves):
    """The camera as an ffmpeg expression of t, eased at both ends."""
    parts = ["%.1f" % first]
    for begin, seconds, pixels in moves:
        p = "clip((t-%.3f)/%.3f,0,1)" % (begin, seconds)
        parts.append("(%.1f)*pow(%s,2)*(3-2*%s)" % (pixels, p, p))
    return "+".join(parts).replace(",", "\\,")

def framing(source, r, width, height):
    """The crop filter for a range, and what it does in words."""
    if width * 16 <= height * 9:
        return "crop=%d:%d" % (even(width), even(width * 16 / 9)), "full width"
    view = even(height * 9 / 16)
    crop = r.get("crop", "auto")
    if crop != "auto":
        left = min(max(width * float(crop) - view / 2, 0), width - view)
        return "crop=%d:%d:%.1f:0" % (view, even(height), left), "held at %g of the width" % crop
    clicks = load_clicks(source)
    if not clicks:
        return "crop=%d:%d" % (view, even(height)), "centred, no click log"
    if max(c["x"] for c in clicks) > width:
        return "crop=%d:%d" % (view, even(height)), "centred. CHECK: the click log is for a wider picture"
    first, moves = camera(clicks, float(r["start"]), float(r["end"]), width, view)
    return ("crop=%d:%d:%s:0" % (view, even(height), position(first, moves)),
            "follows the click log, %d move%s" % (len(moves), "" if len(moves) == 1 else "s"))

framed = []

def extract_segment(source, seg_start, duration, grade_filter, out_path, preview=False, draft=False, rate=None):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    width, height, sound = probe(source)
    crop, how = framing(str(source), ranges[len(framed)], width, height)
    framed.append(how + ("" if sound else "; the source has no sound"))
    chain = [crop]
    if render.is_hdr_source(source):
        chain.append(render.TONEMAP_CHAIN)
    chain += ["scale=%d:%d:flags=lanczos" % SIZE, "setsar=1"]
    if grade_filter:
        chain.append(grade_filter)
    cmd = ["ffmpeg", "-y", "-ss", "%.3f" % seg_start, "-i", str(source)]
    if not sound:
        # A screen recording has none, and the later steps need a track.
        cmd += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
    cmd += ["-t", "%.3f" % duration, "-map", "0:v:0", "-map", "0:a:0" if sound else "1:a:0", "-vf", ",".join(chain),
            "-af", "afade=t=in:st=0:d=0.03,afade=t=out:st=%.3f:d=0.03" % max(0.0, duration - 0.03),
            "-c:v", "libx264", "-preset", "medium" if preview else "fast", "-crf", "23" if preview else "20",
            "-pix_fmt", "yuv420p", "-r", rate or render.probe_source_fps(source) or "30",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", str(out_path)]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

measure = render.measure_loudness

def measure_loudness(path):
    """None, which means one pass, for silence: its -inf stops the second pass."""
    found = measure(path)
    return found if found and math.isfinite(float(found["input_i"])) else None

render.extract_segment = extract_segment
render.measure_loudness = measure_loudness
sys.argv = ["render.py", edl_path, "-o", out] + (["--preview"] if preview else []) + (["--build-subtitles"] if captions else [])
try:
    render.main()
except subprocess.CalledProcessError as err:
    lines = (err.stderr or b"").decode(errors="replace").strip().splitlines()
    raise SystemExit("ffmpeg failed: " + " | ".join(lines[-3:]))

width, height, _ = probe(out)
print("\nrendered %s (%dx%d)%s" % (out, width, height, "" if (width, height) == SIZE else "  CHECK: not %dx%d" % SIZE))
for i, how in enumerate(framed, 1):
    print("framing of range %d: %s" % (i, how))
if all(how.endswith("no sound") for how in framed):
    print("the whole clip is silent: the loudness CHECK below is expected, nothing to fix")
sheet = os.path.splitext(out)[0] + "-frames.png"
total = sum(float(r["end"]) - float(r["start"]) for r in ranges)
done = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", out, "-vf", "fps=%.6f,scale=240:-2,tile=8x1:padding=8:color=white" % (8 / total), "-frames:v", "1", sheet])
print("8 frames across it: " + sheet if done.returncode == 0 else "no frame sheet: look with timeline_view")
`;
