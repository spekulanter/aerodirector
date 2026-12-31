//! What a finished film is made of: where its shots begin, how one becomes the
//! next, how the camera moves and how bright and colourful the pictures are.
//! This is how the app learns from films a person cut by hand.
//!
//! A hard cut is one step between two frames that is much larger than the steps
//! around it. A blend is a straight mix: a quarter, a half and three quarters
//! of the way the picture is that share of its two ends. Slow blends of similar
//! places are found by the camera: before and after them it can be followed,
//! across them it cannot.
#![allow(clippy::float_arithmetic)] // picture measurement only, never sequence or source time

use crate::{
    CANCELLED, Ffmpeg, FrameRate,
    motion::{self, Pair, Tracker, in_parallel, summarize},
    shots::{ShotKind, edge_speed, kind_of},
    stream_frames,
};
use aero_media::runner::background_command;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// The longest film that is read, in seconds.
pub const LONGEST_FILM: u32 = 1200;

/// How one shot becomes the next.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Change {
    #[default]
    Hard,
    /// One picture melts into the other.
    Blend,
    /// Through black.
    Black,
    /// A quick zoom or whip carries over the cut.
    Dash,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FinishedShot {
    pub from_ms: u32,
    pub ms: u32,
    /// How the shot comes in; the first one has a hard one.
    pub change: Change,
    pub change_ms: u32,
    pub kind: ShotKind,
    /// Speed at the picture edge, hundredths of a percent of the frame per second.
    pub speed: u32,
    /// Mean brightness, 0 to 255.
    pub light: u8,
    /// Positive for red and yellow light, negative for blue.
    pub warmth: i16,
    /// Mean strength of colour, 0 to 128.
    pub colour: u8,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Finished {
    pub ms: u32,
    pub shots: Vec<FinishedShot>,
    pub fade_in_ms: u32,
    pub fade_out_ms: u32,
    /// Black bars above and below together, in thousandths of the height.
    pub bars: u16,
}

/// Small picture: light in 64 x 36 and two tints in 32 x 18.
const SMALL_W: usize = motion::WIDTH / 5;
const SMALL_H: usize = motion::HEIGHT / 5;
const SMALL: usize = SMALL_W * SMALL_H;
const TINT: usize = SMALL / 4;
const FEATURE: usize = SMALL + 2 * TINT;
/// Every so many frames one is kept large enough to follow the camera.
const KEEP: usize = 5;
/// Half lengths of blends that are tried, in frames.
const HALVES: [usize; 12] = [3, 5, 7, 10, 12, 15, 18, 23, 30, 38, 45, 60];
/// Two ends of a blend differ at least this much (squared levels per value).
const DIFFERENT: f32 = 50.0;
/// Kept frames in one second.
const SECOND: usize = 6;

#[derive(Default)]
struct Reader {
    small: Vec<u8>,
    kept: Vec<Vec<u8>>,
    /// Dark rows above and below.
    dark: Vec<u16>,
    count: usize,
}

impl Reader {
    /// A frame as `yuv420p`, `motion::WIDTH` x `motion::HEIGHT`.
    fn push(&mut self, frame: &[u8]) {
        let (light, tints) = frame.split_at(motion::PIXELS);
        let average = |plane: &[u8], wide: usize, out: &mut Vec<u8>, rows: usize, cols: usize| {
            for y in 0..rows {
                for x in 0..cols {
                    let sum: u32 = (0..5)
                        .flat_map(|dy| {
                            let start = (y * 5 + dy) * wide + x * 5;
                            &plane[start..start + 5]
                        })
                        .map(|v| u32::from(*v))
                        .sum();
                    out.push(u8::try_from((sum + 12) / 25).unwrap_or(u8::MAX));
                }
            }
        };
        average(light, motion::WIDTH, &mut self.small, SMALL_H, SMALL_W);
        for tint in tints.chunks(motion::PIXELS / 4) {
            average(
                tint,
                motion::WIDTH / 2,
                &mut self.small,
                SMALL_H / 2,
                SMALL_W / 2,
            );
        }
        if self.count.is_multiple_of(KEEP) {
            let black = |row: &&[u8]| row.iter().all(|v| *v < 26);
            let above = light.chunks(motion::WIDTH).take_while(black).count();
            let below = light.chunks(motion::WIDTH).rev().take_while(black).count();
            // A black picture says nothing about bars.
            if above + below < motion::HEIGHT / 2 {
                let both = above.min(below) * 2;
                self.dark.push(u16::try_from(both).unwrap_or(0));
            }
            self.kept.push(light.to_vec());
        }
        self.count += 1;
    }

    fn feature(&self, t: usize) -> &[u8] {
        &self.small[t * FEATURE..(t + 1) * FEATURE]
    }

    /// Mean squared difference of two frames.
    fn apart(&self, a: usize, b: usize) -> f32 {
        let sum: u32 = self
            .feature(a)
            .iter()
            .zip(self.feature(b))
            .map(|(a, b)| u32::from(a.abs_diff(*b)).pow(2))
            .sum();
        sum as f32 / SMALL as f32
    }

    /// The same between a frame and a mix of two others, `share` percent of `b`.
    fn off_mix(&self, frame: usize, a: usize, b: usize, share: i32) -> f32 {
        let sum: i64 = self
            .feature(frame)
            .iter()
            .zip(self.feature(a))
            .zip(self.feature(b))
            .map(|((m, a), b)| {
                let mix = i32::from(*a) * (100 - share) + i32::from(*b) * share;
                i64::from((i32::from(*m) * 100 - mix).pow(2))
            })
            .sum();
        sum as f32 / 10_000.0 / SMALL as f32
    }

    /// Mean light above black, which is 16 in video.
    fn light(&self, t: usize) -> f32 {
        let light = &self.feature(t)[..SMALL];
        let sum: u32 = light.iter().map(|v| u32::from(v.saturating_sub(16))).sum();
        sum as f32 / SMALL as f32
    }

    /// Mean change of light from the frame before.
    fn step(&self, t: usize) -> f32 {
        let sum: u32 = self.feature(t)[..SMALL]
            .iter()
            .zip(&self.feature(t - 1)[..SMALL])
            .map(|(a, b)| u32::from(a.abs_diff(*b)))
            .sum();
        sum as f32 / SMALL as f32
    }
}

/// A place where one shot becomes another, in frames.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Found {
    /// First frame of the change; the first frame of the new shot when it is hard.
    from: usize,
    /// Frames from one picture alone to the other alone.
    long: usize,
    change: Change,
}

