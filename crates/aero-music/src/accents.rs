//! The sounds of the edit: whooshes, risers and hits, made from noise and a few
//! oscillators. They belong to the app, so no film needs a licence for them, and
//! the same accent is always the same file.

use crate::{SAMPLE_RATE, wav_bytes};
use aero_core::sound::Accent;
use std::f32::consts::TAU;

/// An accent as a WAV file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccentSound {
    pub wav: Vec<u8>,
    pub length_ms: u32,
    /// The moment that belongs on the cut.
    pub cue_ms: u32,
}

const RATE: f32 = SAMPLE_RATE as f32;

/// How an accent is built: its length and cue in seconds, and how loud its
/// loudest tenth of a second is. Chosen to sit in a mix with music at full
/// level without covering it.
fn plan(kind: Accent) -> (f32, f32, f32) {
    match kind {
        Accent::Whoosh => (1.3, 0.62, -20.0),
        Accent::Swish => (0.55, 0.24, -21.0),
        Accent::Riser => (4.03, 4.0, -19.0),
        Accent::Reverse => (2.03, 2.0, -22.0),
        Accent::Drop => (2.6, 0.03, -13.0),
        Accent::Impact => (2.4, 0.012, -11.0),
        Accent::Boom => (4.0, 0.03, -14.0),
        Accent::Shimmer => (2.4, 0.12, -26.0),
        Accent::Glitch => (0.42, 0.06, -23.0),
    }
}

pub(crate) struct Noise(pub(crate) u32);
impl Noise {
    pub(crate) fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        (self.0 as f32 / u32::MAX as f32) * 2.0 - 1.0
    }
}

/// A filter whose frequency may move with every sample.
#[derive(Default)]
pub(crate) struct Filter {
    low: f32,
    band: f32,
}
impl Filter {
    /// Low, band and high part of `x` around `hz`.
    pub(crate) fn run(&mut self, x: f32, hz: f32, narrow: f32) -> (f32, f32, f32) {
        let g = (std::f32::consts::PI * hz.clamp(20.0, RATE * 0.45) / RATE).tan();
        let k = 1.0 / narrow;
        let high = (x - (k + g) * self.band - self.low) / (1.0 + k * g + g * g);
        let band = g * high + self.band;
        let low = g * band + self.low;
        self.band = g * high + band;
        self.low = g * band + low;
        (low, band * k, high)
    }
}

/// The echo of a large room, one per ear.
pub(crate) struct Room {
    combs: Vec<(Vec<f32>, usize, f32)>,
    passes: Vec<(Vec<f32>, usize)>,
    keep: f32,
}
impl Room {
    pub(crate) fn new(ear: usize, keep: f32) -> Self {
        let line = |n: usize| vec![0.0; n + ear * 23];
        Self {
            combs: [1557, 1617, 1491, 1422, 1277, 1356]
                .into_iter()
                .map(|n| (line(n), 0, 0.0))
                .collect(),
            passes: [225, 556, 441].into_iter().map(|n| (line(n), 0)).collect(),
            keep,
        }
    }
    pub(crate) fn run(&mut self, x: f32) -> f32 {
        let mut out = 0.0;
        for (line, at, dull) in &mut self.combs {
            let y = line[*at];
            *dull = y * 0.65 + *dull * 0.35;
            line[*at] = x + *dull * self.keep;
            *at = (*at + 1) % line.len();
            out += y;
        }
        out /= 6.0;
        for (line, at) in &mut self.passes {
            let y = line[*at];
            line[*at] = out + y * 0.5;
            out = y - out * 0.5;
            *at = (*at + 1) % line.len();
        }
        out
    }
}

/// Rises to one at the cue and falls away after it.
fn hump(t: f32, cue: f32, rise: f32, fall: f32) -> f32 {
    let d = t - cue;
    if d < 0.0 {
        (-(d / rise).powi(2)).exp()
    } else {
        (-(d / fall).powi(2)).exp()
    }
}

/// Sum of tones that do not belong together, like metal.
fn metal(t: f32, seed: u32) -> f32 {
    let mut pick = Noise(seed);
    (0..14)
        .map(|_| {
            let hz = 2600.0 + (pick.next() + 1.0) * 3700.0;
            (TAU * hz * t + pick.next() * 3.0).sin()
        })
        .sum::<f32>()
        / 14.0
}

/// Length and cue of an accent in milliseconds, without making it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AccentTimes {
    pub length_ms: u32,
    pub cue_ms: u32,
}

