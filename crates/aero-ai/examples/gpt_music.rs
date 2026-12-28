//! Tries the music job with the real Codex on this computer:
//! `cargo run -p aero-ai --example gpt_music -- <empty folder> <seconds> <words>`.
//! It uses the person's own Codex sign-in and counts into its limit.

use aero_ai::helpers::codex::TrackOrder;
use std::{path::Path, sync::atomic::AtomicBool};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [folder, seconds, words] = args.as_slice() else {
        eprintln!("needs a folder, seconds and a description");
        return;
    };
    let seconds = seconds.parse().unwrap_or(20);
    let made = aero_ai::helpers::codex::make_music(
        &TrackOrder {
            brief: words.clone(),
            seconds,
            seed: 1,
            ..TrackOrder::default()
        },
        Path::new(folder),
        &AtomicBool::new(false),
    );
    println!("{made:?}");
}
