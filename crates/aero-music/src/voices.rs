//! The instruments of the app's own music. Everything is computed here from
//! tones, noise and filters, so no film needs a licence for a sound.

use crate::{
    Instrument, SAMPLE_RATE,
    accents::{Filter, Noise},
};
use std::f32::consts::{PI, TAU};

const RATE: f32 = SAMPLE_RATE as f32;

/// How an instrument sits in the mix.
pub(crate) struct Place {
    /// Makes all instruments about equally loud at the same level.
    pub gain: f32,
    /// -1 is left, 1 is right.
    pub side: f32,
    /// How much of it is heard in the room and in the echo.
    pub room: f32,
    pub echo: f32,
}

pub(crate) const fn place(instrument: Instrument) -> Place {
    let (gain, side, room, echo) = match instrument {
        Instrument::Pad => (0.34, 0.0, 0.35, 0.0),
        Instrument::Pluck => (0.62, -0.25, 0.25, 0.2),
        Instrument::Bass => (0.62, 0.0, 0.0, 0.0),
        Instrument::Bell => (0.34, 0.35, 0.4, 0.2),
        Instrument::Lead => (0.42, 0.05, 0.35, 0.16),
        Instrument::Piano => (0.62, -0.06, 0.24, 0.0),
        Instrument::Keys => (0.5, 0.1, 0.18, 0.1),
        Instrument::Guitar => (0.9, -0.28, 0.16, 0.0),
        Instrument::ElectricGuitar => (0.4, -0.3, 0.22, 0.12),
        Instrument::Harp => (0.9, 0.28, 0.34, 0.08),
        Instrument::Strings => (0.5, 0.0, 0.38, 0.0),
        Instrument::Flute => (0.4, 0.14, 0.38, 0.1),
        Instrument::Brass => (0.46, -0.1, 0.34, 0.0),
        Instrument::Choir => (0.5, 0.0, 0.5, 0.0),
        Instrument::Synth => (0.46, 0.16, 0.16, 0.18),
        Instrument::Marimba => (0.72, 0.24, 0.24, 0.08),
        Instrument::Drums => (1.0, 0.0, 0.1, 0.0),
    };
    Place {
        gain,
        side,
        room,
        echo,
    }
}

/// The same for a single drum: its side and its room.
pub(crate) const fn drum_place(pitch: u8) -> (f32, f32) {
    match pitch {
        35 => (0.0, 0.3),
        36 => (0.0, 0.02),
        38..=40 => (0.04, 0.2),
        41 | 43 => (0.3, 0.34),
        45 | 47 => (0.0, 0.34),
        48 | 50 => (-0.3, 0.34),
        42 | 44 | 46 => (0.3, 0.05),
        49 | 57 => (-0.25, 0.3),
        _ => (-0.32, 0.1),
    }
}

/// A tone that fades away by itself. Costs two multiplications a sample.
struct Ring {
    last: f64,
    before: f64,
    a: f64,
    b: f64,
}
impl Ring {
    fn new(hz: f32, fall: f32, strength: f32) -> Self {
        let w = std::f64::consts::TAU * f64::from(hz) / f64::from(RATE);
        let r = (-1.0 / (f64::from(fall) * f64::from(RATE))).exp();
        let strength = f64::from(strength);
        Self {
            last: strength * (-w).sin() / r,
            before: strength * (-2.0 * w).sin() / (r * r),
            a: 2.0 * r * w.cos(),
            b: -r * r,
        }
    }
    fn next(&mut self) -> f32 {
        let y = self.a * self.last + self.b * self.before;
        self.before = self.last;
        self.last = y;
        y as f32
    }
}

/// A saw wave without the harsh tones above hearing.
struct Saw {
    at: f32,
}
impl Saw {
    fn next(&mut self, hz: f32) -> f32 {
        let step = hz / RATE;
        self.at += step;
        if self.at >= 1.0 {
            self.at -= 1.0;
        }
        let edge = if self.at < step {
            let x = self.at / step;
            x + x - x * x - 1.0
        } else if self.at > 1.0 - step {
            let x = (self.at - 1.0) / step;
            x * x + x + x + 1.0
        } else {
            0.0
        };
        2.0 * self.at - 1.0 - edge
    }
}

/// Comes up softly, holds, and goes away softly.
fn held(t: f32, hold: f32, attack: f32, release: f32) -> f32 {
    let up = (t / attack).min(1.0);
    let down = if t > hold {
        (1.0 - (t - hold) / release).max(0.0)
    } else {
        1.0
    };
    up * up * (3.0 - 2.0 * up) * down * down
}

