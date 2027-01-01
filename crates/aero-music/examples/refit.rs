//! Makes a track as long as a film and says where it is joined.
//!
//! `refit <seconds> [<seconds>…] < mono-22050.f32`
//!
//! One line of JSON for every length: pieces as `[at, start, blend]` in
//! milliseconds. `bars` instead of a length says where the bars are, and
//! `at:long:track` (milliseconds) is a shot with the music it had. `start=` is
//! where in the track the film begins.
use aero_music::{
    beats::find_rhythm,
    refit::{Bars, Home, Want},
};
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
    let rhythm = find_rhythm(&samples);
    let started = std::time::Instant::now();
    let Some(bars) = Bars::listen(&samples, rhythm.as_ref()) else {
        eprintln!("no music");
        return;
    };
    eprintln!(
        "{} bars, beats {}, ends at {} ms, heard in {} ms",
        bars.at_ms.len(),
        bars.beats,
        bars.end_ms,
        started.elapsed().as_millis()
    );
    if std::env::args().any(|a| a == "bars") {
        println!("{:?}", bars.at_ms);
    }
    let homes: Vec<Home> = std::env::args()
        .filter_map(|a| {
            let n: Vec<u32> = a.split(':').filter_map(|v| v.parse().ok()).collect();
            let [at_ms, long_ms, track_ms] = n[..] else {
                return None;
            };
            Some(Home {
                at_ms,
                long_ms,
                track_ms,
            })
        })
        .collect();
    let start = std::env::args()
        .find_map(|a| a.strip_prefix("start=")?.parse().ok())
        .unwrap_or(0);
    for seconds in std::env::args()
        .skip(1)
        .filter_map(|a| a.parse::<u32>().ok())
    {
        let started = std::time::Instant::now();
        let pieces = bars.refit(&Want {
            start_ms: start,
            long_ms: seconds * 1000,
            ends: true,
            homes: &homes,
        });
        let pieces: Vec<[u32; 3]> = pieces
            .unwrap_or_default()
            .iter()
            .map(|p| [p.at_ms, p.start_ms, p.blend_ms])
            .collect();
        println!("[{seconds},{},{pieces:?}]", started.elapsed().as_millis());
    }
}
