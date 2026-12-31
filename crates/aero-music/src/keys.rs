//! The keys of a title that is typed: a soft keyboard close by, made here like
//! the accents, so no film needs a licence for it.

use crate::{
    SAMPLE_RATE,
    accents::{Filter, Noise, Room},
    wav_bytes,
};
use std::f32::consts::TAU;

/// One key that goes down.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stroke {
    pub at_ms: u32,
    /// The wide key sounds lower and softer.
    pub space: bool,
}

const RATE: f32 = SAMPLE_RATE as f32;
/// How long after the last key the room is still heard.
const TAIL_MS: u32 = 450;
/// A key comes up this long after it went down.
const UP: f32 = 0.072;
/// The loudest moment, about 17 decibels under the loudest there is: noticed
/// under music, never in front of it.
const PEAK: f32 = 0.14;

/// How long the sound of these keys is.
pub fn keys_ms(strokes: &[Stroke]) -> u32 {
    strokes.last().map_or(0, |s| s.at_ms + TAIL_MS)
}

/// These keys as a WAV file; the same ones are always the same file.
pub fn render_keys(strokes: &[Stroke]) -> Vec<u8> {
    let count = (u64::from(keys_ms(strokes)) * u64::from(SAMPLE_RATE) / 1000) as usize;
    let mut dry = vec![0.0f32; count * 2];
    for (i, stroke) in strokes.iter().enumerate() {
        let start = (u64::from(stroke.at_ms) * u64::from(SAMPLE_RATE) / 1000) as usize;
        // No two keys are alike, and each has its place on the board.
        let mut pick = Noise((i as u32 + 11).wrapping_mul(2_654_435_761) | 1);
        pick.next();
        let (tune, force) = (1.0 + pick.next() * 0.13, 0.85 + pick.next() * 0.15);
        let side = if stroke.space {
            0.0
        } else {
            pick.next() * 0.28
        };
        let mut noise = Noise(0x2545_F491 ^ (i as u32 + 1).wrapping_mul(7919));
        let (mut cap, mut body, mut up) = (Filter::default(), Filter::default(), Filter::default());
        let (snap, knock, low) = if stroke.space {
            (2300.0 * tune, 560.0 * tune, 118.0 * tune)
        } else {
            (3900.0 * tune, 1050.0 * tune, 196.0 * tune)
        };
        for n in 0..(RATE * 0.16) as usize {
            let Some(at) = (start + n < count).then_some((start + n) * 2) else {
                break;
            };
            let t = n as f32 / RATE;
            let hiss = noise.next();
            // The finger lands, the key hits the board, the board answers.
            let (_, click, _) = cap.run(hiss, snap, 1.3);
            let (_, wood, _) = body.run(hiss, knock, 2.2);
            let thud = (TAU * low * (t + 0.004 * (1.0 - (-t * 90.0).exp()))).sin();
            let down = click * 0.75 * (-t / 0.0028).exp()
                + wood * 0.95 * (-t / 0.010).exp()
                + thud * 0.42 * (-t / 0.021).exp() * (t / 0.0015).min(1.0);
            let after = t - UP;
            let (_, lift, _) = up.run(hiss, snap * 1.25, 1.6);
            let release = if after > 0.0 {
                lift * 0.24 * (-after / 0.0035).exp()
            } else {
                0.0
            };
            let value = (down + release) * force * (t / 0.0004).min(1.0);
            dry[at] += value * (1.0 - side);
            dry[at + 1] += value * (1.0 + side);
        }
    }
    let mut rooms = [Room::new(0, 0.42), Room::new(1, 0.42)];
    let mut out: Vec<f32> = dry
        .iter()
        .enumerate()
        .map(|(i, v)| v + rooms[i % 2].run(*v) * 0.16)
        .collect();
    let top = out.iter().fold(1e-6f32, |most, v| most.max(v.abs()));
    let ending = (RATE * 0.05) as usize * 2;
    let whole = out.len();
    for (i, v) in out.iter_mut().enumerate() {
        *v *= PEAK / top * ((whole - i) as f32 / ending as f32).min(1.0);
    }
    let samples: Vec<i16> = out.iter().map(|v| (v * 32_000.0) as i16).collect();
    wav_bytes(&samples)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_key_is_heard_at_its_time_and_quietly() {
        let strokes = [0, 70, 160, 1200].map(|at_ms| Stroke {
            at_ms,
            space: at_ms == 160,
        });
        let wav = render_keys(&strokes);
        assert_eq!(wav, render_keys(&strokes));
        let left: Vec<f32> = wav[44..]
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])).abs() / 32_768.0)
            .collect();
        let loud = |from_ms: usize, to_ms: usize| {
            let at = |ms: usize| ms * SAMPLE_RATE as usize / 1000;
            left[at(from_ms)..at(to_ms)]
                .iter()
                .copied()
                .fold(0.0, f32::max)
        };
        assert!(loud(0, 1650) <= PEAK);
        for stroke in strokes {
            let at = stroke.at_ms as usize;
            assert!(loud(at, at + 12) > PEAK / 4.0, "{stroke:?}");
        }
        assert!(loud(1000, 1199) < PEAK / 60.0, "{}", loud(1000, 1199));
        assert_eq!(keys_ms(&strokes), 1650);
        assert!(render_keys(&[]).len() == 44);
    }
}
