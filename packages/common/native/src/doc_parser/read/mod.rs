mod database;
mod org_task;
mod sections;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use y_octo::{Any, Map};

pub(crate) use self::database::database_markdown;
use self::database::{collect_database_cell_references, database_summary_text, gather_database_texts};
use self::org_task::{collect_hashtags, collect_org_task_props};
use self::sections::OpenHeadings;
use super::{
  ParseError,
  block_spec::{BlockFlavour, BlockSpec, ImageSpec},
  blocksuite::{
    DocContext, collect_child_ids, get_block_id, get_flavour, get_list_depth, get_string, nearest_by_flavour,
  },
  doc_loader::load_doc,
  markdown::{DeltaToMdOptions, InlineReferencePayload, MarkdownRenderer, extract_inline_references},
  schema::{NOTE_FLAVOUR, PAGE_FLAVOUR},
  value::{any_as_string, any_truthy, build_reference_payload, params_value_to_json, value_to_string},
};

const SUMMARY_LIMIT: usize = 1000;
const DEFAULT_PAGE_TITLE: &str = "Untitled";
const KNOWN_UNSUPPORTED_MARKDOWN_FLAVOURS: [&str; 10] = [
  "notesgraph:attachment",
  "notesgraph:callout",
  "notesgraph:note",
  "notesgraph:edgeless-text",
  "notesgraph:embed-linked-doc",
  "notesgraph:embed-synced-doc",
  "notesgraph:frame",
  "notesgraph:latex",
  "notesgraph:surface",
  "notesgraph:surface-ref",
];

const BOOKMARK_FLAVOURS: [&str; 6] = [
  "notesgraph:bookmark",
  "notesgraph:embed-youtube",
  "notesgraph:embed-iframe",
  "notesgraph:embed-figma",
  "notesgraph:embed-github",
  "notesgraph:embed-loom",
];

struct SummaryBuilder {
  summary: String,
  remaining: Option<isize>,
}

impl SummaryBuilder {
  fn new(limit: isize) -> Self {
    let remaining = if limit < 0 { None } else { Some(limit) };
    Self {
      summary: String::new(),
      remaining,
    }
  }

  fn is_unlimited(&self) -> bool {
    self.remaining.is_none()
  }

  fn push_text(&mut self, text: &str, len: usize) {
    match self.remaining {
      None => self.summary.push_str(text),
      Some(remaining) if remaining > 0 => {
        self.summary.push_str(text);
        self.remaining = Some(remaining - len as isize);
      }
      _ => {}
    }
  }

  fn push_raw(&mut self, text: &str) {
    self.summary.push_str(text);
  }

