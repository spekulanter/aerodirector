//! End to end: a real MCP client talks to the HTTP server, which edits a real
//! aero-api session. Covers auth, the tool list, music, export and refusals.

mod common;

use aero_mcp::{ExportOrder, ExportQuality, ExportShape, ExportSize};
use common::{Folder, TestHost, client, good, paper_session, refused, start};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn paper_host() -> std::sync::Arc<TestHost> {
    TestHost::new(Some(paper_session()), Folder::new())
}

#[tokio::test]
async fn requests_without_the_token_are_refused() {
    let (uri, ct) = start(paper_host()).await;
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
async fn a_client_gets_instructions_and_a_small_set_of_tools() {
    let (uri, ct) = start(paper_host()).await;
    let c = client(&uri).await;
    let info = c.peer_info().unwrap();
    assert!(
        info.instructions
            .as_deref()
            .unwrap_or_default()
            .contains("look_at_footage")
    );
    let tools = c.list_all_tools().await.unwrap();
    let names: Vec<_> = tools.iter().map(|t| t.name.as_ref()).collect();
    assert_eq!(
        names,
        [
            "guide",
            "get_project",
            "look_at_footage",
            "note_shots",
            "make_film",
            "set_intro",
            "look_at_film",
            "check_film",
            "edit_film",
            "undo",
            "redo",
            "protect_clips",
            "list_music",
            "compose_music",
            "make_music",
            "list_sounds",
            "suggest_sounds",
            "make_sounds",
            "suggest_edits",
            "save_template",
            "export_film",
            "save_picture",
            "wait",
        ]
    );
    for tool in &tools {
        let hints = tool.annotations.as_ref().unwrap();
        assert_eq!(hints.destructive_hint, Some(false), "{}", tool.name);
        assert_eq!(
            hints.open_world_hint,
            Some(tool.name == "make_music" || tool.name == "make_sounds"),
            "{}",
            tool.name
        );
    }
    ct.cancel();
}

#[tokio::test]
async fn no_open_project_is_a_clear_tool_error() {
    let (uri, ct) = start(TestHost::new(None, Folder::new())).await;
    let c = client(&uri).await;
    let why = refused(&c, "get_project", json!({})).await;
    assert!(why.contains("no project"), "{why}");
    ct.cancel();
}

#[tokio::test]
async fn paths_never_reach_the_client() {
    let (uri, ct) = start(paper_host()).await;
    let c = client(&uri).await;
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["videos"][0]["name"], "clip.mp4");
    assert_eq!(project["fps"], 29.97);
    assert!(!project.to_string().contains("private"));
    // The video does not exist: said plainly, without its place.
    let why = refused(&c, "look_at_footage", json!({})).await;
    assert!(
        why.contains("could be read") && !why.contains("private"),
        "{why}"
    );
    ct.cancel();
}

#[tokio::test]
async fn export_is_a_typed_job_without_paths() {
    let host = paper_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    assert_eq!(
        good(&c, "export_film", json!({"size": "4k", "shape": "9:16"})).await["job"],
        1
    );
    assert_eq!(good(&c, "wait", json!({"job": 1})).await["state"], "done");
    let stopped = good(&c, "wait", json!({"job": 1, "cancel": true})).await;
    assert_eq!(stopped["cancel_requested"], true);
    refused(&c, "export_film", json!({"size": "C:/somewhere/out.mp4"})).await;
    refused(&c, "export_film", json!({"size": "4k", "path": "C:/x.mp4"})).await;
    refused(&c, "export_film", json!({"size": "4k", "codec": "-c copy"})).await;
    assert_eq!(
        *host.exports.lock().unwrap(),
        [ExportOrder {
            size: ExportSize::K4,
            shape: ExportShape::Upright,
            codec: None,
            quality: ExportQuality::Balanced,
        }]
    );
    ct.cancel();
}

#[tokio::test]
async fn guides_cover_templates_and_unknown_topics_name_the_known_ones() {
    let (uri, ct) = start(paper_host()).await;
    let c = client(&uri).await;
    let text = good(&c, "guide", json!({"topic": "templates"})).await;
    let text = text.as_str().unwrap();
    for id in ["odhalenie", "zlata-hodina", "energia", "cisty-strih"] {
        assert!(text.contains(id), "{id}");
    }
    assert!(!text.contains("{{"));
    // The example in the guide is a template that would be accepted.
    let example = text
        .split("```json\n")
        .nth(1)
        .and_then(|t| t.split("\n```").next())
        .unwrap();
    let mut own: serde_json::Value = serde_json::from_str(example).unwrap();
    refused(&c, "save_template", json!({"template": own})).await;
    own["id"] = json!("moja-sablona");
    good(&c, "save_template", json!({"template": own})).await;
    let text = good(&c, "guide", json!({"topic": "templates"})).await;
    assert!(text.as_str().unwrap().contains("moja-sablona"));
    let why = refused(&c, "guide", json!({"topic": "cooking"})).await;
    assert!(why.contains("directing"), "{why}");
    ct.cancel();
}

