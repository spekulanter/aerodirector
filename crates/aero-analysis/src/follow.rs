//! Follows a place in the picture while the camera moves, so that a mark can
//! stay on a house or a road.
//!
//! Between neighbouring frames many small corners are followed; those around
//! the place say how it moved, grew and turned. Then the place itself is
//! compared with how it looked where it was marked, which keeps small errors
//! from adding up.
#![allow(
    clippy::float_arithmetic,
    reason = "places in the picture, never sequence or source time"
)]

use crate::{Ffmpeg, FrameRate, motion::in_parallel, stream_frames};
use aero_media::runner::quiet_command;
use std::path::Path;

/// Width the frames are looked at; the height follows the picture.
const WIDTH: usize = 640;
/// More frames than this are not looked at in one go: about half a minute.
const MOST_FRAMES: usize = 900;
const LEVELS: usize = 4;
/// Pixels between the corners that are followed.
const CELL: usize = 24;
/// Half the window in which a corner is compared.
const CORNER: isize = 5;
/// Least contrast of a corner in both directions.
const CONTRAST: f32 = 3.0;
/// Half the window in which the place itself is compared.
const PATCH: isize = 15;

/// How places of one mark belong together.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Together {
    /// Each is followed on its own.
    Apart,
    /// The first is followed, the others keep their distance.
    Beside,
    /// Their middle is followed, and they grow with the picture.
    Scaled,
}

/// Where the places are in one frame, in parts of the width and the height.
#[derive(Clone, Debug, PartialEq)]
pub struct Seen {
    pub frame: u64,
    pub places: Vec<(f32, f32)>,
    /// How much bigger the picture is there than in the frame of the mark.
    pub zoom: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Followed {
    pub seen: Vec<Seen>,
    /// Percent of the frames with enough detail around the places.
    pub sure: u8,
}

/// The places in one frame and how much bigger they look.
type Whereabouts = (Vec<(f32, f32)>, f32);

struct Level {
    width: usize,
    height: usize,
    pixels: Vec<u8>,
}

impl Level {
    fn at(&self, x: f32, y: f32) -> f32 {
        let x = x.clamp(0.0, (self.width - 1) as f32 - 0.001);
        let y = y.clamp(0.0, (self.height - 1) as f32 - 0.001);
        let (left, top) = (x as usize, y as usize);
        let (fx, fy) = (x - left as f32, y - top as f32);
        let i = top * self.width + left;
        let p = |i: usize| f32::from(self.pixels[i]);
        let upper = p(i) + (p(i + 1) - p(i)) * fx;
        let lower = p(i + self.width) + (p(i + self.width + 1) - p(i + self.width)) * fx;
        upper + (lower - upper) * fy
    }

    /// A square of values `side` wide whose left upper one is at `x`, `y`.
    fn window(&self, x: f32, y: f32, side: usize, out: &mut [f32]) {
        let far = side as f32 + 1.0;
        if x < 0.0 || y < 0.0 || x + far >= self.width as f32 || y + far >= self.height as f32 {
            for (i, value) in out.iter_mut().enumerate() {
                *value = self.at(x + (i % side) as f32, y + (i / side) as f32);
            }
            return;
        }
        let (left, top) = (x as usize, y as usize);
        let (fx, fy) = (x - left as f32, y - top as f32);
        let [a, b, c, d] = [
            (1.0 - fx) * (1.0 - fy),
            fx * (1.0 - fy),
            (1.0 - fx) * fy,
            fx * fy,
        ];
        for (row, line) in out.chunks_exact_mut(side).enumerate() {
            let start = (top + row) * self.width + left;
            let upper = &self.pixels[start..=start + side];
            let lower = &self.pixels[start + self.width..=start + self.width + side];
            for (i, value) in line.iter_mut().enumerate() {
                *value = a * f32::from(upper[i])
                    + b * f32::from(upper[i + 1])
                    + c * f32::from(lower[i])
                    + d * f32::from(lower[i + 1]);
            }
        }
    }

