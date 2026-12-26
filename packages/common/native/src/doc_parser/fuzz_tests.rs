//! Seeded fuzz tests for markdown → doc → markdown.
//!
//! Each case builds a random markdown document from a seed, writes it into a
//! doc and reads it back, and checks that the result is stable: a second trip
//! changes nothing, the same seed gives the same bytes, and no plain word is
//! lost. A failing case prints its seed; replay it alone with
//! `NG_FUZZ_SEED=<seed> NG_FUZZ_CASES=1 cargo test -p notesgraph_common
//! --features ydoc-loader fuzz -- --include-ignored`.

use std::panic::{AssertUnwindSafe, catch_unwind};

use super::{build_full_doc, parse_doc_to_markdown};

const DEFAULT_SEED: u64 = 0x5eed_2026;
const DEFAULT_CASES: u64 = 300;

/// splitmix64: small, fast and the same on every platform.
struct Rng(u64);

impl Rng {
  fn next(&mut self) -> u64 {
    self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
    let mut z = self.0;
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
  }

  fn below(&mut self, n: usize) -> usize {
    (self.next() % n as u64) as usize
  }

  fn chance(&mut self, percent: u64) -> bool {
    self.next() % 100 < percent
  }

  fn pick<'a>(&mut self, items: &'a [&'a str]) -> &'a str {
    items[self.below(items.len())]
  }
}

/// The markdown shapes a run may generate. A shape the round-trip is known to
/// get wrong is off in the main test and has its own ignored test naming why.
#[derive(Clone, Copy)]
struct Shapes {
  punctuation: bool,
  /// "1." among the punctuation, so a list item's text can be a bare marker.
  list_marker_text: bool,
  soft_breaks: bool,
  indented_lines: bool,
  nested_lists: bool,
}

impl Shapes {
  const STABLE: Shapes = Shapes {
    punctuation: true,
    list_marker_text: false,
    soft_breaks: true,
    indented_lines: true,
    nested_lists: true,
  };
}

const WORDS: &[&str] = &[
  "alpha",
  "beta",
  "gamma",
  "notes",
  "graph",
  "wf",
  "gale",
  "slender",
  "café",
  "日本語",
  "x1",
  "42",
  "naïve",
];
const PUNCTUATION: &[&str] = &[
  "a*b",
  "snake_case",
  "#tag",
  "[x]",
  "<tag>",
  "&amp;",
  "back\\slash",
  "pipe|bar",
  "`tick",
  "~tilde",
  "!bang",
  "(paren)",
  "end.",
];
const LIST_MARKER: &str = "1.";

fn word(rng: &mut Rng, shapes: Shapes) -> String {
  if shapes.punctuation && rng.chance(15) {
    if shapes.list_marker_text && rng.chance(8) {
      LIST_MARKER.to_string()
    } else {
      rng.pick(PUNCTUATION).to_string()
    }
  } else {
    rng.pick(WORDS).to_string()
  }
}

fn inline(rng: &mut Rng, shapes: Shapes) -> String {
  let count = 1 + rng.below(6);
  (0..count)
    .map(|_| {
      let w = rng.pick(WORDS);
      match rng.below(10) {
        0 => format!("**{w}**"),
        1 => format!("_{w}_"),
        2 => format!("~~{w}~~"),
        3 => format!("`{w}`"),
        4 => format!("[{w}](https://example.com/{w})"),
        _ => word(rng, shapes),
      }
    })
    .collect::<Vec<_>>()
    .join(" ")
}

fn block(rng: &mut Rng, shapes: Shapes) -> String {
  match rng.below(10) {
    0 => format!("{} {}", "#".repeat(1 + rng.below(6)), inline(rng, shapes)),
    1 | 2 => {
      let marker = *[("- "), ("1. "), ("- [ ] "), ("- [x] ")].get(rng.below(4)).unwrap();
      let items = 1 + rng.below(4);
      let mut lines = Vec::new();
      for _ in 0..items {
        lines.push(format!("{marker}{}", inline(rng, shapes)));
        if shapes.nested_lists && rng.chance(30) {
          lines.push(format!("  - {}", inline(rng, shapes)));
        }
      }
      lines.join("\n")
    }
    3 => format!("> {}", inline(rng, shapes)),
    4 => {
      let lang = rng.pick(&["", "rust", "python", "plain text"]);
      let lines = (0..1 + rng.below(3))
        .map(|_| {
          let indent = ["", "\t", "    "][rng.below(3)];
          format!("{indent}{}", rng.pick(WORDS))
        })
        .collect::<Vec<_>>();
      format!("```{lang}\n{}\n```", lines.join("\n"))
    }
    5 => "---".to_string(),
    6 => format!(
      "| {} | {} |\n| --- | --- |\n| {} | {} |",
      rng.pick(WORDS),
      rng.pick(WORDS),
      rng.pick(WORDS),
      rng.pick(WORDS)
    ),
    7 if shapes.indented_lines => {
      // A line with tab-indented lines under it, as in a pasted outline.
      let mut lines = vec![inline(rng, shapes)];
      for _ in 0..1 + rng.below(3) {
        lines.push(format!("\t{}", inline(rng, shapes)));
      }
      lines.join("\n")
    }
    8 if shapes.soft_breaks => format!("{}\n{}", inline(rng, shapes), inline(rng, shapes)),
    _ => inline(rng, shapes),
  }
}

fn document(seed: u64, shapes: Shapes) -> String {
  let mut rng = Rng(seed);
  (0..1 + rng.below(8))
    .map(|_| block(&mut rng, shapes))
    .collect::<Vec<_>>()
    .join("\n\n")
}

fn to_markdown(markdown: &str) -> Result<String, String> {
  let doc_id = "fuzz-doc";
  let bin = build_full_doc("Fuzz", markdown, doc_id).map_err(|e| format!("build_full_doc failed: {e}"))?;
  let result = parse_doc_to_markdown(bin, doc_id.to_string(), false, None).map_err(|e| format!("parse failed: {e}"))?;
  Ok(result.markdown)
}

/// The plain words of `markdown` that must survive the trip.
fn plain_words(markdown: &str) -> Vec<&str> {
  markdown
    .split(|c: char| !c.is_alphanumeric())
    .filter(|w| WORDS.contains(w))
    .collect()
}

fn check_case(seed: u64, shapes: Shapes) -> Result<(), String> {
  let input = document(seed, shapes);
  if document(seed, shapes) != input {
    return Err("the same seed made two different documents".into());
  }
  let once = to_markdown(&input)?;
  if to_markdown(&input)? != once {
    return Err("the same input gave two different outputs".into());
  }
  for w in plain_words(&input) {
    if !once.contains(w) {
      return Err(format!("lost the word {w:?}\n--- input\n{input}\n--- output\n{once}"));
    }
  }
  let twice = to_markdown(&once)?;
  if twice != once {
    return Err(format!(
      "a second trip changed the markdown\n--- input\n{input}\n--- once\n{once}\n--- twice\n{twice}"
    ));
  }
  Ok(())
}

fn env_u64(name: &str) -> Option<u64> {
  let value = std::env::var(name).ok()?;
  let value = value.trim();
  match value.strip_prefix("0x") {
    Some(hex) => u64::from_str_radix(hex, 16).ok(),
    None => value.parse().ok(),
  }
}

/// Runs the cases for `shapes`, panicking with every failing seed (the first
/// one in full) so each can be replayed alone.
fn run(name: &str, shapes: Shapes) {
  let base = env_u64("NG_FUZZ_SEED").unwrap_or(DEFAULT_SEED);
  let cases = env_u64("NG_FUZZ_CASES").unwrap_or(DEFAULT_CASES);
  let mut failures = Vec::new();
  for i in 0..cases {
    let seed = base.wrapping_add(i);
    let outcome = catch_unwind(AssertUnwindSafe(|| check_case(seed, shapes)))
      .unwrap_or_else(|panic| Err(format!("panicked: {panic:?}")));
    if let Err(reason) = outcome {
      failures.push((seed, reason));
    }
  }
  if let Some((seed, reason)) = failures.first() {
    let seeds = failures.iter().map(|(s, _)| s.to_string()).collect::<Vec<_>>();
    panic!(
      "{name}: {} of {cases} cases failed (seeds {}).\nFirst, seed {seed}; replay with NG_FUZZ_SEED={seed} \
       NG_FUZZ_CASES=1:\n{reason}",
      failures.len(),
      seeds.join(", ")
    );
  }
}

#[test]
fn fuzz_markdown_roundtrip() {
  run("fuzz_markdown_roundtrip", Shapes::STABLE);
}

#[test]
#[ignore = "known: a list item whose text is only a list marker (`- 1.`) reads as an empty item holding a nested list; \
            the writer puts that empty nested item right after its parent's text, where an empty item can't start a \
            list, so the next read folds it into the parent's text (seed 1592598797)"]
fn fuzz_markdown_roundtrip_list_marker_text() {
  run(
    "fuzz_markdown_roundtrip_list_marker_text",
    Shapes {
      list_marker_text: true,
      ..Shapes::STABLE
    },
  );
}
