//! Anthropic caches a prompt only up to blocks marked with `cache_control`, and
//! `llm_adapter` sends no marks. This client adds them to the encoded body, so
//! the chat paths must send through it instead of `DefaultHttpClient`.

use llm_adapter::backend::{BackendError, BackendHttpClient, DefaultHttpClient, HttpBody, HttpRequest, HttpResponse};
use serde_json::{Value, json};

pub(crate) type ChatHttpClient = PromptCachingClient<DefaultHttpClient>;

#[derive(Default)]
pub(crate) struct PromptCachingClient<C> {
  inner: C,
}

impl<C: BackendHttpClient> BackendHttpClient for PromptCachingClient<C> {
  fn post_json(&self, request: HttpRequest) -> Result<HttpResponse, BackendError> {
    self.inner.post_json(with_breakpoints(request))
  }

  fn post_sse(
    &self,
    request: HttpRequest,
    on_chunk: &mut dyn FnMut(&str) -> Result<(), BackendError>,
  ) -> Result<(), BackendError> {
    self.inner.post_sse(with_breakpoints(request), on_chunk)
  }
}

fn with_breakpoints(mut request: HttpRequest) -> HttpRequest {
  let has_version_header = request
    .headers
    .iter()
    .any(|(name, _)| name.eq_ignore_ascii_case("anthropic-version"));
  if let HttpBody::Json(body) = &mut request.body {
    // Vertex carries the version in the body.
    if has_version_header || body.get("anthropic_version").is_some() {
      mark_breakpoints(body);
    }
  }
  request
}

/// Marks at most four blocks, which is all Anthropic allows.
fn mark_breakpoints(body: &mut Value) {
  // The system prompt holds the date and the open note. The tools come before
  // it, so with their own mark they stay cached when either of those changes.
  mark_last(blocks_of(body.get_mut("tools")));
  mark_last(blocks_of(body.get_mut("system")));

  let Some(messages) = body.get_mut("messages").and_then(Value::as_array_mut) else {
    return;
  };
  // The newest user message is rendered from a template and is sent differently
  // once it becomes history. Everything before it is sent again unchanged.
  if let Some(newest) = messages.iter().rposition(is_user_turn) {
    mark_last(
      messages[..newest]
        .iter_mut()
        .flat_map(|message| blocks_of(message.get_mut("content"))),
    );
  }
  // Later rounds of a tool loop resend this whole request.
  if let Some(last) = messages.last_mut().filter(|message| has_tool_result(message)) {
    mark_last(blocks_of(last.get_mut("content")));
  }
}

fn blocks_of(value: Option<&mut Value>) -> std::slice::IterMut<'_, Value> {
  value
    .and_then(Value::as_array_mut)
    .map(|blocks| blocks.iter_mut())
    .unwrap_or_default()
}

fn mark_last<'a>(blocks: impl DoubleEndedIterator<Item = &'a mut Value>) {
  let block = blocks.rev().find(|block| accepts_breakpoint(block));
  if let Some(block) = block.and_then(Value::as_object_mut) {
    block.insert("cache_control".to_string(), json!({ "type": "ephemeral" }));
  }
}

/// Anthropic rejects a mark on thinking and on empty text.
fn accepts_breakpoint(block: &Value) -> bool {
  match block.get("type").and_then(Value::as_str) {
    Some("thinking" | "redacted_thinking") => false,
    Some("text") => block
      .get("text")
      .and_then(Value::as_str)
      .is_some_and(|text| !text.trim().is_empty()),
    _ => block.is_object(),
  }
}

fn is_user_turn(message: &Value) -> bool {
  message.get("role").and_then(Value::as_str) == Some("user") && !has_tool_result(message)
}

/// Tool results are sent with the user role.
fn has_tool_result(message: &Value) -> bool {
  message.get("content").and_then(Value::as_array).is_some_and(|blocks| {
    blocks
      .iter()
      .any(|block| block.get("type").and_then(Value::as_str) == Some("tool_result"))
  })
}

#[cfg(test)]
mod tests;