pub fn accent_times(kind: Accent) -> AccentTimes {
    let (seconds, cue, _) = plan(kind);
    let count = (seconds * RATE) as u64;
    AccentTimes {
        length_ms: (count * 1000 / u64::from(SAMPLE_RATE)) as u32,
        cue_ms: (cue * 1000.0).round() as u32,
    }
}

pub fn render_accent(kind: Accent) -> AccentSound {
    let (seconds, cue, loud) = plan(kind);
    let count = (seconds * RATE) as usize;
    let mut out = vec![0.0f32; count * 2];
    for ear in 0..2usize {
        let mut noise =
            Noise(0x2545_F491 ^ (ear as u32 * 0x9E37_79B9) ^ ((kind as u32 + 1) * 7919));
        let (mut one, mut two) = (Filter::default(), Filter::default());
        let mut room = Room::new(ear, if kind == Accent::Boom { 0.9 } else { 0.78 });
        let side = if ear == 0 { -1.0 } else { 1.0 };
        let mut phase = 0.0f32;
        let mut step = 0.0f32;
        for i in 0..count {
            let t = i as f32 / RATE;
            let n = noise.next();
            let value = match kind {
                Accent::Whoosh | Accent::Swish => {
                    let (rise, fall, top) = if kind == Accent::Whoosh {
                        (0.26, 0.24, 2300.0)
                    } else {
                        (0.09, 0.11, 4200.0)
                    };
                    // The two ears hear it pass one after the other.
                    let near = hump(t, cue + side * rise * 0.22, rise, fall);
                    let (_, air, _) = one.run(n, 260.0 + top * near * near, 1.1);
                    let (body, _, _) = two.run(n, 150.0 + 320.0 * near, 0.8);
                    let dry = air * near * near + body * near * 0.8;
                    dry + room.run(dry) * 0.25
                }
                Accent::Riser => {
                    let u = (t / cue).min(1.0);
                    let (_, _, air) = one.run(n, 500.0 + 6500.0 * u * u, 0.9);
                    phase += (110.0 * (2.0f32).powf(u * 2.0)) / RATE;
                    let tone: f32 = [1.0, 1.006, 1.503]
                        .iter()
                        .map(|m| ((phase * m).fract() * 2.0 - 1.0) * 0.33)
                        .sum();
                    let (tone, _, _) = two.run(tone, 300.0 + 3800.0 * u * u, 1.4);
                    // Beats that come faster and faster.
                    step += (3.0 + 15.0 * u * u) / RATE;
                    let flutter = 0.72 + 0.28 * (TAU * step).cos();
                    let swell = u.powf(2.2) * if t > cue { 0.0 } else { 1.0 };
                    let dry = (air * 0.55 + tone * 0.5 * flutter) * swell;
                    dry + room.run(dry) * 0.3
                }
                Accent::Reverse => {
                    let left = (cue - t).max(0.0);
                    let swell = (-left * 3.4).exp() * if t > cue { 0.0 } else { 1.0 };
                    let (_, _, air) = one.run(n, 2400.0, 0.8);
                    (air * 0.6 + metal(t, 77 + ear as u32) * 0.6) * swell
                }
                Accent::Drop => {
                    let hz = 30.0 + 62.0 * (-t * 1.5).exp();
                    phase += hz / RATE;
                    let level = (t / 0.03).min(1.0) * (-(t / 1.35).powi(2)).exp();
                    ((TAU * phase).sin() * 1.7).tanh() * level
                }
                Accent::Impact => {
                    let hz = 42.0 + 110.0 * (-t * 26.0).exp();
                    phase += hz / RATE;
                    let hit = (t / 0.004).min(1.0);
                    let low = ((TAU * phase).sin() * 2.0).tanh() * (-t * 3.4).exp();
                    let (crack, _, _) = one.run(n, 400.0 + 5200.0 * (-t * 22.0).exp(), 0.7);
                    let crack = crack * (-t * 13.0).exp();
                    let dry = (low + crack * 0.9) * hit;
                    dry + room.run(dry) * 0.55
                }
                Accent::Boom => {
                    let hz = 34.0 + 38.0 * (-t * 9.0).exp();
                    phase += hz / RATE;
                    let low = (TAU * phase).sin() * (-t * 1.7).exp();
                    let (far, _, _) = one.run(n, 180.0, 0.7);
                    let dry = (low + far * 0.8 * (-t * 6.0).exp()) * (t / 0.025).min(1.0);
                    let echo = room.run(dry);
                    let (echo, _, _) = two.run(echo, 520.0, 0.7);
                    dry + echo * 0.9
                }
                Accent::Shimmer => {
                    let mut pick = Noise(901);
                    let bells: f32 = (0..16)
                        .map(|k| {
                            let scale = [0.0, 2.0, 4.0, 7.0, 9.0][k % 5] + 12.0 * (k / 5) as f32;
                            let hz = 1046.5 * 2f32.powf(scale / 12.0);
                            let at = 0.02 + (pick.next() + 1.0) * 0.5;
                            let pan = 0.5 + 0.45 * pick.next() * side;
                            let age = t - at;
                            if age < 0.0 {
                                return 0.0;
                            }
                            let ring = (-age * 3.8).exp() * (age / 0.004).min(1.0);
                            ((TAU * hz * age).sin() + 0.3 * (TAU * hz * 2.76 * age).sin())
                                * ring
                                * pan
                        })
                        .sum();
                    let dry = bells * 0.1;
                    dry + room.run(dry) * 0.6
                }
                Accent::Glitch => {
                    // Every 35 ms another broken piece, some of them silent.
                    let piece = (t / 0.035) as u32;
                    let mut pick = Noise((piece + 3).wrapping_mul(2_654_435_761) | 1);
                    let (level, hz) = (pick.next(), 180.0 + (pick.next() + 1.0) * 1500.0);
                    let hold = (t * 5200.0).floor() / 5200.0;
                    let square = (TAU * hz * hold).sin().signum() * 0.5;
                    let hiss = if level > 0.35 { n * 0.7 } else { square };
                    if level < -0.35 || t > 0.36 { 0.0 } else { hiss }
                }
            };
            // Neither a click at the start nor at the end.
            let edge = (t / 0.004).min(1.0) * ((seconds - t) / 0.02).clamp(0.0, 1.0);
            out[i * 2 + ear] = value * edge;
        }
    }
    level(&mut out, loud);
    let samples: Vec<i16> = out
        .iter()
        .map(|v| (v.clamp(-1.0, 1.0) * 32_000.0) as i16)
        .collect();
    let times = accent_times(kind);
    AccentSound {
        wav: wav_bytes(&samples),
        length_ms: times.length_ms,
        cue_ms: times.cue_ms,
    }
}

