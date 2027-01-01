//! The whole way of an AI director over real (generated) footage: look, note,
//! make, look, check, edit.

mod common;

use aero_api::MediaRole;
use aero_core::{model::TransitionKind, style::TitlePosition};
use aero_mcp::Host;
use aero_studio::{Finding, IntroAbout, IntroTrouble, NamePlace, TasteWish};
use base64::Engine;
use common::{ask, client, good, has_ffmpeg, real_host, refused, start};
use serde_json::{Value, json};

fn is_jpeg(picture: &str) -> bool {
    base64::engine::general_purpose::STANDARD
        .decode(picture)
        .is_ok_and(|bytes| bytes.starts_with(&[0xFF, 0xD8]) && bytes.len() > 5_000)
}

fn number(v: &Value) -> f64 {
    v.as_f64().unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ai_sees_the_footage_makes_a_film_and_checks_it() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;

    // Look.
    let seen = ask(&c, "look_at_footage", json!({})).await;
    assert!(!seen.failed, "{}", seen.value);
    assert_eq!(seen.pictures.len(), 1);
    assert!(is_jpeg(&seen.pictures[0]));
    let shots = seen.value["shots"].as_array().unwrap().clone();
    assert!(shots.len() >= 6, "{}", seen.value);
    assert_eq!(seen.value["videos"][0]["name"], "FLIGHT_1.mp4");
    assert!(!seen.value.to_string().contains("private"));
    let id = |n: usize| shots[n]["shot"].as_str().unwrap().to_owned();
    let closer = ask(&c, "look_at_footage", json!({"shots": [id(0), id(1)]})).await;
    assert!(is_jpeg(&closer.pictures[0]));
    assert_eq!(closer.value["shots"].as_array().unwrap().len(), 2);

    // Note.
    let saved = good(
        &c,
        "note_shots",
        json!({"notes": [
            {"shot": id(0), "rating": 5, "role": "hero", "subject": "jazero"},
            {"shot": id(1), "rating": 5, "role": "opening"},
            {"shot": id(2), "rating": 1},
            {"shot": id(3), "rating": 4, "role": "build"},
            {"shot": id(4), "rating": 4, "role": "detail"},
            {"shot": id(5), "rating": 4, "role": "closing"},
        ]}),
    )
    .await;
    assert_eq!(saved["saved"], 6);
    let why = refused(
        &c,
        "note_shots",
        json!({"notes": [{"shot": "S99-01", "rating": 3}]}),
    )
    .await;
    assert!(why.contains("S99-01"), "{why}");

    // A rehearsal changes nothing.
    let order = json!({"template": "odhalenie", "seconds": 16, "title": "Nad jazerom", "music": "compose", "dry_run": true});
    let plan = good(&c, "make_film", order.clone()).await;
    assert_eq!(plan["dry_run"], true);
    assert!(
        good(&c, "get_project", json!({})).await["clips"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(host.studio.music_files().is_empty());

    // Make.
    let mut order = order;
    order["dry_run"] = json!(false);
    let film = good(&c, "make_film", order.clone()).await;
    let clips = film["clips"].as_array().unwrap();
    assert!((number(&film["seconds"]) - 16.0).abs() < 1.6, "{film}");
    assert_eq!(clips[0]["shot"], id(1), "the opening as noted");
    assert!(clips.iter().all(|c| c["shot"] != id(2).as_str()));
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["titles"][0]["text"], "Nad jazerom");
    assert_eq!(project["undo_depth"], 1);

    // Look at the result and check it.
    let result = ask(&c, "look_at_film", json!({})).await;
    assert!(!result.failed, "{}", result.value);
    assert!(is_jpeg(&result.pictures[0]));
    let part = ask(
        &c,
        "look_at_film",
        json!({"from": 1, "to": 3.5, "pictures": 6}),
    )
    .await;
    assert!(is_jpeg(&part.pictures[0]));
    let report = good(&c, "check_film", json!({"seconds": 16})).await;
    let failed: Vec<&Value> = report["checks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["ok"] == false)
        .collect();
    assert!(failed.is_empty(), "{failed:#?}");
    assert_eq!(report["passed"], true);
    let names: Vec<&str> = report["checks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["check"].as_str().unwrap())
        .collect();
    for expected in ["cuts follow the music", "no black picture", "sound level"] {
        assert!(names.contains(&expected), "{names:?}");
    }

    // The person watching was told how many pictures left the computer.
    let sent: u32 = host.seen.lock().unwrap().iter().map(|a| a.pictures).sum();
    assert!(sent >= 6 + 8 + 6, "{sent}");
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn edits_come_in_batches_that_happen_whole_or_not_at_all() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let shot = |n: u32| format!("S{n}-01");

    // A film by hand, in one step.
    let made = good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "add", "shot": shot(1), "seconds": 3},
            {"do": "add", "shot": shot(2), "seconds": 2, "percent": 200, "ramp": "speed_up"},
            {"do": "add", "shot": shot(3), "seconds": 4, "position": 1, "motion": "push_in"},
            {"do": "transition", "clip": "c2", "transition": "dissolve", "transition_seconds": 0.5},
            {"do": "title", "text": "Leto", "subtitle": "2026", "style": "elegant", "at": 0.5, "seconds": 3},
            {"do": "look", "look": "golden_hour", "look_strength": 70},
            {"do": "adjust", "clip": "c1", "exposure": 10, "contrast": -5},
            {"do": "finish", "bars": "cinema", "vignette": 20, "fade_out": 1},
        ], "expect": {"seconds": [8.9, 9.1], "clips": 3}}),
    )
    .await;
    assert_eq!(made["created"], json!(["c1", "c2", "c3", "c4"]));
    let order: Vec<&str> = made["clips"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["clip"].as_str().unwrap())
        .collect();
    assert_eq!(order, ["c3", "c1", "c2"]);
    assert_eq!(made["clips"][2]["percent"], 200);
    assert_eq!(made["clips"][2]["ramp"], "speed_up");
    assert_eq!(made["clips"][2]["transition"], "dissolve");
    assert_eq!(
        made["clips"][1]["adjust"],
        json!({"exposure": 10, "contrast": -5})
    );
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["undo_depth"], 1, "one step to undo");
    assert_eq!(project["style"]["look"], "golden_hour");
    assert_eq!(project["style"]["bars"], "cinema");
    assert_eq!(project["titles"][0]["subtitle"], "2026");
    assert!(project["titles"][0].get("font").is_none(), "{project}");
    let revision = project["revision"].as_u64().unwrap();

    // The failing step is named and nothing of the batch stays.
    let why = refused(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "trim", "clip": "c1", "seconds": 2},
            {"do": "speed", "clip": "c1", "percent": 900},
        ]}),
    )
    .await;
    assert!(why.starts_with("step 2 (speed) failed"), "{why}");
    let why = refused(
        &c,
        "edit_film",
        json!({"steps": [{"do": "delete", "clip": "c1"}], "expect": {"clips": 3}}),
    )
    .await;
    assert!(why.contains("not what you expected"), "{why}");
    for (seconds, says) in [
        (json!([100, 200]), "not what you expected"),
        (json!([1]), "two numbers"),
    ] {
        let why = refused(
            &c,
            "edit_film",
            json!({"steps": [{"do": "delete", "clip": "c1"}], "expect": {"seconds": seconds}}),
        )
        .await;
        assert!(why.contains(says), "{why}");
    }
    refused(
        &c,
        "edit_film",
        json!({"steps": [{"do": "delete", "clip": "c1"}], "expected_revision": revision + 7}),
    )
    .await;
    let trial = good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "delete", "clip": "c1"}], "dry_run": true}),
    )
    .await;
    assert_eq!(trial["clips"].as_array().unwrap().len(), 2);
    let after = good(&c, "get_project", json!({})).await;
    assert_eq!(after["revision"], revision, "nothing changed so far");

    // Every other step.
    let more = good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "split", "clip": "c3", "at": 1.5},
            {"do": "replace", "clip": "c1", "shot": shot(4), "from": 0},
            {"do": "move", "clip": "c2", "position": 1},
            {"do": "trim", "clip": "c1", "seconds": 2, "edge": "start"},
            {"do": "motion", "clip": "c1", "motion": "drift_left"},
            {"do": "title", "clip": "c4", "text": "Jeseň", "at": 1, "font": "script", "size": 140, "color": "gold"},
            {"do": "transition", "clip": "c2", "transition": "none"},
        ]}),
    )
    .await;
    assert_eq!(more["seconds"], 8.01);
    assert_eq!(more["clips"][0]["clip"], "c2");
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["titles"].as_array().unwrap().len(), 1);
    assert_eq!(project["titles"][0]["text"], "Jeseň");
    assert_eq!(project["titles"][0]["subtitle"], "2026");
    assert_eq!(project["titles"][0]["font"], "script");
    assert_eq!(project["titles"][0]["size"], 140);
    assert_eq!(project["titles"][0]["color"], "gold");
    for wrong in [
        json!({"font": "Segoe Script"}),
        json!({"size": 300}),
        json!({"color": "#ff0000"}),
        json!({"decor": "cloud"}),
        json!({"x": 50}),
        json!({"x": 50, "y": 130}),
        json!({"rows": [["Hudba"]]}),
    ] {
        let mut step = json!({"do": "title", "clip": project["titles"][0]["clip"]});
        step.as_object_mut()
            .unwrap()
            .extend(wrong.as_object().unwrap().clone());
        refused(&c, "edit_film", json!({"steps": [step]})).await;
    }

    // A typed title is heard until the step says otherwise.
    for (step, heard) in [
        (json!({"animation": "typing"}), true),
        (json!({"keys": false}), false),
        (json!({"size": 120}), false),
        (json!({"animation": "rise", "keys": true}), false),
    ] {
        let mut whole = json!({"do": "title", "clip": project["titles"][0]["clip"]});
        whole
            .as_object_mut()
            .unwrap()
            .extend(step.as_object().unwrap().clone());
        good(&c, "edit_film", json!({"steps": [whole]})).await;
        let title = &good(&c, "get_project", json!({})).await["titles"][0];
        assert_eq!(title["keys"] == json!(true), heard, "{step} {title}");
    }
    for _ in 0..4 {
        good(&c, "undo", json!({})).await;
    }

    // The camera goes to a place in the picture; what is not said stays usual.
    let near =
        json!({"do": "motion", "clip": "c2", "motion": "to", "x": 70, "y": 32.5, "way": "return"});
    let clips = good(&c, "edit_film", json!({"steps": [near]})).await["clips"].clone();
    assert_eq!(clips[0]["motion"], "to");
    assert_eq!((&clips[0]["x"], &clips[0]["y"]), (&json!(70), &json!(32.5)));
    assert_eq!(clips[0]["way"], "return");
    good(&c, "undo", json!({})).await;
    for wrong in [
        json!({"motion": "to"}),
        json!({"motion": "to", "x": 70, "y": 130}),
        json!({"motion": "to", "x": 70, "y": 30, "zoom": 900}),
        json!({"motion": "to", "x": 70, "y": 30, "way": "around"}),
        json!({"motion": "push_in", "zoom": 150}),
    ] {
        let mut step = json!({"do": "motion", "clip": "c2"});
        step.as_object_mut()
            .unwrap()
            .extend(wrong.as_object().unwrap().clone());
        refused(&c, "edit_film", json!({"steps": [step]})).await;
    }

    // A shot jumps over some of its footage; the film stays as long.
    let before = good(&c, "get_project", json!({})).await;
    let jumped = good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "speed", "clip": "c2", "ramp": "none"},
            {"do": "jump", "at": 1, "seconds": 0.5},
        ]}),
    )
    .await;
    assert_eq!(jumped["seconds"], before["seconds"]);
    let count = |v: &Value| v["clips"].as_array().unwrap().len();
    assert_eq!(count(&jumped), count(&before) + 1);
    good(&c, "undo", json!({})).await;
    for wrong in [
        json!({"do": "jump"}),
        json!({"do": "jump", "at": 0}),
        json!({"do": "jump", "at": 1, "seconds": 900}),
    ] {
        refused(&c, "edit_film", json!({"steps": [wrong]})).await;
    }
    // Black at the end of a clip, where the next cut hits.
    let black = json!({"steps": [{"do": "effect", "clip": "c2", "effect": "blackout"}]});
    let black = good(&c, "edit_film", black).await["clips"][0].clone();
    assert_eq!(black["effect"], "blackout");
    assert!(black.to_string().contains("effect_"), "{black}");
    good(&c, "undo", json!({})).await;

    // Colours of every shot brought to those of one of them.
    let colours = json!({"steps": [{"do": "match", "like": "c2", "strength": 100}]});
    let matched = good(&c, "edit_film", colours).await;
    assert!(
        matched["notes"][0].as_str().unwrap().contains("c2"),
        "{matched}"
    );
    let changed = |clips: &Value| -> Vec<bool> {
        let clips = clips.as_array().unwrap().iter();
        clips.map(|c| c.get("adjust").is_some()).collect()
    };
    assert!(!changed(&matched["clips"])[0], "the model stays as it is");
    assert!(changed(&matched["clips"]).contains(&true), "{matched}");
    good(&c, "undo", json!({})).await;
    let why = refused(
        &c,
        "edit_film",
        json!({"steps": [{"do": "match", "like": "c77"}]}),
    )
    .await;
    assert!(why.contains("not in the film"), "{why}");

    // One moment of it as a picture.
    let saved = good(&c, "save_picture", json!({"at": 2})).await;
    assert_eq!(saved["saved"], "film 60.jpg");
    for wrong in [
        json!({"at": -1}),
        json!({"at": 8.1}),
        json!({"at": 1, "path": "C:/x.jpg"}),
    ] {
        refused(&c, "save_picture", wrong).await;
    }

    // One the person saved, with other words.
    let studio = host.studio().unwrap();
    let own = aero_studio::OwnTitle {
        text: "Moje lety".into(),
        design: aero_core::style::TitleDecor::Stamp.design("máj 2026"),
        ms: 2500,
    };
    studio.keep_title(own).unwrap();
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(
        project["own_titles"][0],
        json!({"text": "Moje lety", "decor": "stamp"})
    );
    let step = json!({"do": "title", "saved": "moje lety", "text": "Tatry", "at": 4.5});
    good(&c, "edit_film", json!({"steps": [step]})).await;
    let titles = good(&c, "get_project", json!({})).await["titles"].clone();
    let used = titles
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["text"] == "Tatry")
        .unwrap();
    assert_eq!(
        (&used["decor"], &used["note"]),
        (&json!("stamp"), &json!("máj 2026"))
    );
    good(&c, "undo", json!({})).await;
    refused(
        &c,
        "edit_film",
        json!({"steps": [{"do": "title", "saved": "Iný"}]}),
    )
    .await;

    // Drawn around, it brings its own letters; what is said stays.
    let steps = json!([
        {"do": "title", "clip": project["titles"][0]["clip"], "decor": "credits", "x": 40, "y": 62.5,
         "rows": [["Hudba", "Teplý večer"]], "note": "máj"},
    ]);
    good(&c, "edit_film", json!({"steps": steps, "dry_run": true})).await;
    good(&c, "edit_film", json!({"steps": steps})).await;
    let credits = good(&c, "get_project", json!({})).await["titles"][0].clone();
    assert_eq!(credits["decor"], "credits");
    assert_eq!(credits["style"], "elegant");
    assert_eq!(
        (&credits["subtitle"], &credits["note"]),
        (&json!("2026"), &json!("máj"))
    );
    assert_eq!((&credits["x"], &credits["y"]), (&json!(40), &json!(62.5)));
    assert_eq!(credits["rows"], json!([["Hudba", "Teplý večer"]]));
    good(&c, "undo", json!({})).await;

    // Protection holds against every tool.
    good(&c, "protect_clips", json!({"clips": ["c1"]})).await;
    let why = refused(
        &c,
        "edit_film",
        json!({"steps": [{"do": "delete", "clip": "c1"}]}),
    )
    .await;
    assert!(why.contains("protected"), "{why}");
    let why = refused(
        &c,
        "make_film",
        json!({"template": "energia", "seconds": 10, "music": "none"}),
    )
    .await;
    assert!(why.contains("protected"), "{why}");

    // Back and forth.
    let back = good(&c, "undo", json!({"steps": 2})).await;
    assert_eq!(back["steps"], 2);
    let forth = good(&c, "redo", json!({})).await;
    assert_eq!(forth["seconds"], 8.01);
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn music_can_be_ordered_for_the_film_as_it_is_cut() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let follow = json!({"follow": true, "seconds": 10, "peak": 2});
    let why = refused(&c, "make_music", follow.clone()).await;
    assert!(why.contains("no film"), "{why}");
    let why = refused(&c, "make_music", json!({"seconds": 10})).await;
    assert!(why.contains("follow"), "{why}");
    let made = json!({"steps": [
        {"do": "add", "shot": "S1-01", "seconds": 1.6, "from": 0},
        {"do": "add", "shot": "S1-01", "seconds": 2, "from": 1},
    ]});
    good(&c, "edit_film", made).await;
    good(&c, "set_intro", json!({"intro": "svetlo"})).await;
    let film = good(&c, "get_project", json!({})).await;
    good(&c, "make_music", follow).await;
    let by_genre = json!({"genre": "keltska", "seconds": 10});
    good(&c, "make_music", by_genre).await;
    {
        let tracks = host.tracks.lock().unwrap();
        // It counts from the end of the opening, and the high point is a cut.
        let begins = number(&film["clips"][0]["seconds"]) * 1000.0;
        let from = f64::from(tracks[0].follow_ms.unwrap());
        assert!((from - begins).abs() < 60.0, "{from} {begins}");
        assert!(tracks[0].peak_ms.unwrap().abs_diff(1600) < 60);
        assert_eq!((tracks[0].kinds.len(), tracks[0].ideas.len()), (5, 5));
        assert_eq!((tracks[1].follow_ms, tracks[1].kinds.len()), (None, 0));
        assert_eq!(tracks[1].ideas.len(), 5);
    }
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_effect_can_last_for_a_part_of_a_clip() {
    if !has_ffmpeg() {
        return;
    }
    let (uri, ct) = start(real_host()).await;
    let c = client(&uri).await;
    let made = json!({"steps": [
        {"do": "add", "shot": "S1-01", "seconds": 1, "from": 0},
        {"do": "add", "shot": "S1-01", "seconds": 2, "from": 1},
        {"do": "effect", "clip": "c2", "effect": "dream", "at": 1.4, "seconds": 1},
    ]});
    good(&c, "edit_film", made).await;
    let film = good(&c, "get_project", json!({})).await;
    let clip = &film["clips"][1];
    assert_eq!(clip["effect"], "dream", "{film}");
    assert_eq!(
        (&clip["effect_at"], &clip["effect_seconds"]),
        (&json!(1.4), &json!(1))
    );
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn the_check_finds_what_is_wrong_with_a_film() {
    if !has_ffmpeg() {
        return;
    }
    let (uri, ct) = start(real_host()).await;
    let c = client(&uri).await;
    good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "add", "shot": "S1-01", "seconds": 3, "from": 0},
            {"do": "add", "shot": "S1-01", "seconds": 3, "from": 1},
            {"do": "add", "shot": "S2-01", "seconds": 0.3},
            {"do": "add", "shot": "S3-01", "seconds": 2, "percent": 50},
            {"do": "effect", "clip": "c2", "effect": "miniature"},
            {"do": "transition", "clip": "c2", "transition": "whipleft", "transition_seconds": 0.5},
            {"do": "title", "text": "Hm", "at": 0, "seconds": 1},
        ]}),
    )
    .await;
    let report = good(&c, "check_film", json!({"seconds": 30})).await;
    assert_eq!(report["passed"], false);
    let failed: Vec<&str> = report["checks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["ok"] == false)
        .map(|c| c["check"].as_str().unwrap())
        .collect();
    assert_eq!(
        failed,
        [
            "length",
            "no footage twice",
            "slow motion is smooth",
            "clips are long enough to see",
            "titles can be read",
        ]
    );
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_ready_made_opening_has_no_text_and_stays_when_the_film_is_made_again() {
    if !has_ffmpeg() {
        return;
    }
    let (uri, ct) = start(real_host()).await;
    let c = client(&uri).await;
    let order =
        json!({"template": "odhalenie", "seconds": 10, "title": "Nad jazerom", "music": "compose"});
    good(&c, "make_film", order.clone()).await;

    let why = refused(&c, "set_intro", json!({"intro": "odlet"})).await;
    assert!(why.contains("svetlo") && !why.contains("zotmenie"), "{why}");
    let set = json!({"intro": "svetlo", "outro": "zotmenie"});
    good(&c, "set_intro", set).await;
    let film = good(&c, "get_project", json!({})).await;
    let clips = film["clips"].as_array().unwrap();
    assert_eq!(clips[0]["ready_made"], "svetlo");
    assert_eq!(clips[clips.len() - 1]["ready_made"], "zotmenie");
    assert_eq!(film["titles"].as_array().unwrap().len(), 1, "{film}");
    // The name stays where it was: over the first shot of the film.
    assert_eq!(film["titles"][0]["text"], "Nad jazerom");
    let name_from_film =
        |film: &Value| number(&film["titles"][0]["at"]) - number(&film["clips"][0]["seconds"]);
    assert!((name_from_film(&film) - 0.7).abs() < 0.05, "{film}");
    // The edges are no footage to choose from.
    let footage = ask(&c, "look_at_footage", json!({})).await;
    assert!(!footage.value.to_string().contains("svetlo"));

    // Made again between the same edges, with another name.
    let again =
        json!({"template": "energia", "seconds": 8, "title": "Druhý let", "music": "compose"});
    good(&c, "make_film", again).await;
    let film = good(&c, "get_project", json!({})).await;
    let clips = film["clips"].as_array().unwrap();
    assert_eq!(clips[0]["ready_made"], "svetlo");
    assert_eq!(clips[clips.len() - 1]["ready_made"], "zotmenie");
    assert_eq!(film["titles"].as_array().unwrap().len(), 1, "{film}");
    assert_eq!(film["titles"][0]["text"], "Druhý let");
    let mut report = good(&c, "check_film", json!({"seconds": 8})).await;
    for _ in 0..20 {
        if report["note"].is_null() {
            break;
        }
        report = good(&c, "check_film", json!({"seconds": 8})).await;
    }
    let failed: Vec<&Value> = report["checks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["ok"] == false)
        .collect();
    assert!(
        failed
            .iter()
            .all(|c| c["check"] != "length" && !c["check"].as_str().unwrap().contains("music")),
        "{failed:?}"
    );

    // A longer one leaves the name to the film too.
    good(&c, "set_intro", json!({"intro": "suciastky"})).await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["clips"][0]["ready_made"], "suciastky");
    assert!((number(&film["clips"][0]["seconds"]) - 8.0).abs() < 0.05);
    assert_eq!(film["titles"][0]["text"], "Druhý let");
    assert!((name_from_film(&film) - 0.7).abs() < 0.05, "{film}");
    for id in [
        "stavebnica",
        "rontgen",
        "vrstvy",
        "skladacka",
        "roztiahnutie8mini",
        "roztiahnutie8se",
    ] {
        good(&c, "set_intro", json!({ "intro": id })).await;
        let film = good(&c, "get_project", json!({})).await;
        assert_eq!(film["clips"][0]["ready_made"], id);
        assert!((number(&film["clips"][0]["seconds"]) - 8.0).abs() < 0.05);
        assert_eq!(film["titles"][0]["text"], "Druhý let");
    }

    // The camera flies into the lens and the first shot appears there: the end
    // of the opening plays on under it.
    for (id, long) in [
        ("makro3", 19.88),
        ("makro3b", 30.97),
        ("makro8mini", 31.27),
        ("makro8se", 31.27),
        ("dovnutra3", 11.8),
        ("dovnutra4", 11.8),
        ("dovnutra5", 11.8),
        ("dovnutra8mini", 11.8),
        ("dovnutra8se", 11.8),
    ] {
        good(&c, "set_intro", json!({ "intro": id })).await;
        let film = good(&c, "get_project", json!({})).await;
        assert_eq!(film["clips"][0]["ready_made"], id);
        assert_eq!(film["clips"][1]["transition"], "lens");
        // A first shot shorter than the flight appears later in it.
        let flight = number(&film["clips"][1]["transition_seconds"]);
        let first = number(&film["clips"][1]["seconds"]);
        assert!((flight - first.min(1.4)).abs() < 0.05, "{flight} {first}");
        let opening = number(&film["clips"][0]["seconds"]);
        assert!((opening + flight - long).abs() < 0.05, "{opening} {flight}");
        // The name waits until the camera is through the lens.
        assert_eq!(film["titles"].as_array().unwrap().len(), 1, "{film}");
        assert_eq!(film["titles"][0]["text"], "Druhý let");
        let waits = name_from_film(&film);
        assert!((waits - flight.max(0.7)).abs() < 0.05, "{waits} {flight}");
    }
    good(&c, "set_intro", json!({ "outro": "odlet" })).await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["clips"][1]["transition"], "lens");

    // Whichever shot comes first is the one seen in the lens, in one undo step.
    let depth = |film: &Value| film["undo_depth"].as_u64().unwrap();
    let steps = depth(&film);
    let second = film["clips"][2]["clip"].clone();
    let step = json!({"steps": [{"do": "delete", "clip": film["clips"][1]["clip"]}]});
    good(&c, "edit_film", step).await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["clips"][1]["clip"], second);
    assert_eq!(film["clips"][1]["transition"], "lens");
    assert_eq!(depth(&film), steps + 1);
    good(&c, "undo", json!({})).await;
    let film = good(&c, "get_project", json!({})).await;
    assert_ne!(film["clips"][1]["clip"], second);
    assert_eq!(film["clips"][1]["transition"], "lens");

    // Another name for the film.
    let name = json!({"title": "Tretí let", "subtitle": "Orava"});
    good(&c, "set_intro", name).await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["titles"].as_array().unwrap().len(), 1, "{film}");
    assert_eq!(film["titles"][0]["text"], "Tretí let");
    assert!(name_from_film(&film) > 0.6, "{film}");

    // Taken away, the name stays in the film.
    let gone = json!({"intro": "none", "outro": "none"});
    good(&c, "set_intro", gone).await;
    let film = good(&c, "get_project", json!({})).await;
    assert!(
        film["clips"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["ready_made"].is_null())
    );
    assert_eq!(film["titles"][0]["text"], "Tretí let");
    // Every change of an edge is one step: 4 before the long openings, then 6
    // of 8 s, 9 into the lens, the closing, the name and this one.
    assert_eq!(film["undo_depth"], 4 + 6 + 9 + 1 + 1 + 1);
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_persons_own_opening_is_used_changed_and_deleted() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let studio = host.studio().unwrap();
    let source = studio.places().cache.join("titulka.mp4");
    std::fs::create_dir_all(&studio.places().cache).unwrap();
    let made = std::process::Command::new(&studio.places().ffmpeg)
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .arg("testsrc2=s=720x1280:r=25:d=4")
        .args(["-pix_fmt", "yuv420p"])
        .arg(&source)
        .status()
        .unwrap();
    assert!(made.success());
    let before = std::fs::read(&source).unwrap();
    let about = |name: &str| IntroAbout {
        name: name.into(),
        role: MediaRole::Intro,
        title: Some(NamePlace {
            from_ms: 60_000,
            place: TitlePosition::LowerCenter,
        }),
    };
    assert_eq!(
        studio.add_intro(&source, about("  ")),
        Err(IntroTrouble::Incomplete)
    );
    let id = studio.add_intro(&source, about("Naša titulka")).unwrap();
    assert_eq!(std::fs::read(&source).unwrap(), before);
    let card = |id: &str| {
        let (cards, _) = studio.intro_cards();
        cards.into_iter().find(|c| c.id == id)
    };
    let own = card(&id).unwrap().own.unwrap();
    assert_eq!(own.milliseconds, 4000);
    assert!(
        own.pictures
            .iter()
            .all(|p| std::path::Path::new(p).is_file())
    );

    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["own_intros"][0]["name"], "Naša titulka");
    good(
        &c,
        "make_film",
        json!({"template": "odhalenie", "seconds": 12, "music": "none", "title": "Leto"}),
    )
    .await;
    good(&c, "set_intro", json!({"intro": id})).await;
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["clips"][0]["ready_made"], json!(id));
    assert!((number(&project["clips"][0]["seconds"]) - 4.0).abs() < 0.1);
    // The name still has time to be read before the opening ends.
    assert!(
        (number(&project["titles"][0]["at"]) - 2.5).abs() < 0.1,
        "{project}"
    );

    studio.change_intro(&id, about("Iná")).unwrap();
    assert_eq!(card(&id).unwrap().name, "Iná");

    // An opening without a place for the name leaves the name to the film.
    let plain = IntroAbout {
        title: None,
        ..about("Bez názvu")
    };
    studio.change_intro(&id, plain).unwrap();
    good(&c, "set_intro", json!({"intro": id})).await;
    let project = good(&c, "get_project", json!({})).await;
    assert_eq!(project["titles"].as_array().unwrap().len(), 1, "{project}");
    assert_eq!(project["titles"][0]["text"], "Leto");
    assert!(
        (number(&project["titles"][0]["at"]) - 4.8).abs() < 0.1,
        "{project}"
    );

    // Another title already stands where the name would come back.
    good(&c, "set_intro", json!({"intro": "nalet"})).await;
    good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "title", "text": "Dvor", "at": 8, "seconds": 3}]}),
    )
    .await;
    for intro in [id.as_str(), "none"] {
        good(&c, "set_intro", json!({"intro": "nalet"})).await;
        good(&c, "set_intro", json!({"intro": intro})).await;
        let project = good(&c, "get_project", json!({})).await;
        let titles = project["titles"].as_array().unwrap();
        assert_eq!(titles.len(), 2, "{project}");
        assert!(titles.iter().any(|t| t["text"] == "Leto"), "{project}");
    }
    // A ready-made opening with other music says in its comment that the film
    // appears in its lens at the end.
    let marked = studio.places().cache.join("objektiv.mp4");
    let made = std::process::Command::new(&studio.places().ffmpeg)
        .args(["-v", "error", "-y", "-i"])
        .arg(&source)
        .args(["-c", "copy", "-metadata"])
        .arg("comment=aerodirector:into_film=800")
        .arg(&marked)
        .status()
        .unwrap();
    assert!(made.success());
    let lens = studio.add_intro(&marked, about("Cez objektív")).unwrap();
    good(&c, "set_intro", json!({"intro": lens})).await;
    let project = good(&c, "get_project", json!({})).await;
    assert!((number(&project["clips"][0]["seconds"]) - 3.2).abs() < 0.1);
    assert_eq!(project["clips"][1]["transition"], "lens");
    assert!((number(&project["clips"][1]["transition_seconds"]) - 0.8).abs() < 0.05);
    studio.delete_intro(&lens).unwrap();
    // A closing with the same mark begins in the lens: the last shot closes there.
    let closing = IntroAbout {
        name: "Z objektívu".into(),
        role: MediaRole::Outro,
        title: None,
    };
    let lens = studio.add_intro(&marked, closing).unwrap();
    good(&c, "set_intro", json!({"outro": lens})).await;
    let project = good(&c, "get_project", json!({})).await;
    let last = project["clips"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["transition"], "lensclose", "{last}");
    assert!((number(&last["transition_seconds"]) - 0.8).abs() < 0.05);
    assert!((number(&last["seconds"]) - 4.0).abs() < 0.1, "{last}");
    good(&c, "set_intro", json!({"outro": "none"})).await;
    studio.delete_intro(&lens).unwrap();

    studio.delete_intro(&id).unwrap();
    assert!(card(&id).is_none());
    assert_eq!(studio.delete_intro(&id), Err(IntroTrouble::Unknown));
    // The film keeps its copy.
    let seen = ask(&c, "look_at_film", json!({})).await;
    assert!(!seen.failed, "{}", seen.value);

    studio.delete_intro("svetlo").unwrap();
    assert!(card("svetlo").is_none());
    assert_eq!(studio.intro_cards().1, 1);
    studio.show_hidden_intros().unwrap();
    assert!(card("svetlo").is_some());
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ai_marks_places_and_draws_its_own_speed() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    ask(&c, "look_at_footage", json!({})).await;
    let made = good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "add", "shot": "S1-01", "seconds": 3, "from": 0},
            {"do": "add", "shot": "S2-01", "seconds": 3, "from": 0, "motion": "push_in"},
            {"do": "speed", "clip": "c2", "curve": [100, 10, 100]},
            {"do": "graphic", "kind": "label", "text": "Kostol", "at": 3.5, "seconds": 2, "x": 40, "y": 30.5},
            {"do": "graphic", "kind": "route", "text": "Cieľ", "at": 0, "seconds": 2, "points": [[20, 70], [50, 50], [80, 30]], "color": "red"},
            {"do": "graphic", "kind": "bar", "text": "Dvor", "at": 1, "seconds": 2},
        ]}),
    )
    .await;
    assert_eq!(
        made["clips"][1]["curve"],
        json!([100, 78, 55, 33, 10, 33, 55, 78, 100])
    );
    let graphics = &made["graphics"];
    assert_eq!(graphics[0]["seen"][0][0], json!(3.5), "{graphics}");
    assert!(
        (number(&graphics[0]["seen"][0][1]) - 5.5).abs() < 0.1,
        "{graphics}"
    );
    assert_eq!(graphics[0]["tied"], "picture");
    // The digital move is taken out and put in again.
    let near =
        |v: &Value| (number(&v[0][0]) - 40.0).abs() < 0.3 && (number(&v[0][1]) - 30.5).abs() < 0.3;
    assert!(near(&graphics[0]["points"]), "{graphics}");
    assert_eq!(graphics[1]["points"].as_array().unwrap().len(), 3);
    assert_eq!(graphics[1]["color"], "red");
    assert_eq!(graphics[2]["seen"], json!([[1, 3]]));
    assert!(graphics[2].get("tied").is_none());

    // Changed, moved to the other shot, left on the screen, taken away.
    let changed = good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "graphic", "graphic": 1, "text": "Veža", "size": 130},
            {"do": "graphic", "graphic": 2, "at": 4},
            {"do": "graphic", "graphic": 1, "at": 0.5, "seconds": 1, "tied": "screen"},
            {"do": "delete", "graphic": 3},
        ]}),
    )
    .await;
    let graphics = changed["graphics"].as_array().unwrap();
    assert_eq!(graphics.len(), 2);
    assert_eq!(graphics[0]["text"], "Veža");
    assert_eq!(graphics[0]["seen"], json!([[0.5, 1.5]]));
    assert_eq!(graphics[0]["tied"], "screen");
    assert!(near(&graphics[0]["points"]), "{graphics:?}");
    let seen = &graphics[1]["seen"][0];
    assert!(
        (number(&seen[0]) - 4.0).abs() < 0.1 && (number(&seen[1]) - 6.0).abs() < 0.1,
        "{seen}"
    );
    assert_eq!(
        good(&c, "get_project", json!({})).await["graphics"],
        changed["graphics"]
    );

    let seen = ask(
        &c,
        "look_at_film",
        json!({"from": 0.8, "to": 1, "pictures": 1, "grid": true}),
    )
    .await;
    assert!(!seen.failed && is_jpeg(&seen.pictures[0]), "{}", seen.value);

    // Speeds at which a clip ends inside a frame of its video.
    let uneven = good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "speed", "clip": "c1", "percent": 85},
            {"do": "replace", "clip": "c1", "shot": "S1-01", "from": 0.5, "percent": 135},
            {"do": "add", "shot": "S2-01", "seconds": 1.1, "percent": 85, "from": 0},
        ]}),
    )
    .await;
    assert_eq!(uneven["clips"][0]["percent"], 135);
    assert_eq!(uneven["clips"][2]["percent"], 85);
    let seen = ask(&c, "look_at_film", json!({"pictures": 3})).await;
    assert!(!seen.failed && is_jpeg(&seen.pictures[0]), "{}", seen.value);

    for (step, part) in [
        (
            json!({"do": "speed", "clip": "c1", "percent": 800}),
            "percent fit",
        ),
        (
            json!({"do": "graphic", "kind": "label", "text": "A", "at": 1}),
            "x and y",
        ),
        (
            json!({"do": "graphic", "kind": "label", "at": 1, "x": 5, "y": 5}),
            "needs text",
        ),
        (
            json!({"do": "graphic", "kind": "area", "at": 1, "x": 5, "y": 5}),
            "3 to 12",
        ),
        (
            json!({"do": "graphic", "kind": "pin", "at": 1, "x": 105, "y": 5}),
            "0 to 100",
        ),
        (
            json!({"do": "graphic", "kind": "pin", "at": 99, "x": 5, "y": 5}),
            "shorter",
        ),
        (
            json!({"do": "graphic", "kind": "bar", "text": "A", "at": 1, "tied": "picture"}),
            "always stands",
        ),
        (
            json!({"do": "graphic", "graphic": 9, "text": "A"}),
            "no graphic 9",
        ),
        (
            json!({"do": "speed", "clip": "c1", "curve": [1, 2, 3]}),
            "curve is",
        ),
    ] {
        let why = refused(&c, "edit_film", json!({"steps": [step]})).await;
        assert!(why.contains(part), "{why}");
    }
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn what_the_person_changes_is_learnt_and_told_to_the_ai() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let nothing = ask(&c, "guide", json!({"topic": "taste"})).await;
    assert!(
        nothing.value.to_string().contains("Nothing is known"),
        "{}",
        nothing.value
    );

    let avoided = |f: &Finding| matches!(f, Finding::Avoids { kind, name, .. } if kind == "join" && name == "dissolve");
    let learnt = || {
        let known = host.studio.taste_card();
        known.findings.into_iter().find(|f| avoided(&f.finding))
    };
    // The person takes the same transition out of one film after another.
    for variant in 1..=4 {
        if learnt().is_some() {
            break;
        }
        let order = json!({"template": "pokojna-krajina", "seconds": 24, "music": "none", "variant": variant});
        good(&c, "make_film", order).await;
        let mut guard = host.session.lock().unwrap();
        let session = guard.as_mut().unwrap();
        let mut film = session.arrangement().unwrap();
        let mut gone = 0;
        for clip in &mut film.clips {
            if clip.transition_kind == TransitionKind::Dissolve && clip.transition_frames > 0 {
                clip.transition_frames = 0;
                gone += 1;
            }
        }
        assert!(gone > 0, "{film:?}");
        let revision = session.revision_state().revision;
        session.arrange(revision, &film).unwrap();
        assert!(host.studio.film_is_good(session));
        assert!(!host.studio.film_is_good(session), "nothing counts twice");
        // Begin anew; an AI may not replace what the person changed.
        let mut empty = session.arrangement().unwrap();
        empty.clips.clear();
        empty.titles.clear();
        let revision = session.revision_state().revision;
        session.arrange(revision, &empty).unwrap();
    }
    let found = learnt().unwrap_or_else(|| panic!("{:#?}", host.studio.taste_card()));

    // From now on films do without it, and an AI knows.
    let guide = ask(&c, "guide", json!({"topic": "taste"})).await;
    assert!(
        guide.value.to_string().contains("`dissolve`"),
        "{}",
        guide.value
    );
    let order =
        json!({"template": "pokojna-krajina", "seconds": 24, "music": "none", "variant": 4});
    let film = good(&c, "make_film", order.clone()).await;
    let with = |film: &Value, kind: &str| {
        let clips = film["clips"].as_array().unwrap();
        clips.iter().any(|c| c["transition"] == kind)
    };
    assert!(!with(&film, "dissolve"), "{film}");

    // Unless the person switches it off.
    host.studio
        .set_taste(TasteWish {
            finding: Some((found.id, false)),
            ..TasteWish::default()
        })
        .unwrap();
    assert!(with(&good(&c, "make_film", order).await, "dissolve"));
    ct.cancel();
}