    fn contains(&self, (x, y): (f32, f32), margin: f32) -> bool {
        x >= margin
            && y >= margin
            && x <= (self.width - 1) as f32 - margin
            && y <= (self.height - 1) as f32 - margin
    }
}

/// One frame and smaller copies of it.
struct Picture(Vec<Level>);

impl Picture {
    fn new(pixels: Vec<u8>, width: usize, height: usize) -> Self {
        let mut levels = vec![Level {
            width,
            height,
            pixels,
        }];
        while levels.len() < LEVELS {
            let last = &levels[levels.len() - 1];
            let (w, h) = (last.width / 2, last.height / 2);
            if w < 24 || h < 24 {
                break;
            }
            let mut pixels = Vec::with_capacity(w * h);
            for y in 0..h {
                for x in 0..w {
                    let i = 2 * y * last.width + 2 * x;
                    let sum = u16::from(last.pixels[i])
                        + u16::from(last.pixels[i + 1])
                        + u16::from(last.pixels[i + last.width])
                        + u16::from(last.pixels[i + last.width + 1]);
                    pixels.push(((sum + 2) / 4) as u8);
                }
            }
            levels.push(Level {
                width: w,
                height: h,
                pixels,
            });
        }
        Self(levels)
    }

    /// The clearest corner of every cell.
    fn corners(&self) -> Vec<(f32, f32)> {
        let level = &self.0[0];
        let p = |x: usize, y: usize| f32::from(level.pixels[y * level.width + x]);
        let clear = |cx: usize, cy: usize| {
            let (mut xx, mut xy, mut yy) = (0.0f32, 0.0f32, 0.0f32);
            for y in cy - 3..=cy + 3 {
                for x in cx - 3..=cx + 3 {
                    let gx = (p(x + 1, y) - p(x - 1, y)) / 2.0;
                    let gy = (p(x, y + 1) - p(x, y - 1)) / 2.0;
                    xx += gx * gx;
                    xy += gx * gy;
                    yy += gy * gy;
                }
            }
            let half = (xx - yy) / 2.0;
            ((xx + yy) / 2.0 - half.hypot(xy)) / 49.0
        };
        let edge = 8;
        let mut found = Vec::new();
        for top in (edge..level.height - edge - CELL / 2).step_by(CELL) {
            for left in (edge..level.width - edge - CELL / 2).step_by(CELL) {
                let mut best = (CONTRAST, None);
                for y in (top..(top + CELL).min(level.height - edge)).step_by(4) {
                    for x in (left..(left + CELL).min(level.width - edge)).step_by(4) {
                        let value = clear(x, y);
                        if value > best.0 {
                            best = (value, Some((x as f32, y as f32)));
                        }
                    }
                }
                found.extend(best.1);
            }
        }
        found
    }
}

const SIDE: usize = (2 * CORNER + 1) as usize;
/// The same with one more value on every side, for the slopes.
const ROOMY: usize = SIDE + 2;

/// Where the corner at `from` in `a` is in `b`. `guess` is how far it moved, as
/// far as somebody knows, and `depths` how many of the copies are asked.
fn follow_corner(
    a: &Picture,
    b: &Picture,
    from: (f32, f32),
    guess: (f32, f32),
    depths: usize,
) -> Option<(f32, f32)> {
    let depths = depths.min(a.0.len());
    let scale = (1usize << depths) as f32;
    let mut shift = (guess.0 / scale, guess.1 / scale);
    let half = CORNER as f32;
    for depth in (0..depths).rev() {
        let scale = (1usize << depth) as f32;
        let (first, second) = (&a.0[depth], &b.0[depth]);
        // Pixel centres of a smaller copy lie between those of the larger.
        let centre = ((from.0 + 0.5) / scale - 0.5, (from.1 + 0.5) / scale - 0.5);
        shift = (shift.0 * 2.0, shift.1 * 2.0);
        let mut around = [0.0f32; ROOMY * ROOMY];
        first.window(
            centre.0 - half - 1.0,
            centre.1 - half - 1.0,
            ROOMY,
            &mut around,
        );
        let mut values = [0.0f32; SIDE * SIDE];
        let mut across = [0.0f32; SIDE * SIDE];
        let mut down = [0.0f32; SIDE * SIDE];
        let (mut xx, mut xy, mut yy) = (0.0f32, 0.0f32, 0.0f32);
        for i in 0..SIDE * SIDE {
            let at = (i / SIDE + 1) * ROOMY + i % SIDE + 1;
            values[i] = around[at];
            let gx = (around[at + 1] - around[at - 1]) / 2.0;
            let gy = (around[at + ROOMY] - around[at - ROOMY]) / 2.0;
            across[i] = gx;
            down[i] = gy;
            xx += gx * gx;
            xy += gx * gy;
            yy += gy * gy;
        }
        let area = xx * yy - xy * xy;
        if area < 1.0 {
            continue;
        }
        let mut seen = [0.0f32; SIDE * SIDE];
        for _ in 0..8 {
            second.window(
                centre.0 - half + shift.0,
                centre.1 - half + shift.1,
                SIDE,
                &mut seen,
            );
            let (mut bx, mut by) = (0.0f32, 0.0f32);
            for i in 0..SIDE * SIDE {
                let off = values[i] - seen[i];
                bx += off * across[i];
                by += off * down[i];
            }
            let step = ((yy * bx - xy * by) / area, (xx * by - xy * bx) / area);
            shift = (shift.0 + step.0, shift.1 + step.1);
            if !shift.0.is_finite() || !shift.1.is_finite() {
                return None;
            }
            if step.0.hypot(step.1) < 0.03 {
                break;
            }
        }
    }
    let to = (from.0 + shift.0, from.1 + shift.1);
    b.0[0].contains(to, 2.0).then_some(to)
}

type Pair = ((f32, f32), (f32, f32));

/// How corners moved from one frame to the next. Only those that come back to
/// where they started when followed the other way count.
fn flow(a: &Picture, b: &Picture) -> Vec<Pair> {
    a.corners()
        .into_iter()
        .filter_map(|from| {
            let to = follow_corner(a, b, from, (0.0, 0.0), LEVELS)?;
            let home = (from.0 - to.0 + 1.0, from.1 - to.1 + 1.0);
            let back = follow_corner(b, a, to, home, 2)?;
            ((back.0 - from.0).hypot(back.1 - from.1) < 0.5).then_some((from, to))
        })
        .collect()
}

/// A move of the picture around a place: it goes to `to`, grows by the length
/// of `(cos, sin)` and turns by its angle.
#[derive(Clone, Copy)]
struct Step {
    to: (f32, f32),
    cos: f32,
    sin: f32,
}

/// How the picture around `place` moves, and whether there was enough to see.
fn step_at(pairs: &[Pair], place: (f32, f32), width: f32) -> (Step, bool) {
    let still = Step {
        to: place,
        cos: 1.0,
        sin: 0.0,
    };
    // Look as near as there is enough to follow.
    let mut near = Vec::new();
    let mut enough = false;
    for wide in [0.07f32, 0.13, 0.25, 0.6] {
        let spread = 2.0 * (wide * width).powi(2);
        near = pairs
            .iter()
            .map(|(a, b)| {
                let d = (a.0 - place.0).powi(2) + (a.1 - place.1).powi(2);
                (*a, *b, (-d / spread).exp())
            })
            .filter(|p| p.2 > 0.02)
            .collect::<Vec<_>>();
        if near.iter().map(|p| p.2).sum::<f32>() >= 7.0 {
            enough = wide < 0.5;
            break;
        }
    }
    if near.len() < 4 {
        return (still, false);
    }
    let middle = |of: &dyn Fn(&(_, _, f32)) -> f32| {
        let mut values: Vec<(f32, f32)> = near.iter().map(|p| (of(p), p.2)).collect();
        values.sort_by(|a, b| a.0.total_cmp(&b.0));
        let half = values.iter().map(|v| v.1).sum::<f32>() / 2.0;
        let mut sum = 0.0;
        values
            .iter()
            .find(|v| {
                sum += v.1;
                sum >= half
            })
            .map_or(0.0, |v| v.0)
    };
    let moved = |p: &((f32, f32), (f32, f32), f32)| (p.1.0 - p.0.0, p.1.1 - p.0.1);
    let mut step = Step {
        to: (
            place.0 + middle(&|p| moved(p).0),
            place.1 + middle(&|p| moved(p).1),
        ),
        ..still
    };
    for _ in 0..10 {
        let off = |p: &((f32, f32), (f32, f32), f32), s: &Step| {
            let (x, y) = (p.0.0 - place.0, p.0.1 - place.1);
            let to = (
                s.to.0 + s.cos * x - s.sin * y,
                s.to.1 + s.sin * x + s.cos * y,
            );
            (p.1.0 - to.0).hypot(p.1.1 - to.1)
        };
        let mut sizes: Vec<f32> = near.iter().map(|p| off(p, &step)).collect();
        sizes.sort_by(f32::total_cmp);
        let usual = (sizes[sizes.len() / 2] * 1.5).max(0.08);
        // Weighted least squares; what moves on its own counts little.
        let weights: Vec<f32> = near
            .iter()
            .map(|p| p.2 / (1.0 + (off(p, &step) / usual).powi(2)).powi(2))
            .collect();
        let sum: f32 = weights.iter().sum();
        if sum < 0.01 {
            break;
        }
        let (mut a, mut b) = ((0.0f32, 0.0f32), (0.0f32, 0.0f32));
        for (p, w) in near.iter().zip(&weights) {
            a = (a.0 + p.0.0 * w, a.1 + p.0.1 * w);
            b = (b.0 + p.1.0 * w, b.1 + p.1.1 * w);
        }
        let (a, b) = ((a.0 / sum, a.1 / sum), (b.0 / sum, b.1 / sum));
        let (mut dot, mut cross, mut size) = (0.0f32, 0.0f32, 0.0f32);
        for (p, w) in near.iter().zip(&weights) {
            let (x, y) = (p.0.0 - a.0, p.0.1 - a.1);
            let (u, v) = (p.1.0 - b.0, p.1.1 - b.1);
            dot += w * (x * u + y * v);
            cross += w * (x * v - y * u);
            size += w * (x * x + y * y);
        }
        // Points close together say nothing about growing and turning.
        let (cos, sin) = if size / sum > 25.0 {
            (dot / size, cross / size)
        } else {
            (1.0, 0.0)
        };
        let (x, y) = (place.0 - a.0, place.1 - a.1);
        step = Step {
            to: (b.0 + cos * x - sin * y, b.1 + sin * x + cos * y),
            cos,
            sin,
        };
    }
    let grows = step.cos.hypot(step.sin);
    if !(0.8..1.25).contains(&grows) || !step.to.0.is_finite() || !step.to.1.is_finite() {
        return (still, false);
    }
    (step, enough)
}

/// How a place looked when it was marked.
struct Looked {
    values: Vec<f32>,
    /// How spread the values are.
    contrast: f32,
    /// Size and turn of the picture then.
    turn: (f32, f32),
}

const PATCH_SIDE: usize = (2 * PATCH + 1) as usize;

/// The offsets of a patch, enlarged and turned.
fn patch((cos, sin): (f32, f32)) -> impl Iterator<Item = (f32, f32)> {
    (0..PATCH_SIDE * PATCH_SIDE).map(move |i| {
        let x = (i % PATCH_SIDE) as f32 - PATCH as f32;
        let y = (i / PATCH_SIDE) as f32 - PATCH as f32;
        (cos * x - sin * y, sin * x + cos * y)
    })
}

fn even(values: &mut [f32]) -> f32 {
    let mean = values.iter().sum::<f32>() / values.len() as f32;
    let mut sum = 0.0;
    for v in values.iter_mut() {
        *v -= mean;
        sum += *v * *v;
    }
    (sum / values.len() as f32).sqrt()
}

impl Looked {
    fn new(level: &Level, at: (f32, f32), turn: (f32, f32)) -> Option<Self> {
        if !level.contains(at, PATCH as f32 * 0.6) {
            return None;
        }
        let mut values: Vec<f32> = patch((1.0, 0.0))
            .map(|(x, y)| level.at(at.0 + x, at.1 + y))
            .collect();
        let contrast = even(&mut values);
        (contrast > 3.0).then_some(Self {
            values,
            contrast,
            turn,
        })
    }