fn cents(hz: f32, cents: f32) -> f32 {
    hz * (cents / 1200.0).exp2()
}

/// Both ears, sample by sample, for `seconds`.
fn stereo(seconds: f32, mut sample: impl FnMut(f32) -> [f32; 2]) -> Vec<[f32; 2]> {
    (0..(seconds * RATE) as usize)
        .map(|n| sample(n as f32 / RATE))
        .collect()
}

/// One note. `force` is 0 to 1: louder notes are also brighter. The same
/// numbers always give the same sound.
pub(crate) fn play(
    instrument: Instrument,
    pitch: u8,
    hold: f32,
    force: f32,
    seed: u32,
) -> Vec<[f32; 2]> {
    let hz = crate::frequency(pitch);
    let mut noise = Noise(seed.wrapping_mul(2_654_435_761) | 1);
    noise.next();
    let mut out = match instrument {
        Instrument::Piano => piano(hz, hold, force, &mut noise),
        Instrument::Keys => keys(hz, hold, force),
        Instrument::Guitar => string(hz, hold + 0.5, 1.9, force, 0.62, &mut noise),
        Instrument::ElectricGuitar => electric(hz, hold, force, &mut noise),
        Instrument::Harp => string(hz, hold + 1.6, 2.6, force * 0.6, 0.35, &mut noise),
        Instrument::Strings => strings(hz, hold, force, &mut noise),
        Instrument::Flute => flute(hz, hold, force, &mut noise),
        Instrument::Brass => brass(hz, hold, force, &mut noise),
        Instrument::Choir => choir(hz, hold, force, &mut noise),
        Instrument::Synth => synth(hz, hold, force, &mut noise),
        Instrument::Marimba => marimba(hz, force),
        Instrument::Drums => drum(pitch, force, &mut noise),
        Instrument::Pad
        | Instrument::Pluck
        | Instrument::Bass
        | Instrument::Bell
        | Instrument::Lead => plain(instrument, hz, hold),
    };
    // No click at the start or at the end.
    let ease = (RATE * 0.0015) as usize;
    let count = out.len();
    for (n, ears) in out.iter_mut().enumerate() {
        let edge = (n.min(count - 1 - n) as f32 / ease as f32).min(1.0) * (0.35 + 0.65 * force);
        ears[0] *= edge;
        ears[1] *= edge;
    }
    out
}

/// The five first voices: a few tones each.
fn plain(instrument: Instrument, hz: f32, hold: f32) -> Vec<[f32; 2]> {
    // Attack and release in seconds, and how fast the note fades.
    let (attack, release, decay) = match instrument {
        Instrument::Pad => (0.6, 1.2, 0.0),
        Instrument::Pluck => (0.005, 0.25, 6.0),
        Instrument::Bass => (0.02, 0.2, 1.5),
        Instrument::Bell => (0.003, 0.8, 2.2),
        _ => (0.08, 0.4, 0.4),
    };
    let tone = |times: f32, t: f32| (TAU * hz * times * t).sin();
    stereo(hold + release, |t| {
        let up = (t / attack).min(1.0);
        let down = if t > hold {
            (1.0 - (t - hold) / release).max(0.0)
        } else {
            1.0
        };
        let level = up * down * (-decay * t).exp();
        let ears = match instrument {
            Instrument::Pad => {
                // Slightly apart in tune and place: a soft chorus.
                let middle = tone(1.0, t) * 0.4 + tone(2.0, t) * 0.12;
                [middle + tone(1.004, t) * 0.5, middle + tone(0.996, t) * 0.5]
            }
            Instrument::Pluck => [tone(1.0, t) + tone(2.0, t) * 0.35; 2],
            Instrument::Bass => [tone(1.0, t) + tone(2.0, t) * 0.3 + tone(3.0, t) * 0.08; 2],
            Instrument::Bell => [tone(1.0, t) + tone(2.76, t) * 0.4 + tone(5.4, t) * 0.15; 2],
            _ => {
                // Gentle vibrato after the note has settled.
                let bend = 1.0 + (TAU * 5.0 * t).sin() * 0.0006 * (t * 2.0).min(1.0);
                [tone(bend, t) + tone(2.0 * bend, t) * 0.2; 2]
            }
        };
        ears.map(|x| x * level)
    })
}

