use std::{
  cell::RefCell,
  collections::{BTreeMap, HashMap},
};

use llm_adapter::backend::{
  BackendConfig, BackendError, BackendHttpClient, ChatProtocol, HttpBody, HttpRequest, HttpResponse, dispatch_request,
};
use serde_json::{Value, json};

use super::PromptCachingClient;
use crate::{
  llm::core::{
    contracts::{BuiltInPromptSessionContract, CanonicalChatRequestContract, PromptMessageContract},
    prompt::llm_render_built_in_session_prompt,
    request_builder::build_canonical_request,
  },
  tiktoken::from_model_name,
};

const CHAT_PROMPT: &str = "Chat With NotesGraph AI";
const DEFAULT_BUDGET: u32 = 128 * 1024;

#[derive(Default)]
struct CapturingClient {
  requests: RefCell<Vec<HttpRequest>>,
}

impl BackendHttpClient for CapturingClient {
  fn post_json(&self, request: HttpRequest) -> Result<HttpResponse, BackendError> {
    self.requests.borrow_mut().push(request);
    Err(BackendError::NoBackendAvailable)
  }

  fn post_sse(
    &self,
    request: HttpRequest,
    _on_chunk: &mut dyn FnMut(&str) -> Result<(), BackendError>,
  ) -> Result<(), BackendError> {
    self.requests.borrow_mut().push(request);
    Ok(())
  }
}

fn words(seed: &str, count: usize) -> String {
  (0..count)
    .map(|index| format!("{seed}{}", index % 97))
    .collect::<Vec<_>>()
    .join(" ")
}

fn message(role: &str, content: String) -> PromptMessageContract {
  PromptMessageContract {
    role: role.to_string(),
    content,
    attachments: None,
    params: None,
    response_format: None,
  }
}

/// The turns the server holds when it answers user turn `turn` (from 1).
fn history(turn: usize, reply_words: usize) -> Vec<PromptMessageContract> {
  let mut turns = Vec::new();
  for index in 1..=turn {
    turns.push(message("user", format!("Question {index}: {}", words("ask", 40))));
    if index < turn {
      turns.push(message(
        "assistant",
        format!("Answer {index}: {}", words("reply", reply_words)),
      ));
    }
  }
  turns
}

fn chat_body(turns: Vec<PromptMessageContract>, note: &str, max_token_size: u32) -> Value {
  let latest = turns.last().unwrap().content.clone();
  let rendered = llm_render_built_in_session_prompt(BuiltInPromptSessionContract {
    name: CHAT_PROMPT.to_string(),
    turns,
    render_params: json!({
      "content": latest,
      "currentDocId": "note-1",
      "currentDocTitle": "Trip plan",
      "currentDocContent": note,
    }),
    max_token_size,
  })
  .unwrap();
  let tools = (0..10)
    .map(|index| {
      json!({
        "name": format!("tool_{index}"),
        "description": words("describe", 40),
        "parameters": { "type": "object", "properties": { "query": { "type": "string" } } },
      })
    })
    .collect::<Vec<_>>();
  let contract = serde_json::from_value::<CanonicalChatRequestContract>(json!({
    "model": "claude-sonnet-4-6",
    "messages": rendered.messages,
    "tools": tools,
  }))
  .unwrap();
  let payload = build_canonical_request(contract.try_into().unwrap()).unwrap();

  let http = PromptCachingClient::<CapturingClient>::default();
  let _ = dispatch_request(
    &http,
    &BackendConfig {
      base_url: "https://api.anthropic.com".to_string(),
      auth_token: "test".to_string(),
      request_layer: None,
      headers: BTreeMap::new(),
      no_streaming: false,
      timeout_ms: None,
    },
    ChatProtocol::AnthropicMessages,
    &payload.request,
  );
  let request = http.inner.requests.borrow_mut().pop().expect("a request was sent");
  match request.body {
    HttpBody::Json(body) => body,
    HttpBody::Multipart(_) => panic!("chat bodies are JSON"),
  }
}

