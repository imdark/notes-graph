use std::{
  cell::RefCell,
  collections::{BTreeMap, HashMap},
};

use llm_adapter::backend::{
  BackendConfig, BackendError, BackendHttpClient, ChatProtocol, HttpBody, HttpRequest, HttpResponse, dispatch_request,
};
use serde_json::{Value, json};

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

  let http = CapturingClient::default();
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
  let request = http.requests.borrow_mut().pop().expect("a request was sent");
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
/// `cargo test -p notesgraph_server_native measure_input_cost -- --ignored --nocapture`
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
