//! Cuts one recording into shots with a single camera move each and rates them.
//!
//! A shot is what a person or an AI picks from: "the push-in at 0:42", not a
//! four minute recording.
use serde::{Deserialize, Serialize};

use crate::{
    FrameRate, SampleMetrics,
    motion::{CameraMotion, Track},
};

/// Shorter runs are joined to a neighbour, longer ones are divided.
const MIN_SHOT_SECONDS: u32 = 3;
const MAX_SHOT_SECONDS: u32 = 12;
/// Slower than this at the picture edge (hundredths of a percent of the frame
/// per second) and the camera is standing still.
const STILL: i32 = 45;
/// Faster than this and the picture smears on a screen.
const FAST: i32 = 1_500;
const TOO_FAST: i32 = 2_400;
/// Unsteady from here on; visibly shaking from `SHAKY`.
const UNSTEADY: u32 = 80;
const SHAKY: u32 = 160;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShotKind {
    Still,
    PushIn,
    PullOut,
    PanLeft,
    PanRight,
    /// The ground slides down the picture: flying forward while looking down,
    /// rising, or tilting up.
    Forward,
    /// The opposite: flying back, sinking, or tilting down.
    Backward,
    /// The picture turns around its centre: a circle or a turn seen from above.
    Spin,
    /// Shaking or moving without a direction.
    Restless,
    /// Not enough detail to tell (fog, plain sky, calm water).
    Unclear,
}