/// Every string of a piano rings a little differently in each ear, high tones
/// fade first, and the damper falls when the key goes up.
fn piano(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let fall = (1.9 * (220.0 / hz).powf(0.55)).clamp(0.28, 4.0);
    let soft = 1.0 + 1.1 * (1.0 - force);
    let partials = ((9_000.0 / hz) as usize).clamp(1, 12);
    let mut strings: Vec<[Ring; 2]> = (1..=partials)
        .map(|k| {
            let k = k as f32;
            let at = hz * k * (1.0 + 0.00035 * k * k).sqrt();
            // The hammer hits an eighth along the string.
            let strength = k.powf(-soft) * (0.3 + (PI * k * 0.122).sin().abs()) * 0.5;
            let fall = fall / (1.0 + 0.3 * (k - 1.0));
            [0.9996, 1.0005].map(|off| Ring::new(at * off, fall, strength))
        })
        .collect();
    let mut felt = Filter::default();
    stereo((hold + 0.8).min(fall * 5.0), |t| {
        let damper = if t > hold {
            (-(t - hold) / 0.16).exp()
        } else {
            1.0
        };
        let knock = felt.run(noise.next(), 900.0 + 1400.0 * force, 0.7).0
            * (-t / 0.011).exp()
            * 0.22
            * force;
        let mut ears = [knock; 2];
        for pair in &mut strings {
            ears[0] += pair[0].next();
            ears[1] += pair[1].next();
        }
        ears.map(|x| x * damper)
    })
}

/// An electric piano: one tone bends another, less and less.
fn keys(hz: f32, hold: f32, force: f32) -> Vec<[f32; 2]> {
    let fall = (1.5 * (220.0 / hz).powf(0.4)).clamp(0.4, 3.0);
    let mut tine = Ring::new((hz * 14.0).min(9_000.0), 0.07, 0.07 * force);
    stereo(hold + 0.3, |t| {
        let bend = (TAU * hz * t).sin() * (1.5 * force * (-t / 0.3).exp() + 0.18);
        let tone = (TAU * hz * t + bend).sin() * (-t / fall).exp() + tine.next();
        let down = held(t, hold, 0.003, 0.3);
        // The sound wanders slowly from side to side.
        let sway = (TAU * 4.3 * t).sin() * 0.22;
        [tone * down * (1.0 + sway), tone * down * (1.0 - sway)]
    })
}

/// A plucked string: a short noise that runs round and loses its edge.
fn string(
    hz: f32,
    seconds: f32,
    fall: f32,
    force: f32,
    bright: f32,
    noise: &mut Noise,
) -> Vec<[f32; 2]> {
    let round = RATE / hz;
    let length = round.ceil() as usize + 1;
    let mut pick = Filter::default();
    let edge = (1_100.0 + 7_000.0 * force * bright).max(hz * 2.0);
    let mut line: Vec<f32> = (0..length)
        .map(|_| pick.run(noise.next(), edge, 0.7).0)
        .collect();
    // Plucked at a sixth of the string, and without a push to one side.
    let back = (length / 6).max(1);
    for n in (back..length).rev() {
        line[n] -= line[n - back] * 0.7;
    }
    let middle = line.iter().sum::<f32>() / length as f32;
    let peak = line.iter().map(|x| (x - middle).abs()).fold(1e-3, f32::max);
    line.iter_mut()
        .for_each(|x| *x = (*x - middle) / peak * 0.8);

    let fall = fall * (220.0 / hz).powf(0.5).clamp(0.35, 1.6);
    let keep = (-round / (RATE * fall)).exp();
    let dull = 0.5 - 0.32 * bright;
    // The filter delays by this much, so the string is that much shorter.
    let reach = round - dull;
    let (whole, part) = (reach.floor() as usize, reach.fract());
    let (mut at, mut last) = (0usize, 0.0f32);
    let (mut low, mut high) = (Filter::default(), Filter::default());
    let size = length + 2;
    line.resize(size, 0.0);
    // The first round is the pick itself.
    let start = line.clone();
    line.fill(0.0);
    stereo(seconds.min(fall * 4.0), |t| {
        let n = (t * RATE).round() as usize;
        let read = |ago: usize| line[(at + size - ago) % size];
        let old = read(whole.min(size - 1)) * (1.0 - part) + read((whole + 1).min(size - 1)) * part;
        let soft = old * (1.0 - dull) + last * dull;
        last = old;
        let x = soft * keep + start.get(n).copied().unwrap_or(0.0);
        line[at] = x;
        at = (at + 1) % size;
        // The wooden body answers in two places.
        let body = low.run(x, 108.0, 2.5).1 * 0.25 + high.run(x, 215.0, 2.0).1 * 0.2;
        [x * 0.9 + body, x * 0.8 + body * 1.1]
    })
}

