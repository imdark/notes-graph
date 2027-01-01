use llm_adapter::core::prompt_template::{parse_template, template_uses_key};
use serde_json::{Map, Value};

use super::{
  super::contracts::{PromptMessageContract, PromptSessionContract, PromptSessionResult},
  render::render_prompt_response,
};
use crate::tiktoken::{Tokenizer, from_model_name};

pub(super) fn render_session_prompt(
  request: &PromptSessionContract,
  template_params: &Map<String, Value>,
  params: &Map<String, Value>,
) -> std::result::Result<PromptSessionResult, String> {
  let tokenizer = session_tokenizer(request.prompt.model.as_deref());
  let mut selected_turns = take_session_turns(request, tokenizer.as_ref())?;
  let latest_turn = selected_turns.pop();
  selected_turns.retain(prompt_message_should_survive);

  // With a user message that renders the content, history goes before it, so
  // each request starts with the whole history of the one before and the
  // provider's prompt cache can read it. History that opens with an assistant
  // turn stays after the prompt: Anthropic wants a user message first.
  let content_message_index = user_content_message_index(&request.prompt.messages)?;
  let history_goes_first =
    content_message_index.is_some() && selected_turns.first().and_then(message_role) == Some("user");

  if (history_goes_first
    || prompt_uses_content(&request.prompt.messages)? && !selected_turns.iter().any(message_is_assistant))
    && let Some(last_message) = latest_turn
      .as_ref()
      .filter(|message| message_role(message) == Some("user"))
  {
    let mut merged_params = params.clone();
    let last_message_params = message_params(last_message);
    if !last_message_params.is_empty() {
      merged_params.extend(last_message_params);
    }
    merged_params.insert("content".to_string(), Value::String(last_message.content.clone()));

    let rendered = render_prompt_response(&request.prompt.messages, template_params, &merged_params)?;
    let mut messages = rendered.messages;
    let Some(user_message_index) = content_message_index.or_else(|| {
      messages
        .iter()
        .position(|message| message_role(message) == Some("user"))
    }) else {
      return Ok(PromptSessionResult {
        messages,
        warnings: rendered.warnings,
        prompt_message_positions: (0..request.prompt.messages.len()).map(|index| index as u32).collect(),
      });
    };

    let merged_attachments = [
      messages
        .first()
        .and_then(|message| message.attachments.clone())
        .unwrap_or_default(),
      last_message.attachments.clone().unwrap_or_default(),
    ]
    .concat()
    .into_iter()
    .filter(attachment_has_source)
    .collect::<Vec<_>>();
    if !merged_attachments.is_empty() {
      messages[user_message_index].attachments = Some(merged_attachments);
    }

    let prior_turn_count = selected_turns.len();
    messages.splice(user_message_index..user_message_index, selected_turns);
    let prompt_message_positions = (0..request.prompt.messages.len())
      .map(|index| {
        if index < user_message_index {
          index as u32
        } else {
          (index + prior_turn_count) as u32
        }
      })
      .collect();

    return Ok(PromptSessionResult {
      messages,
      warnings: rendered.warnings,
      prompt_message_positions,
    });
  }

  let final_params = if !params.is_empty() {
    params.clone()
  } else {
    latest_turn.as_ref().map(message_params).unwrap_or_default()
  };
  let rendered = render_prompt_response(&request.prompt.messages, template_params, &final_params)?;

  let trailing_turns = selected_turns
    .into_iter()
    .chain(latest_turn)
    .filter(prompt_message_should_survive)
    .collect::<Vec<_>>();
  let mut messages = rendered.messages;
  messages.extend(trailing_turns);

  Ok(PromptSessionResult {
    messages,
    warnings: rendered.warnings,
    prompt_message_positions: (0..request.prompt.messages.len()).map(|index| index as u32).collect(),
  })
}