    /// Move `at` to where the place looks most like this. Returns how alike
    /// they are, 1 for the same.
    fn find(&self, level: &Level, at: (f32, f32), turn: (f32, f32)) -> Option<((f32, f32), f32)> {
        if !level.contains(at, PATCH as f32 * 0.6) {
            return None;
        }
        // From the marked picture to this one.
        let size = self.turn.0.powi(2) + self.turn.1.powi(2);
        let between = (
            (turn.0 * self.turn.0 + turn.1 * self.turn.1) / size,
            (turn.1 * self.turn.0 - turn.0 * self.turn.1) / size,
        );
        let mut now = at;
        let mut alike = 0.0;
        for _ in 0..12 {
            let mut values = Vec::with_capacity(self.values.len());
            let mut slopes = Vec::with_capacity(self.values.len());
            for (x, y) in patch(between) {
                let (x, y) = (now.0 + x, now.1 + y);
                values.push(level.at(x, y));
                slopes.push((
                    (level.at(x + 1.0, y) - level.at(x - 1.0, y)) / 2.0,
                    (level.at(x, y + 1.0) - level.at(x, y - 1.0)) / 2.0,
                ));
            }
            let contrast = even(&mut values);
            if contrast < 1.0 {
                return None;
            }
            let gain = contrast / self.contrast;
            let (mut xx, mut xy, mut yy, mut bx, mut by) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32);
            let mut dot = 0.0;
            for ((value, was), (gx, gy)) in values.iter().zip(&self.values).zip(&slopes) {
                let off = was * gain - value;
                xx += gx * gx;
                xy += gx * gy;
                yy += gy * gy;
                bx += off * gx;
                by += off * gy;
                dot += value * was;
            }
            alike = dot / (values.len() as f32 * contrast * self.contrast);
            let area = xx * yy - xy * xy;
            if area < 1.0 {
                return None;
            }
            let step = ((yy * bx - xy * by) / area, (xx * by - xy * bx) / area);
            now = (now.0 + step.0, now.1 + step.1);
            if step.0.hypot(step.1) < 0.01 {
                break;
            }
        }
        (now.0.is_finite() && now.1.is_finite()).then_some((now, alike))
    }
}

