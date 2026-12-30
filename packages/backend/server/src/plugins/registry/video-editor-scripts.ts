/**
 * The Python the video editor's render tool runs around render.py: the cut
 * list is checked before it, and every cut is shown and measured after it.
 *
 * Both are passed to `python -c '...'` inside a shell string, so neither may
 * hold a single quote. The runner also fills in {placeholder}s there, so no
 * f-string may use one of its names (job_dir, cache, repo, ...).
 */

/** Seconds of kept sound around a word at a cut, in milliseconds. */
export const PAD_MS = { min: 30, max: 200 } as const;

/**
 * argv: EDL, job directory. Prints every problem it finds and exits 1.
 *
 * A clip with no transcript passes only where it is silent: transcribe
 * writes none for a silent clip, and there is no word there to cut.
 */
export const EDL_LINT_SCRIPT = String.raw`
import json, os, re, subprocess, sys

PAD_MIN, PAD_MAX = ${PAD_MS.min}, ${PAD_MS.max}
SILENT_DBFS = -60.0
edl_path, job = sys.argv[1:3]
footage = os.path.join(job, "footage")
problems, notes = [], []

def stop(message):
    print("EDL refused, nothing rendered: " + message)
    sys.exit(1)

try:
    with open(edl_path) as f:
        edl = json.load(f)
except (OSError, ValueError) as err:
    stop("cannot read %s (%s)" % (edl_path, err))
if not isinstance(edl, dict):
    stop("the EDL must be a JSON object")
sources, ranges = edl.get("sources"), edl.get("ranges")
if not isinstance(sources, dict) or not isinstance(ranges, list) or not ranges:
    stop("it needs sources (name to path) and a non-empty list of ranges")
if not os.path.isdir(footage):
    stop("no footage is linked. Call link_footage first")

# A clip in the folder may itself be a link, so its target counts as inside.
root = os.path.realpath(footage)
clips = {}
for name in sorted(os.listdir(footage)):
    clips.setdefault(os.path.realpath(os.path.join(footage, name)), os.path.splitext(name)[0])

usable = {}
for name, path in sources.items():
    if not isinstance(path, str) or not os.path.isabs(path):
        problems.append("source %s: the path must be absolute: %s" % (name, path))
        continue
    real = os.path.realpath(path)
    if not os.path.isfile(real):
        problems.append("source %s: no such file: %s" % (name, path))
    elif real not in clips and not real.startswith(root + os.sep):
        problems.append("source %s: outside the footage folder (%s): %s" % (name, root, path))
    else:
        usable[name] = real

def ms(seconds):
    return int(round(float(seconds) * 1000))

def load_words(name):
    """Words as (start, end, text) in ms, or None with no transcript."""
    real = usable[name]
    for stem in (clips.get(real), os.path.splitext(os.path.basename(real))[0], name):
        path = os.path.join(job, "edit", "transcripts", "%s.json" % stem)
        if stem and os.path.isfile(path):
            with open(path) as f:
                words = json.load(f).get("words", [])
            return sorted((ms(w["start"]), ms(w["end"]), (w.get("text") or "").strip())
                          for w in words
                          if w.get("type", "word") == "word"
                          and w.get("start") is not None and w.get("end") is not None)
    return None

def audible(path, start, end):
    done = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-ss", "%.3f" % (start / 1000),
         "-t", "%.3f" % ((end - start) / 1000), "-i", path, "-vn", "-af", "volumedetect", "-f", "null", "-"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True, errors="replace")
    peak = re.search(r"max_volume: (-?[\d.]+) dB", done.stdout)
    return bool(peak) and float(peak.group(1)) >= SILENT_DBFS

def sec(value):
    return "%.3f" % (value / 1000)

transcripts = {}
for i, r in enumerate(ranges, 1):
    where = "range %d" % i
    try:
        name, start, end = r["source"], ms(r["start"]), ms(r["end"])
    except (KeyError, TypeError, ValueError, OverflowError):
        problems.append(where + ": needs source, start and end, times in seconds")
        continue
    where += " (%s %s-%s)" % (name, sec(start), sec(end))
    if start < 0 or end <= start:
        problems.append(where + ": must start at 0 or later and end after it starts")
        continue
    if name not in sources:
        problems.append(where + ": its source is not in sources")
        continue
    if name not in usable:
        continue
    if name not in transcripts:
        transcripts[name] = load_words(name)
    words = transcripts[name]
    if words is None:
        if audible(usable[name], start, end):
            problems.append(where + ": has sound but no transcript, so its cuts cannot be checked. Run transcribe")
        else:
            notes.append(where + ": silent, no words to check")
        continue

    cut_word = False
    for edge, at in (("start", start), ("end", end)):
        for a, b, text in words:
            if a < at < b:
                cut_word = True
                problems.append("%s: %s cuts inside \"%s\" (%s-%s)" % (where, edge, text, sec(a), sec(b)))
    if cut_word:
        continue
    kept = [w for w in words if w[0] >= start and w[1] <= end]
    if not kept:
        continue
    hold = r.get("hold")
    first, last = kept[0], max(kept, key=lambda w: w[1])
    for edge, pad, word, side in (("start", first[0] - start, first, "before"), ("end", end - last[1], last, "after")):
        if PAD_MIN <= pad <= PAD_MAX:
            continue
        if pad > PAD_MAX and isinstance(hold, str) and hold.strip():
            notes.append("%s: %s holds %d ms %s \"%s\": %s" % (where, edge, pad, side, word[2], hold.strip()))
            continue
        if side == "before":
            low, high = word[0] - PAD_MAX, word[0] - PAD_MIN
            low = max([low, 0] + [b for a, b, _ in words if a < word[0] and b <= word[0]])
        else:
            low, high = word[1] + PAD_MIN, word[1] + PAD_MAX
            high = min([high] + [a for a, b, _ in words if a >= word[1]])
        fix = ("put it at %s-%s" % (sec(low), sec(high)) if low <= high
               else "the next word is too close to leave %d ms here, so cut at another word" % PAD_MIN)
        problems.append("%s: %s leaves %d ms %s \"%s\" (%d-%d ms wanted): %s"
                        % (where, edge, pad, side, word[2], PAD_MIN, PAD_MAX, fix))

for note in notes:
    print("note: " + note)
if problems:
    print("EDL refused, nothing rendered. Fix these, save_edl, then render again:")
    for problem in problems:
        print("- " + problem)
    print("A pause kept on purpose: give the range a hold field saying why; it lifts the %d ms cap only." % PAD_MAX)
    sys.exit(1)
print("EDL ok: %d ranges, no word cut, padding within %d-%d ms or held, sources in footage/" % (len(ranges), PAD_MIN, PAD_MAX))
`;

