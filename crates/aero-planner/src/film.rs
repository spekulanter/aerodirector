//! Builds one film from a template, the shots of the footage and a beat grid.
//!
//! The director (an AI or a person) may choose the shots and their order; the
//! planner then finds lengths, exact cut frames on the beat, the best part of
//! every shot, transitions, moves and titles. Without choices it also picks
//! the shots, from their quality and any notes about them.
//!
//! All time arithmetic is integer and the same request gives the same film.

use crate::accents::{self, Cut, PlannedAccent};
use crate::template::{Act, Light, Template};
use aero_analysis::{
    AnalysisReport,
    shots::{ShotKind, likeness, sample_quality},
};
use aero_api::{
    ArrangedClip, ArrangedMusic, ArrangedTitle, Arrangement, MediaDescriptor, ProjectSession,
    SessionError, ShotNote, ShotRole,
};
use aero_core::{
    graphic::Graphic,
    history::Rev,
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind},
    sound::{Muffled, MusicShape, Sound},
    style::{
        ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleAnimation, TitleDesign,
        TitlePosition, TitleStyle,
    },
    time::{FrameRate, Rational32},
};
use serde::Serialize;
use std::{borrow::Borrow, collections::BTreeSet};

/// Most shots in one film.
pub const MAX_FILM_SHOTS: usize = 80;
/// Alike enough (0 to 1000) that a viewer sees the same shot twice. Set by
/// looking at pairs from real flights: over one place in one recording a much
/// lower likeness already means the same view.
pub const SAME_PICTURE: u16 = 740;
const SAME_PICTURE_IN_ONE_VIDEO: u16 = 620;
/// A moment of a shot below this quality (0 to 1000) is not worth showing.
const POOR: u16 = 500;
/// A digital move is added to shots slower than this at the picture edge
/// (hundredths of a percent of the frame per second).
const STANDS_STILL: u32 = 90;
/// Percent of the moving shots whose horizon leans in an act that wants it.
const LEANING: u32 = 40;

/// One usable part of the footage.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FilmShot {
    /// `S3-07`: the seventh shot of the third video.
    pub id: String,
    pub media_id: MediaId,
    pub rate: Rational32,
    pub media_frames: u64,
    pub in_frame: u64,
    pub out_frame: u64,
    pub key_frame: u64,
    pub kind: ShotKind,
    /// Movement at the picture edge, hundredths of a percent per second.
    pub speed: u32,
    /// Technical quality, 0 to 1000.
    pub score: u16,
    pub issues: Vec<&'static str>,
    /// Mean brightness, 0 to 255.
    pub light: u8,
    /// Positive for red and yellow light, negative for blue.
    pub warmth: i16,
    #[serde(skip)]
    pub fingerprint: String,
    /// Quality (0 to 1000) of each measured moment, with its source frame.
    #[serde(skip)]
    pub moments: Vec<(u64, u16)>,
    pub note: Option<ShotNote>,
}

impl FilmShot {
    /// How much this shot deserves a place, 0 to 1000. A director's rating
    /// counts far more than the measured quality.
    fn worth(&self, someone_rated: bool) -> i64 {
        let quality = i64::from(self.score);
        match &self.note {
            Some(note) => {
                let rated = [0, 100, 350, 600, 820, 1000][usize::from(note.rating.min(5))];
                (rated * 8 + quality * 2) / 10
            }
            None if someone_rated => quality * 4 / 10,
            None => quality,
        }
    }

    fn unwanted(&self) -> bool {
        self.note
            .as_ref()
            .is_some_and(|n| n.role == ShotRole::Skip || n.rating <= 1)
    }

    fn frames(&self) -> i128 {
        i128::from(self.out_frame) - i128::from(self.in_frame)
    }

    /// How different two shots feel in light and colour, 0 to 300.
    pub fn contrast_to(&self, other: &Self) -> i64 {
        let light = i64::from(self.light.abs_diff(other.light));
        let warmth = i64::from(self.warmth.abs_diff(other.warmth));
        (light * 2).min(200) + (warmth * 4).min(100)
    }

    /// What it is worth to see `next` right after this shot.
    pub(crate) fn leads_to(&self, next: &Self, contrast: u8) -> i64 {
        // A film that flows loses by jumps, one that hits wins by them.
        let mut value = self.contrast_to(next) * (i64::from(contrast) - 25) / 100;
        value += match (self.kind, next.kind) {
            // Movement goes on across the cut, or bounces off it.
            (ShotKind::PanLeft, ShotKind::PanRight)
            | (ShotKind::PanRight, ShotKind::PanLeft)
            | (ShotKind::PushIn, ShotKind::PullOut)
            | (ShotKind::PullOut, ShotKind::PushIn) => -90,
            (ShotKind::PanLeft, ShotKind::PanLeft) | (ShotKind::PanRight, ShotKind::PanRight) => 40,
            (a, b) if a == b => -40,
            _ => 0,
        };
        value
    }

    /// Whether a viewer would take the two for the same view.
    pub fn looks_like(&self, other: &Self) -> bool {
        let limit = if self.media_id == other.media_id {
            SAME_PICTURE_IN_ONE_VIDEO
        } else {
            SAME_PICTURE
        };
        likeness(&self.fingerprint, &other.fingerprint) > limit
    }

    /// Where `source` frames of this shot look best: around its key frame, but
    /// away from moments when the camera jerks. The start lies in `first..=latest`.
    pub fn best_start(&self, source: i128, first: i128, latest: i128) -> i128 {
        let latest = latest.max(first);
        let middle = (i128::from(self.key_frame) - source / 2).clamp(first, latest);
        let cost = |start: i128| -> i128 {
            let bad: i128 = self
                .moments
                .iter()
                .filter(|(frame, _)| (start..start + source).contains(&i128::from(*frame)))
                .map(|(_, quality)| match *quality {
                    ..POOR => 2000,
                    quality => i128::from(820u16.saturating_sub(quality)),
                })
                .sum();
            bad + (start - middle).abs()
        };
        // The cost changes only where a moment enters or leaves.
        self.moments
            .iter()
            .flat_map(|(frame, _)| {
                let frame = i128::from(*frame);
                [frame, frame + 1, frame - source]
            })
            .filter(|start| (first..=latest).contains(start))
            .chain([middle])
            .min_by_key(|start| (cost(*start), (start - middle).abs()))
            .unwrap_or(middle)
    }