#[tokio::test]
async fn an_ai_can_compose_a_track_into_the_library_from_a_note_score() {
    let host = paper_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let made = good(
        &c,
        "compose_music",
        json!({"name": "Calm Flight!", "bpm": 90, "tracks": [
            {"instrument": "pad", "level": 60, "notes": [
                {"pitch": 57, "start": 0, "length": 16}, {"pitch": 60, "start": 0, "length": 16}]},
            {"instrument": "bell", "notes": [{"pitch": 76, "start": 4, "length": 2}]}
        ]}),
    )
    .await;
    assert_eq!(made["file"], "calm-flight.wav");
    assert_eq!(made["seconds"], 6);
    let stored = std::fs::metadata(host.folder.0.join("music/calm-flight.wav")).unwrap();
    assert!(stored.len() > 100_000, "a real WAV was rendered");

    // Bad input gets a reason and stores nothing.
    for bad in [
        json!({"name": "x", "bpm": 500, "tracks": [{"instrument": "pad", "notes": [{"pitch": 60, "start": 0, "length": 2}]}]}),
        json!({"name": "x", "bpm": 90, "tracks": [{"instrument": "kazoo", "notes": []}]}),
        json!({"name": "x", "bpm": 90, "tracks": [{"instrument": "pad", "notes": [{"pitch": 5, "start": 0, "length": 2}]}]}),
        json!({"name": "!!!", "bpm": 90, "tracks": [{"instrument": "pad", "notes": [{"pitch": 60, "start": 0, "length": 2}]}]}),
    ] {
        refused(&c, "compose_music", bad).await;
    }
    assert_eq!(host.studio.music_files(), ["calm-flight.wav"]);

    // Only names from the library are taken as music.
    good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "music", "file": "calm-flight.wav", "volume_db": -6.5}]}),
    )
    .await;
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["music"]["file"], "calm-flight.wav");
    assert_eq!(project["music"]["volume_db"], -6.5);
    for bad in ["C:/Windows/notepad.exe", "../secret.mp3", "other.mp3"] {
        refused(
            &c,
            "edit_film",
            json!({"steps": [{"do": "music", "file": bad}]}),
        )
        .await;
    }
    good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "music", "file": "none"}]}),
    )
    .await;
    assert!(good(&c, "get_project", json!({})).await["music"].is_null());
    ct.cancel();
}

#[test]
fn the_director_inside_the_app_gets_the_same_tools() {
    let mcp = aero_mcp::AeroMcp::new(paper_host());
    for def in &mcp.tool_definitions() {
        let name = def["function"]["name"].as_str().unwrap();
        assert_eq!(def["type"], "function");
        assert!(def["function"]["parameters"].is_object(), "{name}");
    }
    assert!(
        mcp.call_tool("rm_rf", json!({}))
            .unwrap_err()
            .starts_with("unknown tool")
    );
}

#[test]
fn an_adviser_can_look_but_not_change() {
    let mcp = aero_mcp::AeroMcp::looking(paper_host());
    let names: Vec<String> = mcp
        .tool_definitions()
        .iter()
        .map(|t| t["function"]["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        names,
        [
            "guide",
            "get_project",
            "look_at_footage",
            "look_at_film",
            "check_film",
            "list_music",
            "list_sounds",
            "suggest_sounds",
            "suggest_edits",
        ]
    );
    assert!(mcp.call_tool("get_project", json!({})).is_ok());
    for tool in [
        "undo",
        "make_film",
        "export_film",
        "make_music",
        "note_shots",
    ] {
        let why = mcp.call_tool(tool, json!({})).err().unwrap();
        assert!(why.contains("unknown tool"), "{tool}: {why}");
    }
}

#[test]
fn new_music_is_ordered_in_words_and_numbers_only() {
    let mcp = aero_mcp::AeroMcp::new(paper_host());
    let order = |more: Value| {
        let mut args = json!({"brief": "calm piano, 80 bpm", "seconds": 40, "name": "pokoj"});
        for (key, value) in more.as_object().unwrap() {
            args[key] = value.clone();
        }
        mcp.call_tool("make_music", args)
    };
    let made: Value = serde_json::from_str(&order(json!({"peak": 20})).unwrap().text).unwrap();
    assert_eq!(made, json!({"job": 7, "seconds": 40, "peak": 20}));
    for bad in [
        json!({"seconds": 601}),
        json!({"seconds": 5}),
        json!({"peak": 40}),
        json!({"brief": " "}),
        json!({"path": "C:/x.wav"}),
    ] {
        assert!(order(bad.clone()).is_err(), "{bad}");
    }
}
