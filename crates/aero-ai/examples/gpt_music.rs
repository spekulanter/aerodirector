//! Tries the music job with the real Codex on this computer:
//! `cargo run -p aero-ai --example gpt_music -- <empty folder> <seconds> <words>`.
//! With `listen` at the end it hears its own track (needs ffmpeg on the PATH).
//! Without words it only says which models hear and how much of the plan is left.
//! It uses the person's own Codex sign-in and counts into its limit.

use aero_ai::helpers::codex::{self, Hear, Maker, TrackOrder};
use std::{path::Path, sync::atomic::AtomicBool};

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
        made.is_ok_and(|s| s.success()).then_some(copy)
    };
    let seconds = seconds.parse().unwrap_or(20);
    let made = codex::make_music(
        &TrackOrder {
            brief: words.clone(),
            seconds,
            seed: 1,
            peak: Some(seconds * 3 / 5),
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
