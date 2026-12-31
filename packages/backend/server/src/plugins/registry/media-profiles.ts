/**
 * Where a video is going, as a frame size and the platform's length and file
 * size limits. The video editor's render tool (agent-profiles.ts) and the
 * video maker's tools (video-maker.ts) take one of these names as `profile`.
 * After OpenMontage's lib/media_profiles.py, with the limits as they were in
 * December 2026:
 *
 * - shorts: YouTube Shorts take up to 3 minutes. Instagram's API takes Reels
 *   up to 300 MB; Reels over 3 minutes are not recommended to non-followers.
 * - square: a square post on Instagram is a Reel, so it has the same limits.
 * - linkedin: 5 GB, and 10 minutes on a company page (15 on a person's).
 */
export interface MediaProfile {
  width: number;
  height: number;
  /** The longest video the platform takes, in seconds. */
  maxSeconds?: number;
  /** The largest file the platform takes, in MB of 1,000,000 bytes. */
  maxMB?: number;
  /** The browser window record_web films: CSS size, and its scale to the frame. */
  viewport: { width: number; height: number; scale: number };
}

// 1536x864 at 1.25 is the 125% zoom demo mode is laid out for.
const WIDE = { width: 1536, height: 864, scale: 1.25 };

export const MEDIA_PROFILES = {
  landscape: { width: 1920, height: 1080, viewport: WIDE },
  shorts: {
    width: 1080,
    height: 1920,
    maxSeconds: 180,
    maxMB: 300,
    viewport: { width: 720, height: 1280, scale: 1.5 },
  },
  square: {
    width: 1080,
    height: 1080,
    maxSeconds: 180,
    maxMB: 300,
    viewport: { width: 864, height: 864, scale: 1.25 },
  },
  linkedin: {
    width: 1920,
    height: 1080,
    maxSeconds: 600,
    maxMB: 5000,
    viewport: WIDE,
  },
} satisfies Record<string, MediaProfile>;

/** Other names people use for a profile. */
const ALIASES = { reels: 'shorts' };

const limits = ({ maxSeconds, maxMB }: MediaProfile) =>
  [maxSeconds && `${maxSeconds} s`, maxMB && `${maxMB} MB`]
    .filter(Boolean)
    .join(', ');

/** The profiles in one line, for tool descriptions and prompts. */
export const MEDIA_PROFILE_LIST = Object.entries<MediaProfile>(MEDIA_PROFILES)
  .map(([name, profile]) => {
    const max = limits(profile);
    const label = name === 'shorts' ? 'shorts (or reels)' : name;
    return `${label} ${profile.width}x${profile.height}${max && `, at most ${max}`}`;
  })
  .join('; ');

const ALL: Record<string, MediaProfile> = {
  ...MEDIA_PROFILES,
  ...Object.fromEntries(
    Object.entries(ALIASES).map(([alias, name]) => [
      alias,
      MEDIA_PROFILES[name as keyof typeof MEDIA_PROFILES],
    ])
  ),
};

/**
 * For the video maker's device scripts (video-maker-scripts.ts): the table,
 * a lookup, and the check of a video against its profile. Plain Node ESM.
 */
export const MEDIA_PROFILES_JS =
  `const PROFILES = ${JSON.stringify(ALL)};\n` +
  String.raw`export function profileOf(name) {
  if (!Object.hasOwn(PROFILES, name)) {
    throw new Error('unknown profile: ' + name + ' (use one of ' + Object.keys(PROFILES).join(', ') + ')');
  }
  return PROFILES[name];
}

// What keeps a video off the platform; an unknown measure is left out.
export function profileProblems(name, { width, height, seconds, bytes }) {
  const p = profileOf(name);
  const problems = [];
  if (width && height && (width !== p.width || height !== p.height)) {
    problems.push('the frame is ' + width + 'x' + height + ', ' + name + ' is ' + p.width + 'x' + p.height);
  }
  if (p.maxSeconds && seconds > p.maxSeconds) {
    problems.push('it runs ' + seconds.toFixed(2) + ' s, ' + name + ' takes at most ' + p.maxSeconds + ' s');
  }
  if (p.maxMB && bytes > p.maxMB * 1e6) {
    problems.push('it is ' + (bytes / 1e6).toFixed(1) + ' MB, ' + name + ' takes at most ' + p.maxMB + ' MB');
  }
  return problems;
}
`;

