//! The director loop against a scripted model and a real aero-api session.

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};

use aero_ai::{Llm, run_director};
use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    ids::{MediaId, ProjectId},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_mcp::{AeroMcp, Host, HostResult};
use serde_json::{Value, json};

struct TestHost(Mutex<ProjectSession>);

impl Host for TestHost {
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult {
        op(&mut self.0.lock().unwrap())
    }
}

fn mcp() -> AeroMcp {
    let mut s = ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps25,
        Resolution {
            width: 1920,
            height: 1080,
        },
    );
    s.register_media(MediaDescriptor {
        id: MediaId(2),
        original_path: "C:/private/clip.mp4".into(),
        proxy_path: None,
        frame_rate: Rational32::new(25, 1),
        time_base: Rational32::new(1, 25),
        frame_count: 10_000,
        duration: SrcTime::new(10_000, Rational32::new(1, 25)),
        resolution: Resolution {
            width: 1920,
            height: 1080,
        },
        has_audio: false,
        dji_summary: None,
        srt_path: None,
    })
    .unwrap();
    AeroMcp::new(Arc::new(TestHost(Mutex::new(s))))
}

/// Replies from a fixed script and records what the model was shown.
struct Script {
    replies: Mutex<Vec<Value>>,
    seen: Mutex<Vec<Vec<Value>>>,
}

impl Script {
    fn new(mut replies: Vec<Value>) -> Self {
        replies.reverse();
        Self {
            replies: Mutex::new(replies),
            seen: Mutex::new(Vec::new()),
        }
    }
}

impl Llm for Script {
    fn chat(&self, messages: &[Value], _tools: &[Value]) -> Result<Value, String> {
        self.seen.lock().unwrap().push(messages.to_vec());
        self.replies
            .lock()
            .unwrap()
            .pop()
            .ok_or("script ended".into())
    }
}

fn call(id: &str, name: &str, args: Value) -> Value {
    json!({"id": id, "type": "function", "function": {"name": name, "arguments": args.to_string()}})
}

fn say(text: &str) -> Value {
    json!({"role": "assistant", "content": text})
}

fn tools(calls: Vec<Value>) -> Value {
    json!({"role": "assistant", "content": null, "tool_calls": calls})
}

#[test]
fn model_tool_calls_edit_the_project_and_count_as_undoable_edits() {
    let mcp = mcp();
    let llm = Script::new(vec![
        tools(vec![call("1", "get_project", json!({}))]),
        tools(vec![call(
            "2",
            "append_clip",
            json!({"expected_revision": 0, "media_id": "med_0000000000000002",
                   "source_in_frame": 0, "source_out_frame": 100}),
        )]),
        say("Added one 4 second clip."),
    ]);
    let out = run_director(&llm, &mcp, "add a clip", &AtomicBool::new(false)).unwrap();
    assert_eq!(out.reply, "Added one 4 second clip.");
    assert_eq!(out.tool_calls, 2);
    assert_eq!(out.edits_made, 1);
    // The model was never shown the file path.
    let seen = serde_json::to_string(&*llm.seen.lock().unwrap()).unwrap();
    assert!(!seen.contains("private"));
    assert!(seen.contains("clip.mp4"));
}

#[test]
fn bad_calls_come_back_as_errors_and_the_loop_continues() {
    let mcp = mcp();
    let llm = Script::new(vec![
        tools(vec![
            call("1", "format_disk", json!({})),
            call("2", "set_look", json!({"nonsense": true})),
        ]),
        say("I could not do that."),
    ]);
    let out = run_director(&llm, &mcp, "do bad things", &AtomicBool::new(false)).unwrap();
    assert_eq!(out.edits_made, 0);
    let seen = llm.seen.lock().unwrap();
    let last = seen.last().unwrap();
    let results: Vec<&str> = last
        .iter()
        .filter(|m| m["role"] == "tool")
        .map(|m| m["content"].as_str().unwrap())
        .collect();
    assert_eq!(results.len(), 2);
    assert!(results[0].starts_with("error: unknown tool"));
    assert!(results[1].starts_with("error: invalid arguments"));
}

#[test]
fn a_model_that_never_stops_is_cut_off() {
    let mcp = mcp();
    let endless = (0..40)
        .map(|i| tools(vec![call(&i.to_string(), "get_project", json!({}))]))
        .collect();
    let llm = Script::new(endless);
    let out = run_director(&llm, &mcp, "loop", &AtomicBool::new(false)).unwrap();
    assert_eq!(out.tool_calls, 16);
    assert!(out.reply.contains("too many steps"));
}

#[test]
fn cancel_stops_before_the_next_model_call() {
    let mcp = mcp();
    let llm = Script::new(vec![say("never reached")]);
    let cancel = AtomicBool::new(false);
    cancel.store(true, Ordering::Release);
    assert_eq!(
        run_director(&llm, &mcp, "x", &cancel).unwrap_err(),
        "cancelled"
    );
}