/// The same string through an amplifier that is turned up, and its speaker.
fn electric(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let mut sound = string(hz, hold + 0.25, 3.4, force, 0.5, noise);
    let (mut thin, mut speaker) = (Filter::default(), Filter::default());
    let drive = 2.5 + 7.0 * force;
    for (n, ears) in sound.iter_mut().enumerate() {
        let t = n as f32 / RATE;
        let x = thin.run(ears[0], 95.0, 0.7).2;
        let warm = (x * drive + 0.12).tanh() - 0.12f32.tanh();
        let x = speaker.run(warm, 3_600.0, 0.8).0 * held(t, hold, 0.002, 0.25);
        *ears = [x * 0.7; 2];
    }
    sound
}

/// A section of bowed strings, spread from left to right.
fn strings(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let attack = (hold * 0.45).clamp(0.05, 0.34);
    let mut players: Vec<(Saw, f32, f32)> = [-11.0, -6.0, -2.0, 2.5, 7.0, 12.0]
        .iter()
        .enumerate()
        .map(|(i, off)| {
            let at = (noise.next() + 1.0) * 0.5;
            (Saw { at }, cents(hz, *off), i as f32 / 5.0)
        })
        .collect();
    let (mut left, mut right) = (Filter::default(), Filter::default());
    let shade = (700.0 + hz * 2.2 + 3_000.0 * force).min(9_000.0);
    stereo(hold + 0.6, |t| {
        let level = held(t, hold, attack, 0.6) * 0.3;
        let bend = 1.0 + (TAU * 5.3 * t).sin() * 0.0022 * (t - 0.35).clamp(0.0, 1.0);
        let mut ears = [0.0; 2];
        for (saw, at, side) in &mut players {
            let x = saw.next(*at * bend);
            ears[0] += x * (1.0 - *side);
            ears[1] += x * *side;
        }
        [
            left.run(ears[0], shade, 0.7).0 * level,
            right.run(ears[1], shade, 0.7).0 * level,
        ]
    })
}

/// Many singers on "ah": a rough tone through the shape of a mouth.
fn choir(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let attack = (hold * 0.5).clamp(0.08, 0.45);
    let mut singers: Vec<(Saw, f32, f32, f32)> = [-13.0, -7.0, -2.0, 3.0, 8.0, 14.0]
        .iter()
        .enumerate()
        .map(|(i, off)| {
            let at = (noise.next() + 1.0) * 0.5;
            let sway = 4.6 + noise.next() * 0.7;
            (Saw { at }, cents(hz, *off), sway, i as f32 / 5.0)
        })
        .collect();
    let mouth = [(720.0, 1.0), (1_150.0, 0.55), (2_750.0, 0.2 + 0.25 * force)];
    let mut shapes: [[Filter; 4]; 2] = Default::default();
    stereo(hold + 0.7, |t| {
        let mut ears = [0.0; 2];
        for (singer, at, sway, side) in &mut singers {
            let bend = 1.0 + (TAU * *sway * t).sin() * 0.004 * t.min(1.0);
            let x = singer.next(*at * bend);
            ears[0] += x * (1.0 - *side);
            ears[1] += x * *side;
        }
        let level = held(t, hold, attack, 0.7) * 0.4;
        [0, 1].map(|ear| {
            let shape = &mut shapes[ear];
            let open: f32 = mouth
                .iter()
                .zip(&mut shape[..3])
                .map(|((hz, loud), f)| f.run(ears[ear], *hz, 5.0).1 * loud)
                .sum();
            // The voice itself stays under the vowel.
            (open + shape[3].run(ears[ear], hz * 1.3, 0.7).0 * 0.5) * level
        })
    })
}

fn flute(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let (mut breath, mut turn) = (Filter::default(), 0.0f32);
    stereo(hold + 0.2, |t| {
        let bend = 1.0 + (TAU * 4.9 * t).sin() * 0.0045 * (t - 0.2).clamp(0.0, 1.0);
        turn += TAU * hz * bend / RATE;
        let tone = turn.sin() + (turn * 2.0).sin() * 0.26 * force + (turn * 3.0).sin() * 0.09;
        let air = breath.run(noise.next(), hz * 2.0, 1.6).1;
        let puff = 0.06 + 0.22 * (-t / 0.045).exp();
        [(tone + air * puff) * held(t, hold, 0.075, 0.2); 2]
    })
}

