//! Camera motion measured from the picture itself, so it works for any drone,
//! with or without telemetry.
//!
//! Each frame is cut into overlapping blocks. Phase correlation gives the shift
//! of every textured block between two frames half a second apart, and a robust
//! similarity fit turns those shifts into pan, tilt, zoom and roll.
#![allow(clippy::float_arithmetic)] // picture measurement only, never sequence or source time

use std::sync::Arc;

use rustfft::{Fft, FftPlanner, num_complex::Complex};
use serde::{Deserialize, Serialize};

pub const WIDTH: usize = 320;
pub const HEIGHT: usize = 180;
pub const PIXELS: usize = WIDTH * HEIGHT;
const BLOCK: usize = 64;
const COLS: usize = 8;
const ROWS: usize = 5;
const BLOCKS: usize = COLS * ROWS;
/// A block needs at least this much contrast to be tracked.
const MIN_TEXTURE: f32 = 4.0;
/// Correlation peak over the noise around it.
const MIN_CONFIDENCE: f32 = 6.0;
/// Fewest agreeing blocks that still describe the whole picture.
const MIN_BLOCKS: usize = 6;

/// Motion of the camera around one moment. Values are hundredths of a percent
/// of the frame per second (`300` = 3 %/s); roll is hundredths of a degree per
/// second. Positive pan looks right, positive tilt looks up, positive zoom
/// moves in.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CameraMotion {
    pub pan: i32,
    pub tilt: i32,
    pub zoom: i32,
    pub roll: i32,
    /// How much the motion changes from one measurement to the next.
    pub jitter: u32,
}

/// What the tracker could say about one moment.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Track {
    Ok(CameraMotion),
    /// Too little detail to follow (fog, plain sky, calm water).
    Flat,
    /// Plenty of detail but no common motion: too fast or chaotic.
    Lost,
}

struct Spectra {
    blocks: Vec<Vec<Complex<f32>>>,
    texture: [f32; BLOCKS],
}

/// Follows frames that are pushed in order at an even spacing.
pub struct Tracker {
    forward: Arc<dyn Fft<f32>>,
    inverse: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    /// Spectra of up to `baseline` last frames, oldest first.
    recent: Vec<Spectra>,
    baseline: usize,
    seconds: f32,
}

#[derive(Clone, Copy, Debug)]
pub(crate) enum Pair {
    Ok {
        pan: f32,
        tilt: f32,
        zoom: f32,
        roll: f32,
    },
    Flat,
    Lost,
}

fn block_origin(index: usize) -> (usize, usize) {
    let (row, col) = (index / COLS, index % COLS);
    (
        col * (WIDTH - BLOCK) / (COLS - 1),
        row * (HEIGHT - BLOCK) / (ROWS - 1),
    )
}

fn transpose(block: &mut [Complex<f32>]) {
    for y in 0..BLOCK {
        for x in y + 1..BLOCK {
            block.swap(y * BLOCK + x, x * BLOCK + y);
        }
    }
}

/// Map `items` on a few threads, keeping their order.
pub(crate) fn in_parallel<T: Sync, R: Send>(
    items: &[T],
    work: impl Fn(usize, &T) -> R + Sync,
) -> Vec<R> {
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get().div_ceil(2));
    let size = items.len().div_ceil(threads).max(1);
    let work = &work;
    std::thread::scope(|scope| {
        let handles: Vec<_> = items
            .chunks(size)
            .enumerate()
            .map(|(part, chunk)| {
                scope.spawn(move || {
                    let first = part * size;
                    chunk
                        .iter()
                        .enumerate()
                        .map(|(i, item)| work(first + i, item))
                        .collect::<Vec<R>>()
                })
            })
            .collect();
        handles
            .into_iter()
            .flat_map(|h| match h.join() {
                Ok(part) => part,
                Err(panic) => std::panic::resume_unwind(panic),
            })
            .collect()
    })
}