fn middle(values: &mut [f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(f32::total_cmp);
    values[values.len() / 2]
}

/// Steps much larger than those around them.
fn hard_cuts(steps: &[f32]) -> Vec<Found> {
    let count = steps.len();
    let around = |t: usize, near: usize, far: usize| {
        let before = t.saturating_sub(far).max(1)..t.saturating_sub(near).max(1);
        let after = (t + near + 1).min(count)..(t + far + 1).min(count);
        steps[before]
            .iter()
            .chain(&steps[after])
            .copied()
            .collect::<Vec<f32>>()
    };
    let mut found: Vec<Found> = Vec::new();
    for t in 2..count.saturating_sub(2) {
        let step = steps[t];
        let near = middle(&mut around(t, 1, 6));
        let highest = around(t, 0, 6).into_iter().fold(0f32, f32::max);
        // A camera held in the hand makes large steps all the time.
        let alone = step >= near * 3.2 || step > 30.0 && step >= highest * 2.2;
        if step < 5.0 || step < highest || !alone {
            continue;
        }
        // Much faster around the cut than a second away from it.
        let usual = middle(&mut around(t, 15, 45));
        let dash = near > 2.5 && near > usual * 2.5;
        let new = Found {
            from: t,
            long: 0,
            change: if dash { Change::Dash } else { Change::Hard },
        };
        if let Some(last) = found.last_mut()
            && t - last.from < 12
        {
            // Two alike are the halves of one zoom or whip. Next to a real cut
            // a small jump is only movement.
            let before = steps[last.from];
            if step > before * 2.5 {
                *last = new;
            } else if step * 2.5 > before {
                last.change = Change::Dash;
                last.long = t - last.from;
            }
            continue;
        }
        found.push(new);
    }
    found
}

/// What a straight mix leaves unexplained (0 is a perfect blend), the half
/// length of the blend and how far apart its two ends are.
type Mix = (f32, usize, f32);

/// How well every moment is the middle of a blend.
fn blends(reader: &Reader) -> Vec<Mix> {
    let moments: Vec<usize> = (0..reader.count).collect();
    in_parallel(&moments, |_, &t| {
        let mut best = (1f32, 0, 0f32);
        for half in HALVES {
            if t < half || t + half >= reader.count {
                break;
            }
            let (a, b) = (t - half, t + half);
            let ends = reader.apart(a, b);
            if ends < DIFFERENT {
                continue;
            }
            let mut worst = 0f32;
            for at in [half / 2, half, half * 2 - half / 2] {
                let share = i32::try_from(at * 100 / (2 * half)).unwrap_or(50);
                let left = reader.off_mix(a + at, a, b, share);
                let alone = reader.apart(a + at, a).min(reader.apart(a + at, b));
                worst = worst.max((left + 1.0) / (alone + 1.0));
                if worst >= best.0 {
                    break;
                }
            }
            if worst < best.0 {
                best = (worst, half, ends);
            }
        }
        best
    })
}

/// Where the film is dark from the start and until the end, in frames: the
/// lengths of the fades.
fn fades(light: &[f32]) -> (usize, usize) {
    let rise = |light: &mut dyn Iterator<Item = f32>| -> usize {
        let all: Vec<f32> = light.take(300).collect();
        if all.first().is_none_or(|l| *l > DARK) {
            return 0;
        }
        // Until the light no longer grows by itself.
        (0..all.len())
            .find(|t| {
                let later = all.get(t + 8).copied().unwrap_or(0.0);
                all[*t] > DARK * 3.0 && later < all[*t] * 1.04 + 1.0
            })
            .unwrap_or(0)
    };
    (
        rise(&mut light.iter().copied()),
        rise(&mut light.iter().rev().copied()),
    )
}

/// Mean light of a picture that is black to the eye.
const DARK: f32 = 4.0;

/// How much more the picture changes across a blend than next to it, `reach`
/// frames around its two ends.
fn stands_out(reader: &Reader, t: usize, half: usize, reach: usize) -> f32 {
    let last = reader.count - 1;
    let wide = half + reach;
    let at = |back: usize| t.saturating_sub(back);
    let on = |ahead: usize| (t + ahead).min(last);
    let across = reader.apart(at(wide), on(wide));
    let beside = reader
        .apart(at(3 * wide), at(wide))
        .max(reader.apart(on(wide), on(3 * wide)));
    (across + 20.0) / (beside + 20.0)
}

/// The camera can be followed before and after this moment, but not across it.
fn breaks_off(pairs: &[Option<Pair>], t: usize) -> bool {
    let lost = |k: Option<usize>| {
        k.and_then(|k| pairs.get(k).copied().flatten())
            .is_some_and(|p| matches!(p, Pair::Lost))
    };
    // The pair that starts half a second before `t` ends half a second after.
    let middle = (t / KEEP).checked_sub(SECOND / 2);
    let Some(middle) = middle else { return false };
    let across = (0..5).any(|d| lost((middle + d).checked_sub(2)));
    let beside = (0..4)
        .filter(|d| lost(middle.checked_sub(5 + d)) || lost(Some(middle + 5 + d)))
        .count();
    across && beside <= 1
}

/// A moment that looks like the middle of a blend, given what is known of it.
fn is_blend(reader: &Reader, pairs: &[Option<Pair>], t: usize, (left, half, ends): Mix) -> bool {
    if half == 0 || left > 0.4 {
        return false;
    }
    let (near, far) = (
        stands_out(reader, t, half, 10),
        stands_out(reader, t, half, 20),
    );
    (left < 0.15 && ends > 200.0 && near > 1.2)
        || (left < 0.24 && near.max(far) > 1.5)
        || (left < 0.36 && near.min(far) > 2.5)
        || (near.max(far) > 1.25 && breaks_off(pairs, t))
}

/// Frames from one picture alone to the other alone, and the first of them:
/// how far the picture has gone from one end to the other.
fn length_of(reader: &Reader, t: usize, half: usize) -> (usize, usize) {
    let wide = (half * 2).clamp(12, 60);
    let (a, b) = (t.saturating_sub(wide), (t + wide).min(reader.count - 1));
    let (first, last) = (reader.feature(a), reader.feature(b));
    let way: f32 = reader.apart(a, b) * SMALL as f32;
    let share = |t: usize| {
        let sum: i64 = reader
            .feature(t)
            .iter()
            .zip(first)
            .zip(last)
            .map(|((m, a), b)| {
                i64::from(i32::from(*m) - i32::from(*a)) * i64::from(i32::from(*b) - i32::from(*a))
            })
            .sum();
        sum as f32 / way.max(1.0)
    };
    let from = (a..=t).rev().find(|t| share(*t) < 0.15).unwrap_or(a);
    let to = (t..=b).find(|t| share(*t) > 0.85).unwrap_or(b);
    // A straight mix does seven tenths of its way between these two.
    let long = ((to - from) * 10 / 7).clamp(2, 2 * wide);
    (t.saturating_sub(long / 2), long)
}

/// Every change of a shot inside the film, in order.
fn changes(
    reader: &Reader,
    (close, wide): (&[Option<Pair>], &[Option<Pair>]),
    fades: (usize, usize),
) -> Vec<Found> {
    let count = reader.count;
    let mut steps = vec![0f32; count.min(1)];
    steps.extend((1..count).map(|t| reader.step(t)));
    let mut found = hard_cuts(&steps);
    // A jump inside one view, where the camera is still followed, is no cut.
    found.retain(|f| {
        let across = close.get((f.from - 1) / KEEP).copied().flatten();
        steps[f.from] > 14.0 || !matches!(across, Some(Pair::Ok { .. }))
    });
    let scores = blends(reader);
    let mut order: Vec<usize> = (0..count)
        .filter(|t| {
            // Only the best moment of its neighbourhood.
            let near = t.saturating_sub(12)..(t + 13).min(count);
            scores[*t].0 < 1.0 && !scores[near].iter().any(|s| s.0 < scores[*t].0)
        })
        .collect();
    order.sort_by(|a, b| scores[*a].0.total_cmp(&scores[*b].0));
    for t in order {
        let free = found
            .iter()
            .all(|f| f.from > t + 20 || f.from + f.long + 20 < t);
        if free && is_blend(reader, wide, t, scores[t]) {
            let (from, long) = length_of(reader, t, scores[t].1);
            found.push(Found {
                from,
                long,
                change: Change::Blend,
            });
        }
    }
    // What is left is neither a step nor a mix: the picture rushes from one
    // place into the other.
    let places: Vec<usize> = (SECOND..reader.kept.len().saturating_sub(SECOND))
        .map(|k| k * KEEP)
        .filter(|t| breaks_off(wide, *t))
        .collect();
    for run in places.chunk_by(|a, b| b - a <= 2 * KEEP) {
        let t = usize::midpoint(run[0], run[run.len() - 1]);
        let free = found
            .iter()
            .all(|f| f.from > t + 25 || f.from + f.long + 25 < t);
        let apart = stands_out(reader, t, 8, 10).min(stands_out(reader, t, 8, 20));
        if !free || apart < 2.0 {
            continue;
        }
        let around = |from: usize, to: usize| {
            let to = to.min(count);
            middle(&mut steps[from.min(to)..to].to_vec())
        };
        let usual = around(t.saturating_sub(60), t.saturating_sub(20)).max(around(t + 20, t + 60));
        found.push(Found {
            from: t.saturating_sub(8),
            long: 16,
            change: if around(t.saturating_sub(8), t + 8) > usual * 2.0 {
                Change::Dash
            } else {
                Change::Blend
            },
        });
    }
    found.sort_by_key(|f| f.from);
    found
        .retain(|f| f.from + f.long / 2 > fades.0 + 8 && f.from + f.long / 2 + fades.1 + 8 < count);
    through_black(reader, fades, &mut found);
    found
}

/// Out into black and in from black again is one change, whatever the steps and
/// mixes inside it looked like.
fn through_black(reader: &Reader, fades: (usize, usize), found: &mut Vec<Found>) {
    let light: Vec<f32> = (0..reader.count).map(|t| reader.light(t)).collect();
    let dark: Vec<usize> = (fades.0 + 8..reader.count.saturating_sub(fades.1 + 8))
        .filter(|t| light[*t] < DARK * 1.5)
        .collect();
    for run in dark.chunk_by(|a, b| b - a <= 2) {
        let (first, last) = (run[0], run[run.len() - 1]);
        // As far as the light still falls or grows on both sides.
        let mut from = first;
        while from > 6 && first - from < 90 && light[from - 6] > light[from] * 1.05 + 0.5 {
            from -= 1;
        }
        let mut to = last;
        while to + 6 < light.len() && to - last < 90 && light[to + 6] > light[to] * 1.05 + 0.5 {
            to += 1;
        }
        // A night view is dark, too, but it does not come out of anything.
        if light[from].min(light[to]) < DARK * 4.0 || to - from > 150 {
            continue;
        }
        found.retain(|f| f.from + f.long < from || f.from > to);
        found.push(Found {
            from,
            long: to - from,
            change: Change::Black,
        });
    }
    found.sort_by_key(|f| f.from);
}

/// Read a finished film. `rate` is its frame rate.
pub fn read_finished(film: &Path, rate: FrameRate, ffmpeg: Ffmpeg) -> Result<Finished, String> {
    // Up to 31 frames a second are enough to see every cut.
    let step = u64::from(rate.num)
        .div_ceil(31 * u64::from(rate.den))
        .max(1);
    let most = usize::try_from(rate.frames_for_seconds(LONGEST_FILM) / step).unwrap_or(0);
    let filter = format!(
        "select=not(mod(n\\,{step})),scale={}:{}:flags=area,format=yuv420p",
        motion::WIDTH,
        motion::HEIGHT
    );
    let mut reader = Reader::default();
    stream_frames(
        background_command(ffmpeg.program)
            .args(["-v", "error", "-nostdin", "-hwaccel", "auto"])
            .args(["-protocol_whitelist", "file", "-i"])
            .arg(film)
            .args(["-map", "0:v:0", "-vf", &filter])
            .args(["-frames:v", &most.to_string()])
            .args(["-fps_mode", "passthrough", "-f", "rawvideo"])
            .args(["-pix_fmt", "yuv420p", "-"]),
        ffmpeg,
        motion::PIXELS * 3 / 2,
        |frame| reader.push(frame),
    )?;
    if ffmpeg.cancelled() {
        return Err(CANCELLED.into());
    }
    if reader.count < 48 {
        return Err("the film is too short to learn from".into());
    }
    Ok(understand(reader, &|frames| {
        u32::try_from(
            frames as u64 * step * 1000 * u64::from(rate.den) / u64::from(rate.num).max(1),
        )
        .unwrap_or(u32::MAX)
    }))
}

/// What the frames tell; `ms` is how long so many of them last.
fn understand(reader: Reader, ms: &dyn Fn(usize) -> u32) -> Finished {
    let micros = KEEP as u64 * u64::from(ms(1000));
    let seconds = std::time::Duration::from_micros(micros).as_secs_f32();
    let tracker = Tracker::new(1, seconds);
    let light: Vec<f32> = (0..reader.count).map(|t| reader.light(t)).collect();
    let fades = fades(&light);
    let pairs = tracker.between(&reader.kept, &[1, SECOND]);
    let changes = changes(&reader, (&pairs[0], &pairs[1]), fades);
    let mut shots = Vec::with_capacity(changes.len() + 1);
    let first = Found {
        from: 0,
        long: 0,
        change: Change::Hard,
    };
    let starts: Vec<Found> = std::iter::once(first).chain(changes).collect();
    for (i, start) in starts.iter().enumerate() {
        // The shot belongs to the moment its picture has taken over.
        let at = |f: &Found| f.from + f.long / 2;
        let (from, to) = (at(start), starts.get(i + 1).map_or(reader.count, at));
        let alone = start.from + start.long..starts.get(i + 1).map_or(reader.count, |f| f.from);
        let inside: Vec<Pair> = (alone.start.div_ceil(KEEP)..(alone.end / KEEP).saturating_sub(1))
            .filter_map(|k| pairs[0].get(k).copied().flatten())
            .collect();
        let track = summarize(&inside);
        let seen: Vec<usize> = (from..to).step_by(KEEP).collect();
        let mean = |value: &dyn Fn(&[u8]) -> f32| {
            seen.iter().map(|t| value(reader.feature(*t))).sum::<f32>() / seen.len().max(1) as f32
        };
        let tint = |f: &[u8], plane: usize| -> f32 {
            let start = SMALL + plane * TINT;
            f[start..start + TINT]
                .iter()
                .map(|v| f32::from(*v) - 128.0)
                .sum::<f32>()
                / TINT as f32
        };
        let strength = |f: &[u8]| -> f32 {
            let (blue, red) = f[SMALL..].split_at(TINT);
            blue.iter()
                .zip(red)
                .map(|(b, r)| (f32::from(*b) - 128.0).hypot(f32::from(*r) - 128.0))
                .sum::<f32>()
                / TINT as f32
        };
        shots.push(FinishedShot {
            from_ms: ms(from),
            ms: ms(to) - ms(from),
            change: start.change,
            change_ms: ms(start.long),
            kind: kind_of(track),
            speed: match track {
                motion::Track::Ok(m) => edge_speed(m).unsigned_abs(),
                _ => 0,
            },
            light: mean(&|f| f[..SMALL].iter().map(|v| f32::from(*v)).sum::<f32>() / SMALL as f32)
                as u8,
            warmth: mean(&|f| tint(f, 1) - tint(f, 0)) as i16,
            colour: mean(&strength) as u8,
        });
    }
    let mut dark = reader.dark;
    dark.sort_unstable();
    Finished {
        ms: ms(reader.count),
        shots,
        fade_in_ms: ms(fades.0),
        fade_out_ms: ms(fades.1),
        bars: dark.get(dark.len() / 10).map_or(0, |rows| {
            u16::try_from(usize::from(*rows) * 1000 / motion::HEIGHT).unwrap_or(0)
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A landscape of its own: rough ground under a brighter sky.
    struct Land(Vec<u8>);

    const WIDE: usize = 1024;

    impl Land {
        fn new(seed: u32) -> Self {
            let mut state = seed.wrapping_mul(0x9E37_79B9) | 1;
            let mut dice = || {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                (state >> 24) as u8
            };
            let base = 40 + (seed * 47 % 60) as u8;
            let blocks: Vec<u8> = (0..WIDE / 64 * WIDE / 64).map(|_| dice() / 3).collect();
            let fine: Vec<u8> = (0..WIDE / 4 * WIDE / 4).map(|_| dice() / 12).collect();
            let at = |x: usize, y: usize| {
                let sky = if (y / 64 + seed as usize).is_multiple_of(3) {
                    50
                } else {
                    0
                };
                base + blocks[y / 64 * (WIDE / 64) + x / 64]
                    + fine[y / 4 * (WIDE / 4) + x / 4]
                    + sky
            };
            Self((0..WIDE * WIDE).map(|i| at(i % WIDE, i / WIDE)).collect())
        }

        /// The view of a camera that slides to the side.
        fn seen(&self, t: usize) -> Vec<f32> {
            let x0 = 40 + t;
            (0..motion::PIXELS)
                .map(|i| {
                    let (x, y) = (i % motion::WIDTH + x0, i / motion::WIDTH + 100);
                    f32::from(self.0[y * WIDE + x])
                })
                .collect()
        }
    }

    fn put(reader: &mut Reader, light: &[f32], brightness: f32) {
        let mut frame: Vec<u8> = light
            .iter()
            .map(|v| (16.0 + (v - 16.0) * brightness) as u8)
            .collect();
        frame.resize(motion::PIXELS * 3 / 2, 128);
        reader.push(&frame);
    }

    #[test]
    fn cuts_blends_and_black_are_told_apart() {
        let lands: Vec<Land> = (1..6).map(Land::new).collect();
        let mut reader = Reader::default();
        // Hard at 100, a blend from 200 to 230, black from 330 to 350, out at the end.
        for t in 0..460 {
            let seen = match t {
                0..100 => lands[0].seen(t),
                100..200 => lands[1].seen(t),
                200..230 => {
                    let share = (t - 200) as f32 / 30.0;
                    let (from, to) = (lands[1].seen(t), lands[2].seen(t));
                    from.iter()
                        .zip(&to)
                        .map(|(a, b)| a * (1.0 - share) + b * share)
                        .collect()
                }
                230..340 => lands[2].seen(t),
                _ => lands[3].seen(t),
            };
            let brightness = match t {
                330..350 => (t as f32 - 340.0).abs() / 10.0,
                420.. => (460 - t) as f32 / 40.0,
                _ => 1.0,
            };
            put(&mut reader, &seen, brightness);
        }
        let film = understand(reader, &|frames| frames as u32 * 40);
        let found: Vec<(Change, u32)> = film
            .shots
            .iter()
            .skip(1)
            .map(|s| (s.change, s.from_ms / 40))
            .collect();
        assert_eq!(
            found.iter().map(|f| f.0).collect::<Vec<_>>(),
            [Change::Hard, Change::Blend, Change::Black],
            "{found:?}"
        );
        for ((_, at), wanted) in found.iter().zip([100, 215, 340]) {
            assert!(at.abs_diff(wanted) <= 4, "{found:?}");
        }
        assert!((800..1600).contains(&film.shots[2].change_ms), "{film:?}");
        assert!((1200..2000).contains(&film.fade_out_ms), "{film:?}");
        assert_eq!((film.fade_in_ms, film.bars), (0, 0));
        assert_eq!(film.shots.iter().map(|s| s.ms).sum::<u32>(), film.ms);
        assert!(film.shots.iter().all(|s| s.speed > 0), "{film:?}");
    }

    #[test]
    fn a_moving_camera_makes_no_cuts() {
        let land = Land::new(9);
        let mut reader = Reader::default();
        for t in 0..400 {
            put(&mut reader, &land.seen(t), 1.0);
        }
        let film = understand(reader, &|frames| frames as u32 * 40);
        assert_eq!(film.shots.len(), 1, "{film:?}");
    }
}