    /// The longest stretch of `from..to` where the camera jerks or races, when
    /// it is long enough to be seen.
    pub fn rough_part(&self, from: u64, to: u64) -> Option<(u64, u64)> {
        let inside: Vec<&(u64, u16)> = self
            .moments
            .iter()
            .filter(|(frame, _)| (from..to).contains(frame))
            .collect();
        inside
            .chunk_by(|a, b| (a.1 < POOR) == (b.1 < POOR))
            .filter(|run| run.len() > 1 && run[0].1 < POOR)
            .max_by_key(|run| run.len())
            .map(|run| {
                let last = run[run.len() - 1].0;
                let step = (last - run[0].0) / (run.len() as u64 - 1);
                (run[0].0, (last + step).min(to))
            })
    }
}

/// Every shot of the footage with its note, in the order it was filmed.
pub fn film_shots<R: Borrow<AnalysisReport>>(
    media: &[MediaDescriptor],
    reports: &[(MediaId, R)],
    notes: &[ShotNote],
) -> Vec<FilmShot> {
    let mut shots = Vec::new();
    for video in media {
        let Some((_, report)) = reports.iter().find(|(id, _)| *id == video.id) else {
            continue;
        };
        let quality: Vec<(u64, u16)> = report
            .borrow()
            .samples
            .iter()
            .map(|s| {
                let score = sample_quality(s).0.clamp(0, 1000);
                (s.frame_index, u16::try_from(score).unwrap_or(0))
            })
            .collect();
        for (index, shot) in report.borrow().shots.iter().enumerate() {
            let (from, to) = (shot.source_in_frame, shot.source_out_frame);
            // The note that covers most of the shot, if it covers half of it.
            let note = notes
                .iter()
                .filter(|n| n.media_id == video.id)
                .map(|n| {
                    let shared = n
                        .source_out_frame
                        .min(to)
                        .saturating_sub(n.source_in_frame.max(from));
                    (shared, n)
                })
                .filter(|(shared, _)| shared * 2 >= to.saturating_sub(from))
                .max_by_key(|(shared, _)| *shared)
                .map(|(_, n)| n.clone());
            shots.push(FilmShot {
                id: format!("S{}-{:02}", video.id.0, index + 1),
                media_id: video.id,
                rate: video.frame_rate,
                media_frames: video.frame_count,
                in_frame: from,
                out_frame: to.min(video.frame_count),
                key_frame: shot.key_frame,
                kind: shot.kind,
                speed: shot.speed,
                score: shot.score,
                issues: shot.issues.iter().map(|i| i.name()).collect(),
                light: shot.light,
                warmth: shot.warmth,
                fingerprint: shot.fingerprint.clone(),
                moments: quality
                    .iter()
                    .filter(|(frame, _)| (from..to).contains(frame))
                    .copied()
                    .collect(),
                note,
            });
        }
    }
    shots
}

/// Average loudness of the beats of a bar from which a drop works.
const STRONG: u32 = 400;

/// Beats of the music in milliseconds from the start of the track.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Beats {
    pub at_ms: Vec<u32>,
    /// Index of the first beat of a bar; bars have four beats.
    pub first_bar: usize,
    /// Where the music opens up most.
    pub peak_ms: u32,
    /// How loud every beat is, 1000 is the loudest. Empty when unknown.
    pub energy: Vec<u16>,
}

impl Beats {
    /// Whether the music is strong in the bar that begins with `beat`. A drop
    /// into quiet music would be a hit into nothing.
    pub fn is_strong(&self, beat: usize) -> bool {
        let bar = self.energy.iter().skip(beat).take(4);
        let (count, sum) = bar.fold((0, 0), |(n, sum), e| (n + 1, sum + u32::from(*e)));
        self.energy.is_empty() || (count > 0 && sum >= STRONG * count)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FilmMusicChoice {
    /// What `EditRequest::SetBackgroundMusic` stores.
    pub file: String,
    pub volume_db_tenths: i32,
    pub beats: Beats,
}

/// A shot the director wants, in film order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pick {
    pub shot: String,
    /// Wanted length; the planner rounds it to whole beats.
    pub milliseconds: Option<u32>,
    pub speed_pct: Option<u16>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FilmRequest {
    pub template: Template,
    /// Wanted length; `None` lets the picked shots decide.
    pub seconds: Option<u32>,
    pub rate: FrameRate,
    pub seed: u64,
    pub first_clip_id: ClipId,
    /// Shots in film order; empty lets the planner choose.
    pub picks: Vec<Pick>,
    pub title: String,
    pub subtitle: String,
    /// A name over the last picture; empty for none.
    pub sign_off: String,
    pub music: Option<FilmMusicChoice>,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum FilmError {
    #[error("there is no usable shot in the footage")]
    NoShots,
    #[error("unknown shot {0}")]
    UnknownShot(String),
    #[error("shot {0} is chosen more than once")]
    ChosenTwice(String),
    #[error("a film has at most {MAX_FILM_SHOTS} shots")]
    TooManyShots,
    #[error("film length must be 5 to 600 seconds, not {0}")]
    BadLength(u32),
    #[error(
        "shot {shot} was filmed at {rate} fps, which does not divide into this film's frame rate"
    )]
    FrameRate { shot: String, rate: String },
    #[error(
        "{0} clips, titles or graphics of the film are protected because a person made or changed them"
    )]
    Protected(usize),
    #[error("clip ids are used up")]
    Ids,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FilmClip {
    pub clip_id: ClipId,
    pub shot: String,
    pub act: String,
    #[serde(skip)]
    pub media_id: MediaId,
    #[serde(skip)]
    pub rate: Rational32,
    /// First source frame.
    pub in_frame: u64,
    /// Length in film frames.
    pub frames: u64,
    pub speed_pct: u16,
    pub ramp: SpeedRamp,
    pub motion: ClipMotion,
    pub effect: ClipEffect,
    pub transition_frames: u64,
    pub transition: TransitionKind,
}

