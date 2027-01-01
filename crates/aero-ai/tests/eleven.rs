//! Music from ElevenLabs against a stand-in on this computer: what is sent,
//! what happens when something is refused, and that nothing is ordered twice.

use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::atomic::AtomicBool,
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use aero_ai::{
    eleven::{Account, Eleven, Trouble},
    helpers::codex::TrackOrder,
};
use serde_json::{Value, json};

const KEY: &str = "sk_stand_in_0123";

struct Asked {
    first_line: String,
    head: String,
    body: Value,
}

/// Answer one request after another; returns what was asked.
fn serve(answers: Vec<(u16, Vec<u8>)>) -> (Eleven, JoinHandle<Vec<Asked>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let server = thread::spawn(move || {
        let mut asked = Vec::new();
        for (status, answer) in answers {
            let (mut stream, _) = listener.accept().unwrap();
            let mut got = Vec::new();
            let mut part = [0u8; 4096];
            let end = loop {
                let n = stream.read(&mut part).unwrap();
                got.extend_from_slice(&part[..n]);
                let text = String::from_utf8_lossy(&got).to_string();
                let Some(end) = text.find("\r\n\r\n") else {
                    continue;
                };
                let long = text
                    .lines()
                    .find_map(|l| {
                        let l = l.to_ascii_lowercase();
                        l.strip_prefix("content-length:")
                            .map(|v| v.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                if got.len() >= end + 4 + long {
                    break end;
                }
            };
            let head = String::from_utf8_lossy(&got[..end]).to_string();
            asked.push(Asked {
                first_line: head.lines().next().unwrap().to_owned(),
                head: head.to_ascii_lowercase(),
                body: serde_json::from_slice(&got[end + 4..]).unwrap_or_default(),
            });
            let head = format!(
                "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                answer.len()
            );
            stream.write_all(head.as_bytes()).unwrap();
            stream.write_all(&answer).unwrap();
        }
        asked
    });
    (Eleven::stand_in(&address, KEY).unwrap(), server)
}

fn plan() -> Value {
    let part = |name: &str, long: u32| {
        json!({ "text": format!("[{name}]"), "duration_ms": long,
                "positive_styles": ["calm piano"], "negative_styles": [] })
    };
    json!({ "chunks": [part("Intro", 12_000), part("Build", 10_000), part("Climax", 18_000)] })
}

fn order() -> TrackOrder {
    TrackOrder {
        brief: "calm piano, then strings".into(),
        seconds: 40,
        peak: Some(20_000),
        sections: vec![(0, 8, "only piano".into())],
        seed: 77,
        story: vec![(0, 9_000, "fog over a lake".into())],
        before: vec!["slow strings".into()],
        ideas: vec!["a kalimba".into()],
        ..TrackOrder::default()
    }
}

fn go() -> AtomicBool {
    AtomicBool::new(false)
}

#[test]
fn a_track_is_planned_first_and_then_made_once() {
    let audio = vec![7u8; 5_000];
    let (eleven, server) = serve(vec![
        (200, plan().to_string().into_bytes()),
        (200, audio.clone()),
    ]);
    let made = eleven.make_music(&order(), None, &go()).unwrap();
    assert_eq!(made.audio, audio);
    let asked = server.join().unwrap();

    assert!(asked[0].first_line.starts_with("POST /v1/music/plan "));
    assert_eq!(asked[0].body["music_length_ms"], 40_000);
    assert_eq!(asked[0].body["model_id"], "music_v2_5");
    assert!(asked[0].body.get("source_composition_plan").is_none());
    let words = asked[0].body["prompt"].as_str().unwrap();
    for part in [
        "calm piano, then strings",
        "second 20.0",
        "0 to 8 s: only piano",
        "0.0 to 9.0 s: fog over a lake",
        "a kalimba",
        "slow strings",
        "No vocals",
    ] {
        assert!(words.contains(part), "{part}: {words}");
    }

    assert!(asked[1].first_line.starts_with("POST /v1/music "));
    assert!(
        asked
            .iter()
            .all(|a| a.head.contains(&format!("xi-api-key: {KEY}")))
    );
    assert_eq!(asked[1].body["seed"], 77);
    // Either words or a plan, never both.
    assert!(asked[1].body.get("prompt").is_none());
    let long: Vec<i64> = asked[1].body["composition_plan"]["chunks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["duration_ms"].as_i64().unwrap())
        .collect();
    assert_eq!(long, [12_000, 8_000, 20_000]);
    assert_eq!(made.plan.unwrap(), asked[1].body["composition_plan"]);
}

#[test]
fn another_take_starts_from_the_plan_of_the_first() {
    let (eleven, server) = serve(vec![
        (200, plan().to_string().into_bytes()),
        (200, vec![1; 5_000]),
    ]);
    eleven.make_music(&order(), Some(&plan()), &go()).unwrap();
    let asked = server.join().unwrap();
    assert_eq!(asked[0].body["source_composition_plan"], plan());
}

#[test]
fn without_a_usable_plan_the_words_are_enough() {
    // The plan could not be made; the plan was not taken. Nothing was paid yet.
    let unusable: Vec<Vec<(u16, Vec<u8>)>> = vec![
        vec![(500, vec![]), (200, vec![1; 5_000])],
        vec![(200, b"{\"sections\":[]}".to_vec()), (200, vec![1; 5_000])],
        vec![
            (200, plan().to_string().into_bytes()),
            (422, b"{\"detail\":[{\"msg\":\"x\"}]}".to_vec()),
            (200, vec![1; 5_000]),
        ],
    ];
    for answers in unusable {
        let (eleven, server) = serve(answers);
        let made = eleven.make_music(&order(), None, &go()).unwrap();
        assert!(made.plan.is_none());
        let asked = server.join().unwrap();
        let last = &asked.last().unwrap().body;
        assert_eq!(last["force_instrumental"], true);
        assert_eq!(last["music_length_ms"], 40_000);
        // The service takes no seed together with words.
        assert!(last.get("seed").is_none() && last.get("composition_plan").is_none());
    }
}

#[test]
fn a_track_that_may_have_been_paid_is_not_ordered_again() {
    let (eleven, server) = serve(vec![
        (200, plan().to_string().into_bytes()),
        (500, b"{}".to_vec()),
    ]);
    assert!(matches!(
        eleven.make_music(&order(), None, &go()),
        Err(Trouble::Failed(_))
    ));
    assert_eq!(server.join().unwrap().len(), 2);

    // A refused key or no credits end it at once.
    for (status, detail, trouble) in [
        (401, "invalid_api_key", Trouble::Refused),
        (401, "quota_exceeded", Trouble::Limit),
    ] {
        let body = json!({ "detail": { "status": detail } }).to_string();
        let (eleven, server) = serve(vec![(status, body.into_bytes())]);
        let failed = eleven.make_music(&order(), None, &go()).err().unwrap();
        assert_eq!(failed, trouble);
        assert!(!failed.to_string().contains(KEY));
        server.join().unwrap();
    }
}

#[test]
fn a_key_can_be_checked_without_paying() {
    let account = |tier: &str, status: &str, used: u64, most: u64| {
        json!({ "tier": tier, "status": status, "character_count": used, "character_limit": most })
            .to_string()
            .into_bytes()
    };
    let missing = json!({ "detail": { "status": "missing_permissions" } }).to_string();
    for (answer, known) in [
        (
            (200, account("creator", "past_due", 25_000, 100_000)),
            Some(Account {
                free: false,
                unpaid: true,
                used_percent: Some(25),
            }),
        ),
        (
            (200, account("free", "free", 0, 0)),
            Some(Account {
                free: true,
                unpaid: false,
                used_percent: None,
            }),
        ),
        // The key may make music but not tell about the account.
        ((401, missing.into_bytes()), None),
    ] {
        let (eleven, server) = serve(vec![answer]);
        assert_eq!(eleven.account(&go()), Ok(known));
        let asked = server.join().unwrap();
        assert!(
            asked[0]
                .first_line
                .starts_with("GET /v1/user/subscription ")
        );
    }
    let (eleven, server) = serve(vec![(401, b"{}".to_vec())]);
    assert_eq!(eleven.account(&go()), Err(Trouble::Refused));
    server.join().unwrap();
}

#[test]
fn stopping_does_not_wait_for_the_answer() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let eleven = Eleven::stand_in(&address, KEY).unwrap();
    let began = Instant::now();
    let stopped = eleven.make_music(&order(), None, &AtomicBool::new(true));
    assert_eq!(stopped.err(), Some(Trouble::Stopped));
    assert!(began.elapsed() < Duration::from_secs(3));
    // Nobody is there at all.
    drop(listener);
    let nobody = Eleven::stand_in("http://127.0.0.1:1", KEY).unwrap();
    assert_eq!(
        nobody.make_music(&order(), None, &go()).err(),
        Some(Trouble::Unreachable)
    );
}