/// Horns: they open up as they get louder.
fn brass(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let mut players = [-5.0, 0.5, 6.0].map(|off| {
        (
            Saw {
                at: (noise.next() + 1.0) * 0.5,
            },
            cents(hz, off),
        )
    });
    let (mut left, mut right) = (Filter::default(), Filter::default());
    stereo(hold + 0.3, |t| {
        let open = (t / 0.14).min(1.0) * (0.72 + 0.28 * (-t / 0.5).exp());
        let shade = hz * (1.1 + 4.5 * force * open) + 120.0;
        let x = players.each_mut().map(|(saw, at)| saw.next(*at));
        let level = held(t, hold, 0.08, 0.3) * 0.5;
        [
            left.run(x[0] + x[1] * 0.8, shade, 0.8).0 * level,
            right.run(x[2] + x[1] * 0.8, shade, 0.8).0 * level,
        ]
    })
}

/// A warm analogue synthesizer whose filter closes after each note starts.
fn synth(hz: f32, hold: f32, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let mut saws = [-8.0, 0.0, 7.0].map(|off| {
        (
            Saw {
                at: (noise.next() + 1.0) * 0.5,
            },
            cents(hz, off),
        )
    });
    let (mut left, mut right) = (Filter::default(), Filter::default());
    stereo(hold + 0.16, |t| {
        let shade = hz * 1.4 + 260.0 + 4_200.0 * force * (-t / 0.2).exp();
        let x = saws.each_mut().map(|(saw, at)| saw.next(*at));
        let level = held(t, hold, 0.004, 0.16) * (0.35 + 0.65 * (-t / 0.7).exp()) * 0.5;
        [
            left.run(x[0] + x[1] * 0.8, shade, 1.1).0 * level,
            right.run(x[2] + x[1] * 0.8, shade, 1.1).0 * level,
        ]
    })
}

fn marimba(hz: f32, force: f32) -> Vec<[f32; 2]> {
    let fall = (0.42 * (330.0 / hz).powf(0.5)).clamp(0.12, 0.8);
    let mut bar = Ring::new(hz, fall, 0.9);
    let mut ring = Ring::new(hz * 3.93, fall * 0.3, 0.32 * force);
    let mut knock = Ring::new((hz * 9.2).min(12_000.0), 0.02, 0.16 * force);
    stereo(fall * 5.0, |_| [bar.next() + ring.next() + knock.next(); 2])
}

/// A tone that falls, as a stretched skin does.
fn skin(from: f32, to: f32, drop: f32, fall: f32, t: f32) -> f32 {
    // The turns so far are the sum of a falling frequency.
    let turns = to * t + (from - to) * drop * (1.0 - (-t / drop).exp());
    (TAU * turns).sin() * (-t / fall).exp()
}

