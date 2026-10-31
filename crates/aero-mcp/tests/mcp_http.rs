//! End to end: a real MCP client talks to the HTTP server, which edits a real
//! aero-api session. Covers auth, the tools, protection and revision checks.

use std::sync::{Arc, Mutex};

use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    ids::{MediaId, ProjectId},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_mcp::{ExportKind, Host, HostResult, JobRequest, JobStyle, ServeConfig, serve_http};
use rmcp::{
    ServiceExt,
    model::{CallToolRequestParams, ClientConfig},
    transport::{
        StreamableHttpClientTransport, streamable_http_client::StreamableHttpClientTransportConfig,
    },
};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

const TOKEN: &str = "test-token-123";

struct TestHost {
    session: Mutex<Option<ProjectSession>>,
    saved: Mutex<u32>,
    jobs: Mutex<Vec<JobRequest>>,
    stored: Mutex<Vec<(String, usize)>>,
}

impl Host for TestHost {
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult {
        let mut guard = self.session.lock().unwrap();
        let session = guard.as_mut().ok_or("no project is open")?;
        let outcome = op(session)?;
        if outcome.changed {
            *self.saved.lock().unwrap() += 1;
        }
        Ok(outcome)
    }

    fn start_job(&self, request: JobRequest) -> Result<Value, String> {
        let mut jobs = self.jobs.lock().unwrap();
        jobs.push(request);
        Ok(json!({ "job_id": jobs.len() }))
    }

    fn job_status(&self, job_id: u32) -> Result<Value, String> {
        Ok(json!({ "job_id": job_id, "state": "Done" }))
    }

    fn music_files(&self) -> Result<Vec<String>, String> {
        Ok(vec!["calm-flight.mp3".into()])
    }

    fn store_music(&self, file_name: &str, bytes: Vec<u8>) -> Result<String, String> {
        self.stored
            .lock()
            .unwrap()
            .push((file_name.to_owned(), bytes.len()));
        Ok(file_name.to_owned())
    }

    fn music_path(&self, name: &str) -> Result<String, String> {
        if name == "calm-flight.mp3" {
            Ok("C:/library/calm-flight.mp3".into())
        } else {
            Err("use a file name from list_music".into())
        }
    }

    fn cancel_job(&self, job_id: u32) -> Result<Value, String> {
        Ok(json!({ "job_id": job_id, "cancel_requested": true }))
    }
}

fn session() -> ProjectSession {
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
        original_path: "C:/private/folder/clip.mp4".into(),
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
    s
}

async fn start(host: Arc<TestHost>) -> (String, CancellationToken) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let ct = CancellationToken::new();
    tokio::spawn(serve_http(
        host,
        listener,
        ServeConfig {
            token: TOKEN.into(),
        },
        ct.clone(),
    ));
    (format!("http://{addr}/mcp"), ct)
}

async fn client(uri: &str) -> rmcp::service::RunningService<rmcp::RoleClient, ClientConfig> {
    let transport = StreamableHttpClientTransport::from_config(
        StreamableHttpClientTransportConfig::with_uri(uri.to_string()).auth_header(TOKEN),
    );
    ClientConfig::default().serve(transport).await.unwrap()
}

async fn call(
    c: &rmcp::service::RunningService<rmcp::RoleClient, ClientConfig>,
    tool: &'static str,
    args: Value,
) -> (bool, Value) {
    let args = args.as_object().cloned().unwrap_or_default();
    let result = c
        .call_tool(CallToolRequestParams::new(tool).with_arguments(args))
        .await
        .unwrap();
    let text = result
        .content
        .iter()
        .find_map(|c| c.as_text().map(|t| t.text.clone()))
        .unwrap_or_default();
    let value = serde_json::from_str(&text).unwrap_or(Value::String(text));
    (result.is_error == Some(true), value)
}

fn rev(v: &Value) -> u64 {
    v["revision"].as_u64().unwrap()
}

#[tokio::test]
async fn requests_without_the_token_are_refused() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host).await;
    let addr = uri.trim_start_matches("http://").trim_end_matches("/mcp");
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let body = "{}";
    let request = format!(
        "POST /mcp HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    assert!(response.starts_with("HTTP/1.1 401"), "{response}");
    ct.cancel();
}