/**
 * argv: EDL, rendered file, folder of the rendered segments, folder for the
 * filmstrips, timeline_view.py. Prints one filmstrip per cut, then duration
 * and loudness. The render stands whatever this finds, so it never fails.
 */
export const CUT_REPORT_SCRIPT = String.raw`
import glob, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

AROUND = 1.5
TARGET_LUFS, MAX_PEAK = -14.0, -1.0
edl_path, video, segments, verify, timeline_view = sys.argv[1:6]
with open(edl_path) as f:
    ranges = json.load(f)["ranges"]

def output(*cmd):
    try:
        done = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              universal_newlines=True, errors="replace")
    except OSError as err:
        return 1, str(err)
    return done.returncode, done.stdout

def duration(path, *entry):
    entry = entry or ("-show_entries", "format=duration")
    code, text = output("ffprobe", "-v", "error", *entry, "-of", "default=nw=1:nk=1", path)
    try:
        return float(text.strip()) if code == 0 else None
    except ValueError:
        return None

# A segment is a whole number of frames, so its real length places later cuts better than the EDL.
wanted, lengths = [], []
for i, r in enumerate(ranges):
    wanted.append(float(r["end"]) - float(r["start"]))
    segment = os.path.join(segments, "seg_%02d_%s.mp4" % (i, r["source"]))
    lengths.append((duration(segment) if os.path.isfile(segment) else None) or wanted[-1])
total = duration(video)
expected = sum(wanted)
# The sound can outlast the picture, and timeline_view fails past the last frame.
picture = duration(video, "-select_streams", "v:0", "-show_entries", "stream=duration") or total

cuts, at = [], 0.0
for i, length in enumerate(lengths[:-1]):
    at += length
    cuts.append((i + 1, at))

stem = os.path.splitext(os.path.basename(video))[0]
os.makedirs(verify, exist_ok=True)
for old in glob.glob(os.path.join(glob.escape(verify), glob.escape(stem) + "_cut_*.png")):
    os.remove(old)

def strip(cut):
    n, t = cut
    png = os.path.join(verify, "%s_cut_%02d.png" % (stem, n))
    end = min(t + AROUND, picture - 0.1) if picture else t + AROUND
    code, text = output(sys.executable, timeline_view, video, "%.3f" % max(0.0, t - AROUND), "%.3f" % end, "-o", png)
    if code == 0 and os.path.isfile(png):
        return png
    return "NO FILMSTRIP: " + (text.strip().splitlines() or ["timeline_view failed"])[-1][:300]

print("\nCuts, each with a filmstrip of %.1f s either side (Read every one before showing the video):" % AROUND)
with ThreadPoolExecutor(4) as pool:
    for (n, t), png in zip(cuts, pool.map(strip, cuts)):
        print("cut %d at %.2f s, %s to %s: %s" % (n, t, ranges[n - 1]["source"], ranges[n]["source"], png))
if not cuts:
    print("none: the EDL is a single range")

print("\nSummary of " + video)
if total is None:
    print("duration: could not be measured")
else:
    # Each segment may round up by a frame or so.
    off = abs(total - expected) > 0.1 + 0.05 * len(ranges)
    print("duration: %.2f s, EDL %.2f s%s" % (total, expected, "  CHECK: they differ" if off else ""))
_, text = output("ffmpeg", "-hide_banner", "-nostats", "-i", video, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-")
text = text[text.rfind("Summary:"):] if "Summary:" in text else ""
loudness = re.search(r"\bI:\s+(-?[\d.]+|-inf) LUFS", text)
peak = re.search(r"Peak:\s+(-?[\d.]+|-inf) dBFS", text)
if loudness and peak:
    lufs, top = float(loudness.group(1)), float(peak.group(1))
    flags = []
    if abs(lufs - TARGET_LUFS) > 1:
        flags.append("loudness is more than 1 LU off")
    if top > MAX_PEAK + 0.5:
        flags.append("peak is too high")
    print("loudness: %.1f LUFS, true peak %.1f dBFS (target %.0f LUFS, %.0f dBFS)%s"
          % (lufs, top, TARGET_LUFS, MAX_PEAK, "  CHECK: " + ", ".join(flags) if flags else ""))
else:
    print("loudness: could not be measured (no audio track?)")
`;