/// A place in one frame, and how the picture grew and turned since the mark.
#[derive(Clone, Copy)]
struct Now {
    at: (f32, f32),
    turn: (f32, f32),
    sure: bool,
}

/// Follow one place from the first of `frames` to the last. `flows` lead from
/// each frame to the next.
fn chain(frames: &[&Picture], flows: &[&[Pair]], start: (f32, f32)) -> Vec<Now> {
    let width = frames[0].0[0].width as f32;
    let mut now = Now {
        at: start,
        turn: (1.0, 0.0),
        sure: true,
    };
    let mut looked = Looked::new(&frames[0].0[0], start, now.turn);
    let mut all = vec![now];
    for (frame, pairs) in frames[1..].iter().zip(flows) {
        let level = &frame.0[0];
        let (step, sure) = step_at(pairs, now.at, width);
        now = Now {
            at: step.to,
            turn: (
                now.turn.0 * step.cos - now.turn.1 * step.sin,
                now.turn.0 * step.sin + now.turn.1 * step.cos,
            ),
            sure,
        };
        if let Some(before) = &looked {
            let found = before.find(level, now.at, now.turn).filter(|(at, alike)| {
                *alike > 0.7 && (at.0 - now.at.0).hypot(at.1 - now.at.1) < 4.0
            });
            if let Some((at, _)) = found {
                now.at = at;
                now.sure = true;
            }
            let grown = now.turn.0.hypot(now.turn.1) / before.turn.0.hypot(before.turn.1);
            // It looks different by now: remember how.
            if found.is_none_or(|(_, alike)| alike < 0.85) || !(0.8..1.25).contains(&grown) {
                looked = Looked::new(level, now.at, now.turn).or(looked);
            }
        }
        all.push(now);
    }
    all
}