#[tokio::test]
async fn tools_edit_the_project_and_respect_protection() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;

    let tools = c.list_all_tools().await.unwrap();
    let names: Vec<_> = tools.iter().map(|t| t.name.to_string()).collect();
    for expected in [
        "get_project",
        "append_clip",
        "split_clip",
        "trim_clip",
        "move_clip",
        "reorder_clip",
        "delete_clip",
        "replace_source",
        "set_transition",
        "set_look",
        "set_clip_look",
        "set_speed",
        "get_music_brief",
        "list_music",
        "compose_music",
        "set_soundtrack",
        "clear_soundtrack",
        "protect_clip",
        "pin_range",
        "undo",
        "redo",
    ] {
        assert!(
            names.iter().any(|n| n == expected),
            "missing tool {expected}"
        );
    }
    // Nothing exposes paths, raw filters or unprotecting.
    assert!(
        !names
            .iter()
            .any(|n| n.contains("path") || n.contains("ffmpeg") || n.contains("unprotect"))
    );

    // Inspect: file names only, never full paths.
    let (err, project) = call(&c, "get_project", json!({})).await;
    assert!(!err);
    assert_eq!(project["frame_rate"], "25/1");
    assert_eq!(project["media"][0]["file_name"], "clip.mp4");
    assert!(!project.to_string().contains("private"));
    let mut r = rev(&project);

    // Build a timeline: two 4-second clips (100 frames each at 25 fps).
    let (err, v) = call(&c, "append_clip", json!({"expected_revision": r, "media_id": "med_0000000000000002", "source_in_frame": 0, "source_out_frame": 100})).await;
    assert!(!err, "{v}");
    let first = v["clip_id"].as_str().unwrap().to_string();
    r = rev(&v);
    let (err, v) = call(&c, "append_clip", json!({"expected_revision": r, "media_id": "med_0000000000000002", "source_in_frame": 500, "source_out_frame": 600})).await;
    assert!(!err, "{v}");
    let second = v["clip_id"].as_str().unwrap().to_string();
    r = rev(&v);

    let (_, p) = call(&c, "get_project", json!({})).await;
    assert_eq!(p["length_frames"], 200);
    assert_eq!(p["clips"][1]["source_in_frame"], "500");
    assert_eq!(
        p["clips"][0]["protected"], false,
        "AI-made clips are not protected"
    );

    // Edits: split, trim, replace, look.
    let (err, v) = call(
        &c,
        "split_clip",
        json!({"expected_revision": r, "clip_id": first, "at_frame": 40}),
    )
    .await;
    assert!(!err, "{v}");
    r = rev(&v);
    let (err, v) = call(
        &c,
        "trim_clip",
        json!({"expected_revision": r, "clip_id": second, "edge": "out", "frames": -10}),
    )
    .await;
    assert!(!err, "{v}");
    r = rev(&v);
    let (err, v) = call(&c, "replace_source", json!({"expected_revision": r, "clip_id": second, "media_id": "med_0000000000000002", "source_in_frame": 900})).await;
    assert!(!err, "{v}");
    r = rev(&v);
    let (err, v) = call(
        &c,
        "set_look",
        json!({"expected_revision": r, "look": "warm_cinematic"}),
    )
    .await;
    assert!(!err, "{v}");
    r = rev(&v);
    let (_, p) = call(&c, "get_project", json!({})).await;
    assert_eq!(p["look"], "warm_cinematic");
    assert_eq!(p["length_frames"], 190);
    assert_eq!(p["clips"].as_array().unwrap().len(), 3);

    // A stale revision is refused and changes nothing.
    let (err, _) = call(
        &c,
        "delete_clip",
        json!({"expected_revision": 1, "clip_id": second}),
    )
    .await;
    assert!(err, "stale revision must fail");
    let (_, p) = call(&c, "get_project", json!({})).await;
    assert_eq!(rev(&p), r);

    // Protected clips cannot be changed by the server; protection cannot be removed.
    let (err, v) = call(
        &c,
        "protect_clip",
        json!({"expected_revision": r, "clip_id": second}),
    )
    .await;
    assert!(!err, "{v}");
    r = rev(&v);
    let (err, msg) = call(
        &c,
        "delete_clip",
        json!({"expected_revision": r, "clip_id": second}),
    )
    .await;
    assert!(err, "automatic edit of a protected clip must fail: {msg}");
    let (_, p) = call(&c, "get_project", json!({})).await;
    assert_eq!(p["clips"].as_array().unwrap().len(), 3);

    // Undo goes back one revision.
    let (err, v) = call(&c, "undo", json!({"expected_revision": r})).await;
    assert!(!err, "{v}");
    assert!(rev(&v) != r);

    // Bad input is an error, not a crash.
    let (err, _) = call(
        &c,
        "trim_clip",
        json!({"expected_revision": rev(&v), "clip_id": first, "edge": "middle", "frames": 1}),
    )
    .await;
    assert!(err);
    let (err, _) = call(
        &c,
        "delete_clip",
        json!({"expected_revision": rev(&v), "clip_id": "not-an-id"}),
    )
    .await;
    assert!(err);

    assert!(
        *host.saved.lock().unwrap() >= 7,
        "the host is told about every change"
    );
    ct.cancel();
}

