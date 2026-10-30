//! Manual check against a running AeroDirector with MCP enabled.
//! Run: AERO_MCP_URL=http://127.0.0.1:37411/mcp AERO_MCP_TOKEN=... \
//!      cargo test -p aero-mcp --test live_app -- --ignored --nocapture

use rmcp::{
    ServiceExt,
    model::{CallToolRequestParams, ClientConfig},
    transport::{
        StreamableHttpClientTransport, streamable_http_client::StreamableHttpClientTransportConfig,
    },
};
use serde_json::{Value, json};

#[tokio::test]
#[ignore = "needs a running app with MCP enabled"]
async fn live_app_round_trip() {
    let url = std::env::var("AERO_MCP_URL").expect("AERO_MCP_URL");
    let token = std::env::var("AERO_MCP_TOKEN").expect("AERO_MCP_TOKEN");
    let transport = StreamableHttpClientTransport::from_config(
        StreamableHttpClientTransportConfig::with_uri(url).auth_header(token),
    );
    let c = ClientConfig::default().serve(transport).await.unwrap();
    let names: Vec<String> = c
        .list_all_tools()
        .await
        .unwrap()
        .iter()
        .map(|t| t.name.to_string())
        .collect();
    println!("tools: {names:?}");

    let call = |tool: &'static str, args: Value| {
        let c = &c;
        async move {
            let r = c
                .call_tool(
                    CallToolRequestParams::new(tool)
                        .with_arguments(args.as_object().cloned().unwrap_or_default()),
                )
                .await
                .unwrap();
            let text = r
                .content
                .iter()
                .find_map(|c| c.as_text().map(|t| t.text.clone()))
                .unwrap_or_default();
            println!("{tool} -> error={:?} {text}", r.is_error);
            (
                r.is_error == Some(true),
                serde_json::from_str::<Value>(&text).unwrap_or(Value::String(text)),
            )
        }
    };

    let (err, project) = call("get_project", json!({})).await;
    if err {
        println!("no project open: {project}");
        return;
    }
    let media = project["media"].as_array().cloned().unwrap_or_default();
    let Some(m) = media.first() else {
        println!("project has no media yet");
        return;
    };
    let media_id = m["media_id"].as_str().unwrap().to_string();
    let rev = project["revision"].as_u64().unwrap();
    let (err, v) = call(
        "append_clip",
        json!({"expected_revision": rev, "media_id": media_id, "source_in_frame": 0, "source_out_frame": 60}),
    )
    .await;
    assert!(!err, "{v}");
    let (err, v) = call(
        "set_look",
        json!({"expected_revision": v["revision"], "look": "warm_cinematic"}),
    )
    .await;
    assert!(!err, "{v}");
    let (_, p) = call("get_project", json!({})).await;
    println!("clips: {}", p["clips"]);
}

/// Undo everything done in this app session (the session starts with no undo
/// history, so this restores the project as it was opened).
#[tokio::test]
#[ignore = "needs a running app with MCP enabled"]
async fn live_app_undo_all() {
    let url = std::env::var("AERO_MCP_URL").expect("AERO_MCP_URL");
    let token = std::env::var("AERO_MCP_TOKEN").expect("AERO_MCP_TOKEN");
    let transport = StreamableHttpClientTransport::from_config(
        StreamableHttpClientTransportConfig::with_uri(url).auth_header(token),
    );
    let c = ClientConfig::default().serve(transport).await.unwrap();
    for _ in 0..10 {
        let r = c
            .call_tool(CallToolRequestParams::new("get_project"))
            .await
            .unwrap();
        let text = r.content[0].as_text().unwrap().text.clone();
        let p: Value = serde_json::from_str(&text).unwrap();
        if p["can_undo"] != true {
            println!(
                "back at the opened state: revision {} look {} clips {}",
                p["revision"],
                p["look"],
                p["clips"].as_array().map_or(0, Vec::len)
            );
            return;
        }
        let args = json!({"expected_revision": p["revision"]});
        c.call_tool(
            CallToolRequestParams::new("undo").with_arguments(args.as_object().cloned().unwrap()),
        )
        .await
        .unwrap();
    }
    panic!("could not undo to the opened state");
}