fn session_tokenizer(model: Option<&str>) -> Option<Tokenizer> {
  let model = model?;
  if model.starts_with("gpt") {
    return from_model_name(model.to_string());
  }
  if model.starts_with("dall") {
    return None;
  }

  from_model_name("gpt-4".to_string())
}

fn take_session_turns(
  request: &PromptSessionContract,
  tokenizer: Option<&Tokenizer>,
) -> std::result::Result<Vec<PromptMessageContract>, String> {
  if request.prompt.action.is_some() {
    return Ok(request.turns.last().cloned().into_iter().collect());
  }

  let sizes = request
    .turns
    .iter()
    .map(|turn| {
      tokenizer
        .map(|tokenizer| tokenizer.count(turn.content.clone(), None))
        .unwrap_or(0)
    })
    .collect::<Vec<_>>();
  let Some(budget) = request.max_token_size.checked_sub(request.prompt.prompt_tokens) else {
    return Ok(Vec::new());
  };
  if sizes.last().is_none_or(|latest| *latest > budget) {
    return Ok(Vec::new());
  }

  Ok(request.turns[first_kept_turn(&request.turns, &sizes, budget)..].to_vec())
}

/// Trims history a quarter of the budget at a time. Dropping just enough would
/// move the first turn on every request once a chat is over budget, and a
/// prompt cache can't read anything after the first difference.
fn first_kept_turn(turns: &[PromptMessageContract], sizes: &[u32], budget: u32) -> usize {
  let excess = sizes.iter().sum::<u32>().saturating_sub(budget);
  if excess == 0 {
    return 0;
  }
  let step = (budget / 4).max(1);
  let to_drop = excess.div_ceil(step).saturating_mul(step);

  let latest = turns.len() - 1;
  let mut dropped = 0;
  let mut start = 0;
  while start < latest && (dropped < to_drop || message_role(&turns[start]) != Some("user")) {
    dropped += sizes[start];
    start += 1;
  }
  start
}

fn user_content_message_index(messages: &[PromptMessageContract]) -> std::result::Result<Option<usize>, String> {
  for (index, message) in messages.iter().enumerate() {
    if message_role(message) == Some("user") && template_uses_key(&parse_template(&message.content)?, "content") {
      return Ok(Some(index));
    }
  }

  Ok(None)
}

fn prompt_uses_content(messages: &[PromptMessageContract]) -> std::result::Result<bool, String> {
  for message in messages {
    if template_uses_key(&parse_template(&message.content)?, "content") {
      return Ok(true);
    }
  }

  Ok(false)
}

fn message_params(message: &PromptMessageContract) -> Map<String, Value> {
  message
    .params
    .as_ref()
    .and_then(|value| value.as_object())
    .cloned()
    .unwrap_or_default()
}

fn prompt_message_should_survive(message: &PromptMessageContract) -> bool {
  let content = !message.content.trim().is_empty();
  let attachments = message
    .attachments
    .as_ref()
    .is_some_and(|attachments| !attachments.is_empty());

  content || attachments
}

fn message_role(message: &PromptMessageContract) -> Option<&str> {
  Some(message.role.as_str())
}

fn message_is_assistant(message: &PromptMessageContract) -> bool {
  message_role(message) == Some("assistant")
}

fn attachment_has_source(attachment: &Value) -> bool {
  if let Some(text) = attachment.as_str() {
    return !text.trim().is_empty();
  }

  let Some(object) = attachment.as_object() else {
    return false;
  };

  if let Some(url) = object.get("attachment").and_then(Value::as_str) {
    return !url.is_empty();
  }

  match object.get("kind").and_then(Value::as_str) {
    Some("url") => object
      .get("url")
      .and_then(Value::as_str)
      .is_some_and(|value| !value.is_empty()),
    Some("data") | Some("bytes") => object
      .get("data")
      .and_then(Value::as_str)
      .is_some_and(|value| !value.is_empty()),
    Some("file_handle") => object
      .get("fileHandle")
      .and_then(Value::as_str)
      .is_some_and(|value| !value.is_empty()),
    _ => false,
  }
}
