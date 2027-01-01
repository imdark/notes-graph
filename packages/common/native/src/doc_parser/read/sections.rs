use y_octo::Map;

use crate::doc_parser::{blocksuite::get_string, value::value_to_string};

struct Heading {
  level: u8,
  title: String,
  block_id: String,
}

/// The headings whose sections are open at a point in the doc, outermost
/// first. A section runs to the next heading of the same or a higher level,
/// as in the outline `read_section` reads by (`mcp/outline.ts`).
#[derive(Default)]
pub(super) struct OpenHeadings(Vec<Heading>);

impl OpenHeadings {
  /// Opens the block's section when it is a heading.
  pub(super) fn enter(&mut self, block_id: &str, block: &Map) {
    let Some(level) = get_string(block, "prop:type").as_deref().and_then(heading_level) else {
      return;
    };
    let text = block.get("prop:text").and_then(|value| value_to_string(&value));
    self.0.retain(|open| open.level < level);
    self.0.push(Heading {
      level,
      title: text.unwrap_or_default().trim().to_string(),
      block_id: block_id.to_string(),
    });
  }

  /// The titles from the top-level heading down, and the last one's block id.
  pub(super) fn path(&self) -> Option<(Vec<String>, String)> {
    let last = self.0.last()?;
    let titles = self.0.iter().map(|heading| heading.title.clone()).collect();
    Some((titles, last.block_id.clone()))
  }
}

fn heading_level(block_type: &str) -> Option<u8> {
  match block_type.strip_prefix('h')?.parse() {
    Ok(level @ 1..=6) => Some(level),
    _ => None,
  }
}