/// Bring the loudest tenth of a second to `decibels` and round off peaks.
fn level(out: &mut [f32], decibels: f32) {
    let window = SAMPLE_RATE as usize / 10 * 2;
    let loudest = out
        .chunks(window)
        .map(|part| part.iter().map(|v| v * v).sum::<f32>() / part.len() as f32)
        .fold(1e-9f32, f32::max);
    let gain = 10f32.powf(decibels / 20.0) / loudest.sqrt();
    for v in out {
        let x = *v * gain;
        *v = if x.abs() > 0.6 {
            x.signum() * (0.6 + 0.35 * ((x.abs() - 0.6) / 0.35).tanh())
        } else {
            x
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn loudness(sound: &AccentSound) -> Vec<f32> {
        let samples: Vec<f32> = sound.wav[44..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| f32::from(i16::from_le_bytes(*b)) / 32_768.0)
            .collect();
        samples
            .chunks(SAMPLE_RATE as usize / 20 * 2)
            .map(|p| (p.iter().map(|v| v * v).sum::<f32>() / p.len() as f32).sqrt())
            .collect()
    }

    #[test]
    fn every_accent_is_loudest_near_its_cue_and_ends_quietly() {
        for kind in Accent::ALL {
            let sound = render_accent(kind);
            assert_eq!(sound, render_accent(kind), "{kind:?} is always the same");
            let loud = loudness(&sound);
            let top = loud.iter().copied().fold(0.0, f32::max);
            assert!((0.02..0.6).contains(&top), "{kind:?} {top}");
            let at = loud.iter().position(|v| *v == top).unwrap() as u32 * 50;
            let far = match kind {
                Accent::Shimmer => 900,
                Accent::Drop | Accent::Glitch => 400,
                _ => 200,
            };
            assert!(
                at.abs_diff(sound.cue_ms) <= far,
                "{kind:?} {at} {sound:?}",
                sound = sound.cue_ms
            );
            assert!(sound.cue_ms < sound.length_ms);
            let end = loud[loud.len() - 1];
            assert!(end < top * 0.6, "{kind:?} ends at {end} of {top}");
        }
    }
}
