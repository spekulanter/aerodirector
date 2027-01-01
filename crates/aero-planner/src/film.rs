//! Builds one film from a template, the shots of the footage and a beat grid.
//!
//! The director (an AI or a person) may choose the shots and their order; the
//! planner then finds lengths, exact cut frames on the beat, the best part of
//! every shot, transitions, moves and titles. Without choices it also picks
//! the shots, from their quality and any notes about them.
//!
//! All time arithmetic is integer and the same request gives the same film.

use crate::accents::{self, Cut, PlannedAccent};
use crate::rhythm::{self, Rhythm};
use crate::template::{Accents, Act, Light, Template};
use aero_analysis::{
    AnalysisReport,
    shots::{ShotKind, likeness, qualities},
};
use aero_api::{
    ArrangedClip, ArrangedMusic, ArrangedPart, ArrangedTitle, Arrangement, MediaDescriptor,
    ProjectSession, SessionError, ShotNote, ShotRole,
};
use aero_core::{
    graphic::Graphic,
    history::Rev,
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind},
    sound::{Muffled, MusicShape, Sound},
    style::{
        ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleAnimation, TitleDecor,
        TitleDesign, TitlePosition, TitleStyle,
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
/// Two shots that differ less than this in light and colour show the same kind
/// of place.
const SAME_TONE: i32 = 12;
/// A moment of a shot below this quality (0 to 1000) is not worth showing.
const POOR: u16 = 500;
/// How far the picture has to move in the footage a jump leaves out, in
/// hundredths of a percent of the frame.
const JUMP_SEEN: i128 = 1_200;
/// A moment that goes on as the one before it.
const GOES_ON: u16 = 720;
/// A digital move is added to shots slower than this at the picture edge
/// (hundredths of a percent of the frame per second).
const STANDS_STILL: u32 = 90;
/// Percent of the moving shots whose horizon leans in an act that wants it.
const LEANING: u32 = 40;

/// A flight needs time to race, to look and to race again, and eats two or
/// three times as much footage; from and to in milliseconds.
const FLIGHT_MS: (u64, u64) = (2400, 4400);
/// A calm shot between fast ones lasts at least this long, in milliseconds.
const REST_MS: u64 = 3200;
/// Movement at the picture edge that is neither calm nor hurried.
const EVEN: i64 = 600;
/// A piece of a shot that jumps ahead is seen at least for so long, one beat or
/// two of them.
const SHORTEST_JUMP_MS: u64 = 600;
/// Shots between two flights.
const BETWEEN_FLIGHTS: usize = 2;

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
    /// Positive for green, negative for purple.
    pub green: i16,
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

    /// How different two shots feel in light and colour, 0 to 400.
    pub fn contrast_to(&self, other: &Self) -> i64 {
        let light = i64::from(self.light.abs_diff(other.light));
        let warmth = i64::from(self.warmth.abs_diff(other.warmth));
        let green = i64::from(self.green.abs_diff(other.green));
        (light * 2).min(200) + (warmth * 4).min(100) + (green * 4).min(100)
    }

    /// The same light and the same colours, as two shots of one meadow have even
    /// when the camera looks another way.
    fn same_tone(&self, other: &Self) -> bool {
        let light = i32::from(self.light.abs_diff(other.light));
        let warmth = i32::from(self.warmth.abs_diff(other.warmth));
        let green = i32::from(self.green.abs_diff(other.green));
        light + 2 * (warmth + green) <= SAME_TONE
    }

    /// What it is worth to see `next` right after this shot.
    pub(crate) fn leads_to(&self, next: &Self, contrast: u8) -> i64 {
        // A film that flows loses by jumps, one that hits wins by them.
        let mut value = self.contrast_to(next) * (i64::from(contrast) - 25) / 100;
        value += match (self.kind, next.kind) {
            // Movement goes on across the cut, or bounces off it.
            _ if self.bounces_off(next) => -260,
            (ShotKind::PushIn, ShotKind::PullOut) | (ShotKind::PullOut, ShotKind::PushIn) => -90,
            (ShotKind::PanLeft, ShotKind::PanLeft) | (ShotKind::PanRight, ShotKind::PanRight) => 40,
            (a, b) if a == b => -40,
            _ => 0,
        };
        // A film that flows may stay in one light, any other moves on.
        if contrast >= 25 && self.same_tone(next) {
            value -= 240;
        }
        value
    }

    /// The picture runs to one side and in the next shot straight back.
    fn bounces_off(&self, next: &Self) -> bool {
        matches!(
            (self.kind, next.kind),
            (ShotKind::PanLeft, ShotKind::PanRight) | (ShotKind::PanRight, ShotKind::PanLeft)
        )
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

    /// Where `source` frames of this shot look best, but away from moments when
    /// the camera jerks. The start lies in `first..=latest`. The shot is left
    /// when what it is about is nearest: an approach is seen to its end, and one
    /// that pulls away from its start.
    pub fn best_start(&self, source: i128, first: i128, latest: i128) -> i128 {
        let second = i128::from(self.rate.num) / i128::from(self.rate.den.max(1));
        let moment = self.note.as_ref().and_then(|n| n.moment).map(i128::from);
        match (moment, self.kind) {
            (Some(at), ShotKind::PullOut | ShotKind::Backward) => {
                self.start_near(at - second / 3, 12, source, first, latest)
            }
            (Some(at), _) => self.start_near(at + second / 3 - source, 12, source, first, latest),
            (None, ShotKind::PushIn) => self.start_near(latest, 3, source, first, latest),
            (None, ShotKind::PullOut) => self.start_near(first, 3, source, first, latest),
            _ => self.centred_start(source, first, latest),
        }
    }

    /// The same with the best moment in the middle, where a shot that races,
    /// slows down and races again is slow.
    fn centred_start(&self, source: i128, first: i128, latest: i128) -> i128 {
        let moment = self.note.as_ref().and_then(|n| n.moment);
        let middle = i128::from(moment.unwrap_or(self.key_frame)) - source / 2;
        let weight = if moment.is_some() { 12 } else { 1 };
        self.start_near(middle, weight, source, first, latest)
    }

    /// The best start not far from `wanted`. Each frame away from it costs
    /// `weight`, where a moment without a fault costs next to nothing and one
    /// that jerks two thousand.
    fn start_near(
        &self,
        wanted: i128,
        weight: i128,
        source: i128,
        first: i128,
        latest: i128,
    ) -> i128 {
        let latest = latest.max(first);
        let middle = wanted.clamp(first, latest);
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
            bad + (start - middle).abs() * weight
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
        let samples = &report.borrow().samples;
        let quality: Vec<(u64, u16)> = qualities(samples)
            .iter()
            .zip(samples)
            .map(|(rated, s)| {
                let score = rated.0.clamp(0, 1000);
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
                media_frames: video.whole_frames(),
                in_frame: from,
                out_frame: to.min(video.whole_frames()),
                key_frame: shot.key_frame,
                kind: shot.kind,
                speed: shot.speed,
                score: shot.score,
                issues: shot.issues.iter().map(|i| i.name()).collect(),
                light: shot.light,
                warmth: shot.warmth,
                green: shot.green,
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
    /// Only from one frame of the clip to another.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect_part: Option<(u64, u64)>,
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
    /// The beat with the high point of the music, if there is music.
    fn peak_beat(&self) -> Option<usize> {
        let beats = self.music.as_ref()?;
        beats.at_ms.iter().position(|ms| *ms >= beats.peak_ms)
    }
    /// From the first bar of the music to its high point.
    fn beats_to_peak(&self) -> Option<usize> {
        let first = self.music.as_ref()?.first_bar;
        self.peak_beat()?.checked_sub(first)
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
    /// How many times longer shots have to be in beats, because the music is
    /// that much faster than the kind of film expects.
    fn times(&self, (from, to): (u32, u32)) -> usize {
        let expected = 120_000_000 / u64::from((from + to).max(1));
        usize::from(expected * 10 >= self.beat_us() * 14) + 1
    }
    fn beats_in(&self, ms: u64) -> usize {
        usize::try_from((ms * 2000 + self.beat_us()) / (2 * self.beat_us())).unwrap_or(0)
    }
}

#[derive(Clone, Debug)]
struct Slot {
    act: usize,
    /// A change of speed that this shot gets for itself; `None` inside of it
    /// is a shot that must stay calm.
    ramp: Option<SpeedRamp>,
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

/// Source frames that `frames` film frames touch at `speed`. A clip may end
/// inside a frame of its video.
fn needed(frames: u64, speed: u16, source: Rational32, film: FrameRate) -> Option<i128> {
    let (qn, qd) = film.fps();
    let over = i128::from(frames) * i128::from(speed) * i128::from(source.num) * i128::from(qd);
    let unit = 100 * i128::from(source.den) * i128::from(qn);
    fits_rate(source, film).then(|| (over + unit - 1) / unit)
}

pub fn plan_film(request: &FilmRequest, shots: &[FilmShot]) -> Result<FilmPlan, FilmError> {
    let request = &FilmRequest {
        template: request
            .template
            .clone()
            .for_seconds(request.seconds.unwrap_or(60)),
        ..request.clone()
    };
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
        follow(request, shots, &grid, &mut rng, &mut remarks)?
    };
    fit_lengths(request, shots, &grid, &mut slots, &mut remarks);
    if slots.is_empty() {
        return Err(FilmError::NoShots);
    }
    take_flight(request, shots, &grid, &mut slots);
    let total_beats: usize = slots.iter().map(|s| s.beats).sum();
    grid.start = music_start(&grid, template, &slots, total_beats);

    let mut clips = cut(request, shots, &grid, &slots, &mut rng)?;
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
                    late_ms: ms(clip.change_frames()),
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
    go_black(template, &grid, &slots, &mut clips);
    // Somebody who chose the shots also says which of them jump.
    let clips = if request.picks.is_empty() {
        jump_ahead(request, shots, &grid, &slots, clips)
    } else {
        clips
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
    rng: &mut Rng,
    remarks: &mut Vec<String>,
) -> Result<Vec<Slot>, FilmError> {
    let acts = &request.template.acts;
    let count = request.picks.len();
    let mut places: Vec<usize> = (0..count)
        .map(|i| act_at(acts, (i * 1000 + 500) / count))
        .collect();
    for i in 1..count {
        // A part of one flight holds one shot.
        if places[i] == places[i - 1] && acts[places[i]].one_shot && places[i] + 1 < acts.len() {
            places[i] += 1;
            let here = places[i];
            places[i + 1..].iter_mut().for_each(|p| *p = (*p).max(here));
        }
    }
    let peak = acts.iter().position(|a| a.peak);
    let times = grid.times(request.template.tempo);
    let mut natural = (0..acts.len()).flat_map(|act| {
        let inside = places.iter().filter(|p| **p == act).count();
        if !acts[act].phrases.is_empty() {
            return rhythm::own_for_shots(&acts[act].phrases, inside, &mut |n| rng.below(n));
        }
        let rhythm = acts[act].rhythm.of(act, acts.len(), peak);
        rhythm::for_shots(rhythm, &acts[act].beats, inside, &mut |n| rng.below(n))
    });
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
        let act = places[i];
        let natural = natural.next().unwrap_or(4) * times;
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
            ramp: None,
            fixed: pick.milliseconds.is_some(),
        });
    }
    if let Some(seconds) = request.seconds {
        // Stretch or shrink the free shots until the film has its length.
        let wanted = grid.beats_in(u64::from(seconds) * 1000);
        for slot in slots
            .iter_mut()
            .filter(|s| acts[s.act].one_shot && !s.fixed)
        {
            let share = (wanted * acts[slot.act].share as usize + 50) / 100;
            slot.beats = flight_beats(acts, slot.act, share, grid);
        }
        let free = |s: &Slot| !s.fixed && !acts[s.act].one_shot;
        let fixed: usize = slots.iter().filter(|s| !free(s)).map(|s| s.beats).sum();
        let natural: usize = slots.iter().filter(|s| free(s)).map(|s| s.beats).sum();
        if natural > 0 {
            let room = wanted.saturating_sub(fixed).max(slots.len());
            // Pairs of beats, so that cuts stay on the strong ones.
            for slot in slots.iter_mut().filter(|s| free(s)) {
                slot.beats = ((slot.beats * room + natural) / (2 * natural)).max(1) * 2;
            }
            let mut now: usize = slots.iter().filter(|s| free(s)).map(|s| s.beats).sum();
            while now + 1 < room || now > room + 1 {
                let longest = slots
                    .iter_mut()
                    .filter(|s| free(s))
                    .max_by_key(|s| s.beats)
                    .expect("there are free shots");
                if now < room {
                    longest.beats += 2;
                    now += 2;
                } else if longest.beats > 2 {
                    longest.beats -= 2;
                    now -= 2;
                } else {
                    break;
                }
            }
        }
    }
    Ok(slots)
}

/// How long a part of one flight is: whole bars, so that the cut after it falls
/// on a strong beat. Music made for the film has its high point near that cut;
/// then the flight ends with it.
fn flight_beats(acts: &[Act], act: usize, about: usize, grid: &Grid) -> usize {
    let to_peak = grid.beats_to_peak().filter(|beats| {
        acts.get(act + 1).is_some_and(|next| next.peak)
            && act == 0
            && beats.abs_diff(about) * 3 <= about
    });
    to_peak.unwrap_or((about + 2) / 4 * 4).max(4)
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

    let peak = acts.iter().position(|a| a.peak);
    // Slot lengths, act by act. Too few shots mean longer slots.
    let mut lengths: Vec<(usize, usize)> = Vec::new();
    let times = grid.times(request.template.tempo);
    let held = held_ms(&usable, shots);
    for stretch in times..=times + 2 {
        lengths.clear();
        // What the part before took more, and what it left.
        let (mut more, mut less) = (0, 0);
        for (i, act) in acts.iter().enumerate() {
            let mut left = ((wanted * act.share as usize + 50) / 100 + less)
                .saturating_sub(more)
                .max(1);
            (more, less) = (0, 0);
            let rhythm = act.rhythm.of(i, acts.len(), peak);
            if act.one_shot {
                let bars = flight_beats(acts, i, left, grid);
                (more, less) = (bars.saturating_sub(left), left.saturating_sub(bars));
                lengths.push((i, bars));
                continue;
            }
            if !act.phrases.is_empty() {
                let (least, most) = rhythm::own_bounds(&act.phrases);
                let most = most.min(grid.beats_in(held)).max(least);
                let inside =
                    rhythm::own_lengths(&act.phrases, left, (least, most * stretch), &mut |n| {
                        rng.below(n)
                    });
                lengths.extend(inside.into_iter().map(|beats| (i, beats)));
                continue;
            }
            if rhythm != Rhythm::Steady {
                // Twice as long shots are the same phrases over half the time.
                let (least_ms, most) = rhythm::bounds_ms(&act.beats);
                let least = grid.beats_in(least_ms).max(1).div_ceil(stretch);
                let most = grid.beats_in(most.min(held).max(least_ms)) / stretch;
                let mut inside = rhythm::lengths(
                    rhythm,
                    &act.beats,
                    left / stretch,
                    (least, most),
                    &mut |n| rng.below(n),
                );
                inside.iter_mut().for_each(|b| *b *= stretch);
                let rest = left - inside.iter().sum::<usize>();
                match inside.iter_mut().max() {
                    Some(longest) => *longest += rest,
                    None if rest > 0 => inside.push(rest),
                    None => {}
                }
                lengths.extend(inside.into_iter().map(|beats| (i, beats)));
                continue;
            }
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

    let resting = rest_slots(&request.template, grid, &mut lengths);
    let racing = flight_slots(&request.template, grid, &lengths, &resting);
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

    let mut chosen: Vec<Option<(usize, u16, Option<SpeedRamp>)>> = vec![None; lengths.len()];
    for slot in order {
        let (act, beats) = lengths[slot];
        let act = &acts[act];
        let need = grid.frame(beats).max(1);
        let mut best: Option<(i64, usize, u16, Option<SpeedRamp>)> = None;
        for &index in &usable {
            if chosen.iter().flatten().any(|(shot, _, _)| *shot == index) {
                continue;
            }
            let shot = &shots[index];
            let flight = racing
                .contains(&slot)
                .then(|| flight(&request.template, shot, need, request))
                .flatten();
            let rests = resting.contains(&slot);
            let (speed, fit) = match flight {
                Some((speed, _)) => (speed, 300),
                None if rests => calm_speed(shot, need, request),
                None => best_speed(act, shot, need, request),
            };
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
                let Some((taken, _, _)) = taken else { continue };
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
                // Every place once before one comes again.
                if shot.same_tone(taken) {
                    value -= 90;
                }
            }
            // A little chance, so that another try gives another film.
            value += i64::try_from(rng.below(90)).unwrap_or(0);
            if best.is_none_or(|(v, _, _, _)| value > v) {
                let calm = rests.then_some(SpeedRamp::None);
                best = Some((value, index, speed, flight.map(|(_, ramp)| ramp).or(calm)));
            }
        }
        chosen[slot] = best.map(|(_, index, speed, ramp)| (index, speed, ramp));
    }
    let mut taken: Vec<(usize, u16, Option<SpeedRamp>)> = chosen.into_iter().flatten().collect();
    if request.template.in_order {
        taken.sort_by_key(|(i, _, _)| (shots[*i].media_id, shots[*i].in_frame));
    }
    Ok(lengths
        .iter()
        .zip(taken)
        .map(|((act, beats), (shot, speed, ramp))| Slot {
            act: *act,
            beats: *beats,
            shot,
            speed,
            ramp,
            fixed: false,
        })
        .collect())
}

/// How long the better held shots of the footage are, in milliseconds. No place
/// in the film should ask for more: one in four can fill it.
fn held_ms(usable: &[usize], shots: &[FilmShot]) -> u64 {
    let mut all: Vec<u64> = usable
        .iter()
        .map(|i| {
            let shot = &shots[*i];
            let (num, den) = (i128::from(shot.rate.num), i128::from(shot.rate.den));
            u64::try_from(shot.frames() * 1000 * den / num.max(1)).unwrap_or(0)
        })
        .collect();
    all.sort_unstable_by(|a, b| b.cmp(a));
    all.get(all.len() / 4).copied().unwrap_or(u64::MAX)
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
        let Some(source) = needed(need, *speed, shot.rate, request.rate) else {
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

/// The speed of a shot that has to be calm: real slow motion where the footage
/// has the frames for it, normal speed otherwise. Hurried shots lose.
fn calm_speed(shot: &FilmShot, need: u64, request: &FilmRequest) -> (u16, i64) {
    let room = |speed| {
        needed(need, speed, shot.rate, request.rate)
            .map(|source| ((source - shot.frames()).max(0), source.max(1)))
    };
    let speed = if is_smooth(50, shot.rate, request.rate) && room(50).is_some_and(|r| r.0 == 0) {
        50
    } else {
        100
    };
    let lack = room(speed).map_or(900, |(short, source)| short * 900 / source);
    let movement = i64::from(shot.speed) * i64::from(speed) / 100;
    let calm = ((EVEN - movement) / 2).clamp(-600, 300);
    (speed, calm - i64::try_from(lack).unwrap_or(900))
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
    let acts = &request.template.acts;
    let in_act = |slots: &[Slot], act: usize| -> usize {
        slots.iter().filter(|s| s.act == act).map(|s| s.beats).sum()
    };
    let wanted: Vec<usize> = (0..acts.len()).map(|act| in_act(slots, act)).collect();
    let mut shortened = Vec::new();
    for slot in slots.iter_mut() {
        let mut most = room(slot);
        if most < slot.beats && slot.speed > 100 {
            slot.speed = 100;
            slot.ramp = None;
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
    // Two beats at a time, never more than doubling. The shot that has grown
    // the least comes first, so that long shots stay long and short ones short.
    let start: Vec<usize> = slots.iter().map(|s| s.beats).collect();
    let grow = |slots: &mut [Slot], mut missing: usize, may: &dyn Fn(usize) -> bool| {
        while missing >= 2 {
            let candidate = (0..slots.len())
                .filter(|i| {
                    may(slots[*i].act)
                        && !slots[*i].fixed
                        && slots[*i].beats + 2 <= room(&slots[*i])
                        && slots[*i].beats + 2 <= start[*i] * 2
                })
                .min_by_key(|i| {
                    let grown = slots[*i].beats * 100 / start[*i].max(1);
                    (grown, std::cmp::Reverse(slots[*i].beats), *i)
                });
            let Some(i) = candidate else { break };
            slots[i].beats += 2;
            missing -= 2;
        }
    };
    // A part makes up for its own shots, so that the next one starts where it
    // should. One flight is as long as it was meant to be.
    for (act, wanted) in wanted.iter().enumerate() {
        let missing = wanted.saturating_sub(in_act(slots, act));
        grow(slots, missing, &|i| i == act && !acts[act].one_shot);
    }
    let peak = acts.iter().position(|a| a.peak).unwrap_or(0);
    let left = |slots: &[Slot]| {
        wanted
            .iter()
            .sum::<usize>()
            .saturating_sub(slots.iter().map(|s| s.beats).sum())
    };
    // What is still missing must not move the high point, if it can be helped.
    let missing = left(slots);
    grow(slots, missing, &|i| i >= peak && !acts[i].one_shot);
    let missing = left(slots);
    grow(slots, missing, &|i| !acts[i].one_shot);
}

/// The speed and its change with which a shot can race through its footage and
/// slow down where it is best, when it has the frames for that.
fn flight(
    template: &Template,
    shot: &FilmShot,
    frames: u64,
    request: &FilmRequest,
) -> Option<(u16, SpeedRamp)> {
    // Films that flow swell, films that hit race, look and race again.
    let ways: &[(u16, SpeedRamp)] = if template.contrast < 25 {
        &[(200, SpeedRamp::Surge), (150, SpeedRamp::Surge)]
    } else {
        &[
            (300, SpeedRamp::Dip),
            (250, SpeedRamp::Dip),
            (200, SpeedRamp::Surge),
        ]
    };
    let limit = u64::from(template.max_motion) * 3;
    if matches!(shot.kind, ShotKind::Still | ShotKind::Unclear) {
        return None;
    }
    ways.iter().copied().find(|(speed, ramp)| {
        u64::from(shot.speed) * u64::from(*speed) / 100 <= limit
            && is_smooth(ramp.slowest_pct(*speed), shot.rate, request.rate)
            && needed(frames, *speed, shot.rate, request.rate)
                .is_some_and(|n| n + 8 <= shot.frames())
    })
}

/// How many shots of a film with this many frames may race.
fn flights(template: &Template, grid: &Grid, frames: u64) -> usize {
    let minute = grid.frames_at_ms(60_000).max(1);
    usize::try_from((frames * u64::from(template.flights) + minute / 2) / minute).unwrap_or(0)
}

/// Slots in which the film takes a breath: spread over its time, never the
/// first or the last picture nor the high point. A slot that is too short takes
/// the time of its neighbours in the act.
fn rest_slots(template: &Template, grid: &Grid, lengths: &mut Vec<(usize, usize)>) -> Vec<usize> {
    let whole = grid.frame(lengths.iter().map(|(_, beats)| beats).sum());
    let minute = grid.frames_at_ms(60_000).max(1);
    let wanted = (whole * u64::from(template.rests) + minute / 2) / minute;
    let long = grid.frames_at_ms(REST_MS);
    let mut taken: Vec<usize> = Vec::new();
    for n in 0..wanted {
        let ideal = whole * (2 * n + 1) / (2 * wanted);
        // Whether slot `i` may be, or go into, a calm shot after `after`.
        let free = |lengths: &[(usize, usize)], i: usize, after: usize| {
            let high = lengths.iter().position(|(act, _)| template.acts[*act].peak);
            i > after
                && i + 1 < lengths.len()
                && Some(i) != high
                && !(template.ramp_into_peak && Some(i + 1) == high)
        };
        // Other shots stand between two calm ones.
        let after = taken.last().map_or(0, |t| t + 2);
        let mut before = 0;
        let best = (0..lengths.len())
            .filter_map(|i| {
                let beats = lengths[i].1;
                let middle = grid.frame(before + beats / 2);
                before += beats;
                let short = long.saturating_sub(grid.frame(beats));
                free(lengths, i, after).then_some((middle.abs_diff(ideal) + 2 * short, i))
            })
            .min();
        let Some((_, mut i)) = best else { break };
        while grid.frame(lengths[i].1) < long {
            let act = lengths[i].0;
            let joins = |lengths: &[(usize, usize)], j: usize| {
                free(lengths, j, after) && lengths[j].0 == act
            };
            if joins(lengths, i + 1) {
                lengths[i].1 += lengths.remove(i + 1).1;
            } else if joins(lengths, i - 1) {
                lengths[i - 1].1 += lengths.remove(i).1;
                i -= 1;
            } else {
                break;
            }
        }
        if grid.frame(lengths[i].1) * 5 >= long * 4 {
            taken.push(i);
        }
    }
    taken
}

/// Slots in which a shot should race, given the act and the beats of each: long
/// enough to be understood, spread over the film.
fn flight_slots(
    template: &Template,
    grid: &Grid,
    lengths: &[(usize, usize)],
    resting: &[usize],
) -> Vec<usize> {
    let whole = grid.frame(lengths.iter().map(|(_, beats)| beats).sum());
    let wanted = flights(template, grid, whole);
    let (from, to) = (
        grid.frames_at_ms(FLIGHT_MS.0),
        grid.frames_at_ms(FLIGHT_MS.1),
    );
    let mut free: Vec<usize> = (1..lengths.len().saturating_sub(1))
        .filter(|i| !resting.contains(i))
        .filter(|i| {
            let (act, beats) = lengths[*i];
            let frames = grid.frame(beats);
            template.acts[act].ramp == SpeedRamp::None && (from..=to).contains(&frames)
        })
        .collect();
    let mut taken = Vec::new();
    for n in 0..wanted {
        // The free slot nearest to an even share of the film.
        let ideal = (2 * n + 1) * lengths.len() / (2 * wanted);
        let Some(best) = free.iter().copied().min_by_key(|i| i.abs_diff(ideal)) else {
            break;
        };
        taken.push(best);
        free.retain(|i| i.abs_diff(best) > BETWEEN_FLIGHTS);
    }
    taken
}

/// The same for shots somebody else has chosen, where their footage allows it.
fn take_flight(request: &FilmRequest, shots: &[FilmShot], grid: &Grid, slots: &mut [Slot]) {
    let template = &request.template;
    let whole = grid.frame(slots.iter().map(|s| s.beats).sum());
    let already = slots.iter().filter(|s| s.ramp.is_some()).count();
    let mut left = flights(template, grid, whole).saturating_sub(already);
    let last = slots.len().saturating_sub(1);
    let mut taken: Vec<usize> = (0..slots.len())
        .filter(|i| slots[*i].ramp.is_some())
        .collect();
    while left > 0 {
        let best = (1..last)
            .filter(|i| taken.iter().all(|t| t.abs_diff(*i) > BETWEEN_FLIGHTS))
            .filter_map(|i| {
                let slot = &slots[i];
                let frames = grid.frame(slot.beats);
                let free = slot.speed == 100
                    && template.acts[slot.act].ramp == SpeedRamp::None
                    && frames >= grid.frames_at_ms(FLIGHT_MS.0);
                let way = flight(template, &shots[slot.shot], frames, request);
                way.filter(|_| free)
                    .map(|w| (slot.beats, std::cmp::Reverse(i), w))
            })
            .max_by_key(|(beats, i, _)| (*beats, *i));
        let Some((_, std::cmp::Reverse(i), (speed, ramp))) = best else {
            break;
        };
        slots[i].speed = speed;
        slots[i].ramp = Some(ramp);
        taken.push(i);
        left -= 1;
    }
}

/// The beat of the music the film starts on: a bar, chosen so that the high
/// point of the music falls on the first shot of the peak.
fn music_start(grid: &Grid, template: &Template, slots: &[Slot], total: usize) -> usize {
    let Some(beats) = &grid.music else { return 0 };
    let peak_beat = grid.peak_beat().unwrap_or(0);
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
/// How a shot comes in.
#[derive(Clone, Copy)]
struct Join {
    kind: TransitionKind,
    frames: u64,
    /// Frames before the beat at which it begins, so that the new picture is
    /// there on the beat and not half a transition later.
    lead: u64,
}

impl Join {
    const HARD: Self = Self {
        kind: TransitionKind::Fade,
        frames: 0,
        lead: 0,
    };
}

/// The transition that is furthest behind its share of `wanted`, where one is
/// written as often as it should come. `used` are those there are already.
fn behind(
    wanted: &[TransitionKind],
    used: &[TransitionKind],
    rng: &mut Rng,
) -> Option<TransitionKind> {
    let times = |all: &[TransitionKind], kind| all.iter().filter(|k| **k == kind).count();
    let missing = |kind| {
        (times(wanted, kind) * (used.len() + 1)).cast_signed()
            - (times(used, kind) * wanted.len()).cast_signed()
    };
    let most = wanted.iter().map(|k| missing(*k)).max()?;
    let last: Vec<_> = wanted
        .iter()
        .copied()
        .filter(|k| missing(*k) == most)
        .collect();
    Some(last[rng.below(last.len())])
}

/// How the shots follow each other.
fn joins(
    request: &FilmRequest,
    shots: &[FilmShot],
    grid: &Grid,
    slots: &[Slot],
    rng: &mut Rng,
) -> Vec<Join> {
    let acts = &request.template.acts;
    let usual = grid.frames_at_ms(grid.beat_us() / 1000).clamp(8, 30);
    let mut beat = 0;
    let mut before = 0;
    let mut last = None;
    let mut used = Vec::new();
    slots
        .iter()
        .enumerate()
        .map(|(i, slot)| {
            let (shot, act) = (&shots[slot.shot], &acts[slot.act]);
            let frames = grid
                .frame(beat + slot.beats)
                .saturating_sub(grid.frame(beat));
            beat += slot.beats;
            let shorter = frames.min(std::mem::replace(&mut before, frames));
            if i == 0 {
                return Join::HARD;
            }
            let new_act = slots[i - 1].act != slot.act;
            // A soft cut takes the edge off a bounce.
            let bounce = act.hard_cuts < 100 && shots[slots[i - 1].shot].bounces_off(shot);
            let hard = if new_act {
                act.enter_hard && !bounce || act.breath || act.hard_cuts == 100
            } else {
                rng.chance(act.hard_cuts) && !bounce
            };
            // Both shots are seen on their own for longer than together.
            let length = usual.min(shorter / 3);
            if hard || length < 6 || act.transitions.is_empty() {
                return Join::HARD;
            }
            let shares = (1..act.transitions.len())
                .any(|i| act.transitions[..i].contains(&act.transitions[i]));
            let kind = if shares {
                behind(&act.transitions, &used, rng).unwrap_or_default()
            } else if new_act {
                act.transitions[0]
            } else {
                // The same trick twice in a row is no trick.
                let others: Vec<_> = act
                    .transitions
                    .iter()
                    .copied()
                    .filter(|k| Some(*k) != last)
                    .collect();
                let from = if others.is_empty() {
                    &act.transitions
                } else {
                    &others
                };
                from[rng.below(from.len())]
            };
            let length = match kind.natural_ms() {
                Some(natural) => {
                    let natural = grid.frames_at_ms(natural);
                    let length = natural.min(shorter * 2 / 5);
                    // Hurried it would only be a flicker.
                    if length * 5 < natural * 3 {
                        return Join::HARD;
                    }
                    length
                }
                None => match request.template.blend_ms {
                    Some(ms) if kind.is_blend() => {
                        grid.frames_at_ms(u64::from(ms)).min(shorter / 3)
                    }
                    _ => length,
                },
            };
            last = Some(kind);
            used.push(kind);
            let length = length.min(grid.frames_at_ms(kind.longest_ms()));
            let lead = length * kind.change_pct() / 100;
            let fits = needed(frames + lead, slot.speed, shot.rate, request.rate)
                .is_some_and(|n| n <= shot.frames());
            Join {
                kind,
                frames: length,
                lead: if fits { lead } else { 0 },
            }
        })
        .collect()
}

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
    let joins = joins(request, shots, grid, slots, rng);
    for (i, slot) in slots.iter().enumerate() {
        let shot = &shots[slot.shot];
        let act = &template.acts[slot.act];
        // Films made only of hard cuts hit by contrast, not by tricks.
        let hits = template.accents == Accents::Full && !act.transitions.is_empty();
        beat += slot.beats;
        let next = joins.get(i + 1).map_or(0, |j| j.lead);
        let frames = grid.frame(beat).saturating_sub(at + next).max(1);

        // A ramp through the shot before the peak, when it has the frames.
        let mut speed = slot.speed;
        let mut ramp = SpeedRamp::None;
        let calm = slot.ramp == Some(SpeedRamp::None);
        if template.ramp_into_peak
            && !calm
            && peak_start == Some(i + 1)
            && is_smooth(SpeedRamp::SpeedUp.slowest_pct(200), shot.rate, request.rate)
            && needed(frames, 200, shot.rate, request.rate).is_some_and(|n| n <= shot.frames())
        {
            speed = 200;
            ramp = SpeedRamp::SpeedUp;
        }
        let (speed, source) = match needed(frames, speed, shot.rate, request.rate) {
            Some(source) if source <= shot.frames() => (speed, source),
            _ => {
                ramp = SpeedRamp::None;
                let source =
                    needed(frames, 100, shot.rate, request.rate).ok_or(FilmError::NoShots)?;
                (100, source)
            }
        };

        if ramp == SpeedRamp::None
            && is_smooth(
                slot.ramp.unwrap_or(act.ramp).slowest_pct(speed),
                shot.rate,
                request.rate,
            )
        {
            ramp = slot.ramp.unwrap_or(act.ramp);
        }

        // The best part, leaving frames for the next
        // transition when the shot has them.
        let (first, last) = (i128::from(shot.in_frame), i128::from(shot.out_frame));
        let tail = needed(usual_beat.min(30), speed, shot.rate, request.rate).unwrap_or(0);
        let free = last - first - source;
        let latest = if free > tail {
            last - source - tail
        } else {
            last - source
        };
        let in_frame = if ramp == SpeedRamp::Dip {
            shot.centred_start(source, first, latest)
        } else {
            shot.best_start(source, first, latest)
        };
        let in_frame = in_frame
            // A shot shorter than its slot may borrow from the video itself.
            .min(i128::from(shot.media_frames) - source)
            .max(0);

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
            && !calm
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
        } else if hits && peak_start == Some(i) && speed == 100 {
            // The high point itself: the picture jumps at the viewer.
            ClipMotion::SnapIn
        } else {
            ClipMotion::None
        };
        let first = i == 0 || slots[i - 1].act != slot.act;
        let effect = if act.effect.jolts() || act.effect_once && !first {
            ClipEffect::None
        } else {
            act.effect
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
            effect,
            effect_part: None,
            transition_frames: joins[i].frames,
            transition: joins[i].kind,
        });
        at += frames;
    }
    Ok(clips)
}

/// Black before the first cut of the acts that want it.
fn go_black(template: &Template, grid: &Grid, slots: &[Slot], clips: &mut [FilmClip]) {
    for i in 1..clips.len() {
        let act = &template.acts[slots[i].act];
        if act.black_ms == 0 || slots[i - 1].act == slots[i].act || clips[i].transition_frames > 0 {
            continue;
        }
        let black = grid.frames_at_ms(u64::from(act.black_ms));
        let before = &mut clips[i - 1];
        // The shot has to be seen first.
        if black > 1 && black * 3 <= before.frames {
            before.effect = ClipEffect::Blackout;
            before.effect_part = Some((before.frames - black, before.frames));
        }
    }
}

/// Lengths in beats into which a shot falls that jumps ahead, the longest first
/// so that the eye knows where it is.
fn jumps_of(beats: usize, beat_ms: u64) -> &'static [usize] {
    match (beats, beat_ms >= SHORTEST_JUMP_MS) {
        (4, true) => &[2, 1, 1],
        (6, true) => &[3, 1, 2],
        (8, true) => &[4, 1, 1, 2],
        (6, false) => &[2, 2, 2],
        (8, false) => &[4, 2, 2],
        _ => &[],
    }
}

/// In every act that wants it one shot jumps ahead in its own footage. It is
/// the last thing that happens to the clips: afterwards they are more than the
/// slots.
fn jump_ahead(
    request: &FilmRequest,
    shots: &[FilmShot],
    grid: &Grid,
    slots: &[Slot],
    clips: Vec<FilmClip>,
) -> Vec<FilmClip> {
    let acts = &request.template.acts;
    // Footage from the first piece to the end of the last one.
    let covered = |i: usize, pieces: &[usize], skip: i128| -> (i128, i128) {
        let (clip, shot) = (&clips[i], &shots[slots[i].shot]);
        let whole = needed(clip.frames, clip.speed_pct, shot.rate, request.rate).unwrap_or(0)
            + (pieces.len() as i128 - 1) * skip;
        let start = i128::from(clip.in_frame)
            .min(i128::from(shot.out_frame) - whole)
            .max(i128::from(shot.in_frame));
        (start, start + whole)
    };
    // Footage that is left out at each jump, when the shot has enough.
    let skipped = |i: usize| -> Option<(&'static [usize], i128)> {
        let (slot, clip, shot) = (&slots[i], &clips[i], &shots[slots[i].shot]);
        let pieces = jumps_of(slot.beats, grid.beat_us() / 1000);
        let hard_end = clips.get(i + 1).is_none_or(|c| c.transition_frames == 0);
        if pieces.is_empty()
            || !acts[slot.act].jump_cut
            || slot.fixed
            || slots[i - 1].act != slot.act
            || clip.transition_frames > 0
            || !hard_end
            || clip.ramp != SpeedRamp::None
            || clip.motion != ClipMotion::None
            || clip.effect != ClipEffect::None
        {
            return None;
        }
        let source = needed(clip.frames, clip.speed_pct, shot.rate, request.rate)?;
        let spare = shot.frames() - source;
        let second = i128::from(shot.rate.num) / i128::from(shot.rate.den);
        let skip = (spare / (pieces.len() as i128 - 1)).min(second * 5 / 2);
        // A smaller step would look like a fault of the video, and a jump
        // into a swerve like a shaken camera.
        let (from, until) = covered(i, pieces, skip);
        let even = shot.moments.iter().all(|(frame, quality)| {
            !(from..until).contains(&i128::from(*frame)) || *quality >= GOES_ON
        });
        // In a slow flight nobody would see where it has gone.
        let seen = skip * i128::from(shot.speed) >= second * JUMP_SEEN;
        (skip * 10 >= second * 7 && seen && even).then_some((pieces, skip))
    };
    let mut chosen: Vec<(usize, &[usize], i128)> = Vec::new();
    for act in 0..acts.len() {
        let best = (1..clips.len())
            .filter(|i| slots[*i].act == act)
            .filter_map(|i| skipped(i).map(|(pieces, skip)| (i, pieces, skip)))
            .max_by_key(|(i, _, skip)| (*skip * i128::from(shots[slots[*i].shot].speed), *i));
        chosen.extend(best);
    }
    let mut next_id = request.first_clip_id.0 + clips.len() as u64;
    let mut out = Vec::with_capacity(clips.len() + 3 * chosen.len());
    let (mut beat, mut at) = (0, 0u64);
    for (i, (clip, slot)) in clips.iter().zip(slots).enumerate() {
        let (from, until) = (at, at + clip.frames);
        at = until;
        let first_beat = beat;
        beat += slot.beats;
        let Some((_, pieces, skip)) = chosen.iter().find(|(n, _, _)| *n == i) else {
            out.push(clip.clone());
            continue;
        };
        let shot = &shots[slot.shot];
        let (start, _) = covered(i, pieces, *skip);
        let (mut inside, mut begins) = (first_beat, from);
        for (n, beats) in pieces.iter().enumerate() {
            inside += beats;
            let ends = if n + 1 == pieces.len() {
                until
            } else {
                grid.frame(inside)
            };
            let shown = needed(begins - from, clip.speed_pct, shot.rate, request.rate).unwrap_or(0);
            out.push(FilmClip {
                clip_id: if n == 0 {
                    clip.clip_id
                } else {
                    next_id += 1;
                    ClipId(next_id - 1)
                },
                in_frame: u64::try_from(start + shown + n as i128 * skip).unwrap_or(clip.in_frame),
                frames: ends - begins,
                ..clip.clone()
            });
            begins = ends;
        }
    }
    out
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
    let decor = request.template.title.decor;
    // Long enough to read, gone before the film gets going. What is drawn needs
    // a moment more.
    let (least, longest) = if alone || decor == TitleDecor::None {
        (2600, 4800)
    } else {
        (3800, 5600)
    };
    let length = first
        .saturating_sub(at)
        .clamp(grid.frames_at_ms(least), grid.frames_at_ms(longest))
        .min(frames.saturating_sub(at));
    (length > 0).then(|| FilmTitle {
        clip_id: ClipId(request.first_clip_id.0 + clips.len() as u64),
        text: text.to_owned(),
        design: if alone {
            TitleDesign {
                style: TitleStyle::Caption,
                position: TitlePosition::LowerLeft,
                animation: TitleAnimation::Typing,
                keys: request.template.accents != Accents::None,
                ..TitleDesign::default()
            }
        } else if decor != TitleDecor::None {
            decor.design(below)
        } else {
            TitleDesign {
                subtitle: below.to_owned(),
                style: request.template.title.style,
                position: request.template.title.position,
                animation: request.template.title.animation,
                keys: request.template.title.animation == TitleAnimation::Typing
                    && request.template.accents != Accents::None,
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

impl FilmClip {
    /// Frames from the start of the clip until its picture has taken over.
    pub fn change_frames(&self) -> u64 {
        self.transition_frames * self.transition.change_pct() / 100
    }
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
                    effect_part: c.effect_part.map(|(from, to)| ArrangedPart {
                        from: short(from),
                        frames: short(to - from),
                    }),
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
