/**
 * The publish pack of a finished video: a title, a description that ends in
 * YouTube chapter lines, and an SRT file, printed as the note's "Publish"
 * section. Both video agents have it as the publish_pack tool; it only writes
 * the SRT beside the video and posts nothing anywhere. After OpenMontage's
 * tools/publishers/export_bundle.py.
 *
 * The video editor's chapters and captions come from its EDL and transcripts;
 * the video maker, which has no EDL, passes chapters and a transcript.
 */
import type { AutomationTool } from './agent-profiles';

/**
 * argv: "edl" and the job directory, or "project" and the folder holding the
 * projects. The tool's params are read from $ARG_*.
 *
 * It sits inside single quotes in a shell command, and the runner fills in
 * {placeholder}s there: no single quotes, and no braces around their names.
 */
export const PUBLISH_SCRIPT = String.raw`
import json, os, re, subprocess, sys, unicodedata

TITLE_MAX, DESCRIPTION_MAX_BYTES = 100, 5000
CHAPTER_MIN, CHAPTERS_MIN = 10, 3
LINE, CUE_MAX, CUE_MIN, PAUSE = 42, 6.0, 1.0, 0.8

sys.stdout.reconfigure(encoding="utf-8")
mode, base = sys.argv[1], os.path.realpath(sys.argv[2])
notes = []

def stop(message):
    print("No publish pack: " + message)
    sys.exit(1)

def arg(name):
    return (os.environ.get("ARG_" + name) or "").strip()

def arg_json(name, kind, what):
    if not arg(name):
        return None
    try:
        value = json.loads(arg(name))
    except ValueError as err:
        stop("%s is not JSON (%s)" % (name.lower(), err))
    if not isinstance(value, kind):
        stop("%s must be %s" % (name.lower(), what))
    return value

def inside(folder, path, what):
    full = os.path.realpath(os.path.join(folder, path))
    if not full.startswith(folder + os.sep):
        stop("%s is outside %s: %s" % (what, folder, path))
    if not os.path.isfile(full):
        stop("there is no %s at %s" % (what, full))
    return full

def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as err:
        stop("cannot read %s (%s)" % (path, err))

def duration(path):
    done = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True)
    try:
        return float(done.stdout.strip())
    except ValueError:
        return None

def one_line(text):
    return " ".join(str(text).split())

# Chapters: a list of (second, name), the seconds whole as YouTube shows them.

def clock(seconds):
    hours, rest = divmod(int(seconds), 3600)
    return "%d:%02d:%02d" % (hours, rest // 60, rest % 60) if hours else "%d:%02d" % (rest // 60, rest % 60)

def fit_chapters(marks, total):
    """Joins what is under 10 s to the chapter before it; the first joins the next."""
    marks = [(int(at), name) for at, name in marks]
    while len(marks) > 1:
        ends = [at for at, _ in marks[1:]] + [int(total)]
        short = [i for i, (at, _) in enumerate(marks) if ends[i] - at < CHAPTER_MIN]
        if not short:
            break
        i = short[0]
        at, name = marks.pop(i)
        if i == 0:
            marks[0] = (at, marks[0][1])
        notes.append("chapter \"%s\" at %s is under %d s, so it is part of \"%s\"" % (name, clock(at), CHAPTER_MIN, marks[max(i - 1, 0)][1]))
    if len(marks) < CHAPTERS_MIN:
        notes.append("no chapters: YouTube needs %d of at least %d s each, and this video has %d" % (CHAPTERS_MIN, CHAPTER_MIN, len(marks)))
        return []
    return marks

# Captions: words are (start, end, text, speaker) in seconds of the finished video.

def width(text):
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in text)

def unspaced(c):
    return unicodedata.east_asian_width(c) in "WF" and not "\uac00" <= c <= "\ud7a3"

def join(words):
    text = ""
    for w in words:
        glued = not text or w[2][0] in ",.!?;:%)" or unspaced(text[-1]) or unspaced(w[2][0])
        text += w[2] if glued else " " + w[2]
    return text

def lines(words):
    """One line, or the most even two."""
    whole = join(words)
    if width(whole) <= LINE or len(words) == 1:
        return [whole]
    splits = ([join(words[:i]), join(words[i:])] for i in range(1, len(words)))
    return min(splits, key=lambda pair: max(map(width, pair)))

def build_cues(words, total):
    groups = []
    for w in sorted(words, key=lambda w: w[:2]):
        group = groups[-1] if groups else None
        if group:
            last = group[-1]
            sentence = re.search(r"[.!?\u2026\u3002\uff01\uff1f][\"\u2019\u201d)]*$", last[2]) and last[1] - group[0][0] >= CUE_MIN
            full = w[1] - group[0][0] > CUE_MAX or max(map(width, lines(group + [w]))) > LINE
            if sentence or full or w[0] - last[1] > PAUSE or w[3] != last[3]:
                group = None
        if group:
            group.append(w)
        else:
            groups.append([w])
    cues = []
    for i, group in enumerate(groups):
        start = group[0][0]
        end = max(group[-1][1], start + CUE_MIN)
        limit = groups[i + 1][0][0] if i + 1 < len(groups) else total
        cues.append((start, max(min(end, limit), start + 0.001), "\n".join(lines(group))))
    return cues

def stamp(seconds):
    ms = int(round(seconds * 1000))
    return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)

def srt(cues):
    return "\n".join("%d\n%s --> %s\n%s\n" % (n, stamp(a), stamp(b), text) for n, (a, b, text) in enumerate(cues, 1))

def spoken(data):
    """(start, end, text, speaker) of each timed word in a transcript."""
    words = data.get("words") if isinstance(data, dict) else data
    if not isinstance(words, list):
        stop("the transcript holds no list of words")
    found = []
    for w in words:
        if not isinstance(w, dict) or w.get("type", "word") != "word" or w.get("start") is None or w.get("end") is None:
            continue
        text = one_line(w.get("text") or "")
        if text:
            found.append((float(w["start"]), float(w["end"]), text, w.get("speaker_id")))
    return found

def check_srt(text, total):
    """The cues of an SRT file must be timed in order and end with the video."""
    times = re.findall(r"^(\d+):(\d\d):(\d\d)[,.](\d{3}) --> (\d+):(\d\d):(\d\d)[,.](\d{3})", text, re.M)
    if not times:
        stop("the captions file has no SRT cues")
    before = 0.0
    for t in times:
        a, b = [int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000 for h, m, s, ms in (t[:4], t[4:])]
        if a < before or b <= a:
            stop("the cue at %s is out of order" % stamp(a))
        if b > total + 0.5:
            stop("the captions run to %s, but the video ends at %s: they are of another version" % (stamp(b), stamp(total)))
        before = a

title, description = one_line(arg("TITLE")), arg("DESCRIPTION")
if not title or not description:
    stop("it needs a title and a description")
if len(title) > TITLE_MAX:
    stop("the title has %d characters, YouTube takes %d" % (len(title), TITLE_MAX))
if re.search(r"^\s*\(?\d{1,2}:\d\d\b", description, re.M):
    stop("leave chapter times out of the description: they are added here")

def measured(path):
    seconds = duration(path)
    if not seconds:
        stop("cannot read the length of " + path)
    return seconds

def from_edl():
    """Chapters from the beats and captions from the transcripts, moved to where each range plays."""
    edit, clip = os.path.join(base, "edit"), arg("CLIP")
    if clip and not re.match(r"[A-Za-z0-9][A-Za-z0-9_-]*$", clip):
        stop("clip must be the name of a saved clip")
    edl_path = inside(edit, arg("EDL") or ("clips/%s/edl.json" % clip if clip else "edl.json"), "EDL")
    video = inside(edit, arg("VIDEO") or ("clips/%s/%s.mp4" % (clip, clip) if clip else "final.mp4"), "final render")
    total = measured(video)
    edl = read_json(edl_path)
    try:
        ranges = [(r["source"], float(r["start"]), float(r["end"]), one_line(r.get("beat") or "")) for r in edl["ranges"]]
        sources = dict(edl["sources"])
    except (KeyError, TypeError, ValueError):
        stop("the EDL needs sources, and ranges with source, start and end")

    # A segment is a whole number of frames, so its real length places later cuts better than the EDL.
    starts, at = [], 0.0
    for i, (source, start, end, _) in enumerate(ranges):
        segment = os.path.join(os.path.dirname(edl_path), "clips_graded", "seg_%02d_%s.mp4" % (i, source))
        real = duration(segment) if os.path.isfile(segment) else None
        starts.append(at)
        at += real if real and abs(real - (end - start)) <= 0.15 else end - start
    if abs(total - at) > 0.1 + 0.05 * len(ranges):
        stop("%s runs %.2f s but the EDL %.2f s, so it was rendered from another cut. Render the final again, or pass its edl" % (video, total, at))
    if os.path.getmtime(edl_path) > os.path.getmtime(video):
        notes.append("the EDL was saved after the final was rendered. If the cuts changed, render the final again first")

    names = arg_json("TITLES", dict, "an object of beat to chapter name") or {}
    unknown = sorted(set(names) - set(beat for _, _, _, beat in ranges))
    if unknown:
        stop("titles names beats the EDL does not have: %s. It has: %s" % (", ".join(unknown), ", ".join(dict.fromkeys(r[3] for r in ranges if r[3]))))
    marks = []
    for (_, _, _, beat), at in zip(ranges, starts):
        name = one_line(names.get(beat) or beat.replace("_", " "))
        if name == beat and len(name) > 4 and name.isupper():
            name = name.capitalize()
        if not name and not marks:
            name = "Intro"
        if name and (not marks or marks[-1][1] != name):
            marks.append((at, name))

    footage = os.path.join(base, "footage")
    linked = {}
    for name in sorted(os.listdir(footage)) if os.path.isdir(footage) else []:
        linked.setdefault(os.path.realpath(os.path.join(footage, name)), os.path.splitext(name)[0])
    transcripts = {}
    for name, path in sources.items():
        real = os.path.realpath(str(path))
        for stem in (linked.get(real), os.path.splitext(os.path.basename(real))[0], name):
            found = os.path.join(edit, "transcripts", "%s.json" % stem)
            if stem and os.path.isfile(found):
                transcripts[name] = spoken(read_json(found))
                break
    words = []
    for (source, start, end, _), at in zip(ranges, starts):
        for a, b, text, speaker in transcripts.get(source, []):
            if start <= (a + b) / 2 <= end:
                words.append((at + max(a, start) - start, min(at + min(b, end) - start, total), text, speaker and (source, speaker)))
    return video, total, clip, marks, srt(build_cues(words, total)) if words else ""

def from_project():
    """Chapters as given, and captions from a transcript or SRT file of the finished video."""
    project = arg("PROJECT")
    if not re.match(r"[a-z0-9][a-z0-9-]{0,40}$", project):
        stop("project must be the name of a project folder")
    folder = os.path.join(base, project)
    video = inside(folder, arg("VIDEO") or "final.mp4", "final render")
    total = measured(video)
    marks = []
    for c in arg_json("CHAPTERS", list, "a list of start and title") or []:
        try:
            marks.append((float(c["start"]), one_line(c["title"])))
        except (KeyError, TypeError, ValueError):
            stop("each chapter needs a start in seconds and a title: %s" % json.dumps(c))
    if marks:
        at = [m[0] for m in marks]
        if at[0] != 0 or at != sorted(set(at)) or at[-1] >= total or not all(m[1] for m in marks):
            stop("chapters must start at 0, go up, have a title each and start before the video ends (%.2f s)" % total)
    if not arg("CAPTIONS"):
        return video, total, project, marks, ""
    path = inside(folder, arg("CAPTIONS"), "captions file")
    if path.endswith(".srt"):
        with open(path, encoding="utf-8-sig") as f:
            text = f.read()
        check_srt(text, total)
        return video, total, project, marks, text
    words = spoken(read_json(path))
    if words and max(w[0] for w in words) >= total:
        stop("the transcript runs past the end of the video (%.2f s): transcribe the finished file" % total)
    words = [(a, min(b, total), text, speaker) for a, b, text, speaker in words]
    return video, total, project, marks, srt(build_cues(words, total)) if words else ""

video, total, label, marks, captions = from_edl() if mode == "edl" else from_project()
chapters = fit_chapters(marks, total) if marks else []
if not marks:
    notes.append("no chapters were given")
if chapters:
    description += "\n\n" + "\n".join("%s %s" % (clock(at), name) for at, name in chapters)
if re.search("[<>]", title + description):
    stop("YouTube takes no < or > in a title, description or chapter name")
size = len(description.encode("utf-8"))
if size > DESCRIPTION_MAX_BYTES:
    stop("the description is %d bytes with its chapters, YouTube takes %d" % (size, DESCRIPTION_MAX_BYTES))

srt_path = os.path.splitext(video)[0] + ".srt"
if captions:
    with open(srt_path, "w", encoding="utf-8") as f:
        f.write(captions)

def block(text):
    tick = chr(96)
    fence = tick * max(3, 1 + max([0] + [len(run) for run in re.findall(tick + "+", text)]))
    return "%s\n%s\n%s" % (fence, text, fence)

print("The Publish section for the note:\n")
print("## Publish\n")
if label:
    print("### %s\n" % label)
print("Title:\n\n%s\n" % block(title))
print("Description%s:\n\n%s\n" % (" with chapters" if chapters else "", block(description)))
if captions:
    print("Captions: [%s](SRT_URL)" % os.path.basename(srt_path))
    print("\nSRT file: %s\nUpload it with mcp__run__upload_artifact and put its url in place of SRT_URL." % srt_path)
else:
    print("Captions: none")
    notes.append("no SRT: there are no spoken words to caption" if mode == "edl" or arg("CAPTIONS") else "no SRT: no captions file was given")
for note in notes:
    print("note: " + note)
`;