/// Music to compose when the film has no track of its own.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Compose {
    pub bpm: u32,
    pub mood: String,
    pub seconds: u32,
    pub seed: u64,
    /// Bar on which the film reaches its peak.
    pub peak_bar: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FilmPlan {
    pub template: Template,
    pub rate: FrameRate,
    pub clips: Vec<FilmClip>,
    pub frames: u64,
    pub title: Option<FilmTitle>,
    pub sign_off: Option<FilmTitle>,
    /// Sounds of the edit. `sounds` are the same with their files, once
    /// somebody has made them.
    pub accents: Vec<PlannedAccent>,
    pub sounds: Vec<Sound>,
    /// Where the music is behind a wall, in milliseconds of the film.
    pub muffled: Vec<(u32, u32)>,
    pub finish: Finish,
    /// Track, start in milliseconds and volume in tenths of a decibel.
    pub music: Option<(String, u32, i32)>,
    pub compose: Option<Compose>,
    /// What the director should know, in plain words.
    pub remarks: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FilmTitle {
    pub clip_id: ClipId,
    pub text: String,
    pub design: TitleDesign,
    pub at_frame: u64,
    pub frames: u64,
}

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % (n.max(1) as u64)).unwrap_or(0)
    }
    fn chance(&mut self, percent: u32) -> bool {
        self.next() % 100 < u64::from(percent)
    }
}

/// Film time: beats turned into frames.
struct Grid {
    rate: FrameRate,
    /// Beats of the music, or a steady tempo.
    music: Option<Beats>,
    bpm: u32,
    /// Beat of the music the film starts on.
    start: usize,
}

impl Grid {
    fn frames_at_ms(&self, ms: u64) -> u64 {
        let (num, den) = self.rate.fps();
        let frames = (i128::from(ms) * i128::from(num) * 2 + 1000 * i128::from(den))
            / (2000 * i128::from(den));
        u64::try_from(frames).unwrap_or(0)
    }
    /// Average beat length in microseconds.
    fn beat_us(&self) -> u64 {
        match &self.music {
            Some(b) if b.at_ms.len() > 1 => {
                let span = u64::from(b.at_ms[b.at_ms.len() - 1] - b.at_ms[0]);
                (span * 1000 / (b.at_ms.len() as u64 - 1)).max(1)
            }
            _ => 60_000_000 / u64::from(self.bpm.max(1)),
        }
    }
    /// Film frame of the `n`th beat after the start.
    fn frame(&self, n: usize) -> u64 {
        match &self.music {
            Some(b) => {
                let at = |i: usize| -> u64 {
                    match b.at_ms.get(i) {
                        Some(ms) => u64::from(*ms),
                        // Past the last beat the tempo simply goes on.
                        None => {
                            let last = b.at_ms.len() - 1;
                            u64::from(b.at_ms[last]) + (i - last) as u64 * self.beat_us() / 1000
                        }
                    }
                };
                self.frames_at_ms(at(self.start + n) - at(self.start))
            }
            None => self.frames_at_ms(n as u64 * 60_000 / u64::from(self.bpm.max(1))),
        }
    }
    fn beats_in(&self, ms: u64) -> usize {
        usize::try_from((ms * 2000 + self.beat_us()) / (2 * self.beat_us())).unwrap_or(0)
    }
}

#[derive(Clone, Debug)]
struct Slot {
    act: usize,
    beats: usize,
    shot: usize,
    speed: u16,
    /// The director asked for this length.
    fixed: bool,
}

/// Source frames that `frames` film frames eat at `speed`, when that is a
/// whole number.
pub fn eaten(frames: u64, speed: u16, source: Rational32, film: FrameRate) -> Option<i128> {
    let (qn, qd) = film.fps();
    let over = i128::from(frames) * i128::from(speed) * i128::from(source.num) * i128::from(qd);
    let unit = 100 * i128::from(source.den) * i128::from(qn);
    (unit > 0 && over % unit == 0).then(|| over / unit)
}

/// The source has at least one frame for every film frame at this speed, so
/// slow motion does not repeat frames.
pub fn is_smooth(speed: u16, source: Rational32, film: FrameRate) -> bool {
    let (qn, qd) = film.fps();
    // 30 fps footage in a 29.97 film is fine: half a percent is invisible.
    i128::from(speed) * i128::from(source.num) * i128::from(qd) * 1005
        >= 100 * i128::from(source.den) * i128::from(qn) * 1000
}

/// Whether every film frame lands on a source frame at normal speed.
fn fits_rate(source: Rational32, film: FrameRate) -> bool {
    eaten(1, 100, source, film).is_some()
}