impl ShotKind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Still => "still",
            Self::PushIn => "push_in",
            Self::PullOut => "pull_out",
            Self::PanLeft => "pan_left",
            Self::PanRight => "pan_right",
            Self::Forward => "forward",
            Self::Backward => "backward",
            Self::Spin => "spin",
            Self::Restless => "restless",
            Self::Unclear => "unclear",
        }
    }

    /// The move is deliberate enough to build a film from.
    pub fn is_calm(self) -> bool {
        !matches!(self, Self::Restless)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Issue {
    Dark,
    Overexposed,
    Soft,
    Unsteady,
    Shaky,
    Fast,
    NearGround,
}

impl Issue {
    pub fn name(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Overexposed => "overexposed",
            Self::Soft => "soft",
            Self::Unsteady => "unsteady",
            Self::Shaky => "shaky",
            Self::Fast => "fast",
            Self::NearGround => "near_ground",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Shot {
    pub source_in_frame: u64,
    pub source_out_frame: u64,
    pub kind: ShotKind,
    /// Speed at the picture edge, hundredths of a percent of the frame per second.
    pub speed: u32,
    /// Technical quality from 0 to 1000. Beauty is for the person or the AI.
    pub score: u16,
    pub issues: Vec<Issue>,
    /// Mean brightness, 0 to 255.
    #[serde(default)]
    pub light: u8,
    /// Positive for red and yellow light, negative for blue; 0 is gray.
    #[serde(default)]
    pub warmth: i16,
    /// Positive for green, negative for purple; 0 is gray.
    #[serde(default)]
    pub green: i16,
    /// Sharp frame that represents the shot.
    pub key_frame: u64,
    /// Coarse 16 x 9 gray picture of the key frame, two hex digits per cell.
    pub fingerprint: String,
}

/// Speed of the picture's side edge when it turns: one degree per second moves
/// it by 0.87 % of the frame width per second.
fn spin_speed(m: CameraMotion) -> i32 {
    m.roll.abs() * 87 / 100
}

/// Fastest displacement the move causes in the picture.
pub fn edge_speed(m: CameraMotion) -> i32 {
    m.pan
        .abs()
        .max(m.tilt.abs() * 9 / 16)
        .max(m.zoom.abs() / 2)
        .max(spin_speed(m))
}

pub fn kind_of(track: Track) -> ShotKind {
    let m = match track {
        Track::Ok(m) => m,
        Track::Flat => return ShotKind::Unclear,
        Track::Lost => return ShotKind::Restless,
    };
    if m.jitter >= SHAKY {
        return ShotKind::Restless;
    }
    let (pan, tilt, zoom) = (m.pan.abs(), m.tilt.abs() * 9 / 16, m.zoom.abs() / 2);
    let spin = spin_speed(m);
    if pan.max(tilt).max(zoom).max(spin) < STILL {
        return ShotKind::Still;
    }
    if spin > pan.max(tilt).max(zoom) {
        return ShotKind::Spin;
    }
    // Flying forward low over the ground also slides the picture down, so a
    // clear zoom wins over a somewhat larger slide.
    if zoom * 2 >= pan.max(tilt) && zoom >= STILL / 2 {
        return if m.zoom > 0 {
            ShotKind::PushIn
        } else {
            ShotKind::PullOut
        };
    }
    if pan >= tilt {
        if m.pan > 0 {
            ShotKind::PanRight
        } else {
            ShotKind::PanLeft
        }
    } else if m.tilt > 0 {
        ShotKind::Forward
    } else {
        ShotKind::Backward
    }
}

/// Quality of one sample from 0 to 1000 and what is wrong with it.
pub fn sample_quality(s: &SampleMetrics) -> (i64, Vec<Issue>) {
    let mut score = 1000i64;
    let mut issues = Vec::new();
    let mut lose = |points: i64, issue: Option<Issue>| {
        score -= points;
        issues.extend(issue);
    };
    match s.mean_luma {
        0..20 => lose(700, Some(Issue::Dark)),
        20..35 => lose(260, Some(Issue::Dark)),
        35..50 => lose(80, None),
        225.. => lose(400, Some(Issue::Overexposed)),
        _ => {}
    }
    match s.clipped_per_mille {
        0..=40 => {}
        41..=150 => lose(90, None),
        151..=350 => lose(260, Some(Issue::Overexposed)),
        _ => lose(500, Some(Issue::Overexposed)),
    }
    match s.sharpness {
        0..5 => lose(750, Some(Issue::Soft)),
        5..18 => lose(180, Some(Issue::Soft)),
        _ => {}
    }
    match s.track {
        Track::Flat => lose(120, None),
        Track::Lost => lose(620, Some(Issue::Shaky)),
        Track::Ok(m) => {
            match m.jitter {
                0..UNSTEADY => {}
                UNSTEADY..SHAKY => lose(180, Some(Issue::Unsteady)),
                _ => lose(520, Some(Issue::Shaky)),
            }
            match edge_speed(m) {
                0..STILL => lose(90, None),
                STILL..FAST => {}
                FAST..TOO_FAST => lose(180, Some(Issue::Fast)),
                _ => lose(480, Some(Issue::Fast)),
            }
        }
    }
    if s.near_ground() {
        lose(220, Some(Issue::NearGround));
    }
    (score.max(0), issues)
}

/// Divide a recording into shots, in source order and without gaps.
pub fn find_shots(
    samples: &[SampleMetrics],
    fingerprints: &[String],
    frame_count: u64,
    rate: FrameRate,
) -> Vec<Shot> {
    if samples.is_empty() || frame_count == 0 {
        return vec![];
    }
    let raw: Vec<ShotKind> = samples.iter().map(|s| kind_of(s.track)).collect();
    // One odd sample between two equal neighbours is measurement noise.
    let mut kinds = raw.clone();
    for i in 1..raw.len().saturating_sub(1) {
        if raw[i - 1] == raw[i + 1] {
            kinds[i] = raw[i - 1];
        }
    }
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for (i, kind) in kinds.iter().enumerate() {
        match runs.last_mut() {
            Some(run) if kinds[run.0] == *kind => run.1 = i + 1,
            _ => runs.push((i, i + 1)),
        }
    }
    let frame_of = |sample: usize| samples.get(sample).map_or(frame_count, |s| s.frame_index);
    let frames = |run: &(usize, usize)| frame_of(run.1) - frame_of(run.0);
    let shortest = rate.frames_for_seconds(MIN_SHOT_SECONDS).max(1);
    // Join the shortest run to its longer neighbour until all are long enough.
    while runs.len() > 1 {
        let Some((at, _)) = runs
            .iter()
            .enumerate()
            .map(|(i, run)| (i, frames(run)))
            .filter(|(_, length)| *length < shortest)
            .min_by_key(|(_, length)| *length)
        else {
            break;
        };
        let left = at.checked_sub(1).map(|i| frames(&runs[i]));
        let right = runs.get(at + 1).map(frames);
        let into = if left >= right { at - 1 } else { at };
        let end = runs[into + 1].1;
        runs[into].1 = end;
        runs.remove(into + 1);
    }

    let longest = rate.frames_for_seconds(MAX_SHOT_SECONDS).max(1);
    let mut shots = Vec::new();
    for run in runs {
        let (start, end) = (frame_of(run.0), frame_of(run.1));
        let parts = (end - start).div_ceil(longest).max(1);
        for part in 0..parts {
            let from = start + (end - start) * part / parts;
            let to = start + (end - start) * (part + 1) / parts;
            if to > from {
                shots.push(rate_shot(samples, fingerprints, from, to));
            }
        }
    }
    shots
}

fn rate_shot(samples: &[SampleMetrics], fingerprints: &[String], from: u64, to: u64) -> Shot {
    let inside: Vec<(usize, &SampleMetrics)> = samples
        .iter()
        .enumerate()
        .filter(|(_, s)| (from..to).contains(&s.frame_index))
        .collect();
    let count = inside.len().max(1);
    let rated: Vec<(i64, Vec<Issue>)> = inside.iter().map(|(_, s)| sample_quality(s)).collect();
    let mean = rated.iter().map(|r| r.0).sum::<i64>() / count as i64;
    let mut issues: Vec<Issue> = Vec::new();
    for issue in rated.iter().flat_map(|r| &r.1) {
        let share = rated.iter().filter(|r| r.1.contains(issue)).count();
        if share * 3 >= count && !issues.contains(issue) {
            issues.push(*issue);
        }
    }
    if issues.contains(&Issue::Shaky) {
        issues.retain(|i| *i != Issue::Unsteady);
    }
    let kind = dominant(inside.iter().map(|(_, s)| kind_of(s.track)));
    let mut speeds: Vec<i32> = inside
        .iter()
        .filter_map(|(_, s)| match s.track {
            Track::Ok(m) => Some(edge_speed(m)),
            _ => None,
        })
        .collect();
    speeds.sort_unstable();
    let mean_of = |value: fn(&SampleMetrics) -> i64| {
        inside.iter().map(|(_, s)| value(s)).sum::<i64>() / count as i64
    };
    let middle = from + (to - from) / 2;
    // Among the frames around the middle, the sharpest one is the picture.
    let window = (to - from) / 4;
    let key = inside
        .iter()
        .filter(|(_, s)| s.frame_index.abs_diff(middle) <= window)
        .max_by_key(|(_, s)| {
            (
                s.sharpness,
                std::cmp::Reverse(s.frame_index.abs_diff(middle)),
            )
        })
        .or(inside.first());
    Shot {
        source_in_frame: from,
        source_out_frame: to,
        kind,
        speed: speeds
            .get(speeds.len() / 2)
            .and_then(|v| u32::try_from(*v).ok())
            .unwrap_or(0),
        score: u16::try_from(mean.clamp(0, 1000)).unwrap_or(0),
        issues,
        light: u8::try_from(mean_of(|s| i64::from(s.mean_luma))).unwrap_or(0),
        warmth: i16::try_from(mean_of(|s| i64::from(s.warmth))).unwrap_or(0),
        green: i16::try_from(mean_of(|s| i64::from(s.green))).unwrap_or(0),
        key_frame: key.map_or(from, |(_, s)| s.frame_index),
        fingerprint: key
            .and_then(|(i, _)| fingerprints.get(*i))
            .cloned()
            .unwrap_or_default(),
    }
}

pub(crate) fn dominant(kinds: impl Iterator<Item = ShotKind>) -> ShotKind {
    let kinds: Vec<ShotKind> = kinds.collect();
    kinds
        .iter()
        .copied()
        .max_by_key(|k| kinds.iter().filter(|other| *other == k).count())
        .unwrap_or(ShotKind::Unclear)
}

/// How alike two fingerprints are, from 0 to 1000. Brightness and contrast do
/// not matter, only where things are in the picture.
pub fn likeness(a: &str, b: &str) -> u16 {
    let cells = |text: &str| -> Vec<i64> {
        text.as_bytes()
            .as_chunks::<2>()
            .0
            .iter()
            .filter_map(|pair| std::str::from_utf8(pair).ok())
            .filter_map(|pair| i64::from_str_radix(pair, 16).ok())
            .collect()
    };
    let (a, b) = (cells(a), cells(b));
    if a.is_empty() || a.len() != b.len() {
        return 0;
    }
    let count = a.len() as i64;
    let (sum_a, sum_b) = (a.iter().sum::<i64>(), b.iter().sum::<i64>());
    let covariance: i64 = a
        .iter()
        .zip(&b)
        .map(|(x, y)| (x * count - sum_a) * (y * count - sum_b))
        .sum::<i64>()
        / count;
    let variance = |v: &[i64], sum: i64| {
        v.iter()
            .map(|x| (x * count - sum) * (x * count - sum))
            .sum::<i64>()
            / count
    };
    let scale =
        variance(&a, sum_a).unsigned_abs().isqrt() * variance(&b, sum_b).unsigned_abs().isqrt();
    if scale == 0 || covariance <= 0 {
        return 0;
    }
    u16::try_from((covariance.unsigned_abs() * 1000 / scale).min(1000)).unwrap_or(1000)
}