const TITLE_AND_DESCRIPTION = {
  title: {
    description: 'The video title, at most 100 characters.',
    required: true,
  },
  description: {
    description:
      'The description, without chapter times (they are added). Plain text; at most 5000 bytes with the chapters.',
    required: true,
  },
};

const WHAT =
  'After the final render is approved: make the Publish section for the note. Checks title and ' +
  'description against YouTube limits, adds chapter lines (from 0:00, at least 3, 10 s or longer; ' +
  'shorter ones are joined and listed), writes an SRT file beside the video and prints the section ' +
  'as Markdown. Free, and posts nothing. ';

/** For the video editor. `python` runs the script, e.g. `"$P"`. */
export const editorPublishTool = (python: string): AutomationTool => ({
  name: 'publish_pack',
  description:
    WHAT +
    'Chapters come from the beats and times of the EDL, captions from the transcripts.',
  run: `${python} -I -c '${PUBLISH_SCRIPT}' edl {job_dir}`,
  params: {
    ...TITLE_AND_DESCRIPTION,
    titles: {
      description:
        'Chapter names viewers will read, as a JSON object of beat to name, e.g. {"HOOK": "Why edits take days"}. ' +
        'A beat left out keeps its own text; neighbours with one name become one chapter.',
    },
    clip: {
      description:
        'In clips mode, the name of the rendered clip to make the section for.',
    },
    edl: { description: 'EDL path under edit/; default edl.json.' },
    video: {
      description: 'Final render, a path under edit/; default final.mp4.',
    },
  },
  timeout: 120,
});

/** For the video maker. `env` is how its tools start. */
export const makerPublishTool = (env: string): AutomationTool => ({
  name: 'publish_pack',
  description: WHAT,
  run: `${env} python3 -I -c '${PUBLISH_SCRIPT}' project {job_dir}/video`,
  params: {
    project: {
      description: 'The project folder under video/.',
      required: true,
    },
    ...TITLE_AND_DESCRIPTION,
    chapters: {
      description:
        'JSON list of {"start": seconds, "title": "..."}, the first at 0. Leave it out for a video too short for three.',
    },
    captions: {
      description:
        'File in the project folder with the spoken words of the finished video: the transcript.json ' +
        'of hyperframes transcribe, or an .srt. Leave it out when nobody speaks.',
    },
    video: {
      description: 'Final render in the project folder; default final.mp4.',
    },
  },
  timeout: 120,
});