pub fn plan_film(request: &FilmRequest, shots: &[FilmShot]) -> Result<FilmPlan, FilmError> {
    let template = &request.template;
    if let Some(seconds) = request.seconds
        && !(5..=600).contains(&seconds)
    {
        return Err(FilmError::BadLength(seconds));
    }
    if request.picks.len() > MAX_FILM_SHOTS {
        return Err(FilmError::TooManyShots);
    }
    let mut rng = Rng(request.seed ^ 0x0F11_3A9E_51ED_270B);
    let mut remarks = Vec::new();
    let (slowest, fastest) = template.tempo;
    let bpm = slowest + u32::try_from(rng.below((fastest - slowest + 1) as usize)).unwrap_or(0);
    let music = request
        .music
        .as_ref()
        .filter(|m| m.beats.at_ms.len() >= 8)
        .map(|m| m.beats.clone());
    if request.music.is_some() && music.is_none() {
        remarks.push("The music has no clear beat, so cuts follow a steady tempo.".into());
    }
    let mut grid = Grid {
        rate: request.rate,
        music,
        bpm,
        start: 0,
    };

    let mut slots = if request.picks.is_empty() {
        choose(request, shots, &grid, &mut rng, &mut remarks)?
    } else {
        follow(request, shots, &grid, &mut remarks)?
    };
    fit_lengths(request, shots, &grid, &mut slots, &mut remarks);
    if slots.is_empty() {
        return Err(FilmError::NoShots);
    }
    let total_beats: usize = slots.iter().map(|s| s.beats).sum();
    grid.start = music_start(&grid, template, &slots, total_beats);

    let clips = cut(request, shots, &grid, &slots, &mut rng)?;
    let frames = clips.iter().map(|c| c.frames).sum::<u64>();
    let fade = |ms: u32| {
        let wanted = grid.frames_at_ms(u64::from(ms)).min(frames / 4);
        u16::try_from(wanted)
            .unwrap_or(u16::MAX)
            .min(Finish::MAX_FADE_FRAMES)
    };
    let finish = Finish {
        look_strength: template.look_strength,
        grain: template.grain,
        vignette: template.vignette,
        bars: template.bars,
        fade_in_frames: fade(template.fade_in_ms),
        fade_out_frames: fade(template.fade_out_ms),
    };
    let seconds = {
        let (num, den) = request.rate.fps();
        u32::try_from((i128::from(frames) * i128::from(den)).div_euclid(i128::from(num)) + 1)
            .unwrap_or(u32::MAX)
    };
    let music = request.music.as_ref().map(|m| {
        let start = grid
            .music
            .as_ref()
            .and_then(|b| b.at_ms.get(grid.start))
            .copied()
            .unwrap_or(0);
        (m.file.clone(), start, m.volume_db_tenths)
    });
    let (accents, muffled) = {
        let mut beat = 0;
        let ms = |frames: u64| -> u32 {
            let (num, den) = request.rate.fps();
            let (num, den) = (i128::from(num), i128::from(den));
            u32::try_from((i128::from(frames) * den * 2000 + num) / (2 * num)).unwrap_or(u32::MAX)
        };
        let cuts: Vec<Cut<'_>> = clips
            .iter()
            .zip(&slots)
            .enumerate()
            .map(|(i, (clip, slot))| {
                let cut = Cut {
                    clip,
                    shot: &shots[slot.shot],
                    act: &template.acts[slot.act],
                    at_ms: ms(grid.frame(beat)),
                    bar_before_ms: ms(grid.frame(beat.saturating_sub(4))),
                    new_act: i > 0 && slots[i - 1].act != slot.act,
                    // Music composed for the film opens up at its peak.
                    strong: match &grid.music {
                        Some(beats) => beats.is_strong(grid.start + beat),
                        None => template.acts[slot.act].peak,
                    },
                };
                beat += slot.beats;
                cut
            })
            .collect();
        accents::plan(template, &cuts)
    };
    Ok(FilmPlan {
        accents,
        muffled,
        sounds: Vec::new(),
        sign_off: sign_off(request, &grid, &clips, frames),
        template: template.clone(),
        rate: request.rate,
        title: title(request, &grid, &clips, frames),
        compose: request.music.is_none().then(|| Compose {
            bpm,
            mood: template.mood.clone(),
            seconds,
            seed: request.seed,
            peak_bar: peak_bar(template, &slots),
        }),
        clips,
        frames,
        finish,
        music,
        remarks,
    })
}

/// Which act a position (in thousandths of the film) belongs to.
fn act_at(acts: &[Act], per_mille: usize) -> usize {
    let mut end = 0usize;
    for (i, act) in acts.iter().enumerate() {
        end += act.share as usize * 10;
        if per_mille < end {
            return i;
        }
    }
    acts.len() - 1
}

/// The director's shots in the director's order.
fn follow(
    request: &FilmRequest,
    shots: &[FilmShot],
    grid: &Grid,
    remarks: &mut Vec<String>,
) -> Result<Vec<Slot>, FilmError> {
    let acts = &request.template.acts;
    let count = request.picks.len();
    let mut used = BTreeSet::new();
    let mut slots = Vec::with_capacity(count);
    for (i, pick) in request.picks.iter().enumerate() {
        let index = shots
            .iter()
            .position(|s| s.id.eq_ignore_ascii_case(pick.shot.trim()))
            .ok_or_else(|| FilmError::UnknownShot(pick.shot.clone()))?;
        let shot = &shots[index];
        if !used.insert(index) {
            return Err(FilmError::ChosenTwice(shot.id.clone()));
        }
        if !fits_rate(shot.rate, request.rate) {
            return Err(FilmError::FrameRate {
                shot: shot.id.clone(),
                rate: format!("{}/{}", shot.rate.num, shot.rate.den),
            });
        }
        let act = act_at(acts, (i * 1000 + 500) / count);
        let natural = {
            let mut beats = acts[act].beats.clone();
            beats.sort_unstable();
            beats[beats.len() / 2] as usize
        };
        let speed = match pick.speed_pct {
            Some(speed) if !is_smooth(speed, shot.rate, request.rate) => {
                remarks.push(format!(
                    "{} has too few frames for {speed}% speed, so it plays at normal speed.",
                    shot.id
                ));
                100
            }
            Some(speed) => speed.clamp(
                aero_core::source::SPEED_MIN_PCT,
                aero_core::source::SPEED_MAX_PCT,
            ),
            None => 100,
        };
        slots.push(Slot {
            act,
            beats: pick
                .milliseconds
                .map_or(natural, |ms| grid.beats_in(u64::from(ms)).max(1)),
            shot: index,
            speed,
            fixed: pick.milliseconds.is_some(),
        });
    }
    if let Some(seconds) = request.seconds {
        // Stretch or shrink the free shots until the film has its length.
        let wanted = grid.beats_in(u64::from(seconds) * 1000);
        let fixed: usize = slots.iter().filter(|s| s.fixed).map(|s| s.beats).sum();
        let free: usize = slots.iter().filter(|s| !s.fixed).map(|s| s.beats).sum();
        if free > 0 {
            let room = wanted.saturating_sub(fixed).max(slots.len());
            for slot in slots.iter_mut().filter(|s| !s.fixed) {
                slot.beats = ((slot.beats * room * 2 + free) / (2 * free)).max(2);
            }
        }
    }
    Ok(slots)
}