/// Follow `places` of the frame `mark` through all frames. Places are in
/// pixels.
fn trace(frames: &[Picture], mark: usize, places: &[(f32, f32)]) -> Vec<Vec<Now>> {
    let there: Vec<usize> = (0..frames.len().saturating_sub(1)).collect();
    let flows = in_parallel(&there, |_, i| flow(&frames[*i], &frames[*i + 1]));
    let turned: Vec<Vec<Pair>> = flows[..mark]
        .iter()
        .rev()
        .map(|pairs| pairs.iter().map(|(a, b)| (*b, *a)).collect())
        .collect();
    let after: Vec<&Picture> = frames[mark..].iter().collect();
    let before: Vec<&Picture> = frames[..=mark].iter().rev().collect();
    let onward: Vec<&[Pair]> = flows[mark..].iter().map(Vec::as_slice).collect();
    let back: Vec<&[Pair]> = turned.iter().map(Vec::as_slice).collect();
    in_parallel(places, |_, place| {
        let mut all = chain(&before, &back, *place);
        all.reverse();
        all.pop();
        all.extend(chain(&after, &onward, *place));
        all
    })
}

/// Small shakes of the measurement are not moves of the picture.
fn calm(path: &mut [Now]) {
    let was: Vec<Now> = path.to_vec();
    for (i, w) in was.windows(3).enumerate() {
        let mean = |a: f32, b: f32, c: f32| (a + 2.0 * b + c) / 4.0;
        path[i + 1].at = (
            mean(w[0].at.0, w[1].at.0, w[2].at.0),
            mean(w[0].at.1, w[1].at.1, w[2].at.1),
        );
    }
}

