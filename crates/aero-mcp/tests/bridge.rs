//! The stdio connection: a client starts a program, which passes everything on
//! to the running app.

mod common;

use aero_mcp::{AppAddress, bridge_between};
use common::{Folder, TOKEN, TestHost, good, paper_session, refused, start};
use rmcp::{ServiceExt, model::ClientConfig};
use serde_json::json;
use std::sync::{Arc, Mutex};

#[tokio::test(flavor = "multi_thread")]
async fn a_started_program_reaches_the_running_app() {
    let host = TestHost::new(Some(paper_session()), Folder::new());
    let (uri, ct) = start(host.clone()).await;
    let app = Arc::new(Mutex::new(None));
    let find = {
        let app = app.clone();
        move || {
            app.lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "open AeroDirector first".to_string())
        }
    };
    let (ours, theirs) = tokio::io::duplex(1 << 16);
    tokio::spawn(bridge_between(Arc::new(find), tokio::io::split(theirs)));
    let c = ClientConfig::default()
        .serve(tokio::io::split(ours))
        .await
        .unwrap();

    // The client starts and lists the tools even when the app is closed.
    assert_eq!(c.list_all_tools().await.unwrap().len(), 17);
    let why = refused(&c, "get_project", json!({})).await;
    assert_eq!(why, "open AeroDirector first");

    // The same connection works once the app is there.
    *app.lock().unwrap() = Some(AppAddress {
        url: uri,
        token: TOKEN.into(),
    });
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["videos"][0]["name"], "clip.mp4");
    good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "title", "text": "Leto", "at": 0, "seconds": 3}]}),
    )
    .await;
    assert_eq!(*host.saved.lock().unwrap(), 1);

    // The app was closed again: said so, and nothing hangs.
    ct.cancel();
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let why = refused(&c, "get_project", json!({})).await;
    assert!(why.contains("AeroDirector"), "{why}");
}
