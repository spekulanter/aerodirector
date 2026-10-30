//! The tool-calling loop.

use std::sync::atomic::{AtomicBool, Ordering};

use aero_mcp::AeroMcp;
use serde_json::{Value, json};

/// One model turn: takes the conversation and the tools, returns the assistant
/// message (`content` and/or `tool_calls`).
pub trait Llm {
    fn chat(&self, messages: &[Value], tools: &[Value]) -> Result<Value, String>;
}

const SYSTEM_PROMPT: &str = "You are the director assistant inside AeroDirector, a video editor for drone footage. \
Change the open project only through the provided tools. Call get_project first and pass its `revision` to every edit. \
Times are in frames. Clips the person made or protected, and pinned ranges, cannot be changed: do not try to work around that. \
Keep changes minimal and do what was asked. When you are done, reply with a short plain-language summary of what you changed.";

/// Rounds of tool calls allowed for one request.
const MAX_ROUNDS: usize = 16;
/// Tool results longer than this are cut so one call cannot flood the model.
const MAX_RESULT_CHARS: usize = 12_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectorOutcome {
    /// The model's closing summary.
    pub reply: String,
    pub tool_calls: u32,
    /// Edits added to the undo history, so the whole request can be undone.
    pub edits_made: u32,
}

fn undo_depth(mcp: &AeroMcp) -> Option<u64> {
    let text = mcp.call_tool("get_project", json!({})).ok()?;
    serde_json::from_str::<Value>(&text).ok()?["undo_depth"].as_u64()
}

fn clip(text: String) -> String {
    if text.chars().count() <= MAX_RESULT_CHARS {
        return text;
    }
    let mut cut: String = text.chars().take(MAX_RESULT_CHARS).collect();
    cut.push_str("… (truncated)");
    cut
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
        json!({"role": "system", "content": SYSTEM_PROMPT}),
        json!({"role": "user", "content": request}),
    ];
    let mut tool_calls = 0u32;
    let mut reply = None;
    for _ in 0..MAX_ROUNDS {
        if cancel.load(Ordering::Acquire) {
            return Err("cancelled".into());
        }
        let message = llm.chat(&messages, &tools)?;
        let calls = message["tool_calls"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        messages.push(message.clone());
        if calls.is_empty() {
            reply = Some(message["content"].as_str().unwrap_or("").trim().to_owned());
            break;
        }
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
                Ok(text) => clip(text),
                Err(e) => format!("error: {e}"),
            };
            messages.push(json!({
                "role": "tool",
                "tool_call_id": call["id"],
                "content": content,
            }));
        }
    }
    let depth_after = undo_depth(mcp).unwrap_or(depth_before);
    Ok(DirectorOutcome {
        reply: reply.unwrap_or_else(|| "I stopped after too many steps.".into()),
        tool_calls,
        edits_made: u32::try_from(depth_after.saturating_sub(depth_before)).unwrap_or(u32::MAX),
    })
}
