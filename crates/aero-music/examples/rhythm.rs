//! Developer tool: prints the rhythm of a track. Reads mono 32-bit float
//! samples at 22,050 Hz from standard input:
//! ffmpeg -i song.mp3 -ac 1 -ar 22050 -f f32le - | rhythm [bpm=82] [peak=20500]
#![allow(clippy::float_arithmetic, reason = "printed for people")]

use std::io::Read;

fn main() {
    let mut bytes = Vec::new();
    std::io::stdin().read_to_end(&mut bytes).expect("samples");
    let samples: Vec<f32> = bytes
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let given = |name: &str| {
        std::env::args().find_map(|a| a.strip_prefix(name)?.strip_prefix('=')?.parse().ok())
    };
    println!("silent: {:?}", aero_music::beats::silent_parts(&samples));
    let expected = aero_music::beats::Expected {
        bpm: given("bpm"),
        peak_ms: given("peak"),
    };
    match aero_music::beats::expected_rhythm(&samples, expected) {
        None => println!("no rhythm"),
        Some(r) if std::env::args().any(|a| a == "beats") => {
            println!("{} {:?} {:?}", r.first_bar, r.beats_ms, r.energy);
        }
        Some(r) => {
            let bar = |i: usize| r.beats_ms.get(r.first_bar + i * 4).copied().unwrap_or(0);
            let gaps: Vec<u32> = r.beats_ms.windows(2).map(|w| w[1] - w[0]).collect();
            let usual = 6_000_000 / r.bpm_x100;
            let steady = gaps
                .iter()
                .filter(|g| g.abs_diff(usual) * 100 < usual * 6)
                .count();
            println!(
                "{:.2} bpm, {} beats, {}% steady, first bars at {} {} {} ms, peak at {:.1} s of {:.0} s",
                r.bpm_x100 as f32 / 100.0,
                r.beats_ms.len(),
                steady * 100 / gaps.len().max(1),
                bar(0),
                bar(1),
                bar(2),
                r.peak_ms as f32 / 1000.0,
                r.length_ms as f32 / 1000.0
            );
        }
    }
}