/// Pick shots for the template's acts.
fn choose(
    request: &FilmRequest,
    shots: &[FilmShot],
    grid: &Grid,
    rng: &mut Rng,
    remarks: &mut Vec<String>,
) -> Result<Vec<Slot>, FilmError> {
    let acts = &request.template.acts;
    let someone_rated = shots.iter().any(|s| s.note.is_some());
    let usable: Vec<usize> = (0..shots.len())
        .filter(|i| {
            let s = &shots[*i];
            !s.unwanted()
                && fits_rate(s.rate, request.rate)
                && s.frames() > 0
                && (s.kind.is_calm() || s.note.is_some())
                && (s.score >= 300 || s.note.is_some())
        })
        .collect();
    if usable.is_empty() {
        return Err(FilmError::NoShots);
    }
    let odd = shots
        .iter()
        .filter(|s| !fits_rate(s.rate, request.rate))
        .count();
    if odd > 0 {
        remarks.push(format!(
            "{odd} shots were left out because their frame rate does not divide into the film's."
        ));
    }
    let wanted = grid
        .beats_in(u64::from(request.seconds.unwrap_or(60)) * 1000)
        .max(4);

    // Slot lengths, act by act. Too few shots mean longer slots.
    let mut lengths: Vec<(usize, usize)> = Vec::new();
    for stretch in 1..=3usize {
        lengths.clear();
        for (i, act) in acts.iter().enumerate() {
            let mut left = (wanted * act.share as usize + 50) / 100;
            let shortest = act.beats.iter().min().copied().unwrap_or(4) as usize;
            let before = lengths.len();
            while left > 0 {
                let mut beats = act.beats[rng.below(act.beats.len())] as usize;
                if stretch > 1 {
                    beats = act.beats.iter().max().copied().unwrap_or(4) as usize * (stretch - 1);
                }
                if beats > left {
                    beats = left;
                }
                // A stub joins the shot before it.
                if beats < shortest && lengths.len() > before {
                    let last = lengths.len() - 1;
                    lengths[last].1 += beats;
                } else {
                    lengths.push((i, beats));
                }
                left -= beats;
            }
        }
        if lengths.len() <= usable.len().min(MAX_FILM_SHOTS) {
            break;
        }
    }
    lengths.truncate(usable.len().min(MAX_FILM_SHOTS));

    let peak = acts.iter().position(|a| a.peak);
    let first_of_peak = lengths.iter().position(|(act, _)| Some(*act) == peak);
    let mut order: Vec<usize> = (0..lengths.len()).collect();
    let last = lengths.len() - 1;
    // The best shots go where they matter most: the peak, the first picture,
    // the last one, then the long slots.
    order.sort_by_key(|i| {
        let place = if Some(*i) == first_of_peak {
            0
        } else if *i == 0 {
            1
        } else if *i == last {
            2
        } else {
            3
        };
        (place, std::cmp::Reverse(lengths[*i].1), *i)
    });

    let mut chosen: Vec<Option<(usize, u16)>> = vec![None; lengths.len()];
    for slot in order {
        let (act, beats) = lengths[slot];
        let act = &acts[act];
        let need = grid.frame(beats).max(1);
        let mut best: Option<(i64, usize, u16)> = None;
        for &index in &usable {
            if chosen.iter().flatten().any(|(shot, _)| *shot == index) {
                continue;
            }
            let shot = &shots[index];
            let (speed, fit) = best_speed(act, shot, need, request);
            let mut value = shot.worth(someone_rated) + fit;
            if let Some(note) = &shot.note {
                value += if !act.roles.contains(&note.role) {
                    -160
                } else if note.role == ShotRole::Hero && Some(slot) == first_of_peak {
                    420
                } else {
                    240
                };
            }
            if let Some(place) = act.moves.iter().position(|k| *k == shot.kind) {
                value += 150 - 20 * i64::try_from(place).unwrap_or(0);
            }
            if slot == 0 || act_starts(&lengths, slot) {
                value += match act.light {
                    Light::Any => 0,
                    Light::Dark => (100 - i64::from(shot.light)) * 3,
                    Light::Bright => (i64::from(shot.light) - 100) * 3,
                }
                .clamp(-300, 200);
            }
            for (other, taken) in chosen.iter().enumerate() {
                let Some((taken, _)) = taken else { continue };
                let near = other.abs_diff(slot) == 1;
                let taken = &shots[*taken];
                if other + 1 == slot {
                    value += taken.leads_to(shot, request.template.contrast);
                } else if slot + 1 == other {
                    value += shot.leads_to(taken, request.template.contrast);
                }
                if request.template.ring && slot == last && other == 0 && last > 2 {
                    // Back where it began: the same place, best from afar.
                    if taken.media_id == shot.media_id || shot.looks_like(taken) {
                        value += 260;
                    }
                    continue;
                }
                if shot.looks_like(taken) {
                    value -= 700;
                }
                if taken.media_id == shot.media_id {
                    value -= if near { 160 } else { 60 };
                }
            }
            // A little chance, so that another try gives another film.
            value += i64::try_from(rng.below(90)).unwrap_or(0);
            if best.is_none_or(|(v, _, _)| value > v) {
                best = Some((value, index, speed));
            }
        }
        chosen[slot] = best.map(|(_, index, speed)| (index, speed));
    }
    let mut taken: Vec<(usize, u16)> = chosen.into_iter().flatten().collect();
    if request.template.in_order {
        taken.sort_by_key(|(i, _)| (shots[*i].media_id, shots[*i].in_frame));
    }
    Ok(lengths
        .iter()
        .zip(taken)
        .map(|((act, beats), (shot, speed))| Slot {
            act: *act,
            beats: *beats,
            shot,
            speed,
            fixed: false,
        })
        .collect())
}

