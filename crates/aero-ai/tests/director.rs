//! The director loop against a scripted model and a real aero-api session.

use std::{
    path::PathBuf,
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
};

use aero_ai::{Llm, run_director};
use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    ids::{MediaId, ProjectId},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_mcp::{Activity, AeroMcp, ExportOrder, Host, HostResult};
use aero_studio::{Places, Studio};
use serde_json::{Value, json};

struct TestHost {
    session: Mutex<ProjectSession>,
    studio: Arc<Studio>,
}

impl Host for TestHost {
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult {
        op(&mut self.session.lock().unwrap())
    }
    fn studio(&self) -> Result<Arc<Studio>, String> {
        Ok(self.studio.clone())
    }
    fn export(&self, _: ExportOrder) -> Result<Value, String> {
        Err("no exports in this test".into())
    }
    fn job_status(&self, _: u32) -> Result<Value, String> {
        Err("no jobs in this test".into())
    }
    fn cancel_job(&self, _: u32) -> Result<Value, String> {
        Err("no jobs in this test".into())
    }
    fn activity(&self, _: Activity) {}
}

/// A folder of its own that disappears with the test.
struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "aero-ai-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn empty() -> ProjectSession {
    ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps25,
        Resolution {
            width: 1920,
            height: 1080,
        },
    )
}

fn video(path: PathBuf, frames: u64) -> MediaDescriptor {
    MediaDescriptor {
        id: MediaId(2),
        original_path: path,
        proxy_path: None,
        frame_rate: Rational32::new(25, 1),
        time_base: Rational32::new(1, 25),
        frame_count: frames,
        duration: SrcTime::new(frames as i64, Rational32::new(1, 25)),
        resolution: Resolution {
            width: 1920,
            height: 1080,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }
}

fn serve(session: ProjectSession, folder: &Folder) -> AeroMcp {
    AeroMcp::new(Arc::new(TestHost {
        session: Mutex::new(session),
        studio: Arc::new(Studio::new(Places {
            ffmpeg: "ffmpeg".into(),
            cache: folder.0.join("cache"),
            music: folder.0.join("music"),
            sounds: folder.0.join("sounds"),
            templates: folder.0.join("templates"),
            titles: folder.0.join("titles.json"),
            taste: folder.0.join("taste"),
            intros: folder.0.join("intros"),
            ready: folder.0.join("ready"),
        })),
    }))
}

/// A project whose only video is a name.
fn mcp(folder: &Folder) -> AeroMcp {
    let mut s = empty();
    s.register_media(video("C:/private/clip.mp4".into(), 10_000))
        .unwrap();
    serve(s, folder)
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
    let folder = Folder::new();
    let mcp = mcp(&folder);
    let llm = Script::new(vec![
        tools(vec![call("1", "get_project", json!({}))]),
        tools(vec![call(
            "2",
            "edit_film",
            json!({"steps": [{"do": "title", "text": "Leto", "at": 0, "seconds": 3}]}),
        )]),
        say("Added a title."),
    ]);
    let out = run_director(&llm, &mcp, "add a title", &AtomicBool::new(false)).unwrap();
    assert_eq!(out.reply, "Added a title.");
    assert_eq!(out.tool_calls, 2);
    assert_eq!(out.edits_made, 1);
    // The model was never shown the file path.
    let seen = serde_json::to_string(&*llm.seen.lock().unwrap()).unwrap();
    assert!(!seen.contains("private"));
    assert!(seen.contains("clip.mp4"));
}

#[test]
fn bad_calls_come_back_as_errors_and_the_loop_continues() {
    let folder = Folder::new();
    let mcp = mcp(&folder);
    let llm = Script::new(vec![
        tools(vec![
            call("1", "format_disk", json!({})),
            call("2", "edit_film", json!({"nonsense": true})),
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
    let folder = Folder::new();
    let mcp = mcp(&folder);
    let endless = (0..60)
        .map(|i| tools(vec![call(&i.to_string(), "get_project", json!({}))]))
        .collect();
    let llm = Script::new(endless);
    let out = run_director(&llm, &mcp, "loop", &AtomicBool::new(false)).unwrap();
    assert_eq!(out.tool_calls, 40);
    assert!(out.reply.contains("too many steps"));
}

#[test]
fn cancel_stops_before_the_next_model_call() {
    let folder = Folder::new();
    let mcp = mcp(&folder);
    let llm = Script::new(vec![say("never reached")]);
    let cancel = AtomicBool::new(false);
    cancel.store(true, Ordering::Release);
    assert_eq!(
        run_director(&llm, &mcp, "x", &cancel).unwrap_err(),
        "cancelled"
    );
}

/// Refuses pictures like a model without eyes, or takes them.
struct Eyes {
    script: Script,
    blind: bool,
}

fn pictures_in(messages: &[Value]) -> usize {
    messages
        .iter()
        .filter_map(|m| m["content"].as_array())
        .flatten()
        .filter(|part| part["type"] == "image_url")
        .count()
}

impl Llm for Eyes {
    fn chat(&self, messages: &[Value], tools: &[Value]) -> Result<Value, String> {
        if self.blind && pictures_in(messages) > 0 {
            return Err("this model does not take pictures".into());
        }
        self.script.chat(messages, tools)
    }
}

#[test]
fn a_model_gets_the_pictures_and_one_without_eyes_still_gets_the_numbers() {
    if Command::new("ffmpeg").arg("-version").output().is_err() {
        eprintln!("ffmpeg not found; skipping");
        return;
    }
    let folder = Folder::new();
    let path = folder.0.join("clip.mp4");
    let made = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=25:d=6",
        ])
        .args(["-pix_fmt", "yuv420p"])
        .arg(&path)
        .status()
        .unwrap();
    assert!(made.success());
    let mut session = empty();
    session.register_media(video(path, 150)).unwrap();
    let mcp = serve(session, &folder);
    for blind in [false, true] {
        let look = |id: &str| tools(vec![call(id, "look_at_footage", json!({}))]);
        let mut replies: Vec<Value> = (0..6).map(|i| look(&i.to_string())).collect();
        replies.push(say("Done."));
        let llm = Eyes {
            script: Script::new(replies),
            blind,
        };
        let out = run_director(&llm, &mcp, "look", &AtomicBool::new(false)).unwrap();
        assert_eq!(out.reply, "Done.");
        let seen = llm.script.seen.lock().unwrap();
        let counts: Vec<usize> = seen.iter().map(|m| pictures_in(m)).collect();
        if blind {
            assert_eq!(counts, [0; 7]);
        } else {
            assert_eq!(counts, [0, 1, 2, 3, 4, 4, 4], "old sheets are let go");
        }
        let answer = seen.last().unwrap()[3]["content"].as_str().unwrap();
        assert!(answer.contains("S2-01"), "{answer}");
    }
}
