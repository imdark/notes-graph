/// Most words a link type written with spaces may have ("is blocked by").
const MAX_KEY_WORDS: usize = 3;

/// Reads the `key::` a person writes before a link, e.g. `depends-on::
/// [[Note]]`, while walking a block's text. The type also covers the links that
/// follow on the same line with only commas, `&` or "and" between them. Text
/// that could be read more than one way gives no type.
#[derive(Default)]
pub(super) struct LinkTypeReader {
  /// The text on this line since the last link.
  gap: String,
  current: Option<String>,
}

impl LinkTypeReader {
  pub(super) fn text(&mut self, text: &str) {
    match text.rsplit_once('\n') {
      Some((_, last_line)) => {
        self.stop();
        self.gap.push_str(last_line);
      }
      None => self.gap.push_str(text),
    }
  }

  /// Something that is neither plain text nor a link: no type reaches over it.
  pub(super) fn stop(&mut self) {
    self.gap.clear();
    self.current = None;
  }

  /// The type of the link that stands here.
  pub(super) fn link(&mut self) -> Option<String> {
    if !is_list_separator(&self.gap) {
      self.current = key_at_end(&self.gap);
    }
    self.gap.clear();
    self.current.clone()
  }
}

fn is_list_separator(gap: &str) -> bool {
  gap
    .split(|c: char| c.is_whitespace() || c == ',')
    .all(|word| matches!(word, "" | "&" | "and"))
}

/// The link type `text` ends with, in lowercase with hyphens between words.
fn key_at_end(text: &str) -> Option<String> {
  let text = text.trim_end().strip_suffix("::")?;
  let mut words: Vec<&str> = Vec::new();

  for word in text.split(char::is_whitespace).rev() {
    if word.is_empty() {
      // A space between the key and its "::"
      if words.is_empty() {
        return None;
      }
      continue;
    }
    let bare = word.trim_start_matches(['(', '[', '{', '"', '“']);
    if is_key_word(bare) {
      words.push(bare);
      // "see depends-on::": a word joined with a hyphen is the whole key
      let joined = words.len() == 1 && bare.contains(['-', '_']);
      if joined || bare.len() < word.len() {
        break;
      }
      continue;
    }
    let ends_phrase = word.starts_with('#') || word.ends_with(|c: char| ",;.:!?)]}|–—-".contains(c));
    if !words.is_empty() && ends_phrase {
      break;
    }
    return None;
  }

  if words.is_empty() || words.len() > MAX_KEY_WORDS {
    return None;
  }
  words.reverse();
  let key = words.join("-").to_lowercase().replace('_', "-");
  key.chars().any(char::is_alphabetic).then_some(key)
}

fn is_key_word(word: &str) -> bool {
  word.starts_with(char::is_alphanumeric)
    && word.ends_with(char::is_alphanumeric)
    && word.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_')
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn reads_the_key_before_a_link() {
    for (text, key) in [
      ("depends-on:: ", Some("depends-on")),
      ("depends-on::", Some("depends-on")),
      ("Depends on:: ", Some("depends-on")),
      ("blocked_by:: ", Some("blocked-by")),
      ("see depends-on:: ", Some("depends-on")),
      ("Fix the login page #personal blocked by:: ", Some("blocked-by")),
      ("A claim. Supports:: ", Some("supports")),
      ("(source:: ", Some("source")),
      ("מקור:: ", Some("מקור")),
      // not a key
      ("depends on ", None),
      ("depends on: ", None),
      ("depends on :: ", None),
      (":: ", None),
      ("10:: ", None),
      // where the key starts is a guess
      ("Fix the login page blocked by:: ", None),
      ("don't use:: ", None),
      ("https://example.com/a:: ", None),
    ] {
      assert_eq!(key_at_end(text).as_deref(), key, "{text:?}");
    }
  }

  #[test]
  fn a_type_covers_a_list_of_links_and_no_more() {
    let mut reader = LinkTypeReader::default();
    reader.text("supports:: ");
    assert_eq!(reader.link().as_deref(), Some("supports"));
    reader.text(", ");
    assert_eq!(reader.link().as_deref(), Some("supports"));
    reader.text(" and ");
    assert_eq!(reader.link().as_deref(), Some("supports"));
    reader.text(", contradicts:: ");
    assert_eq!(reader.link().as_deref(), Some("contradicts"));
    reader.text(" as said in ");
    assert_eq!(reader.link(), None);
    reader.text(", ");
    assert_eq!(reader.link(), None);

    reader.text("uses:: ");
    assert_eq!(reader.link().as_deref(), Some("uses"));
    reader.text("\n");
    assert_eq!(reader.link(), None);
    reader.text("uses:: ");
    reader.stop();
    assert_eq!(reader.link(), None);
  }
}