fn act_starts(lengths: &[(usize, usize)], slot: usize) -> bool {
    slot > 0 && lengths[slot - 1].0 != lengths[slot].0
}

/// The first of the act's speeds that suits this shot, and what the choice is
/// worth: shots that are too short for the slot or too fast lose.
fn best_speed(act: &Act, shot: &FilmShot, need: u64, request: &FilmRequest) -> (u16, i64) {
    let limit = i64::from(request.template.max_motion);
    let mut fallback = (100, i64::MIN);
    for speed in &act.speeds {
        if !is_smooth(*speed, shot.rate, request.rate) {
            continue;
        }
        let Some(source) = eaten(need, *speed, shot.rate, request.rate).or_else(|| {
            // The exact cut frame may move by one; the length is what counts.
            eaten(need / 4 * 4, *speed, shot.rate, request.rate)
        }) else {
            continue;
        };
        let movement = i64::from(shot.speed) * i64::from(*speed) / 100;
        let short = (source - shot.frames()).max(0);
        let lack = i64::try_from(short * 900 / source.max(1)).unwrap_or(900);
        let hurry = ((movement - limit).max(0) * 500 / limit.max(1)).min(900);
        let value = -lack - hurry;
        if value == 0 {
            return (*speed, 0);
        }
        if value > fallback.1 {
            fallback = (*speed, value);
        }
    }
    if fallback.1 == i64::MIN {
        (100, -900)
    } else {
        fallback
    }
}

/// Shorten slots to what their shots hold and give the lost beats to shots
/// with room, so the film keeps its length when it can.
fn fit_lengths(
    request: &FilmRequest,
    shots: &[FilmShot],
    grid: &Grid,
    slots: &mut [Slot],
    remarks: &mut Vec<String>,
) {
    // Most whole beats of a shot at its speed. One beat of air is left for
    // rounding the cut to the music.
    let room = |slot: &Slot| -> usize {
        let shot = &shots[slot.shot];
        let film_frames =
            shot.frames() * 100 * i128::from(shot.rate.den) * i128::from(request.rate.fps().0)
                / (i128::from(slot.speed)
                    * i128::from(shot.rate.num)
                    * i128::from(request.rate.fps().1));
        let mut beats = 0;
        while beats < 64 && i128::from(grid.frame(beats + 1)) < film_frames {
            beats += 1;
        }
        beats
    };
    let wanted: usize = slots.iter().map(|s| s.beats).sum();
    let mut shortened = Vec::new();
    for slot in slots.iter_mut() {
        let mut most = room(slot);
        if most < slot.beats && slot.speed > 100 {
            slot.speed = 100;
            most = room(slot);
        }
        if most < slot.beats {
            if slot.fixed {
                shortened.push(shots[slot.shot].id.clone());
            }
            slot.beats = most.max(1);
        }
    }
    if !shortened.is_empty() {
        remarks.push(format!(
            "Shorter than asked, because the shot is no longer: {}.",
            shortened.join(", ")
        ));
    }
    let mut missing = wanted.saturating_sub(slots.iter().map(|s| s.beats).sum());
    // Two beats at a time, longest room first, never more than doubling.
    let start: Vec<usize> = slots.iter().map(|s| s.beats).collect();
    while missing >= 2 {
        let candidate = (0..slots.len())
            .filter(|i| {
                !slots[*i].fixed
                    && slots[*i].beats + 2 <= room(&slots[*i])
                    && slots[*i].beats + 2 <= start[*i] * 2
            })
            .max_by_key(|i| (room(&slots[*i]) - slots[*i].beats, std::cmp::Reverse(*i)));
        let Some(i) = candidate else { break };
        slots[i].beats += 2;
        missing -= 2;
    }
}

/// The beat of the music the film starts on: a bar, chosen so that the high
/// point of the music falls on the first shot of the peak.
fn music_start(grid: &Grid, template: &Template, slots: &[Slot], total: usize) -> usize {
    let Some(beats) = &grid.music else { return 0 };
    let peak_beat = beats
        .at_ms
        .iter()
        .position(|ms| *ms >= beats.peak_ms)
        .unwrap_or(0);
    let before = slots
        .iter()
        .take_while(|s| !template.acts[s.act].peak)
        .map(|s| s.beats)
        .sum::<usize>();
    let latest = beats.at_ms.len().saturating_sub(total + 1);
    let wanted = if before == total {
        beats.first_bar
    } else {
        peak_beat.saturating_sub(before)
    };
    let start = wanted.min(latest);
    // Down to the start of a bar, unless that is before the first one.
    if start <= beats.first_bar {
        beats.first_bar.min(latest)
    } else if before != total && peak_beat >= before && start == wanted {
        // The peak is on a bar already; keep the cut exactly there.
        start
    } else {
        start - (start - beats.first_bar) % 4
    }
}

