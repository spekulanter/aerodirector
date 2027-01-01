//! Writes one track of every band:
//! `cargo run --release -p aero-music --example bands -- folder [seconds] [seed]`
use aero_music::{Band, ComposeSpec, Course, compose, render_wav};

fn main() {
    let mut args = std::env::args().skip(1);
    let folder = std::path::PathBuf::from(args.next().expect("a folder"));
    let seconds = args.next().and_then(|s| s.parse().ok()).unwrap_or(45);
    let seed: u64 = args.next().and_then(|s| s.parse().ok()).unwrap_or(1);
    for band in Band::ALL {
        let (slow, fast) = band.tempo();
        let bpm = u32::midpoint(slow, fast);
        let started = std::time::Instant::now();
        let score = compose(&ComposeSpec {
            seed,
            bpm,
            seconds,
            mood: band.moods()[0],
            peak_bar: Some(seconds * bpm / 240 * 55 / 100),
            band: Some(band),
            course: Course::Grows,
            instruments: Vec::new(),
            drums: None,
            scenes: Vec::new(),
        });
        let out = folder.join(format!("{}-{seed}.wav", band.name()));
        std::fs::write(&out, render_wav(&score).expect("a valid score")).expect("written");
        let notes: usize = score.tracks.iter().map(|t| t.notes.len()).sum();
        println!(
            "{} {bpm} bpm, {} tracks, {notes} notes, {} ms",
            out.display(),
            score.tracks.len(),
            started.elapsed().as_millis()
        );
    }
}