/// The pitch picks the drum, as in the usual table: 36 kick, 38 snare and so on.
fn drum(pitch: u8, force: f32, noise: &mut Noise) -> Vec<[f32; 2]> {
    let (mut a, mut b) = (Filter::default(), Filter::default());
    let mut hiss = move || noise.next();
    let one = |x: f32| [x; 2];
    match pitch {
        // A very big drum, far away.
        35 => stereo(1.5, |t| {
            let skin = skin(118.0, 52.0, 0.045, 0.34, t);
            let hit = a.run(hiss(), 420.0, 0.7).0 * (-t / 0.05).exp();
            one(skin * 0.55 + hit * 1.1)
        }),
        36 => stereo(0.42, |t| {
            let click = a.run(hiss(), 2_600.0, 0.7).0 * (-t / 0.004).exp();
            one(skin(150.0, 50.0, 0.028, 0.15, t) + click * 0.35 * force)
        }),
        // Snare, and the same with brushes.
        38 => stereo(0.34, |t| {
            let body = skin(240.0, 182.0, 0.02, 0.07, t) * 0.5;
            let wires = a.run(hiss(), 2_700.0, 0.6).1 * (-t / 0.085).exp();
            one(body + wires * 0.75)
        }),
        40 => stereo(0.3, |t| {
            let sweep = (t / 0.018).min(1.0) * (-t / 0.075).exp();
            one(a.run(hiss(), 3_900.0, 0.5).1 * sweep * 0.55)
        }),
        39 => stereo(0.3, |t| {
            let hands = [0.0, 0.011, 0.023]
                .iter()
                .filter(|at| t >= **at)
                .map(|at| (-(t - at) / 0.006).exp())
                .sum::<f32>();
            let tail = if t > 0.023 {
                (-(t - 0.023) / 0.06).exp() * 0.6
            } else {
                0.0
            };
            one(a.run(hiss(), 1_450.0, 1.3).1 * (hands + tail) * 0.8)
        }),
        41 | 43 | 45 | 47 | 48 | 50 => {
            let low = 62.0 * f32::from(pitch - 41).mul_add(0.085, 1.0);
            stereo(1.0, |t| {
                let hit = a.run(hiss(), 900.0, 0.7).0 * (-t / 0.02).exp();
                one(skin(low * 1.7, low, 0.045, 0.26, t) * 0.95 + hit * 0.5 * force)
            })
        }
        42 | 44 => stereo(0.09, |t| {
            one(a.run(hiss(), 7_800.0, 0.7).2 * (-t / 0.018).exp() * 0.62)
        }),
        46 => stereo(0.42, |t| {
            one(a.run(hiss(), 7_200.0, 0.7).2 * (-t / 0.11).exp() * 0.5)
        }),
        49 | 57 => stereo(2.4, |t| {
            let left = a.run(hiss(), 4_300.0, 0.6).2 * (-t / 0.6).exp();
            let right = b.run(hiss(), 4_600.0, 0.6).2 * (-t / 0.6).exp();
            [left * 0.3, right * 0.3]
        }),
        // A shaker, then a wooden click for all the others.
        54 | 69 | 70 | 82 => stereo(0.13, |t| {
            let move_ = (t / 0.03).min(1.0) * (-(t - 0.03).max(0.0) / 0.022).exp();
            one(a.run(hiss(), 6_200.0, 1.0).1 * move_ * 0.85)
        }),
        _ => stereo(0.12, |t| {
            one((TAU * 1_750.0 * t).sin() * (-t / 0.012).exp() * 0.5
                + (TAU * 870.0 * t).sin() * (-t / 0.02).exp() * 0.3)
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Instrument; 17] = [
        Instrument::Pad,
        Instrument::Pluck,
        Instrument::Bass,
        Instrument::Bell,
        Instrument::Lead,
        Instrument::Piano,
        Instrument::Keys,
        Instrument::Guitar,
        Instrument::ElectricGuitar,
        Instrument::Harp,
        Instrument::Strings,
        Instrument::Flute,
        Instrument::Brass,
        Instrument::Choir,
        Instrument::Synth,
        Instrument::Marimba,
        Instrument::Drums,
    ];

    /// The tone that is strongest near `hz`, in cents away from it.
    fn off(samples: &[[f32; 2]], hz: f32) -> f32 {
        let part = &samples[2_000..samples.len().min(24_000)];
        let strength = |hz: f32| {
            let (mut re, mut im) = (0f64, 0f64);
            for (n, ears) in part.iter().enumerate() {
                let turn = f64::from(TAU * hz / RATE) * n as f64;
                let x = f64::from(ears[0] + ears[1]);
                re += x * turn.cos();
                im += x * turn.sin();
            }
            re * re + im * im
        };
        (-40..=40)
            .map(|c| c as f32 * 2.0)
            .max_by(|a, b| strength(cents(hz, *a)).total_cmp(&strength(cents(hz, *b))))
            .unwrap()
    }

    #[test]
    fn every_instrument_is_in_tune() {
        for instrument in ALL {
            if instrument == Instrument::Drums {
                continue;
            }
            for pitch in [45, 60, 76] {
                let sound = play(instrument, pitch, 0.6, 0.8, 5);
                let off = off(&sound, crate::frequency(pitch));
                assert!(off.abs() <= 12.0, "{instrument:?} {pitch}: {off} cents");
            }
        }
    }

    #[test]
    fn notes_stay_in_bounds_and_end_quietly() {
        for instrument in ALL {
            for pitch in [24, 36, 38, 42, 49, 60, 84, 96] {
                for hold in [0.05, 0.5, 3.0] {
                    let sound = play(instrument, pitch, hold, 1.0, 9);
                    let peak = sound.iter().flatten().fold(0f32, |m, x| m.max(x.abs()));
                    assert!(peak.is_finite(), "{instrument:?} {pitch}");
                    assert!(
                        (0.02..3.0).contains(&peak),
                        "{instrument:?} {pitch}: {peak}"
                    );
                    let last = sound[sound.len() - 1];
                    assert!(last[0].abs() < 0.02, "{instrument:?} {pitch}: {last:?}");
                }
            }
        }
    }
}