  fn into_string(self) -> String {
    self.summary
  }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlockInfo {
  pub block_id: String,
  pub flavour: String,
  pub content: Option<Vec<String>>,
  pub blob: Option<Vec<String>>,
  pub ref_doc_id: Option<Vec<String>>,
  pub ref_info: Option<Vec<String>>,
  pub parent_flavour: Option<String>,
  pub parent_block_id: Option<String>,
  pub additional: Option<String>,
  /// checkbox state for `notesgraph:list` todo items: 'todo' | 'done'
  pub todo_status: Option<String>,
  /// breadcrumb of ancestor block text for a nested todo
  pub todo_trail: Option<String>,
  /// inline #hashtags from the block's text, lowercase-normalized
  pub tags: Option<Vec<String>>,
  /// arbitrary inline properties as encoded `key:value` tokens (#key:value)
  pub props: Option<Vec<String>>,
  /// full org-mode status, kebab-cased: 'todo'|'in-progress'|'done'|keyword
  pub org_status: Option<String>,
  /// block creation time (meta:createdAt), ISO-8601 UTC
  pub created_at: Option<String>,
  /// org planning timestamps, naive ISO (`YYYY-MM-DDTHH:MM`)
  pub scheduled_at: Option<String>,
  pub deadline_at: Option<String>,
  pub started_at: Option<String>,
  pub closed_at: Option<String>,
}

impl BlockInfo {
  fn base(
    block_id: &str,
    flavour: &str,
    parent_flavour: Option<&String>,
    parent_block_id: Option<&String>,
    additional: Option<String>,
  ) -> Self {
    Self {
      block_id: block_id.to_string(),
      flavour: flavour.to_string(),
      content: None,
      blob: None,
      ref_doc_id: None,
      ref_info: None,
      parent_flavour: parent_flavour.cloned(),
      parent_block_id: parent_block_id.cloned(),
      additional,
      todo_status: None,
      todo_trail: None,
      tags: None,
      props: None,
      org_status: None,
      created_at: None,
      scheduled_at: None,
      deadline_at: None,
      started_at: None,
      closed_at: None,
    }
  }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CrawlResult {
  pub blocks: Vec<BlockInfo>,
  pub title: String,
  pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageDocContent {
  pub title: String,
  pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceDocContent {
  pub name: String,
  #[serde(rename = "avatarKey")]
  pub avatar_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarkdownResult {
  pub title: String,
  pub markdown: String,
  pub known_unsupported_blocks: Vec<String>,
  pub unknown_blocks: Vec<String>,
}

fn is_known_unsupported_markdown_flavour(flavour: &str) -> bool {
  KNOWN_UNSUPPORTED_MARKDOWN_FLAVOURS.contains(&flavour) || flavour.starts_with("notesgraph:edgeless-")
}

fn is_edgeless_markdown_flavour(flavour: &str) -> bool {
  matches!(
    flavour,
    "notesgraph:surface" | "notesgraph:frame" | "notesgraph:surface-ref"
  ) || flavour.starts_with("notesgraph:edgeless-")
}

fn has_skipped_markdown_ancestor(
  block_id: &str,
  parent_lookup: &HashMap<String, String>,
  skipped_subtrees: &HashSet<String>,
) -> bool {
  let mut cursor = parent_lookup.get(block_id).cloned();
  while let Some(parent_id) = cursor {
    if skipped_subtrees.contains(&parent_id) {
      return true;
    }
    cursor = parent_lookup.get(&parent_id).cloned();
  }
  false
}

pub fn parse_workspace_doc(doc_bin: Vec<u8>) -> Result<Option<WorkspaceDocContent>, ParseError> {
  let doc = load_doc(&doc_bin, None)?;

  let meta = match doc.get_map("meta") {
    Ok(meta) => meta,
    Err(_) => return Ok(None),
  };

  let name = get_string(&meta, "name").unwrap_or_default();
  let avatar_key = get_string(&meta, "avatar").unwrap_or_default();

  Ok(Some(WorkspaceDocContent { name, avatar_key }))
}

pub fn parse_page_doc(
  doc_bin: Vec<u8>,
  max_summary_length: Option<isize>,
) -> Result<Option<PageDocContent>, ParseError> {
  let doc = load_doc(&doc_bin, None)?;

  let blocks_map = match doc.get_map("blocks") {
    Ok(map) => map,
    Err(_) => return Ok(None),
  };

  if blocks_map.is_empty() {
    return Ok(None);
  }

  let Some(context) = DocContext::from_blocks_map(&blocks_map, PAGE_FLAVOUR) else {
    return Ok(None);
  };

  let mut walker = context.walker();
  let mut content = PageDocContent {
    title: context
      .block_pool
      .get(&context.root_block_id)
      .and_then(|block| get_string(block, "prop:title"))
      .unwrap_or_default(),
    summary: String::new(),
  };
  let mut summary = SummaryBuilder::new(max_summary_length.unwrap_or(150));

  while let Some((_parent_block_id, block_id)) = walker.next() {
    let Some(block) = context.block_pool.get(&block_id) else {
      continue;
    };

    let Some(flavour) = get_flavour(block) else {
      continue;
    };

    match flavour.as_str() {
      "notesgraph:page" | "notesgraph:note" => {
        walker.enqueue_children(&block_id, block);
      }
      "notesgraph:attachment" | "notesgraph:transcription" | "notesgraph:callout" => {
        if summary.is_unlimited() {
          walker.enqueue_children(&block_id, block);
        }
      }
      "notesgraph:database" => {
        if summary.is_unlimited()
          && let Some(text) = database_summary_text(block, &context)
        {
          summary.push_raw(&text);
        }
      }
      "notesgraph:table" => {
        if summary.is_unlimited() {
          let contents = table_cell_texts(block);
          if !contents.is_empty() {
            summary.push_raw(&contents.join("|"));
          }
        }
      }
      "notesgraph:paragraph" | "notesgraph:list" | "notesgraph:code" => {
        walker.enqueue_children(&block_id, block);
        if let Some((text, len)) = text_content_for_summary(block, "prop:text") {
          summary.push_text(&text, len);
        }
      }
      _ => {}
    }
  }

  content.summary = summary.into_string();
  Ok(Some(content))
}

pub fn parse_doc_to_markdown(
  doc_bin: Vec<u8>,
  doc_id: String,
  ai_editable: bool,
  doc_url_prefix: Option<String>,
) -> Result<MarkdownResult, ParseError> {
  let doc = load_doc(&doc_bin, Some(doc_id.as_str()))?;

  let blocks_map = doc.get_map("blocks")?;
  if blocks_map.is_empty() {
    return Ok(MarkdownResult {
      title: "".into(),
      markdown: "".into(),
      known_unsupported_blocks: vec![],
      unknown_blocks: vec![],
    });
  }

  let context = DocContext::from_blocks_map(&blocks_map, PAGE_FLAVOUR)
    .ok_or_else(|| ParseError::ParserError("root block not found".into()))?;
  let root_block_id = context.root_block_id.clone();
  let mut walker = context.walker();
  let mut doc_title = String::from(DEFAULT_PAGE_TITLE);
  let mut markdown = String::new();
  let mut known_unsupported_blocks = Vec::new();
  let mut unknown_blocks = Vec::new();
  let mut skipped_subtrees = HashSet::new();
  let md_options = DeltaToMdOptions::new(doc_url_prefix);
  let renderer = MarkdownRenderer::new(&md_options);

  while let Some((_parent_block_id, block_id)) = walker.next() {
    let block = match context.block_pool.get(&block_id) {
      Some(block) => block,
      None => continue,
    };

    let flavour = match get_flavour(block) {
      Some(flavour) => flavour,
      None => continue,
    };

    if flavour == PAGE_FLAVOUR {
      // enqueue children first to keep traversal order similar to JS implementation
      walker.enqueue_children(&block_id, block);
      let title = get_string(block, "prop:title").unwrap_or_default();
      doc_title = title.clone();
      continue;
    }

    let parent_id = context.parent_lookup.get(&block_id);
    let parent_flavour = parent_id
      .and_then(|id| context.block_pool.get(id))
      .and_then(get_flavour);

    if parent_flavour.as_deref() == Some("notesgraph:database") {
      continue;
    }

    // enqueue children first to keep traversal order similar to JS implementation
    walker.enqueue_children(&block_id, block);

    if is_known_unsupported_markdown_flavour(flavour.as_str()) {
      known_unsupported_blocks.push(format!("{block_id}:{flavour}"));
      if is_edgeless_markdown_flavour(flavour.as_str()) {
        skipped_subtrees.insert(block_id.clone());
      }
      continue;
    }

    if BlockFlavour::from_str(flavour.as_str()).is_none() && flavour.as_str() != "notesgraph:database" {
      unknown_blocks.push(format!("{block_id}:{flavour}"));
      skipped_subtrees.insert(block_id.clone());
      continue;
    }

    if has_skipped_markdown_ancestor(&block_id, &context.parent_lookup, &skipped_subtrees) {
      continue;
    }

    let block_level = if ai_editable {
      block_level(&block_id, &root_block_id, &context.parent_lookup)
    } else {
      0
    };
    let ai_block = ai_editable && block_level == 2;

    let block_markdown = render_block_markdown(&context, &block_id, block, &flavour, &renderer, &md_options);

    if ai_block {
      markdown.push_str(&format!("<!-- block_id={block_id} flavour={flavour} -->\n"));
    }
    markdown.push_str(&block_markdown);
  }

  Ok(MarkdownResult {
    title: doc_title,
    markdown,
    known_unsupported_blocks,
    unknown_blocks,
  })
}

/// The markdown one block reads as in `parse_doc_to_markdown`. A database
/// (board, task list) reads as its title as a `###` heading over a table of
/// its rows.
fn render_block_markdown(
  context: &DocContext,
  block_id: &str,
  block: &Map,
  flavour: &str,
  renderer: &MarkdownRenderer,
  md_options: &DeltaToMdOptions,
) -> String {
  let mut block_markdown = String::new();
  if flavour == "notesgraph:database" {
    return database_markdown(block, &context.block_pool, md_options);
  }
  let Some(block_flavour) = BlockFlavour::from_str(flavour) else {
    return block_markdown;
  };
  let spec = BlockSpec::from_block_map_with_flavour(block, block_flavour);
  let list_depth = if block_flavour == BlockFlavour::List {
    get_list_depth(block_id, &context.parent_lookup, &context.block_pool)
  } else {
    0
  };
  renderer.write_block(&mut block_markdown, &spec, list_depth);
  block_markdown
}

/// The markdown `parse_doc_to_markdown` writes for one block, followed, with
/// `descendants`, by what it writes for the blocks under it. The update
/// differ parses this back to recognise a block an agent's rewrite returned
/// unchanged.
pub(crate) fn block_markdown(context: &DocContext, block_id: &str, descendants: bool) -> String {
  let md_options = DeltaToMdOptions::new(None);
  let renderer = MarkdownRenderer::new(&md_options);
  let mut markdown = String::new();
  let mut stack = vec![block_id.to_string()];

  while let Some(id) = stack.pop() {
    let Some(block) = context.block_pool.get(&id) else {
      continue;
    };
    let Some(flavour) = get_flavour(block) else {
      continue;
    };
    let push_children = |stack: &mut Vec<String>| {
      if descendants {
        stack.extend(collect_child_ids(block).into_iter().rev());
      }
    };

    if is_known_unsupported_markdown_flavour(flavour.as_str()) {
      if !is_edgeless_markdown_flavour(flavour.as_str()) {
        push_children(&mut stack);
      }
      continue;
    }
    let database = flavour == "notesgraph:database";
    if !database && BlockFlavour::from_str(flavour.as_str()).is_none() {
      continue;
    }
    markdown.push_str(&render_block_markdown(
      context,
      &id,
      block,
      &flavour,
      &renderer,
      &md_options,
    ));
    // A database's children are its rows, already in its table.
    if !database {
      push_children(&mut stack);
    }
  }

  markdown
}

pub fn parse_doc_from_binary(doc_bin: Vec<u8>, doc_id: String) -> Result<CrawlResult, ParseError> {
  let doc = load_doc(&doc_bin, Some(doc_id.as_str()))?;

  let blocks_map = doc.get_map("blocks")?;
  if blocks_map.is_empty() {
    return Err(ParseError::ParserError("blocks map is empty".into()));
  }

  let context = DocContext::from_blocks_map(&blocks_map, PAGE_FLAVOUR)
    .ok_or_else(|| ParseError::ParserError("root block not found".into()))?;
  let mut walker = context.walker();
  let mut blocks: Vec<BlockInfo> = Vec::with_capacity(context.block_pool.len());
  let mut doc_title = String::new();
  let mut summary = SummaryBuilder::new(SUMMARY_LIMIT as isize);
  let mut headings = OpenHeadings::default();

  while let Some((parent_block_id, block_id)) = walker.next() {
    let block = match context.block_pool.get(&block_id) {
      Some(block) => block,
      None => continue,
    };

    let flavour = match get_flavour(block) {
      Some(flavour) => flavour,
      None => continue,
    };

    let parent_block = parent_block_id.as_ref().and_then(|id| context.block_pool.get(id));
    let parent_flavour = parent_block.and_then(get_flavour);

    let note_block = nearest_by_flavour(&block_id, NOTE_FLAVOUR, &context.parent_lookup, &context.block_pool);
    let note_block_id = note_block.as_ref().and_then(get_block_id);
    let display_mode = determine_display_mode(note_block.as_ref());

    // enqueue children first to keep traversal order similar to JS implementation
    walker.enqueue_children(&block_id, block);

    // the same headings as the outline: only blocks directly in a note count
    if flavour == "notesgraph:paragraph" && block_level(&block_id, &context.root_block_id, &context.parent_lookup) == 2
    {
      headings.enter(&block_id, block);
    }
    // the canvas is outside every section
    let section = note_block.is_some().then_some(&headings);

    let build_block = |database_name: Option<&String>| {
      BlockInfo::base(
        &block_id,
        &flavour,
        parent_flavour.as_ref(),
        parent_block_id.as_ref(),
        compose_additional(&display_mode, note_block_id.as_ref(), database_name),
      )
    };

    if flavour == PAGE_FLAVOUR {
      let title = get_string(block, "prop:title").unwrap_or_default();
      doc_title = title.clone();
      let mut info = build_block(None);
      info.content = Some(vec![title]);
      blocks.push(info);
      continue;
    }

    if matches!(
      flavour.as_str(),
      "notesgraph:paragraph" | "notesgraph:list" | "notesgraph:code"
    ) {
      if let Some(text) = block.get("prop:text").and_then(|value| value.to_text()) {
        let database_name =
          if flavour == "notesgraph:paragraph" && parent_flavour.as_deref() == Some("notesgraph:database") {
            parent_block.and_then(|map| get_string(map, "prop:title"))
          } else {
            None
          };

        let content = text.to_string();
        let text_len = text.len() as usize;
        let delta = text.to_delta();
        let refs = extract_inline_references(&delta);

        let mut info = build_block(database_name.as_ref());
        info.content = Some(vec![content.clone()]);
        apply_inline_refs(&mut info, refs, section);

        // task-entity fields, mirroring the TS reader
        // (packages/common/reader/src/reader.ts)
        let (tags, props) = collect_hashtags(&content);
        if !tags.is_empty() {
          info.tags = Some(tags);
        }
        if !props.is_empty() {
          info.props = Some(props);
        }
        info.created_at = block_created_at_iso(block);

        if flavour == "notesgraph:list" {
          let prop_type = get_string(block, "prop:type");
          let checked = block.get("prop:checked").and_then(|v| v.to_any()).and_then(|a| match a {
            Any::True => Some(true),
            Any::False => Some(false),
            _ => None,
          });

          if prop_type.as_deref() == Some("todo") {
            info.todo_status = Some(if checked == Some(true) { "done" } else { "todo" }.to_string());
            info.todo_trail = todo_trail_for(&block_id, &context.parent_lookup, &context.block_pool);
          }

          let org = collect_org_task_props(&content, &delta, prop_type.as_deref(), checked);
          info.org_status = org.org_status;
          info.scheduled_at = org.scheduled_at;
          info.deadline_at = org.deadline_at;
          info.started_at = org.started_at;
          info.closed_at = org.closed_at;
        }

        blocks.push(info);
        summary.push_text(&content, text_len);
      }
      continue;
    }

    if matches!(
      flavour.as_str(),
      "notesgraph:embed-linked-doc" | "notesgraph:embed-synced-doc"
    ) {
      if let Some(page_id) = get_string(block, "prop:pageId") {
        let mut info = build_block(None);
        let payload = embed_ref_payload(block, &page_id);
        apply_doc_ref(&mut info, page_id, payload);
        add_link_context(&mut info, section, &[]);
        blocks.push(info);
      }
      continue;
    }

    if flavour == "notesgraph:attachment" {
      if let Some(blob_id) = get_string(block, "prop:sourceId") {
        let mut info = build_block(None);
        let name = get_string(block, "prop:name").unwrap_or_default();
        apply_blob_info(&mut info, blob_id, name);
        blocks.push(info);
      }
      continue;
    }

    if flavour == "notesgraph:image" {
      let image = ImageSpec::from_block_map(block);
      if !image.source_id.is_empty() {
        let mut info = build_block(None);
        let caption = image.caption.unwrap_or_default();
        apply_blob_info(&mut info, image.source_id, caption);
        blocks.push(info);
      }
      continue;
    }

    if flavour == "notesgraph:surface" {
      let texts = gather_surface_texts(block);
      let mut info = build_block(None);
      info.content = Some(texts);
      blocks.push(info);
      continue;
    }

    if flavour == "notesgraph:database" {
      let (texts, database_name) = gather_database_texts(block);
      let mut info = BlockInfo::base(
        &block_id,
        &flavour,
        parent_flavour.as_ref(),
        parent_block_id.as_ref(),
        compose_additional(&display_mode, note_block_id.as_ref(), database_name.as_ref()),
      );
      info.content = Some(texts);
      let refs = collect_database_cell_references(block);
      apply_inline_refs(&mut info, refs, section);
      blocks.push(info);
      continue;
    }

    if flavour == "notesgraph:latex" {
      if let Some(content) = get_string(block, "prop:latex") {
        let mut info = build_block(None);
        info.content = Some(vec![content]);
        blocks.push(info);
      }
      continue;
    }

    if flavour == "notesgraph:table" {
      let contents = table_cell_texts(block);
      let mut info = build_block(None);
      info.content = Some(contents);
      blocks.push(info);
      continue;
    }

    if BOOKMARK_FLAVOURS.contains(&flavour.as_str()) {
      blocks.push(build_block(None));
    }
  }

  if doc_title.is_empty() {
    doc_title = DEFAULT_PAGE_TITLE.into();
  }

  Ok(CrawlResult {
    blocks,
    title: doc_title,
    summary: summary.into_string(),
  })
}

pub fn get_doc_ids_from_binary(doc_bin: Vec<u8>, include_trash: bool) -> Result<Vec<String>, ParseError> {
  let doc = load_doc(&doc_bin, None)?;

  let mut doc_ids = Vec::new();
  let meta = doc.get_map("meta")?;
  let pages_value = meta.get("pages");
  if let Some(pages) = pages_value.as_ref().and_then(|value| value.to_array()) {
    for page_val in pages.iter() {
      if let Some(page) = page_val.to_map() {
        let id = get_string(&page, "id");
        if let Some(id) = id {
          let trash = page
            .get("trash")
            .and_then(|v| match v.to_any() {
              Some(Any::True) => Some(true),
              Some(Any::False) => Some(false),
              _ => None,
            })
            .unwrap_or(false);

          if include_trash || !trash {
            doc_ids.push(id);
          }
        }
      }
    }
    return Ok(doc_ids);
  }

  if let Some(Any::Array(entries)) = pages_value.and_then(|value| value.to_any()) {
    for entry in entries {
      let Any::Object(map) = entry else {
        continue;
      };
      let id = map.get("id").and_then(any_as_string).map(str::to_string);
      if let Some(id) = id {
        let trash = map.get("trash").map(any_truthy).unwrap_or(false);
        if include_trash || !trash {
          doc_ids.push(id);
        }
      }
    }
  }

  Ok(doc_ids)
}

fn block_level(block_id: &str, root_id: &str, parent_lookup: &HashMap<String, String>) -> usize {
  let mut level = 0;
  let mut cursor = block_id;
  while let Some(parent) = parent_lookup.get(cursor) {
    level += 1;
    if parent == root_id {
      break;
    }
    cursor = parent;
  }
  level
}

pub(super) fn text_content(block: &Map, key: &str) -> Option<(String, usize)> {
  block.get(key).and_then(|value| {
    value.to_text().map(|text| {
      let content = text.to_string();
      let len = text.len() as usize;
      (content, len)
    })
  })
}

/// Breadcrumb of ancestor block text for a nested todo, mirroring the TS
/// reader: walk up to 6 ancestors, stop at note/page/surface containers,
/// join with ' › ', truncate to 80 chars keeping the tail.
fn todo_trail_for(
  block_id: &str,
  parent_lookup: &HashMap<String, String>,
  block_pool: &HashMap<String, Map>,
) -> Option<String> {
  let mut parts: Vec<String> = Vec::new();
  let mut ancestor_id = parent_lookup.get(block_id).cloned();
  let mut guard = 0;
  while let Some(id) = ancestor_id {
    guard += 1;
    if guard > 6 {
      break;
    }
    let Some(ancestor) = block_pool.get(&id) else {
      break;
    };
    let ancestor_flavour = get_flavour(ancestor).unwrap_or_default();
    if matches!(
      ancestor_flavour.as_str(),
      "notesgraph:note" | "notesgraph:page" | "notesgraph:surface"
    ) {
      break;
    }
    if let Some(text) = ancestor.get("prop:text").and_then(|value| value.to_text()) {
      let trimmed = text.to_string().trim().to_string();
      if !trimmed.is_empty() {
        parts.insert(0, trimmed);
      }
    }
    ancestor_id = parent_lookup.get(&id).cloned();
  }
  if parts.is_empty() {
    return None;
  }
  let mut trail = parts.join(" › ");
  let char_count = trail.chars().count();
  if char_count > 80 {
    let tail: String = trail.chars().skip(char_count - 79).collect();
    trail = format!("…{tail}");
  }
  Some(trail)
}

/// Block creation time (`meta:createdAt` epoch ms) as UTC ISO-8601 with
/// millisecond precision, byte-identical to JS `Date#toISOString`.
fn block_created_at_iso(block: &Map) -> Option<String> {
  let epoch_ms = block.get("prop:meta:createdAt").and_then(|v| v.to_any()).and_then(|a| match a {
    Any::Integer(value) => Some(value as i64),
    Any::BigInt64(value) => Some(value),
    Any::Float32(value) => Some(value.0 as i64),
    Any::Float64(value) => Some(value.0 as i64),
    _ => None,
  })?;
  let datetime = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(epoch_ms)?;
  Some(datetime.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}

fn determine_display_mode(note_block: Option<&Map>) -> String {
  match note_block.and_then(|block| get_string(block, "prop:displayMode")) {
    Some(mode) if mode == "both" => "page".into(),
    Some(mode) => mode,
    None => "edgeless".into(),
  }
}

fn compose_additional(
  display_mode: &str,
  note_block_id: Option<&String>,
  database_name: Option<&String>,
) -> Option<String> {
  let mut payload = JsonMap::new();
  payload.insert("displayMode".into(), JsonValue::String(display_mode.to_string()));
  if let Some(note_id) = note_block_id {
    payload.insert("noteBlockId".into(), JsonValue::String(note_id.clone()));
  }
  if let Some(name) = database_name {
    payload.insert("databaseName".into(), JsonValue::String(name.clone()));
  }
  Some(JsonValue::Object(payload).to_string())
}

fn apply_blob_info(info: &mut BlockInfo, blob_id: String, content: String) {
  info.blob = Some(vec![blob_id]);
  info.content = Some(vec![content]);
}

fn apply_doc_ref(info: &mut BlockInfo, page_id: String, payload: Option<String>) {
  info.ref_doc_id = Some(vec![page_id]);
  if let Some(payload) = payload {
    info.ref_info = Some(vec![payload]);
  }
}

fn apply_inline_refs(info: &mut BlockInfo, refs: Vec<InlineReferencePayload>, section: Option<&OpenHeadings>) {
  if refs.is_empty() {
    return;
  }
  add_link_context(info, section, &refs);
  info.ref_doc_id = Some(refs.iter().map(|r| r.doc_id.clone()).collect());
  info.ref_info = Some(refs.into_iter().map(|r| r.payload).collect());
}

/// Adds to a linking block's `additional` the headings it sits under, from the
/// top-level one down (`headings`, and the last one's `headingBlockId`), and
/// the types of its links by the note they go to (`linkTypes`).
fn add_link_context(info: &mut BlockInfo, section: Option<&OpenHeadings>, refs: &[InlineReferencePayload]) {
  let mut payload = info
    .additional
    .as_deref()
    .and_then(|additional| serde_json::from_str::<JsonMap<String, JsonValue>>(additional).ok())
    .unwrap_or_default();

  if let Some((titles, block_id)) = section.and_then(OpenHeadings::path) {
    payload.insert("headings".into(), titles.into());
    payload.insert("headingBlockId".into(), block_id.into());
  }

  let mut link_types: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
  for reference in refs.iter().filter(|reference| !reference.link_types.is_empty()) {
    link_types
      .entry(&reference.doc_id)
      .or_default()
      .extend(reference.link_types.iter().map(String::as_str));
  }
  if !link_types.is_empty() {
    payload.insert("linkTypes".into(), serde_json::json!(link_types));
  }

  info.additional = Some(JsonValue::Object(payload).to_string());
}

fn embed_ref_payload(block: &Map, page_id: &str) -> Option<String> {
  let params = block.get("prop:params").as_ref().and_then(params_value_to_json);
  Some(build_reference_payload(page_id, params))
}

fn gather_surface_texts(block: &Map) -> Vec<String> {
  let mut texts = Vec::new();
  let elements = match block.get("prop:elements").and_then(|value| value.to_map()) {
    Some(map) => map,
    None => return texts,
  };

  if elements
    .get("type")
    .and_then(|value| value_to_string(&value))
    .as_deref()
    != Some("$blocksuite:internal:native$")
  {
    return texts;
  }

  if let Some(value_map) = elements.get("value").and_then(|value| value.to_map()) {
    for value in value_map.values() {
      if let Some(element) = value.to_map()
        && let Some(text) = element.get("text").and_then(|value| value.to_text())
      {
        texts.push(text.to_string());
      }
    }
  }

  texts.sort();
  texts
}

fn table_cell_texts(block: &Map) -> Vec<String> {
  let mut contents = Vec::new();
  for key in block.keys() {
    if key.starts_with("prop:cells.")
      && key.ends_with(".text")
      && let Some(value) = block.get(&key).and_then(|value| value_to_string(&value))
      && !value.is_empty()
    {
      contents.push(value);
    }
  }
  contents
}

pub(super) fn text_content_for_summary(block: &Map, key: &str) -> Option<(String, usize)> {
  if let Some((text, len)) = text_content(block, key) {
    return Some((text, len));
  }

  block.get(key).and_then(|value| {
    value_to_string(&value).map(|text| {
      let len = text.chars().count();
      (text, len)
    })
  })
}

#[cfg(test)]
mod tests {
  use serde_json::json;
  use y_octo::{AHashMap, Any, DocOptions, TextAttributes, TextDeltaOp, TextInsert, Value};

  use super::*;
  use crate::doc_parser::build_full_doc;

  #[test]
  fn test_parse_doc_from_binary() {
    let json = include_bytes!("../../../fixtures/demo.ydoc.json");
    let doc_bin = include_bytes!("../../../fixtures/demo.ydoc").to_vec();
    let doc_id = "dYpV7PPhk8amRkY5IAcVO".to_string();

    let result = parse_doc_from_binary(doc_bin, doc_id).unwrap();
    let config = assert_json_diff::Config::new(assert_json_diff::CompareMode::Strict)
      .numeric_mode(assert_json_diff::NumericMode::AssumeFloat);
    assert_json_diff::assert_json_matches!(
      serde_json::from_slice::<serde_json::Value>(json).unwrap(),
      serde_json::json!(result),
      config
    );
  }

  #[test]
  fn test_database_cell_references() {
    let doc_id = "doc-with-db".to_string();
    let doc = DocOptions::new().with_guid(doc_id.clone()).build();
    let mut blocks = doc.get_or_create_map("blocks").unwrap();

    let mut page = doc.create_map().unwrap();
    page.insert("sys:id".into(), "page").unwrap();
    page.insert("sys:flavour".into(), "notesgraph:page").unwrap();
    let mut page_children = doc.create_array().unwrap();
    page_children.push("note").unwrap();
    page.insert("sys:children".into(), Value::Array(page_children)).unwrap();
    let mut page_title = doc.create_text().unwrap();
    page_title.insert(0, "Page").unwrap();
    page.insert("prop:title".into(), Value::Text(page_title)).unwrap();
    blocks.insert("page".into(), Value::Map(page)).unwrap();

    let mut note = doc.create_map().unwrap();
    note.insert("sys:id".into(), "note").unwrap();
    note.insert("sys:flavour".into(), "notesgraph:note").unwrap();
    let mut note_children = doc.create_array().unwrap();
    note_children.push("db").unwrap();
    note.insert("sys:children".into(), Value::Array(note_children)).unwrap();
    note.insert("prop:displayMode".into(), "page").unwrap();
    blocks.insert("note".into(), Value::Map(note)).unwrap();

    let mut db = doc.create_map().unwrap();
    db.insert("sys:id".into(), "db").unwrap();
    db.insert("sys:flavour".into(), "notesgraph:database").unwrap();
    db.insert("sys:children".into(), Value::Array(doc.create_array().unwrap()))
      .unwrap();
    let mut db_title = doc.create_text().unwrap();
    db_title.insert(0, "Database").unwrap();
    db.insert("prop:title".into(), Value::Text(db_title)).unwrap();

    let mut columns = doc.create_array().unwrap();
    let mut column = doc.create_map().unwrap();
    column.insert("id".into(), "col1").unwrap();
    column.insert("name".into(), "Text").unwrap();
    column.insert("type".into(), "rich-text").unwrap();
    column
      .insert("data".into(), Value::Map(doc.create_map().unwrap()))
      .unwrap();
    columns.push(Value::Map(column)).unwrap();
    db.insert("prop:columns".into(), Value::Array(columns)).unwrap();

    let mut cell_text = doc.create_text().unwrap();
    let mut reference = AHashMap::default();
    reference.insert("pageId".into(), Any::String("target-doc".into()));
    let mut params = AHashMap::default();
    params.insert("mode".into(), Any::String("page".into()));
    reference.insert("params".into(), Any::Object(Box::new(params)));
    let mut attrs = TextAttributes::new();
    attrs.insert("reference".into(), Any::Object(Box::new(reference)));
    cell_text
      .apply_delta(&[
        TextDeltaOp::Insert {
          insert: TextInsert::Text("See ".into()),
          format: None,
        },
        TextDeltaOp::Insert {
          insert: TextInsert::Text("Target".into()),
          format: Some(attrs),
        },
      ])
      .unwrap();

    let mut cell = doc.create_map().unwrap();
    cell.insert("columnId".into(), "col1").unwrap();
    cell.insert("value".into(), Value::Text(cell_text)).unwrap();
    let mut row = doc.create_map().unwrap();
    row.insert("col1".into(), Value::Map(cell)).unwrap();
    let mut cells = doc.create_map().unwrap();
    cells.insert("row1".into(), Value::Map(row)).unwrap();
    db.insert("prop:cells".into(), Value::Map(cells)).unwrap();

    blocks.insert("db".into(), Value::Map(db)).unwrap();

    let doc_bin = doc.encode_update_v1().unwrap();
    let result = parse_doc_from_binary(doc_bin, doc_id).unwrap();
    let db_block = result.blocks.iter().find(|block| block.block_id == "db").unwrap();
    assert_eq!(db_block.ref_doc_id, Some(vec!["target-doc".to_string()]));
    assert_eq!(
      db_block.ref_info,
      Some(vec![build_reference_payload(
        "target-doc",
        Some(json!({"mode": "page"}))
      )])
    );
  }

  /// A note holding `children`, each `(id, type, delta)`; a `>` before the id
  /// puts the block inside the one before it.
  fn doc_with_paragraphs(doc_id: &str, children: &[(&str, &str, Vec<TextDeltaOp>)]) -> Vec<u8> {
    let doc = DocOptions::new().with_guid(doc_id.to_string()).build();
    let mut blocks = doc.get_or_create_map("blocks").unwrap();
    let mut insert = |id: &str, flavour: &str, child_ids: &[&str], text: Option<(&str, &[TextDeltaOp])>| {
      let mut block = doc.create_map().unwrap();
      block.insert("sys:id".into(), id).unwrap();
      block.insert("sys:flavour".into(), flavour).unwrap();
      let mut ids = doc.create_array().unwrap();
      for child in child_ids {
        ids.push(*child).unwrap();
      }
      block.insert("sys:children".into(), Value::Array(ids)).unwrap();
      if let Some((kind, delta)) = text {
        block.insert("prop:type".into(), kind).unwrap();
        let mut value = doc.create_text().unwrap();
        value.apply_delta(delta).unwrap();
        block.insert("prop:text".into(), Value::Text(value)).unwrap();
      }
      blocks.insert(id.into(), Value::Map(block)).unwrap();
    };

    let top: Vec<&str> = children.iter().map(|c| c.0).filter(|id| !id.starts_with('>')).collect();
    insert("page", "notesgraph:page", &["note"], None);
    insert("note", "notesgraph:note", &top, None);
    for (i, (id, kind, delta)) in children.iter().enumerate() {
      let nested: Vec<&str> = children[i + 1..].iter().map_while(|c| c.0.strip_prefix('>')).collect();
      let nested = if id.starts_with('>') { vec![] } else { nested };
      insert(
        id.trim_start_matches('>'),
        "notesgraph:paragraph",
        &nested,
        Some((*kind, delta.as_slice())),
      );
    }
    doc.encode_update_v1().unwrap()
  }

  fn plain(text: &str) -> TextDeltaOp {
    TextDeltaOp::Insert {
      insert: TextInsert::Text(text.into()),
      format: None,
    }
  }

  fn link(doc_id: &str) -> TextDeltaOp {
    let mut reference = AHashMap::default();
    reference.insert("type".into(), Any::String("LinkedPage".into()));
    reference.insert("pageId".into(), Any::String(doc_id.into()));
    let mut attrs = TextAttributes::new();
    attrs.insert("reference".into(), Any::Object(Box::new(reference)));
    TextDeltaOp::Insert {
      insert: TextInsert::Text(" ".into()),
      format: Some(attrs),
    }
  }

  #[test]
  fn test_links_carry_their_headings_and_types() {
    let doc_id = "sections-doc";
    let doc_bin = doc_with_paragraphs(
      doc_id,
      &[
        ("intro", "text", vec![plain("see "), link("a")]),
        ("h-work", "h1", vec![plain("Work")]),
        ("h-graph", "h3", vec![plain("notes graph "), link("a")]),
        ("no-link", "text", vec![plain("nothing here")]),
        (
          "typed",
          "text",
          vec![
            plain("Depends on:: "),
            link("a"),
            plain(", "),
            link("b"),
            plain(" and not "),
            link("c"),
            plain("; supports:: "),
            link("a"),
          ],
        ),
        // a heading inside another block opens no section in the outline
        (">h-nested", "h2", vec![plain("Nested")]),
        (">child", "text", vec![link("a")]),
        ("h-home", "h2", vec![plain("Home")]),
        ("last", "text", vec![link("b")]),
        ("h-garden", "h2", vec![plain("Garden "), link("b")]),
      ],
    );

    let result = parse_doc_from_binary(doc_bin, doc_id.into()).unwrap();
    let context = |id: &str| {
      let block = result.blocks.iter().find(|block| block.block_id == id).unwrap();
      let mut additional: JsonValue = serde_json::from_str(block.additional.as_deref().unwrap()).unwrap();
      let fields = additional.as_object_mut().unwrap();
      fields.remove("displayMode");
      fields.remove("noteBlockId");
      additional
    };

    assert_eq!(context("intro"), json!({}));
    assert_eq!(context("no-link"), json!({}));
    assert_eq!(
      context("h-graph"),
      json!({ "headings": ["Work", "notes graph"], "headingBlockId": "h-graph" })
    );
    assert_eq!(
      context("typed"),
      json!({
        "headings": ["Work", "notes graph"],
        "headingBlockId": "h-graph",
        "linkTypes": { "a": ["depends-on", "supports"], "b": ["depends-on"] },
      })
    );
    assert_eq!(
      context("child"),
      json!({ "headings": ["Work", "notes graph"], "headingBlockId": "h-graph" })
    );
    assert_eq!(
      context("last"),
      json!({ "headings": ["Work", "Home"], "headingBlockId": "h-home" })
    );
    assert_eq!(
      context("h-garden"),
      json!({ "headings": ["Work", "Garden"], "headingBlockId": "h-garden" })
    );

    let typed = result.blocks.iter().find(|block| block.block_id == "typed").unwrap();
    assert_eq!(typed.ref_doc_id, Some(vec!["a".into(), "b".into(), "c".into()]));
  }

  #[test]
  fn test_parse_doc_to_markdown_ai_editable_image_table() {
    let doc_id = "ai-editable-doc";
    let markdown = "![Alt](blob://image-id)\n\n| A | B |\n| --- | --- |\n| 1 | 2 |";
    let doc_bin = build_full_doc("Title", markdown, doc_id).expect("create doc");

    let result = parse_doc_to_markdown(doc_bin, doc_id.to_string(), true, None).expect("parse doc");
    let md = result.markdown;

    assert!(md.contains("flavour=notesgraph:image"));
    assert!(md.contains("blob://image-id"));
    assert!(md.contains("|A|B|"));
    assert!(md.contains("|---|---|"));
    assert!(
      result
        .known_unsupported_blocks
        .iter()
        .any(|block| block.ends_with(":notesgraph:note"))
    );
    assert!(result.unknown_blocks.is_empty());
  }

  #[test]
  fn test_parse_doc_to_markdown_with_edgeless_text_container() {
    let doc_id = "edgeless-text-doc".to_string();
    let doc = DocOptions::new().with_guid(doc_id.clone()).build();
    let mut blocks = doc.get_or_create_map("blocks").unwrap();

    let mut page = doc.create_map().unwrap();
    page.insert("sys:id".into(), "page").unwrap();
    page.insert("sys:flavour".into(), "notesgraph:page").unwrap();
    let mut page_children = doc.create_array().unwrap();
    page_children.push("surface").unwrap();
    page.insert("sys:children".into(), Value::Array(page_children)).unwrap();
    let mut page_title = doc.create_text().unwrap();
    page_title.insert(0, "Page").unwrap();
    page.insert("prop:title".into(), Value::Text(page_title)).unwrap();
    blocks.insert("page".into(), Value::Map(page)).unwrap();

    let mut surface = doc.create_map().unwrap();
    surface.insert("sys:id".into(), "surface").unwrap();
    surface.insert("sys:flavour".into(), "notesgraph:surface").unwrap();
    let mut surface_children = doc.create_array().unwrap();
    surface_children.push("edgeless-text").unwrap();
    surface
      .insert("sys:children".into(), Value::Array(surface_children))
      .unwrap();
    blocks.insert("surface".into(), Value::Map(surface)).unwrap();

    let mut edgeless_text = doc.create_map().unwrap();
    edgeless_text.insert("sys:id".into(), "edgeless-text").unwrap();
    edgeless_text
      .insert("sys:flavour".into(), "notesgraph:edgeless-text")
      .unwrap();
    let mut edgeless_text_children = doc.create_array().unwrap();
    edgeless_text_children.push("paragraph").unwrap();
    edgeless_text
      .insert("sys:children".into(), Value::Array(edgeless_text_children))
      .unwrap();
    blocks
      .insert("edgeless-text".into(), Value::Map(edgeless_text))
      .unwrap();

    let mut paragraph = doc.create_map().unwrap();
    paragraph.insert("sys:id".into(), "paragraph").unwrap();
    paragraph.insert("sys:flavour".into(), "notesgraph:paragraph").unwrap();
    paragraph
      .insert("sys:children".into(), Value::Array(doc.create_array().unwrap()))
      .unwrap();
    paragraph.insert("prop:type".into(), "text").unwrap();
    let mut paragraph_text = doc.create_text().unwrap();
    paragraph_text.insert(0, "hello from edgeless").unwrap();
    paragraph
      .insert("prop:text".into(), Value::Text(paragraph_text))
      .unwrap();
    blocks.insert("paragraph".into(), Value::Map(paragraph)).unwrap();

    let doc_bin = doc.encode_update_v1().unwrap();
    let result = parse_doc_to_markdown(doc_bin, doc_id, false, None).expect("parse doc");

    assert!(result.markdown.is_empty());
    assert!(
      result
        .known_unsupported_blocks
        .contains(&"surface:notesgraph:surface".to_string())
    );
    assert!(
      result
        .known_unsupported_blocks
        .contains(&"edgeless-text:notesgraph:edgeless-text".to_string())
    );
    assert!(result.unknown_blocks.is_empty());
  }

  #[test]
  fn test_parse_doc_to_markdown_collects_unknown_blocks() {
    let doc_id = "unknown-block-doc".to_string();
    let doc = DocOptions::new().with_guid(doc_id.clone()).build();
    let mut blocks = doc.get_or_create_map("blocks").unwrap();

    let mut page = doc.create_map().unwrap();
    page.insert("sys:id".into(), "page").unwrap();
    page.insert("sys:flavour".into(), "notesgraph:page").unwrap();
    let mut page_children = doc.create_array().unwrap();
    page_children.push("mystery").unwrap();
    page.insert("sys:children".into(), Value::Array(page_children)).unwrap();
    let mut page_title = doc.create_text().unwrap();
    page_title.insert(0, "Page").unwrap();
    page.insert("prop:title".into(), Value::Text(page_title)).unwrap();
    blocks.insert("page".into(), Value::Map(page)).unwrap();

    let mut mystery = doc.create_map().unwrap();
    mystery.insert("sys:id".into(), "mystery").unwrap();
    mystery
      .insert("sys:flavour".into(), "notesgraph:custom-unknown")
      .unwrap();
    let mut mystery_children = doc.create_array().unwrap();
    mystery_children.push("paragraph").unwrap();
    mystery
      .insert("sys:children".into(), Value::Array(mystery_children))
      .unwrap();
    blocks.insert("mystery".into(), Value::Map(mystery)).unwrap();

    let mut paragraph = doc.create_map().unwrap();
    paragraph.insert("sys:id".into(), "paragraph").unwrap();
    paragraph.insert("sys:flavour".into(), "notesgraph:paragraph").unwrap();
    paragraph
      .insert("sys:children".into(), Value::Array(doc.create_array().unwrap()))
      .unwrap();
    paragraph.insert("prop:type".into(), "text").unwrap();
    let mut paragraph_text = doc.create_text().unwrap();
    paragraph_text.insert(0, "child of unknown").unwrap();
    paragraph
      .insert("prop:text".into(), Value::Text(paragraph_text))
      .unwrap();
    blocks.insert("paragraph".into(), Value::Map(paragraph)).unwrap();

    let doc_bin = doc.encode_update_v1().unwrap();
    let result = parse_doc_to_markdown(doc_bin, doc_id, false, None).expect("parse doc");

    assert!(result.markdown.is_empty());
    assert!(result.known_unsupported_blocks.is_empty());
    assert_eq!(
      result.unknown_blocks,
      vec!["mystery:notesgraph:custom-unknown".to_string()]
    );
  }
}