/**
 * Runs video-use's render.py with every segment framed for $ARG_PROFILE, for
 * the video editor's render tool:
 *
 *   python -c <this> <helpers dir> <edl.json> <out.mp4> [render.py flags]
 *
 * The framing goes into the per-segment filter, so overlays and subtitles,
 * which render.py puts on last, are never cropped or squeezed with the
 * picture. The length is checked before rendering, the file after.
 * It sits inside single quotes in a shell command: no single quotes here.
 */
export const RENDER_PROFILE_PY =
  String.raw`import json, os, subprocess, sys
PROFILES = json.loads("""` +
  JSON.stringify(ALL) +
  String.raw`""")
helpers, edl, out = sys.argv[1:4]
flags = sys.argv[4:]
name = os.environ["ARG_PROFILE"]
fit = os.environ.get("ARG_FIT") or "crop"
if name not in PROFILES:
    sys.exit("unknown profile: " + name + " (use one of " + ", ".join(PROFILES) + ")")
if fit not in ("crop", "pad"):
    sys.exit(f"unknown fit: {fit} (use crop or pad)")
p = PROFILES[name]
W, H = p["width"], p["height"]
longest = p.get("maxSeconds")
largest = p.get("maxMB")

def check_length(seconds, what):
    if longest and round(seconds, 2) > longest:
        sys.exit(f"{what} runs {seconds:.2f} s, {name} takes at most {longest} s: cut {seconds - longest:.2f} s or use another profile")

with open(edl) as f:
    ranges = json.load(f)["ranges"]
check_length(sum(float(r["end"]) - float(r["start"]) for r in ranges), "the cut")

sys.path.insert(0, helpers)
import render

if fit == "crop":
    frame = f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1"
else:
    frame = f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,setsar=1"

# render.py first scales a source to 1920 on its long side (a portrait one by
# height). Scale to 1920 on the long side of the frame instead, so a landscape
# source cropped to a tall frame is not shrunk to 1080 high and blown up again.
if H != W:
    render.is_portrait_source = lambda video: H > W
extract = render.extract_segment

def framed(source, start, duration, grade, *rest, **options):
    return extract(source, start, duration, f"{frame},{grade}" if grade else frame, *rest, **options)

render.extract_segment = framed
sys.argv = ["render.py", edl, "-o", out, *flags]
render.main()

probe = json.loads(subprocess.check_output([
    "ffprobe", "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height:format=duration,size", "-of", "json", out,
]))
size = (probe["streams"][0]["width"], probe["streams"][0]["height"])
if size != (W, H):
    sys.exit(f"{out} is {size[0]}x{size[1]}, {name} is {W}x{H}")
check_length(float(probe["format"]["duration"]), out)
if "--preview" in flags:
    print(f"{name}: {W}x{H}, length fits; the file size is checked on the final")
    sys.exit()
megabytes = int(probe["format"]["size"]) / 1e6
if largest and megabytes > largest:
    sys.exit(f"{out} is {megabytes:.1f} MB, {name} takes at most {largest} MB: shorten the cut or use another profile")
print(f"{name}: {W}x{H}, within its limits")`;

/**
 * An ffmpeg scale that makes the short side 720 pixels, whichever it is.
 * For double quotes in a shell command or a plain argument.
 */
export const SHORT_SIDE_720 =
  "scale='if(gt(iw,ih),-2,720)':'if(gt(iw,ih),720,-2)'";
