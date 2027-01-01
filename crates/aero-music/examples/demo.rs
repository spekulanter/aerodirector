//! Writes a short demo track: `cargo run -p aero-music --example demo -- out.wav`
use aero_music::{Instrument, Note, Score, Track, render_wav};

fn main() {
    let out = std::env::args().nth(1).unwrap_or_else(|| "demo.wav".into());
    // A slow A minor progression (Am, F, C, G), one chord per two bars of 4/4.
    let chords: [[u8; 3]; 4] = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    let mut pad = Vec::new();
    let mut bass = Vec::new();
    let mut bell = Vec::new();
    let mut pluck = Vec::new();
    for (i, chord) in chords.iter().enumerate() {
        let start = i as u32 * 16;
        for &p in chord {
            pad.push(Note {
                pitch: p,
                start,
                length: 16,
                force: 80,
                late: 0,
            });
        }
        bass.push(Note {
            pitch: chord[0] - 24,
            start,
            length: 16,
            force: 80,
            late: 0,
        });
        bell.push(Note {
            pitch: chord[2] + 12,
            start: start + 4,
            length: 4,
            force: 80,
            late: 0,
        });
        for step in 0..8u32 {
            pluck.push(Note {
                pitch: chord[(step % 3) as usize] + 12,
                start: start + step * 2,
                length: 2,
                force: 80,
                late: 0,
            });
        }
    }
    let score = Score {
        bpm: 84,
        pump: 0,
        tracks: vec![
            Track {
                instrument: Instrument::Pad,
                level: 55,
                notes: pad,
            },
            Track {
                instrument: Instrument::Bass,
                level: 60,
                notes: bass,
            },
            Track {
                instrument: Instrument::Pluck,
                level: 45,
                notes: pluck,
            },
            Track {
                instrument: Instrument::Bell,
                level: 40,
                notes: bell,
            },
        ],
    };
    std::fs::write(&out, render_wav(&score).expect("score is valid")).expect("write wav");
    println!("wrote {out} ({} s)", score.seconds());
}