/// The body's content blocks in the order the provider caches them, each with
/// whether it carries a breakpoint. The marker itself is not part of the text.
fn blocks(body: &Value) -> Vec<(String, bool)> {
  let mut entries = Vec::new();
  let mut push = |place: &str, block: &Value| {
    let mut block = block.clone();
    let marked = block
      .as_object_mut()
      .is_some_and(|object| object.remove("cache_control").is_some());
    entries.push((format!("{place}:{block}"), marked));
  };
  for tool in body["tools"].as_array().into_iter().flatten() {
    push("tool", tool);
  }
  for block in body["system"].as_array().into_iter().flatten() {
    push("system", block);
  }
  for message in body["messages"].as_array().into_iter().flatten() {
    let role = message["role"].as_str().unwrap();
    match &message["content"] {
      Value::Array(content) => content.iter().for_each(|block| push(role, block)),
      text => push(role, &json!({ "type": "text", "text": text })),
    }
  }
  entries
}

/// The bytes a request asks the provider to cache: all blocks up to its last
/// mark.
fn cached_prefix(body: &Value) -> String {
  let blocks = blocks(body);
  let end = blocks
    .iter()
    .rposition(|(_, marked)| *marked)
    .expect("a breakpoint is set");
  joined(&blocks[..=end])
}

fn joined(blocks: &[(String, bool)]) -> String {
  blocks
    .iter()
    .map(|(text, _)| text.as_str())
    .collect::<Vec<_>>()
    .join("\n")
}

fn shares_cached_prefix(earlier: &Value, later: &Value) -> bool {
  joined(&blocks(later)).starts_with(&cached_prefix(earlier))
}

/// Sends a hand-written body through the client and returns what goes out.
fn sent(headers: &[(&str, &str)], body: Value) -> Value {
  let http = PromptCachingClient::<CapturingClient>::default();
  let _ = http.post_json(HttpRequest {
    url: "https://provider.test".to_string(),
    headers: headers
      .iter()
      .map(|(name, value)| (name.to_string(), value.to_string()))
      .collect(),
    body: HttpBody::Json(body),
    timeout_ms: None,
  });
  let request = http.inner.requests.borrow_mut().pop().unwrap();
  match request.body {
    HttpBody::Json(body) => body,
    HttpBody::Multipart(_) => unreachable!(),
  }
}

fn text(text: &str) -> Value {
  json!({ "type": "text", "text": text })
}

fn marked(mut block: Value) -> Value {
  block["cache_control"] = json!({ "type": "ephemeral" });
  block
}

const ANTHROPIC: &[(&str, &str)] = &[("anthropic-version", "2023-06-01")];

#[test]
fn should_share_a_byte_identical_prefix_between_two_turns() {
  let note = words("note", 1500);
  for turn in 1..=8 {
    let earlier = chat_body(history(turn, 250), &note, DEFAULT_BUDGET);
    let later = chat_body(history(turn + 1, 250), &note, DEFAULT_BUDGET);
    assert!(
      shares_cached_prefix(&earlier, &later),
      "turn {} changed what turn {turn} cached",
      turn + 1
    );

    // The later turn must also cache what is new, up to the last reply.
    let cached = cached_prefix(&later);
    assert!(cached.contains(&format!("Answer {turn}: ")));
    assert!(!cached.contains(&format!("Question {}: ", turn + 1)));
  }
}

#[test]
fn should_send_the_newest_message_once() {
  let body = chat_body(history(3, 50), "note", DEFAULT_BUDGET).to_string();
  assert_eq!(body.matches("Question 3: ").count(), 1);
  assert_eq!(body.matches("Question 2: ").count(), 1);
}

#[test]
fn should_keep_the_prefix_between_trims_once_history_is_over_budget() {
  let note = words("note", 1500);
  let bodies = (1..=30)
    .map(|turn| chat_body(history(turn, 400), &note, 12_000))
    .collect::<Vec<_>>();
  assert!(
    !bodies[29].to_string().contains("Question 1: "),
    "history is over budget"
  );

  let resets = bodies
    .windows(2)
    .filter(|pair| !shares_cached_prefix(&pair[0], &pair[1]))
    .count();
  assert!(
    (1..=6).contains(&resets),
    "{resets} of 29 turns lost the cached history"
  );
}