/// `places` are in parts of the picture. The answer has one entry a frame.
fn follow_in(
    frames: &[Picture],
    mark: usize,
    places: &[(f32, f32)],
    together: Together,
) -> (Vec<Whereabouts>, u8) {
    let (w, h) = (frames[0].0[0].width as f32, frames[0].0[0].height as f32);
    let count = places.len() as f32;
    let middle = (
        places.iter().map(|p| p.0).sum::<f32>() / count,
        places.iter().map(|p| p.1).sum::<f32>() / count,
    );
    let wanted = match together {
        Together::Apart => places.to_vec(),
        Together::Beside => vec![places[0]],
        Together::Scaled => vec![middle],
    };
    let wanted: Vec<_> = wanted
        .iter()
        .map(|p| (p.0 * w - 0.5, p.1 * h - 0.5))
        .collect();
    let mut paths = trace(frames, mark, &wanted);
    paths.iter_mut().for_each(|p| calm(p));
    let sure = paths.iter().flatten().filter(|n| n.sure).count() * 100
        / (paths.len() * frames.len()).max(1);
    let all = (0..frames.len())
        .map(|i| {
            let part = |n: &Now| ((n.at.0 + 0.5) / w, (n.at.1 + 0.5) / h);
            let zoom = paths
                .iter()
                .map(|p| p[i].turn.0.hypot(p[i].turn.1))
                .sum::<f32>()
                / paths.len() as f32;
            let first = part(&paths[0][i]);
            let seen = match together {
                Together::Apart => paths.iter().map(|p| part(&p[i])).collect(),
                Together::Beside => places
                    .iter()
                    .map(|p| (first.0 + p.0 - places[0].0, first.1 + p.1 - places[0].1))
                    .collect(),
                Together::Scaled => places
                    .iter()
                    .map(|p| {
                        (
                            first.0 + (p.0 - middle.0) * zoom,
                            first.1 + (p.1 - middle.1) * zoom,
                        )
                    })
                    .collect(),
            };
            (seen, zoom)
        })
        .collect();
    (all, sure as u8)
}