fn median(values: &mut [f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(f32::total_cmp);
    values[values.len() / 2]
}

impl Tracker {
    /// `baseline` frames lie between the two pictures that are compared and
    /// span `seconds`.
    pub fn new(baseline: usize, seconds: f32) -> Self {
        let mut planner = FftPlanner::new();
        let hann = |i: usize| {
            let phase = std::f32::consts::TAU * i as f32 / (BLOCK - 1) as f32;
            0.5 - 0.5 * phase.cos()
        };
        let window = (0..BLOCK * BLOCK)
            .map(|i| hann(i / BLOCK) * hann(i % BLOCK))
            .collect();
        Self {
            forward: planner.plan_fft_forward(BLOCK),
            inverse: planner.plan_fft_inverse(BLOCK),
            window,
            recent: Vec::new(),
            baseline,
            seconds,
        }
    }

    /// Add the next gray frames, in order. For each one the result is the
    /// motion since the frame `baseline` steps earlier, once there is one.
    pub(crate) fn push(&mut self, frames: &[Vec<u8>]) -> Vec<Option<Pair>> {
        let before = self.recent.len();
        let now = in_parallel(frames, |_, frame| self.spectra(frame));
        self.recent.extend(now);
        let spectra = &self.recent;
        let pairs = in_parallel(&spectra[before..], |i, now| {
            let earlier = (before + i).checked_sub(self.baseline)?;
            Some(self.compare(&spectra[earlier], now))
        });
        let spare = self.recent.len().saturating_sub(self.baseline);
        self.recent.drain(..spare);
        pairs
    }

    /// How the camera moved from every first picture to the second one, which
    /// follows `seconds` later.
    pub(crate) fn across(&self, couples: &[(Vec<u8>, Vec<u8>)]) -> Vec<Pair> {
        in_parallel(couples, |_, (first, second)| {
            self.compare(&self.spectra(first), &self.spectra(second))
        })
    }

    /// How the camera moved between every two pictures that are `apart` steps
    /// from each other; `None` where the later one is missing.
    pub(crate) fn between(&self, frames: &[Vec<u8>], aparts: &[usize]) -> Vec<Vec<Option<Pair>>> {
        // The spectra of a whole film would fill the memory.
        const AT_ONCE: usize = 48;
        let reach = aparts.iter().copied().max().unwrap_or(0);
        let mut pairs = vec![Vec::with_capacity(frames.len()); aparts.len()];
        let mut spectra: Vec<Spectra> = Vec::new();
        for start in (0..frames.len()).step_by(AT_ONCE) {
            let here = AT_ONCE.min(frames.len() - start);
            let known = start + spectra.len();
            let until = (start + here + reach).min(frames.len());
            spectra.extend(in_parallel(&frames[known..until], |_, f| self.spectra(f)));
            for (apart, pairs) in aparts.iter().zip(&mut pairs) {
                pairs.extend(in_parallel(&spectra[..here], |i, now| {
                    spectra.get(i + apart).map(|then| self.compare(now, then))
                }));
            }
            spectra.drain(..here);
        }
        pairs
    }

    fn spectra(&self, frame: &[u8]) -> Spectra {
        let mut texture = [0f32; BLOCKS];
        let blocks = (0..BLOCKS)
            .map(|index| {
                let (x0, y0) = block_origin(index);
                let rows = (0..BLOCK).map(|y| {
                    let start = (y0 + y) * WIDTH + x0;
                    &frame[start..start + BLOCK]
                });
                let count = (BLOCK * BLOCK) as f32;
                let (mut sum, mut square) = (0f32, 0f32);
                for v in rows.clone().flatten() {
                    let v = f32::from(*v);
                    sum += v;
                    square += v * v;
                }
                let mean = sum / count;
                texture[index] = (square / count - mean * mean).max(0.0).sqrt();
                let mut block: Vec<Complex<f32>> = rows
                    .flatten()
                    .zip(&self.window)
                    .map(|(v, w)| Complex::new((f32::from(*v) - mean) * w, 0.0))
                    .collect();
                self.forward.process(&mut block);
                transpose(&mut block);
                self.forward.process(&mut block);
                block
            })
            .collect();
        Spectra { blocks, texture }
    }

    /// Shift of block `index` in pixels and how clear the match is.
    fn shift(&self, a: &[Complex<f32>], b: &[Complex<f32>]) -> (f32, f32, f32) {
        let mut cross: Vec<Complex<f32>> = a.iter().zip(b).map(|(a, b)| a.conj() * b).collect();
        let peak = cross
            .iter()
            .map(|c| c.norm_sqr())
            .fold(0f32, f32::max)
            .sqrt();
        let floor = 1e-3 * peak + 1e-9;
        for c in &mut cross {
            *c /= c.norm_sqr().sqrt() + floor;
        }
        self.inverse.process(&mut cross);
        transpose(&mut cross);
        self.inverse.process(&mut cross);
        let (mut best, mut at, mut sum, mut square) = (f32::MIN, 0, 0f32, 0f32);
        for (i, c) in cross.iter().enumerate() {
            sum += c.re;
            square += c.re * c.re;
            if c.re > best {
                (best, at) = (c.re, i);
            }
        }
        let count = cross.len() as f32;
        let deviation = (square / count - (sum / count).powi(2)).max(0.0).sqrt();
        let (py, px) = (at / BLOCK, at % BLOCK);
        let value = |x: usize, y: usize| cross[(y % BLOCK) * BLOCK + x % BLOCK].re;
        let refine = |low: f32, high: f32| {
            let curve = low - 2.0 * best + high;
            if curve.abs() > 1e-9 {
                0.5 * (low - high) / curve
            } else {
                0.0
            }
        };
        let wrap = |v: f32| {
            if v > (BLOCK / 2) as f32 {
                v - BLOCK as f32
            } else {
                v
            }
        };
        let dx = px as f32 + refine(value(px + BLOCK - 1, py), value(px + 1, py));
        let dy = py as f32 + refine(value(px, py + BLOCK - 1), value(px, py + 1));
        (wrap(dx), wrap(dy), best / (deviation + 1e-9))
    }

    fn compare(&self, before: &Spectra, now: &Spectra) -> Pair {
        struct Vote {
            x: f32,
            y: f32,
            dx: f32,
            dy: f32,
            weight: f32,
        }
        let mut votes = Vec::with_capacity(BLOCKS);
        let mut textured = 0;
        for index in 0..BLOCKS {
            if before.texture[index].min(now.texture[index]) <= MIN_TEXTURE {
                continue;
            }
            textured += 1;
            let (dx, dy, confidence) = self.shift(&before.blocks[index], &now.blocks[index]);
            if confidence > MIN_CONFIDENCE {
                let (x0, y0) = block_origin(index);
                let half =
                    |origin: usize, size: usize| (origin + BLOCK / 2) as f32 - (size / 2) as f32;
                votes.push(Vote {
                    x: half(x0, WIDTH),
                    y: half(y0, HEIGHT),
                    dx,
                    dy,
                    weight: 1.0,
                });
            }
        }
        if textured < MIN_BLOCKS {
            return Pair::Flat;
        }
        if votes.len() < MIN_BLOCKS || votes.len() * 3 < textured {
            return Pair::Lost;
        }
        let (mut tx, mut ty, mut scale, mut turn) = (0f32, 0f32, 0f32, 0f32);
        let mut typical = 0f32;
        for _ in 0..6 {
            let sum = |f: &dyn Fn(&Vote) -> f32| votes.iter().map(|v| v.weight * f(v)).sum::<f32>();
            let total = sum(&|_| 1.0).max(1e-6);
            let (cx, cy) = (sum(&|v| v.x) / total, sum(&|v| v.y) / total);
            let (mx, my) = (sum(&|v| v.dx) / total, sum(&|v| v.dy) / total);
            let spread = sum(&|v| (v.x - cx).powi(2) + (v.y - cy).powi(2)).max(1e-6);
            scale = sum(&|v| (v.x - cx) * (v.dx - mx) + (v.y - cy) * (v.dy - my)) / spread;
            turn = sum(&|v| (v.x - cx) * (v.dy - my) - (v.y - cy) * (v.dx - mx)) / spread;
            tx = mx - scale * cx + turn * cy;
            ty = my - scale * cy - turn * cx;
            let error = |v: &Vote| {
                let ex = tx + scale * v.x - turn * v.y - v.dx;
                let ey = ty + scale * v.y + turn * v.x - v.dy;
                ex.hypot(ey)
            };
            let mut errors: Vec<f32> = votes.iter().map(error).collect();
            let weights: Vec<f32> = {
                let list = errors.clone();
                typical = median(&mut errors);
                let limit = (typical * 1.5).max(0.3);
                list.iter()
                    .map(|e| 1.0 / (1.0 + (e / limit).powi(2)))
                    .collect()
            };
            for (vote, weight) in votes.iter_mut().zip(weights) {
                vote.weight = weight;
            }
        }
        // Blocks that all point somewhere else are not one camera move.
        if typical > 4.0 {
            return Pair::Lost;
        }
        let percent = |v: f32| v / self.seconds * 10_000.0;
        Pair::Ok {
            // The picture moves against the camera.
            pan: -percent(tx / WIDTH as f32),
            tilt: percent(ty / HEIGHT as f32),
            zoom: percent(scale),
            roll: turn.to_degrees() / self.seconds * 100.0,
        }
    }
}

/// Combine the pair measurements around one moment.
pub(crate) fn summarize(pairs: &[Pair]) -> Track {
    let ok: Vec<[f32; 4]> = pairs
        .iter()
        .filter_map(|p| match p {
            Pair::Ok {
                pan,
                tilt,
                zoom,
                roll,
            } => Some([*pan, *tilt, *zoom, *roll]),
            _ => None,
        })
        .collect();
    if ok.is_empty() || ok.len() * 2 < pairs.len() {
        let flat = pairs.iter().filter(|p| matches!(p, Pair::Flat)).count();
        return if flat * 2 >= pairs.len() {
            Track::Flat
        } else {
            Track::Lost
        };
    }
    let middle = |axis: usize| {
        let mut values: Vec<f32> = ok.iter().map(|v| v[axis]).collect();
        median(&mut values).round() as i32
    };
    let mut steps: Vec<f32> = ok
        .windows(2)
        .flat_map(|w| [(w[1][0] - w[0][0]).abs(), (w[1][1] - w[0][1]).abs()])
        .collect();
    Track::Ok(CameraMotion {
        pan: middle(0),
        tilt: middle(1),
        zoom: middle(2),
        roll: middle(3),
        jitter: median(&mut steps).round() as u32,
    })
}
