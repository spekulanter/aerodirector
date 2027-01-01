//! Tries the music job with the real Codex on this computer:
//! `cargo run -p aero-ai --example gpt_music -- <empty folder> <seconds> <words>`.
//! With `listen` at the end it hears its own track (needs ffmpeg on the PATH).
//! Without words it only says which models hear and how much of the plan is left.
//! `@sport` instead of words orders nothing but a film of a race, cut fast, so that the
//! composer chooses the kind of music by what the film is about.
//! It uses the person's own Codex sign-in and counts into its limit.

use aero_ai::helpers::codex::{self, Hear, Hearing, Maker, TrackOrder};
use aero_planner::{Genre, ideas, themes_of};
use std::{path::Path, sync::atomic::AtomicBool};

/// An invented film of that length, in milliseconds.
fn story(seconds: u32, race: bool) -> Vec<(u32, u32, String)> {
    let shots = if race {
        [
            "motocross riders waiting at the start, then the gate drops",
            "fast, low behind a motorbike over jumps, mud flying",
            "quick cuts: wheels in the air, a sharp bend, two racing side by side",
            "one rider far above the biggest jump, slow motion (the best shot of the film)",
            "fast, the finish line and the crowd of the stadium from above",
        ]
    } else {
        [
            "long and calm, fog over a forest at dawn",
            "a road through a valley, then a bridge over a river",
            "fast, low over the water of a lake",
            "a castle on a rock against the sun (the best shot of the film)",
            "long and calm, the last light behind the ridge",
        ]
    };
    let at = |i: usize| seconds * 1000 * u32::try_from(i).unwrap_or(0) / 5;
    shots
        .iter()
        .enumerate()
        .map(|(i, what)| (at(i), at(i + 1), (*what).to_owned()))
        .collect()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let never = AtomicBool::new(false);
    for model in codex::about(&never).models {
        println!("{model:?}");
    }
    println!("{:?}", codex::limits(&never));
    let (folder, seconds, words, listen) = match args.as_slice() {
        [folder, seconds, words] => (folder, seconds, words, false),
        [folder, seconds, words, last] if last == "listen" => (folder, seconds, words, true),
        _ => return,
    };
    let hear = |track: &Path| {
        let copy = Path::new(folder).join("listen").join("track.wav");
        std::fs::create_dir_all(copy.parent()?).ok()?;
        let made = std::process::Command::new("ffmpeg")
            .args(["-v", "error", "-y", "-i"])
            .arg(track)
            .args(["-ac", "1", "-ar", "24000"])
            .arg(&copy)
            .status();
        let holes = Vec::new();
        made.is_ok_and(|s| s.success())
            .then_some(Hearing { copy, holes })
    };
    let seconds = seconds.parse().unwrap_or(20);
    let race = words == "@sport";
    let story = story(seconds, race);
    let themes = themes_of(
        story
            .iter()
            .map(|(from, to, what)| (to - from, what.as_str())),
    );
    println!("{themes:?}");
    let number = std::process::id();
    let kinds = Genre::for_film(None, Some(1_800), &themes, &[], number, 5);
    let made = codex::make_music(
        &TrackOrder {
            brief: if race {
                "Instrumental music for a film of aerial drone footage.".into()
            } else {
                words.clone()
            },
            kinds: kinds
                .into_iter()
                .filter(|_| race)
                .map(|g| (g.id.clone(), g.words("")))
                .collect(),
            ideas: if race { ideas(number, &[]) } else { Vec::new() },
            seconds,
            seed: 1,
            peak: Some(seconds * 600),
            story,
            ..TrackOrder::default()
        },
        &Maker {
            hear: listen.then_some(&hear as Hear<'_>),
            ..Maker::default()
        },
        Path::new(folder),
        &AtomicBool::new(false),
    );
    println!("{made:?}");
}