#[tokio::test]
async fn no_open_project_is_a_clear_tool_error() {
    let host = Arc::new(TestHost {
        session: Mutex::new(None),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host).await;
    let c = client(&uri).await;
    let (err, v) = call(&c, "get_project", json!({})).await;
    assert!(err);
    assert!(v.as_str().unwrap_or_default().contains("no project"));
    ct.cancel();
}

#[tokio::test]
async fn job_tools_start_typed_jobs_without_paths() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;

    let (err, v) = call(
        &c,
        "run_one_tap",
        json!({"expected_revision": 0, "style": "cinematic", "target_seconds": 30}),
    )
    .await;
    assert!(!err);
    assert_eq!(v["job_id"], 1);
    let (err, _) = call(&c, "export_video", json!({"preset": "p1080"})).await;
    assert!(!err);
    let (err, v) = call(&c, "job_status", json!({"job_id": 2})).await;
    assert!(!err);
    assert_eq!(v["state"], "Done");
    let (err, _) = call(&c, "cancel_job", json!({"job_id": 2})).await;
    assert!(!err);

    assert_eq!(
        *host.jobs.lock().unwrap(),
        vec![
            JobRequest::OneTap {
                expected_revision: 0,
                style: JobStyle::Cinematic,
                target_seconds: 30,
            },
            JobRequest::Export {
                preset: ExportKind::P1080,
            },
        ]
    );

    // An export preset is a closed set: free text, such as a path, is refused.
    let args = json!({"preset": "C:/somewhere/out.mp4"});
    let result = c
        .call_tool(
            CallToolRequestParams::new("export_video")
                .with_arguments(args.as_object().cloned().unwrap()),
        )
        .await;
    assert!(result.is_err() || result.unwrap().is_error == Some(true));
    assert_eq!(host.jobs.lock().unwrap().len(), 2);
    ct.cancel();
}

#[tokio::test]
async fn set_speed_changes_playback_but_not_the_clip_length() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host).await;
    let c = client(&uri).await;
    let (_, p) = call(&c, "get_project", json!({})).await;
    let (err, v) = call(
        &c,
        "append_clip",
        json!({"expected_revision": rev(&p), "media_id": "med_0000000000000002",
               "source_in_frame": 0, "source_out_frame": 100}),
    )
    .await;
    assert!(!err, "{v}");
    let (_, p) = call(&c, "get_project", json!({})).await;
    let clip = p["clips"][0]["clip_id"].as_str().unwrap().to_string();
    let (err, v) = call(
        &c,
        "set_speed",
        json!({"expected_revision": rev(&p), "clip_id": clip, "speed_percent": 200}),
    )
    .await;
    assert!(!err, "{v}");
    let (_, p) = call(&c, "get_project", json!({})).await;
    assert_eq!(p["clips"][0]["speed_percent"], 200);
    assert_eq!(p["clips"][0]["duration_frames"], 100);
    assert_eq!(p["clips"][0]["source_out_frame"], "200");
    let (err, _) = call(
        &c,
        "set_speed",
        json!({"expected_revision": rev(&p), "clip_id": clip, "speed_percent": 500}),
    )
    .await;
    assert!(err);
    ct.cancel();
}

#[test]
fn call_tool_covers_every_listed_tool() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let mcp = aero_mcp::AeroMcp::new(host);
    let defs = mcp.tool_definitions();
    assert!(defs.len() >= 20);
    for def in &defs {
        let name = def["function"]["name"].as_str().unwrap();
        assert_eq!(def["type"], "function");
        assert!(def["function"]["parameters"].is_object(), "{name}");
        // Empty arguments never reach a handler as "unknown tool".
        if let Err(e) = mcp.call_tool(name, json!({})) {
            assert!(!e.starts_with("unknown tool"), "{name} has no dispatch arm");
        }
    }
    assert!(
        mcp.call_tool("rm_rf", json!({}))
            .unwrap_err()
            .starts_with("unknown tool")
    );
}