/// These lose the cache on purpose. A new entry here needs the same thought as
/// a new breakpoint: see `.claude/rules/prompt-cache.md`.
#[test]
fn should_lose_only_the_system_prompt_and_history_when_the_open_note_changes() {
  let earlier = chat_body(history(2, 250), "before the edit", DEFAULT_BUDGET);
  let later = chat_body(history(3, 250), "after the edit", DEFAULT_BUDGET);
  assert!(!shares_cached_prefix(&earlier, &later));

  let cached_tools = |body: &Value| {
    let blocks = blocks(body);
    let end = blocks
      .iter()
      .position(|(_, marked)| *marked)
      .expect("a breakpoint is set");
    assert!(blocks[end].0.starts_with("tool:"), "the tools have their own mark");
    joined(&blocks[..=end])
  };
  assert_eq!(cached_tools(&earlier), cached_tools(&later));
}

#[test]
fn should_mark_the_tools_the_system_prompt_and_the_last_stable_turn() {
  let body = json!({
    "tools": [{ "name": "search" }],
    "system": [text("rules"), text("context")],
    "messages": [
      { "role": "user", "content": [text("one")] },
      { "role": "assistant", "content": [text("two")] },
      { "role": "user", "content": [text("three")] },
    ],
  });
  let expected = json!({
    "tools": [marked(json!({ "name": "search" }))],
    "system": [text("rules"), marked(text("context"))],
    "messages": [
      { "role": "user", "content": [text("one")] },
      { "role": "assistant", "content": [marked(text("two"))] },
      { "role": "user", "content": [text("three")] },
    ],
  });
  assert_eq!(sent(ANTHROPIC, body.clone()), expected);

  let mut vertex = body.clone();
  vertex["anthropic_version"] = json!("vertex-2023-10-16");
  let mut vertex_expected = expected;
  vertex_expected["anthropic_version"] = json!("vertex-2023-10-16");
  assert_eq!(sent(&[], vertex), vertex_expected);

  assert_eq!(sent(&[("authorization", "Bearer key")], body.clone()), body);
}

#[test]
fn should_mark_the_tools_when_there_is_no_system_prompt() {
  let body = sent(
    ANTHROPIC,
    json!({
      "tools": [{ "name": "a" }, { "name": "b" }],
      "messages": [{ "role": "user", "content": [text("one")] }],
    }),
  );
  assert_eq!(body["tools"], json!([{ "name": "a" }, marked(json!({ "name": "b" }))]));
  assert_eq!(body["messages"][0]["content"], json!([text("one")]));
}

#[test]
fn should_also_mark_the_newest_tool_result_inside_a_tool_loop() {
  let call = json!({ "type": "tool_use", "id": "1", "name": "search", "input": {} });
  let result = json!({ "type": "tool_result", "tool_use_id": "1", "content": "found" });
  let body = sent(
    ANTHROPIC,
    json!({
      "tools": [{ "name": "search" }],
      "system": [text("rules")],
      "messages": [
        { "role": "user", "content": [text("one")] },
        { "role": "assistant", "content": [text("two")] },
        { "role": "user", "content": [text("three")] },
        { "role": "assistant", "content": [call] },
        { "role": "user", "content": [result] },
      ],
    }),
  );
  assert_eq!(
    body,
    json!({
      "tools": [marked(json!({ "name": "search" }))],
      "system": [marked(text("rules"))],
      "messages": [
        { "role": "user", "content": [text("one")] },
        { "role": "assistant", "content": [marked(text("two"))] },
        { "role": "user", "content": [text("three")] },
        { "role": "assistant", "content": [call] },
        { "role": "user", "content": [marked(result)] },
      ],
    })
  );
}