/// What is to be followed: `places` marked in the frame `mark`, through the
/// frames from `from` up to `to`.
#[derive(Clone, Debug)]
pub struct Wanted<'a> {
    pub from: u64,
    pub to: u64,
    pub mark: u64,
    pub places: &'a [(f32, f32)],
    pub together: Together,
}

/// Follow marked places through a part of a video. `size` is that of the
/// original picture; `video` may be a smaller copy with the same frames.
pub fn follow(
    video: &Path,
    size: (u32, u32),
    rate: FrameRate,
    wanted: &Wanted,
    ffmpeg: Ffmpeg,
) -> Result<Followed, String> {
    if wanted.places.is_empty() || !(wanted.from..wanted.to).contains(&wanted.mark) {
        return Err("nothing to follow".into());
    }
    // At most about thirty frames a second say everything.
    let step = u64::from(rate.num.div_ceil(rate.den.max(1)).div_ceil(33)).max(1);
    let room = MOST_FRAMES as u64 * step;
    // The marked frame is one of those looked at.
    let from = wanted.from.max(wanted.mark.saturating_sub(room / 2));
    let from = from + (wanted.mark - from) % step;
    let to = wanted.to.min(from + room);
    let height = (WIDTH as u64 * u64::from(size.1.max(1)) / u64::from(size.0.max(1)))
        .clamp(64, 2 * WIDTH as u64) as usize;
    let count = (to - from).div_ceil(step);
    let start = (from as f64 - 0.5).max(0.0) * f64::from(rate.den) / f64::from(rate.num);
    let mut frames = Vec::new();
    stream_frames(
        quiet_command(ffmpeg.program)
            .args([
                "-v",
                "error",
                "-nostdin",
                "-ss",
                &format!("{start:.6}"),
                "-protocol_whitelist",
                "file",
                "-i",
            ])
            .arg(video)
            .args(["-map", "0:v:0", "-vf"])
            .arg(format!(
                "select=not(mod(n\\,{step})),scale={WIDTH}:{height}:flags=area,format=gray"
            ))
            .args(["-frames:v", &count.to_string(), "-fps_mode", "passthrough"])
            .args(["-f", "rawvideo", "-pix_fmt", "gray", "-"]),
        ffmpeg,
        WIDTH * height,
        |frame| frames.push(Picture::new(frame.to_vec(), WIDTH, height)),
    )?;
    let mark = ((wanted.mark - from) / step) as usize;
    if mark >= frames.len() {
        return Err("the marked frame is not in the video".into());
    }
    let (seen, sure) = follow_in(&frames, mark, wanted.places, wanted.together);
    let seen = seen
        .into_iter()
        .zip((from..).step_by(step as usize))
        .map(|((places, zoom), frame)| Seen {
            frame,
            places,
            zoom,
        })
        .collect();
    Ok(Followed { seen, sure })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Something like fields and roofs: patches of many sizes, each of an even
    /// brightness that passes softly into the next.
    fn ground(x: f32, y: f32) -> f32 {
        let brightness = |i: f32, j: f32| {
            let n = (i as i32 as u32)
                .wrapping_mul(0x9E37_79B1)
                .wrapping_add((j as i32 as u32).wrapping_mul(0x85EB_CA77));
            let n = (n ^ (n >> 15)).wrapping_mul(0xC2B2_AE3D);
            ((n ^ (n >> 13)) % 256) as f32 - 128.0
        };
        let mut sum = 128.0;
        for (size, strength) in [(4.0f32, 0.3f32), (9.0, 0.35), (31.0, 0.3)] {
            let (i, j) = ((x / size).floor(), (y / size).floor());
            let soft = |v: f32| v * v * (3.0 - 2.0 * v);
            let (u, v) = (soft(x / size - i), soft(y / size - j));
            let upper = brightness(i, j) * (1.0 - u) + brightness(i + 1.0, j) * u;
            let lower = brightness(i, j + 1.0) * (1.0 - u) + brightness(i + 1.0, j + 1.0) * u;
            sum += strength * (upper * (1.0 - v) + lower * v);
        }
        sum
    }

    const W: usize = 320;
    const H: usize = 180;

    /// The ground seen by a camera that comes closer, turns and drifts.
    #[allow(clippy::type_complexity, reason = "the way of the camera, used once")]
    fn film(count: usize) -> (Vec<Picture>, impl Fn(usize, (f32, f32)) -> (f32, f32)) {
        let camera = |i: usize| {
            let t = i as f32;
            let zoom = 1.0 + 0.012 * t;
            (zoom, 0.004 * t, (1.6 * t, 4.0 * (t * 0.2).sin()))
        };
        let frames = (0..count)
            .map(|i| {
                let (zoom, turn, off) = camera(i);
                let (sin, cos) = turn.sin_cos();
                let pixels = (0..W * H)
                    .map(|p| {
                        let x = (p % W) as f32 - W as f32 / 2.0;
                        let y = (p / W) as f32 - H as f32 / 2.0;
                        let (x, y) = ((cos * x + sin * y) / zoom, (cos * y - sin * x) / zoom);
                        ground(x + off.0 + 400.0, y + off.1 + 300.0).clamp(0.0, 255.0) as u8
                    })
                    .collect();
                Picture::new(pixels, W, H)
            })
            .collect();
        // From the first frame to the frame `i`, in pixels.
        let moved = move |i: usize, at: (f32, f32)| {
            let (zoom, turn, off) = camera(i);
            let (sin, cos) = turn.sin_cos();
            let x = at.0 - W as f32 / 2.0 - off.0;
            let y = at.1 - H as f32 / 2.0 - off.1;
            (
                zoom * (cos * x - sin * y) + W as f32 / 2.0,
                zoom * (sin * x + cos * y) + H as f32 / 2.0,
            )
        };
        (frames, moved)
    }

    #[test]
    fn a_place_is_followed_through_a_flight() {
        let (frames, moved) = film(30);
        let place = (190.0f32, 80.0f32);
        let marked = [((place.0 + 0.5) / W as f32, (place.1 + 0.5) / H as f32)];
        let (seen, sure) = follow_in(&frames, 0, &marked, Together::Scaled);
        assert_eq!(seen.len(), 30);
        assert!(sure > 95, "{sure}");
        for (i, (places, zoom)) in seen.iter().enumerate() {
            let want = moved(i, place);
            let got = (places[0].0 * W as f32 - 0.5, places[0].1 * H as f32 - 0.5);
            let off = (want.0 - got.0).hypot(want.1 - got.1);
            assert!(off < 0.6, "frame {i}: {off} px off");
            let grown = 1.0 + 0.012 * i as f32;
            assert!((zoom - grown).abs() < 0.03, "frame {i}: {zoom} not {grown}");
        }
    }

    #[test]
    fn a_mark_in_the_middle_goes_both_ways() {
        let (frames, moved) = film(21);
        let here = (150.0f32, 100.0f32);
        // Where the same ground is in the marked frame.
        let there = moved(10, here);
        let marked = [
            ((there.0 + 0.5) / W as f32, (there.1 + 0.5) / H as f32),
            (0.9, 0.9),
        ];
        let (seen, _) = follow_in(&frames, 10, &marked, Together::Beside);
        for i in [0, 20] {
            let want = moved(i, here);
            let got = (
                seen[i].0[0].0 * W as f32 - 0.5,
                seen[i].0[0].1 * H as f32 - 0.5,
            );
            assert!(
                (want.0 - got.0).hypot(want.1 - got.1) < 0.6,
                "{want:?} {got:?}"
            );
            // The second place keeps its distance.
            let apart = seen[i].0[1].0 - seen[i].0[0].0;
            assert!((apart - (marked[1].0 - marked[0].0)).abs() < 1e-5);
        }
    }

    #[test]
    fn a_flat_picture_is_admitted() {
        let frames: Vec<Picture> = (0..5)
            .map(|_| Picture::new(vec![90; W * H], W, H))
            .collect();
        let (seen, sure) = follow_in(&frames, 2, &[(0.5, 0.5)], Together::Scaled);
        assert!(sure < 30, "{sure}");
        assert!((seen[4].0[0].0 - 0.5).abs() < 1e-4);
    }
}