#[tokio::test]
async fn music_tools_describe_the_programme_and_only_use_library_files() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host).await;
    let c = client(&uri).await;
    // Two 10 second clips: a calm programme.
    for (i, start_frame) in [0, 500].into_iter().enumerate() {
        let (_, p) = call(&c, "get_project", json!({})).await;
        let (err, v) = call(
            &c,
            "append_clip",
            json!({"expected_revision": rev(&p), "media_id": "med_0000000000000002",
                   "source_in_frame": start_frame, "source_out_frame": start_frame + 250}),
        )
        .await;
        assert!(!err, "{i}: {v}");
    }
    let (err, brief) = call(&c, "get_music_brief", json!({})).await;
    assert!(!err);
    assert_eq!(brief["duration_seconds"], 20);
    assert_eq!(brief["clips"], 2);
    assert_eq!(brief["cuts_per_minute"], 6);
    assert_eq!(brief["suggested_bpm"], json!([90, 110]));
    assert_eq!(brief["has_soundtrack"], false);

    let (_, files) = call(&c, "list_music", json!({})).await;
    assert_eq!(files["files"], json!(["calm-flight.mp3"]));

    let (_, p) = call(&c, "get_project", json!({})).await;
    let (err, _) = call(
        &c,
        "set_soundtrack",
        json!({"expected_revision": rev(&p), "name": "calm-flight.mp3", "volume_db": -6}),
    )
    .await;
    assert!(!err);
    let (_, p) = call(&c, "get_project", json!({})).await;
    // The project shows the file name only, never the library path.
    assert_eq!(p["music"], "calm-flight.mp3");

    for bad in ["C:/Windows/notepad.exe", "../secret.mp3", "other.mp3"] {
        let (err, _) = call(
            &c,
            "set_soundtrack",
            json!({"expected_revision": rev(&p), "name": bad}),
        )
        .await;
        assert!(err, "{bad} must be refused");
    }
    let (err, _) = call(
        &c,
        "clear_soundtrack",
        json!({"expected_revision": rev(&p)}),
    )
    .await;
    assert!(!err);
    let (_, p) = call(&c, "get_project", json!({})).await;
    assert!(p["music"].is_null());
    ct.cancel();
}

#[tokio::test]
async fn an_ai_can_compose_a_track_into_the_library_from_a_note_score() {
    let host = Arc::new(TestHost {
        session: Mutex::new(Some(session())),
        saved: Mutex::new(0),
        jobs: Mutex::new(Vec::new()),
        stored: Mutex::new(Vec::new()),
    });
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let (err, v) = call(
        &c,
        "compose_music",
        json!({"name": "Calm Flight!", "bpm": 90, "tracks": [
            {"instrument": "pad", "level": 60, "notes": [
                {"pitch": 57, "start": 0, "length": 16}, {"pitch": 60, "start": 0, "length": 16}]},
            {"instrument": "bell", "notes": [{"pitch": 76, "start": 4, "length": 2}]}
        ]}),
    )
    .await;
    assert!(!err, "{v}");
    assert_eq!(v["file"], "calm-flight.wav");
    assert_eq!(v["seconds"], 6);
    let stored = host.stored.lock().unwrap().clone();
    assert_eq!(stored.len(), 1);
    assert!(stored[0].1 > 100_000, "a real WAV was rendered");

    // Bad input gets a reason and stores nothing.
    for bad in [
        json!({"name": "x", "bpm": 500, "tracks": [{"instrument": "pad", "notes": [{"pitch": 60, "start": 0, "length": 2}]}]}),
        json!({"name": "x", "bpm": 90, "tracks": [{"instrument": "kazoo", "notes": []}]}),
        json!({"name": "x", "bpm": 90, "tracks": [{"instrument": "pad", "notes": [{"pitch": 5, "start": 0, "length": 2}]}]}),
        json!({"name": "!!!", "bpm": 90, "tracks": [{"instrument": "pad", "notes": [{"pitch": 60, "start": 0, "length": 2}]}]}),
    ] {
        let (err, _) = call(&c, "compose_music", bad).await;
        assert!(err);
    }
    assert_eq!(host.stored.lock().unwrap().len(), 1);
    ct.cancel();
}
