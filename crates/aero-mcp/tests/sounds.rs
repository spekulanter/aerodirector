//! Music in the course of the film and sounds of what happens in it, the way
//! an AI works with them.

mod common;

use aero_mcp::Ideas;
use common::{ask, client, good, has_ffmpeg, real_host, start};
use serde_json::json;
use std::{path::Path, process::Command};

/// A tone that swells up and is loudest after `loudest` seconds.
fn record(path: &Path, seconds: u32, loudest: u32) {
    let made = Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!(
            "aevalsrc='0.4*sin(2*PI*300*t)*exp(-2*pow(t-{loudest},2))':s=48000:d={seconds}"
        ))
        .arg(path)
        .status()
        .unwrap();
    assert!(made.success());
}

#[tokio::test(flavor = "multi_thread")]
async fn music_and_sounds_follow_the_film() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let places = host.studio.places().clone();
    record(&places.music.join("jazero.wav"), 40, 20);
    record(&places.music.join("bicie.wav"), 40, 20);
    record(&places.sounds.join("Auto.wav"), 6, 4);
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;

    let nothing = ask(
        &c,
        "edit_film",
        json!({"steps": [{"do": "music_volume", "at": 1, "volume_db": -6}]}),
    )
    .await;
    assert!(nothing.failed);

    good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "add", "shot": "S1-01", "from": 0, "seconds": 4},
            {"do": "add", "shot": "S2-01", "from": 0, "seconds": 4},
            {"do": "music", "file": "jazero.wav", "start": 5, "volume_db": -3, "fade_out": 2.5},
            {"do": "music_volume", "at": 2, "seconds": 3, "volume_db": -9, "blend": 0.5},
            {"do": "music_part", "at": 5, "seconds": 1, "file": "none", "blend": 0.1},
            {"do": "music_part", "at": 7, "file": "bicie.wav", "start": 12},
            {"do": "sound", "file": "Auto.wav", "at": 5.5, "name": "Prejazd auta", "side": -40, "duck_db": 4},
            {"do": "sound", "file": "Auto.wav", "at": 1, "tied": "shot", "volume_db": -12},
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    let music = &film["music"];
    assert_eq!(
        music["parts"],
        json!([
            {"at": 5, "file": "none", "start": 0, "blend": 0.1},
            {"at": 6, "file": "jazero.wav", "start": 11, "blend": 0.1},
            {"at": 7, "file": "bicie.wav", "start": 12, "blend": 0.3},
        ])
    );
    assert_eq!(
        music["volume"],
        json!([{"at": 2, "db": 0}, {"at": 2.5, "db": -9}, {"at": 4.5, "db": -9}, {"at": 5, "db": 0}])
    );
    assert_eq!(music["fade_out"], json!(2.5));
    let car = &film["sounds"][0];
    assert_eq!(
        (&car["name"], &car["tied"]),
        (&json!("Prejazd auta"), &json!("moment"))
    );
    let heard = |sound: &serde_json::Value| -> (f64, f64) {
        let at = &sound["heard"][0];
        (at[0].as_f64().unwrap(), at[1].as_f64().unwrap())
    };
    // Its shot begins at 4 s and it is loudest at 5.5 s.
    let (from, to) = heard(car);
    assert!(
        (3.7..4.8).contains(&from) && (6.2..7.8).contains(&to),
        "{car}"
    );
    assert!(film["sounds"][1]["heard"][0][0] == json!(0));

    // The clips change places and the sound goes with its picture.
    good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "move", "clip": "c2", "position": 1}]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    let (from, _) = heard(&film["sounds"][0]);
    assert!(from < 0.8, "{film}");

    // Everything is in the finished film.
    let session = host.session.lock().unwrap().clone().unwrap();
    let (mix, missing) = host.studio.film_sound(&session).unwrap().unwrap();
    assert!(mix.is_file() && missing == 0);
    let again = host.studio.film_sound(&session).unwrap().unwrap();
    assert_eq!(again.0, mix);

    // Change one, take the other away, and back to plain music.
    good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "sound", "sound": 1, "volume_db": -4},
            {"do": "delete", "sound": 2},
            {"do": "music_plain"},
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["sounds"].as_array().unwrap().len(), 1);
    assert_eq!(film["sounds"][0]["volume_db"], json!(-4));
    assert!(film["music"].get("parts").is_none() && film["music"].get("fade_out").is_none());

    // The music holds its breath and drops at the second clip, one more accent
    // comes and goes, and all of it goes with the clip.
    let quiet = json!({"steps": [{"do": "breath", "clip": "c1"}]});
    let quiet = ask(&c, "edit_film", quiet).await;
    assert!(quiet.failed && quiet.value.to_string().contains("quiet"));
    good(
        &c,
        "edit_film",
        json!({"steps": [
            // The recording is loud around its twentieth second.
            {"do": "music", "file": "jazero.wav", "start": 15.2},
            {"do": "breath", "clip": "c1", "seconds": 2},
            {"do": "accent", "clip": "c1", "accent": "shimmer", "volume_db": -3},
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["music"]["muffled"], json!([[2.004, 4.004]]));
    let accents = |film: &serde_json::Value| -> Vec<String> {
        let all = film["sounds"].as_array().unwrap().iter();
        all.filter(|s| s["tied"] == "cut" && s["clip"] == "c1")
            .map(|s| s["file"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(accents(&film).len(), 4, "{film}");
    let session = host.session.lock().unwrap().clone().unwrap();
    let (_, missing) = host.studio.film_sound(&session).unwrap().unwrap();
    assert_eq!(missing, 0);

    // A shorter film: the breath goes with its cut.
    let shorter = json!({"steps": [{"do": "trim", "clip": "c2", "seconds": 3}]});
    good(&c, "edit_film", shorter).await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["music"]["muffled"], json!([[1.003, 3.003]]));
    good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "accent", "clip": "c1", "accent": "none"},
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    assert!(accents(&film).is_empty() && film["music"].get("muffled").is_none());
    let unknown = ask(
        &c,
        "edit_film",
        json!({"steps": [{"do": "accent", "clip": "c1", "accent": "bum"}]}),
    )
    .await;
    assert!(unknown.failed);
    ct.cancel();
}

#[tokio::test(flavor = "multi_thread")]
async fn ideas_are_shown_and_change_nothing() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    good(
        &c,
        "edit_film",
        json!({"steps": [{"do": "add", "shot": "S1-01", "seconds": 4}]}),
    )
    .await;
    let before = *host.saved.lock().unwrap();

    let car = json!({"name": "Prejazd auta", "description": "a car passes far below", "at": 2.5, "seconds": 5});
    good(
        &c,
        "suggest_sounds",
        json!({"sounds": [car, {"name": "Vietor", "description": "soft wind", "at": 0, "tied": "shot", "volume_db": -3}]}),
    )
    .await;
    let late = json!({"name": "Vlak", "description": "a train", "at": 9});
    let refused = ask(&c, "suggest_sounds", json!({"sounds": [car, late]})).await;
    assert!(refused.failed && refused.value.to_string().contains("sound 2"));

    let trim = json!({"title": "Kratší koniec", "why": "Záber stojí.", "steps": [{"do": "trim", "clip": "c1", "seconds": 3}]});
    // A client that writes its steps as text is understood too.
    let written = json!({"title": "Tichšie", "why": "Pokoj.", "steps": [r#"{"do": "speed", "clip": "c1", "percent": 80}"#]});
    good(&c, "suggest_edits", json!({"ideas": [trim, written]})).await;
    let wrong =
        json!({"title": "x", "why": "y", "steps": [{"do": "trim", "clip": "c9", "seconds": 3}]});
    let refused = ask(&c, "suggest_edits", json!({"ideas": [trim, wrong]})).await;
    assert!(refused.failed && refused.value.to_string().contains("idea 2"));

    assert_eq!(*host.saved.lock().unwrap(), before);
    let ideas = host.ideas.lock().unwrap();
    assert_eq!(ideas.len(), 2);
    let Ideas::Sounds(sounds) = &ideas[0] else {
        panic!("{ideas:?}");
    };
    assert_eq!(
        (sounds[0].at_ms, sounds[0].length_ms, sounds[1].db_tenths),
        (2500, 5000, -30)
    );
    assert!(
        matches!(&ideas[1], Ideas::Edits(e) if e[0].title == "Kratší koniec" && e[1].steps[0]["do"] == "speed")
    );
    ct.cancel();
}

/// A beat of 120 a minute under two chords that take turns, and a last one that
/// dies away.
fn song(path: &Path, seconds: u32) {
    let made = Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!(
            "aevalsrc='(0.5*exp(-30*mod(t\\,0.5))*sin(2*PI*60*t)\
             +0.2*sin(2*PI*if(lt(mod(t\\,4)\\,2)\\,220\\,330)*t))*min(1\\,({seconds}-t)/2)'\
             :s=48000:d={seconds}"
        ))
        .arg(path)
        .status()
        .unwrap();
    assert!(made.success());
}

/// Mean loudness in decibels from `from` on.
fn loudness(path: &Path, from: u32) -> f64 {
    let out = Command::new("ffmpeg")
        .args(["-nostdin", "-ss", &from.to_string(), "-i"])
        .arg(path)
        .args(["-af", "volumedetect", "-f", "null", "-"])
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stderr).into_owned();
    let (_, rest) = text.split_once("mean_volume: ").expect("loudness");
    rest.split(' ').next().unwrap().parse().unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn music_is_as_long_as_the_film_after_every_change() {
    if !has_ffmpeg() {
        return;
    }
    let host = real_host();
    let places = host.studio.places().clone();
    song(&places.music.join("pulz.wav"), 14);
    let (uri, ct) = start(host.clone()).await;
    let c = client(&uri).await;
    let add = |shot: &str| json!({"do": "add", "shot": shot, "from": 0, "seconds": 4});
    good(
        &c,
        "edit_film",
        json!({"steps": [
            add("S1-01"), add("S2-01"), add("S1-01"), {"do": "music", "file": "pulz.wav"},
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    assert!(film["music"]["joined_at"].is_null(), "{film}");

    // Twice as long: it would be over after 14 seconds.
    good(
        &c,
        "edit_film",
        json!({"steps": [add("S2-01"), add("S1-01"), add("S2-01")]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    let music = &film["music"];
    assert!(!music["joined_at"].as_array().unwrap().is_empty(), "{film}");
    assert!(music["parts"].is_null(), "joins are no parts: {music}");
    let session = host.session.lock().unwrap().clone().unwrap();
    let (mix, _) = host.studio.film_sound(&session).unwrap().unwrap();
    assert!(loudness(&mix, 20) > -30.0, "{}", loudness(&mix, 20));

    // Back to the first length, and the music is as it was.
    good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "delete", "clip": "c4"}, {"do": "delete", "clip": "c5"}, {"do": "delete", "clip": "c6"},
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    assert!(film["music"]["joined_at"].is_null(), "{film}");

    // Left alone, it is over when it is over.
    good(
        &c,
        "edit_film",
        json!({"steps": [
            {"do": "music", "follow_film": false}, add("S2-01"), add("S1-01"), add("S2-01"),
        ]}),
    )
    .await;
    let film = good(&c, "get_project", json!({})).await;
    assert_eq!(film["music"]["fixed"], json!(true));
    assert!(film["music"]["joined_at"].is_null(), "{film}");
    ct.cancel();
}