#[test]
fn should_not_mark_thinking_or_empty_text() {
  let thinking = json!({ "type": "thinking", "thinking": "hm", "signature": "s" });
  let body = sent(
    ANTHROPIC,
    json!({
      "messages": [
        { "role": "user", "content": [text("one")] },
        { "role": "assistant", "content": [text("two"), thinking, text("")] },
        { "role": "user", "content": [text("three")] },
      ],
    }),
  );
  assert_eq!(
    body["messages"][1]["content"],
    json!([marked(text("two")), thinking, text("")])
  );
}

#[derive(Default)]
struct Cost {
  total: usize,
  read: usize,
  written: usize,
}

impl Cost {
  /// Input tokens at the base price: reads cost 0.1x, 5-minute writes 1.25x.
  fn billed(&self) -> f64 {
    (self.total - self.read - self.written) as f64 + self.read as f64 * 0.1 + self.written as f64 * 1.25
  }
}

/// Plays the documented cache rules over consecutive request bodies: a marked
/// prefix of at least 1,024 tokens is stored, and a later request reads the
/// longest stored prefix that ends at most 20 blocks before one of its markers.
fn replay(bodies: &[Value]) -> Vec<Cost> {
  let tokenizer = from_model_name("gpt-4".to_string()).unwrap();
  let mut stored: HashMap<String, usize> = HashMap::new();
  bodies
    .iter()
    .map(|body| {
      let mut prefix = String::new();
      let mut tokens = 0;
      let prefixes = blocks(body)
        .into_iter()
        .map(|(text, marked)| {
          tokens += tokenizer.count(text.clone(), None) as usize;
          prefix.push_str(&text);
          prefix.push('\n');
          (prefix.clone(), tokens, marked)
        })
        .collect::<Vec<_>>();
      let markers = prefixes
        .iter()
        .enumerate()
        .filter(|(_, entry)| entry.2 && entry.1 >= 1024)
        .map(|(index, _)| index)
        .collect::<Vec<_>>();
      let read = markers
        .iter()
        .flat_map(|marker| marker.saturating_sub(19)..=*marker)
        .filter_map(|index| stored.get(&prefixes[index].0).copied())
        .max()
        .unwrap_or(0);
      let last_marked = markers.last().map(|index| prefixes[*index].1).unwrap_or(0);
      for index in markers {
        stored.insert(prefixes[index].0.clone(), prefixes[index].1);
      }
      Cost {
        total: tokens,
        read,
        written: last_marked.saturating_sub(read),
      }
    })
    .collect()
}

/// Prints the input cost of each turn. Run it before and after a change here:
/// `cargo test -p notesgraph_server_native measure_input_cost -- --ignored
/// --nocapture`
#[test]
#[ignore = "a measurement, not a check"]
fn measure_input_cost_per_turn() {
  let note = words("note", 1500);
  let scenarios = [
    (
      "10 turns, note unchanged",
      (1..=10)
        .map(|turn| chat_body(history(turn, 250), &note, DEFAULT_BUDGET))
        .collect::<Vec<_>>(),
    ),
    (
      "20 turns, history over a 12,000-token budget",
      (1..=20)
        .map(|turn| chat_body(history(turn, 400), &note, 12_000))
        .collect(),
    ),
    (
      "10 turns, note edited before each",
      (1..=10)
        .map(|turn| chat_body(history(turn, 250), &format!("{note} edit {turn}"), DEFAULT_BUDGET))
        .collect(),
    ),
  ];
  for (name, bodies) in scenarios {
    println!("\n{name}\nturn  input  read  written  billed");
    let costs = replay(&bodies);
    for (index, cost) in costs.iter().enumerate() {
      println!(
        "{:>4} {:>6} {:>5} {:>8} {:>7.0}",
        index + 1,
        cost.total,
        cost.read,
        cost.written,
        cost.billed()
      );
    }
    println!(
      "mean billed per turn: {:.0} of {:.0} input tokens",
      costs.iter().map(Cost::billed).sum::<f64>() / costs.len() as f64,
      costs.iter().map(|cost| cost.total as f64).sum::<f64>() / costs.len() as f64
    );
  }
}