/// Bar on which the act with the peak starts, unless it opens the film.
fn peak_bar(template: &Template, slots: &[Slot]) -> Option<u32> {
    let first = slots.iter().position(|s| template.acts[s.act].peak)?;
    let beats: usize = slots[..first].iter().map(|s| s.beats).sum();
    u32::try_from(beats / 4).ok().filter(|bar| *bar > 0)
}

/// Exact clips: cut frames from the grid, the best part of every shot,
/// transitions and moves.
fn cut(
    request: &FilmRequest,
    shots: &[FilmShot],
    grid: &Grid,
    slots: &[Slot],
    rng: &mut Rng,
) -> Result<Vec<FilmClip>, FilmError> {
    let template = &request.template;
    let peak_start = slots.iter().position(|s| template.acts[s.act].peak);
    let mut clips: Vec<FilmClip> = Vec::with_capacity(slots.len());
    let mut beat = 0;
    let mut at = 0u64;
    let mut moves = rng.below(2);
    let usual_beat = grid.frames_at_ms(grid.beat_us() / 1000);
    for (i, slot) in slots.iter().enumerate() {
        let shot = &shots[slot.shot];
        let act = &template.acts[slot.act];
        beat += slot.beats;
        let frames = grid.frame(beat).saturating_sub(at).max(1);

        // A ramp through the shot before the peak, when it has the frames.
        let mut speed = slot.speed;
        let mut ramp = SpeedRamp::None;
        if template.ramp_into_peak
            && peak_start == Some(i + 1)
            && is_smooth(SpeedRamp::SpeedUp.slowest_pct(200), shot.rate, request.rate)
            && eaten(frames, 200, shot.rate, request.rate).is_some_and(|n| n <= shot.frames())
        {
            speed = 200;
            ramp = SpeedRamp::SpeedUp;
        }
        let (speed, source) = match eaten(frames, speed, shot.rate, request.rate) {
            Some(source) if source <= shot.frames() => (speed, source),
            _ => {
                ramp = SpeedRamp::None;
                let source =
                    eaten(frames, 100, shot.rate, request.rate).ok_or(FilmError::NoShots)?;
                (100, source)
            }
        };

        if ramp == SpeedRamp::None
            && is_smooth(act.ramp.slowest_pct(speed), shot.rate, request.rate)
        {
            ramp = act.ramp;
        }

        // The best part, leaving frames for the next
        // transition when the shot has them.
        let (first, last) = (i128::from(shot.in_frame), i128::from(shot.out_frame));
        let tail = eaten(usual_beat.min(30), speed, shot.rate, request.rate).unwrap_or(0);
        let free = last - first - source;
        let latest = if free > tail {
            last - source - tail
        } else {
            last - source
        };
        let in_frame = shot
            .best_start(source, first, latest)
            // A shot shorter than its slot may borrow from the video itself.
            .min(i128::from(shot.media_frames) - source)
            .max(0);

        let (transition_frames, transition) = if i == 0 {
            (0, TransitionKind::Fade)
        } else {
            let new_act = slots[i - 1].act != slot.act;
            let hard = if new_act {
                act.enter_hard || act.breath || act.hard_cuts == 100
            } else {
                rng.chance(act.hard_cuts)
            };
            let previous = clips[i - 1].frames;
            let longest = frames.min(previous) / 2;
            let length = usual_beat.clamp(8, 30).min(longest);
            if hard || length < 6 || act.transitions.is_empty() {
                (0, TransitionKind::Fade)
            } else {
                let kind = if new_act {
                    act.transitions[0]
                } else {
                    act.transitions[rng.below(act.transitions.len())]
                };
                (length, kind)
            }
        };
        let motion = if template.still_motion
            && speed == 100
            && shot.speed < STANDS_STILL
            && matches!(shot.kind, ShotKind::Still | ShotKind::Unclear)
        {
            moves += 1;
            if moves.is_multiple_of(2) {
                ClipMotion::PushIn
            } else {
                ClipMotion::PullOut
            }
        } else if act.lean
            && !matches!(shot.kind, ShotKind::Still | ShotKind::Spin)
            && rng.chance(LEANING)
        {
            moves += 1;
            match shot.kind {
                ShotKind::PanLeft => ClipMotion::RollLeft,
                ShotKind::PanRight => ClipMotion::RollRight,
                _ if moves.is_multiple_of(2) => ClipMotion::RollLeft,
                _ => ClipMotion::RollRight,
            }
        } else {
            ClipMotion::None
        };
        let clip_id = request
            .first_clip_id
            .0
            .checked_add(i as u64)
            .map(ClipId)
            .ok_or(FilmError::Ids)?;
        clips.push(FilmClip {
            clip_id,
            shot: shot.id.clone(),
            act: act.name.clone(),
            media_id: shot.media_id,
            rate: shot.rate,
            in_frame: u64::try_from(in_frame).unwrap_or(0),
            frames,
            speed_pct: speed,
            ramp,
            motion,
            effect: act.effect,
            transition_frames,
            transition,
        });
        at += frames;
    }
    Ok(clips)
}

/// The name of the film over its first picture.
fn title(request: &FilmRequest, grid: &Grid, clips: &[FilmClip], frames: u64) -> Option<FilmTitle> {
    let (name, below) = (request.title.trim(), request.subtitle.trim());
    // Only a day or a place: a small line in the corner.
    let alone = name.is_empty();
    let text = if alone { below } else { name };
    if text.is_empty() {
        return None;
    }
    let at = grid.frames_at_ms(700).min(frames / 8);
    let first = clips.first().map_or(0, |c| c.frames);
    // Long enough to read, gone before the film gets going.
    let length = first
        .saturating_sub(at)
        .clamp(grid.frames_at_ms(2600), grid.frames_at_ms(4800))
        .min(frames.saturating_sub(at));
    (length > 0).then(|| FilmTitle {
        clip_id: ClipId(request.first_clip_id.0 + clips.len() as u64),
        text: text.to_owned(),
        design: if alone {
            TitleDesign {
                style: TitleStyle::Caption,
                position: TitlePosition::LowerLeft,
                animation: TitleAnimation::Typing,
                ..TitleDesign::default()
            }
        } else {
            TitleDesign {
                subtitle: below.to_owned(),
                style: request.template.title.style,
                position: request.template.title.position,
                animation: request.template.title.animation,
                ..TitleDesign::default()
            }
        },
        at_frame: at,
        frames: length,
    })
}

