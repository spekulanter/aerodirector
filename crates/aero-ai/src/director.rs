//! The tool-calling loop.

use std::sync::atomic::{AtomicBool, Ordering};

use aero_mcp::AeroMcp;
use base64::Engine;
use serde_json::{Value, json};

/// One model turn: takes the conversation and the tools, returns the assistant
/// message (`content` and/or `tool_calls`).
pub trait Llm {
    fn chat(&self, messages: &[Value], tools: &[Value]) -> Result<Value, String>;
}

/// Rounds of tool calls allowed for one request.
const MAX_ROUNDS: usize = 40;
/// Tool results longer than this are cut so one call cannot flood the model.
const MAX_RESULT_CHARS: usize = 24_000;
/// Older sheets are taken out of the conversation again: they are large and
/// their notes stay in the project.
const SHEETS_KEPT: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectorOutcome {
    /// The model's closing summary.
    pub reply: String,
    pub tool_calls: u32,
    /// Edits added to the undo history, so the whole request can be undone.
    pub edits_made: u32,
}

fn undo_depth(mcp: &AeroMcp) -> Option<u64> {
    let reply = mcp.call_tool("get_project", json!({})).ok()?;
    serde_json::from_str::<Value>(&reply.text).ok()?["undo_depth"].as_u64()
}

fn clip(text: String) -> String {
    if text.chars().count() <= MAX_RESULT_CHARS {
        return text;
    }
    let mut cut: String = text.chars().take(MAX_RESULT_CHARS).collect();
    cut.push_str("… (truncated)");
    cut
}

/// Take pictures out of all but the last `keep` messages that have some. Says
/// whether anything was taken out.
fn drop_pictures(messages: &mut [Value], keep: usize) -> bool {
    let with: Vec<usize> = messages
        .iter()
        .enumerate()
        .filter(|(_, m)| m["role"] == "user" && m["content"].is_array())
        .map(|(i, _)| i)
        .collect();
    let old = with.len().saturating_sub(keep);
    for i in &with[..old] {
        messages[*i]["content"] = json!("(Pictures were here.)");
    }
    old > 0
}

/// Run one request. `cancel` is checked between rounds.
pub fn run_director(
    llm: &dyn Llm,
    mcp: &AeroMcp,
    request: &str,
    cancel: &AtomicBool,
) -> Result<DirectorOutcome, String> {
    let tools = mcp.tool_definitions();
    let depth_before = undo_depth(mcp).ok_or("no project is open")?;
    let mut messages = vec![
        json!({"role": "system", "content": AeroMcp::instructions()}),
        json!({"role": "user", "content": request}),
    ];
    let mut tool_calls = 0u32;
    let mut sees = true;
    let mut reply = None;
    for _ in 0..MAX_ROUNDS {
        if cancel.load(Ordering::Acquire) {
            return Err("cancelled".into());
        }
        let message = match llm.chat(&messages, &tools) {
            Err(_) if sees && drop_pictures(&mut messages, 0) => {
                // A model without eyes refuses pictures; it still gets the
                // measurements.
                sees = false;
                llm.chat(&messages, &tools)?
            }
            answer => answer?,
        };
        let calls = message["tool_calls"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        messages.push(message.clone());
        if calls.is_empty() {
            reply = Some(message["content"].as_str().unwrap_or("").trim().to_owned());
            break;
        }
        let mut pictures: Vec<Value> = Vec::new();
        for call in calls {
            let name = call["function"]["name"].as_str().unwrap_or_default();
            let args = call["function"]["arguments"]
                .as_str()
                .map(|t| serde_json::from_str::<Value>(if t.trim().is_empty() { "{}" } else { t }))
                .unwrap_or_else(|| Ok(call["function"]["arguments"].clone()));
            let result = match args {
                Ok(args) => mcp.call_tool(name, args),
                Err(e) => Err(format!("arguments were not valid JSON: {e}")),
            };
            tool_calls += 1;
            let content = match result {
                Ok(reply) => {
                    if sees {
                        pictures.extend(reply.pictures.iter().map(|jpeg| {
                            let data = base64::engine::general_purpose::STANDARD.encode(jpeg);
                            json!({
                                "type": "image_url",
                                "image_url": { "url": format!("data:image/jpeg;base64,{data}") },
                            })
                        }));
                    }
                    clip(reply.text)
                }
                Err(e) => format!("error: {e}"),
            };
            messages.push(json!({
                "role": "tool",
                "tool_call_id": call["id"],
                "content": content,
            }));
        }
        // This protocol takes pictures from the user only, never from a tool.
        if !pictures.is_empty() {
            pictures.insert(
                0,
                json!({"type": "text", "text": "Pictures from the tools above."}),
            );
            messages.push(json!({"role": "user", "content": pictures}));
            drop_pictures(&mut messages, SHEETS_KEPT);
        }
    }
    let depth_after = undo_depth(mcp).unwrap_or(depth_before);
    Ok(DirectorOutcome {
        reply: reply.unwrap_or_else(|| "I stopped after too many steps.".into()),
        tool_calls,
        edits_made: u32::try_from(depth_after.saturating_sub(depth_before)).unwrap_or(u32::MAX),
    })
}