/// The name at the end, over the last picture until the film is over.
fn sign_off(
    request: &FilmRequest,
    grid: &Grid,
    clips: &[FilmClip],
    frames: u64,
) -> Option<FilmTitle> {
    let text = request.sign_off.trim();
    let last = clips.last()?.frames;
    if text.is_empty() || clips.len() < 2 {
        return None;
    }
    // The picture is seen alone first.
    let length = (last * 3 / 4).min(grid.frames_at_ms(6500));
    (length >= grid.frames_at_ms(1000)).then(|| FilmTitle {
        clip_id: ClipId(request.first_clip_id.0 + clips.len() as u64 + 1),
        text: text.to_owned(),
        design: TitleDesign {
            subtitle: String::new(),
            style: request.template.title.style,
            position: TitlePosition::Center,
            animation: TitleAnimation::Focus,
            ..TitleDesign::default()
        },
        at_frame: frames - length,
        frames: length,
    })
}

impl FilmPlan {
    /// The film in one piece, the way the project takes it.
    #[allow(clippy::float_arithmetic, reason = "decibels, not time")]
    pub fn arrangement(&self) -> Arrangement {
        let short = |v: u64| u32::try_from(v).unwrap_or(u32::MAX);
        Arrangement {
            clips: self
                .clips
                .iter()
                .map(|c| ArrangedClip {
                    clip_id: c.clip_id,
                    media_id: c.media_id,
                    from: short(c.in_frame),
                    frames: short(c.frames),
                    speed_pct: c.speed_pct,
                    ramp: c.ramp,
                    motion: c.motion,
                    effect: c.effect,
                    look: CreativeLook::None,
                    adjust: ColorAdjust::default(),
                    transition_frames: short(c.transition_frames),
                    transition_kind: c.transition,
                    protected: false,
                })
                .collect(),
            titles: self
                .title
                .iter()
                .chain(&self.sign_off)
                .map(|t| ArrangedTitle {
                    clip_id: t.clip_id,
                    text: t.text.clone(),
                    design: t.design.clone(),
                    at: short(t.at_frame),
                    frames: short(t.frames),
                    protected: false,
                })
                .collect(),
            look: self.template.look,
            adjust: ColorAdjust::default(),
            finish: self.finish,
            music: self
                .music
                .as_ref()
                .map(|(file, start_ms, volume)| ArrangedMusic {
                    file_path: file.into(),
                    volume_db: f64::from(*volume) / 10.0,
                    start_ms: *start_ms,
                    shape: MusicShape {
                        muffled: self
                            .muffled
                            .iter()
                            .map(|&(from_ms, to_ms)| Muffled { from_ms, to_ms })
                            .collect(),
                        ..MusicShape::default()
                    },
                }),
            sounds: self.sounds.clone(),
            graphics: Vec::new(),
        }
    }
}

/// Replace the generated film on the timeline by this one, as one undo step.
/// A ready-made opening and closing stay. Clips a person made or changed are
/// never replaced; with any of those on the timeline nothing happens and the
/// error says how many there are.
pub fn apply_film(
    session: &mut ProjectSession,
    expected: Rev,
    plan: &FilmPlan,
) -> Result<Rev, FilmApplyError> {
    let (now, edges) = session.arrangement()?.without_edges(session.media_list());
    let own = now.own_work();
    if own > 0 {
        return Err(FilmError::Protected(own).into());
    }
    let mut film = plan.arrangement().with_edges(edges);
    film.sounds = settle_sounds(now.sounds, film.sounds);
    film.graphics = settle_graphics(now.graphics);
    Ok(session.arrange(expected, &film)?)
}

/// The moving graphics that a new film keeps: marks of places in the videos,
/// which are seen wherever it shows them. The others belong to a time of the
/// film that is gone, like titles.
pub fn settle_graphics(before: Vec<Graphic>) -> Vec<Graphic> {
    let mut kept = before;
    kept.retain(|g| g.media().is_some());
    kept
}

/// The sounds of a film that replaces another. What happens in the videos stays
/// heard; accents belong to the cuts of one film and go with them.
pub fn settle_sounds(before: Vec<Sound>, accents: Vec<Sound>) -> Vec<Sound> {
    let highest = before.iter().map(|s| s.id).max().unwrap_or(0);
    let mut all = before;
    all.retain(|s| s.cut().is_none());
    all.extend(
        accents
            .into_iter()
            .zip(highest + 1..)
            .map(|(s, id)| Sound { id, ..s }),
    );
    all
}

#[derive(Debug, thiserror::Error)]
pub enum FilmApplyError {
    #[error(transparent)]
    Film(#[from] FilmError),
    #[error(transparent)]
    Session(#[from] SessionError),
}

/// Smallest clip id that no clip or title on the timeline uses, with room for
/// a whole film above it.
pub fn next_clip_id(session: &ProjectSession) -> Result<ClipId, SessionError> {
    let view = session.timeline_view()?;
    let highest = view
        .clips
        .iter()
        .map(|c| c.clip_id.0)
        .chain(view.titles.iter().map(|t| t.clip_id.0))
        .max()
        .unwrap_or(0);
    Ok(ClipId(highest.saturating_add(1)))
}

/// Whether the plan changes colours at all; used to describe it.
pub fn is_graded(plan: &FilmPlan) -> bool {
    plan.template.look != CreativeLook::None && plan.template.look_strength > 0
}
