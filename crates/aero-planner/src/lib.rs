//! Deterministic One Tap planner: turns supplied per-media analysis reports into
//! an ordinary editable timeline of speed-1 appends, plus tail regeneration
//! ([`plan_regeneration`]). Pure apart from [`apply_initial_plan`] and
//! [`apply_regeneration`], which mutate only through `ProjectSession` batches.
//!
//! Exact time rules (integer/rational only):
//! - source frame `n` is `n * src_den / src_num` seconds (reduced `ExactTime`);
//! - the target is `floor(seconds * seq_num / seq_den)` sequence frames and is
//!   never exceeded; a shortfall is reported, never padded or filled by repeats;
//! - a speed-1 window lands on the sequence frame grid only when its length is a
//!   multiple of the lattice `M = b / gcd(a, b)` source frames, with
//!   `a = src_den * seq_num` and `b = src_num * seq_den`; each lattice step is
//!   exactly `K = a / gcd(a, b)` sequence frames. Windows are only shortened
//!   (keeping their source in-point), never lengthened or moved.
use aero_analysis::{AnalysisReport, REPORT_VERSION};
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, SessionError};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId},
    source::ExactTime,
    time::{FLICKS_PER_SECOND, FrameRate, MAX_SEQUENCE_FLICKS, Rational32, SeqTime},
};
use std::collections::BTreeSet;

mod accents;
mod creative;
mod film;
mod genre;
mod ideas;
mod regen;
mod rhythm;
mod template;
mod theme;
pub use accents::{PlannedAccent, breath, sound_of};
pub use creative::*;
pub use film::*;
pub use genre::Genre;
pub use ideas::ideas;
pub use regen::*;
pub use rhythm::Rhythm;
pub use template::*;
pub use theme::{Theme, themes_of};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    /// Longer cuts (up to 8 s) placed in chronological source order.
    Cinematic,
    /// Short cuts (up to 3 s) placed best-score first.
    Highlight,
}

impl Style {
    const fn max_clip_seconds(self) -> i128 {
        match self {
            Style::Cinematic => 8,
            Style::Highlight => 3,
        }
    }
}

/// The One Tap presets; any positive whole number of seconds is accepted.
pub const PRESET_SECONDS: [u32; 3] = [30, 60, 90];

/// Audio fade applied to the first and last clips of an initial One Tap plan.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BookendFade {
    None,
    Short,
    #[default]
    Normal,
    Long,
}

impl BookendFade {
    pub const fn flicks(self) -> i128 {
        match self {
            Self::None => 0,
            Self::Short => FLICKS_PER_SECOND as i128 / 2,
            Self::Normal => FLICKS_PER_SECOND as i128,
            Self::Long => 2 * FLICKS_PER_SECOND as i128,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PlanRequest {
    pub style: Style,
    pub target_seconds: u32,
    pub sequence_rate: FrameRate,
    /// Clips get `first_clip_id`, `first_clip_id + 1`, ... in timeline order.
    pub first_clip_id: ClipId,
    /// Audio fade preset for the beginning and end of initial One Tap plans.
    pub bookend_fade: BookendFade,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SkipReason {
    /// Same media and source window as an already selected candidate.
    Duplicate,
    /// Intersects a source window already selected from the same media.
    OverlapsSelection,
    /// The candidate is shorter than one exact lattice step.
    NoAlignedLength {
        lattice_frames: u64,
    },
    /// One lattice step is longer than the remaining target.
    ExceedsRemainingTarget {
        step_frames: u64,
    },
    TargetReached,
    /// The style-specific clip cap was reached (Cinematic: 25, Highlight: 50).
    BatchLimit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Selected(ClipId),
    Skipped(SkipReason),
}

/// Why `achieved < target`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shortfall {
    InsufficientCandidates,
    BatchLimit,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CandidateOutcome {
    pub media_id: MediaId,
    pub source_in_frame: u64,
    pub source_out_frame: u64,
    pub score: u16,
    pub decision: Decision,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlannedClip {
    pub clip_id: ClipId,
    pub media_id: MediaId,
    pub source_rate: Rational32,
    /// Half-open source frame window `[in, out)`.
    pub source_in_frame: u64,
    pub source_out_frame: u64,
    pub sequence_frames: u64,
    pub score: u16,
    pub reasons: Vec<String>,
    /// Transition duration in frames (0 = hard cut). Cinematic uses 24-frame dissolve.
    pub transition_in_frames: u64,
    pub transition_kind: aero_core::model::TransitionKind,
}

impl PlannedClip {
    /// The speed-1 append for this clip; `None` only for a non-positive rate.
    pub fn request(&self) -> Option<EditRequest> {
        let (num, den) = (
            i128::from(self.source_rate.num),
            i128::from(self.source_rate.den),
        );
        if !self.source_rate.is_valid_time_base() {
            return None;
        }
        let at = |frame: u64| ExactTime::new(i128::from(frame) * den, num).ok();
        Some(EditRequest::Append {
            clip_id: self.clip_id,
            media_id: self.media_id,
            source_in: at(self.source_in_frame)?,
            source_out: at(self.source_out_frame)?,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    pub style: Style,
    pub sequence_rate: FrameRate,
    /// Requested whole seconds.
    pub requested: ExactTime,
    pub target_frames: u64,
    /// `target_frames` as exact seconds (`<= requested`, floor rounding).
    pub target: ExactTime,
    pub achieved_frames: u64,
    pub achieved: ExactTime,
    pub shortfall_frames: u64,
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<Shortfall>,
    /// Timeline order.
    pub clips: Vec<PlannedClip>,
    /// Every supplied candidate, in evaluation order (score desc, media, frame).
    pub outcomes: Vec<CandidateOutcome>,
    pub bookend_fade: BookendFade,
}

impl Plan {
    pub fn requests(&self) -> Option<Vec<EditRequest>> {
        let mut reqs: Vec<EditRequest> = Vec::new();
        for clip in &self.clips {
            reqs.push(clip.request()?);
            if clip.transition_in_frames > 0 {
                reqs.push(EditRequest::SetTransition {
                    clip_id: clip.clip_id,
                    frames: clip.transition_in_frames,
                    kind: clip.transition_kind,
                });
            }
        }
        // Audio bookend fades: fade-in on the first clip, fade-out on the last
        // clip. The fade is capped at half the clip's duration (grid-aligned to
        // 48 kHz) so short clips are handled gracefully.
        if let Some(first) = self.clips.first()
            && let Some(fade) = compute_bookend_fade(first, self.bookend_fade)
        {
            reqs.push(EditRequest::SetAudioFadeIn {
                clip_id: first.clip_id,
                duration: fade,
            });
        }
        if let Some(last) = self.clips.last()
            && let Some(fade) = compute_bookend_fade(last, self.bookend_fade)
        {
            reqs.push(EditRequest::SetAudioFadeOut {
                clip_id: last.clip_id,
                duration: fade,
            });
        }
        Some(reqs)
    }
}

/// Compute the bookend fade duration for a clip: the requested 1-second fade,
/// capped at half the clip's duration and grid-aligned to 48 kHz. Returns None
/// if the clip is too short for any fade (less than 2 audio samples).
fn compute_bookend_fade(clip: &PlannedClip, preset: BookendFade) -> Option<SeqTime> {
    use aero_core::model::AUDIO_GRID;
    if preset == BookendFade::None {
        return None;
    }
    let grid = AUDIO_GRID.sample_flicks();
    // Source duration in flicks = source_frames * FLICKS_PER_SECOND * den / num.
    // Uses i128 intermediates to avoid overflow; pure integer arithmetic.
    let source_frames = clip.source_out_frame.saturating_sub(clip.source_in_frame) as i128;
    let num = i128::from(clip.source_rate.num);
    let den = i128::from(clip.source_rate.den);
    let duration_flicks =
        i64::try_from(source_frames * i128::from(FLICKS_PER_SECOND) * den / num).ok()?;
    let half_duration = duration_flicks / 2;
    let max_aligned = (half_duration / grid) * grid;
    if max_aligned < grid {
        return None;
    }
    let fade = i64::try_from(preset.flicks().min(i128::from(max_aligned))).ok()?;
    Some(SeqTime(fade))
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum PlanError {
    #[error("target of {0} seconds is not representable")]
    InvalidTarget(u32),
    #[error("report for unknown media {0}")]
    UnknownMedia(MediaId),
    #[error("media {0} has an invalid rate, frame count or duration")]
    InvalidMedia(MediaId),
    #[error("more than one report for media {0}")]
    DuplicateReport(MediaId),
    #[error("report for media {media} has version {found}, expected {REPORT_VERSION}")]
    ReportVersion { media: MediaId, found: u32 },
    #[error("report frame rate does not match media {0}")]
    ReportRateMismatch(MediaId),
    #[error("report frame count {report} does not match media {media} ({descriptor})")]
    ReportFrameCountMismatch {
        media: MediaId,
        report: u64,
        descriptor: u64,
    },
    #[error("candidate [{source_in_frame}, {source_out_frame}) is outside media {media}")]
    InvalidCandidate {
        media: MediaId,
        source_in_frame: u64,
        source_out_frame: u64,
    },
    #[error("clip ids starting at {0} overflow")]
    ClipIdOverflow(ClipId),
    #[error("plan arithmetic overflow")]
    Overflow,
}

#[derive(Debug, thiserror::Error)]
pub enum ApplyError {
    #[error("plan has no clips")]
    EmptyPlan,
    #[error("an initial plan applies only to an empty timeline")]
    TimelineNotEmpty,
    #[error("plan was built for {planned:?} but the sequence is {actual:?}")]
    SequenceRateMismatch {
        planned: FrameRate,
        actual: FrameRate,
    },
    #[error("media {0} changed since the plan was built")]
    MediaChanged(MediaId),
    #[error("plan has duplicate clip ids or exceeds {PLAN_COMMANDS} batch commands")]
    InvalidPlan,
    #[error(transparent)]
    Session(#[from] SessionError),
}

#[derive(Clone)]
struct Pending<'a> {
    media_id: MediaId,
    rate: Rational32,
    source_in: i128,
    source_out: i128,
    score: u16,
    /// Overlaps a `Prefer` rule; ranked ahead of score (regeneration only).
    preferred: bool,
    reasons: &'a [String],
    lattice: i128,
    step: i128,
    cap: i128,
}

fn gcd(mut a: i128, mut b: i128) -> i128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

fn seconds(frames: i128, rate_num: i128, rate_den: i128) -> Result<ExactTime, PlanError> {
    frames
        .checked_mul(rate_den)
        .and_then(|n| ExactTime::new(n, rate_num).ok())
        .ok_or(PlanError::Overflow)
}

fn to_u64(v: i128) -> Result<u64, PlanError> {
    u64::try_from(v).map_err(|_| PlanError::Overflow)
}

fn build_pool<'a>(
    style: Style,
    sequence_rate: FrameRate,
    media: &[MediaDescriptor],
    reports: &'a [(MediaId, AnalysisReport)],
) -> Result<Vec<Pending<'a>>, PlanError> {
    let (qn, qd) = sequence_rate.fps();
    let (qn, qd) = (i128::from(qn), i128::from(qd));
    let mut seen = BTreeSet::new();
    let mut pool = Vec::new();
    for (media_id, report) in reports {
        let media_id = *media_id;
        if !seen.insert(media_id) {
            return Err(PlanError::DuplicateReport(media_id));
        }
        let d = media
            .iter()
            .find(|m| m.id == media_id)
            .ok_or(PlanError::UnknownMedia(media_id))?;
        let (sn, sd) = (i128::from(d.frame_rate.num), i128::from(d.frame_rate.den));
        let tb = d.time_base;
        if !d.frame_rate.is_valid_time_base()
            || !tb.is_valid_time_base()
            || d.duration.time_base != tb
            || d.duration.ticks <= 0
            || d.frame_count == 0
        {
            return Err(PlanError::InvalidMedia(media_id));
        }
        if report.version != REPORT_VERSION {
            return Err(PlanError::ReportVersion {
                media: media_id,
                found: report.version,
            });
        }
        let (rn, rd) = (
            i128::from(report.frame_rate.num),
            i128::from(report.frame_rate.den),
        );
        if rn == 0 || rd == 0 || rn * sd != sn * rd {
            return Err(PlanError::ReportRateMismatch(media_id));
        }
        if report.frame_count != d.frame_count {
            return Err(PlanError::ReportFrameCountMismatch {
                media: media_id,
                report: report.frame_count,
                descriptor: d.frame_count,
            });
        }
        // Candidate end time `out * sd / sn` must not pass the descriptor's
        // duration `ticks * tb.num / tb.den`.
        let duration_num = i128::from(d.duration.ticks) * i128::from(tb.num);
        let duration_den = i128::from(tb.den);
        let (a, b) = (sd * qn, sn * qd);
        let g = gcd(a, b);
        let cap = Style::max_clip_seconds(style) * sn / sd;
        for c in &report.candidates {
            let (i, o) = (c.source_in_frame, c.source_out_frame);
            if i >= o || o > d.frame_count || i128::from(o) * sd * duration_den > duration_num * sn
            {
                return Err(PlanError::InvalidCandidate {
                    media: media_id,
                    source_in_frame: i,
                    source_out_frame: o,
                });
            }
            pool.push(Pending {
                media_id,
                rate: d.frame_rate,
                source_in: i128::from(i),
                source_out: i128::from(o),
                score: c.score,
                preferred: false,
                reasons: &c.reasons,
                lattice: b / g,
                step: a / g,
                cap,
            });
        }
    }
    Ok(pool)
}

/// Preferred candidates first (never set by the initial plan), then score desc
/// with a total deterministic tie-break.
fn sort_pool(pool: &mut [Pending]) {
    pool.sort_by(|x, y| {
        y.preferred
            .cmp(&x.preferred)
            .then(y.score.cmp(&x.score))
            .then(x.media_id.cmp(&y.media_id))
            .then(x.source_in.cmp(&y.source_in))
            .then(x.source_out.cmp(&y.source_out))
            .then_with(|| x.reasons.cmp(y.reasons))
    });
}

/// Selected pool entries as (pool index, selected source out, sequence frames).
type Chosen = Vec<(usize, i128, i128)>;

/// Each clip already chosen from a source lowers the rank of that source's
/// other candidates by this many tenths, so a cut draws from every source
/// instead of only the one with the highest scores.
const SAME_SOURCE_PENALTY_TENTHS: u64 = 9;

/// Rank used while selecting: the candidate's score, reduced for every clip
/// already chosen from the same media (integer arithmetic, no floats).
fn effective_score(score: u16, chosen_from_media: u32) -> u64 {
    let mut scaled = u64::from(score) * 1_000_000;
    for _ in 0..chosen_from_media {
        scaled = scaled * SAME_SOURCE_PENALTY_TENTHS / 10;
    }
    scaled
}

/// Greedy selection over a sorted pool into `budget` sequence frames using at
/// most `max_clips` clips. Candidates are taken best first (preferred ranges,
/// then score with the same-source penalty; ties keep pool order). Returns the
/// chosen entries, a per-candidate skip reason (`None` = selected) and the
/// unfilled frames.
fn select(
    pool: &[Pending],
    budget: i128,
    max_clips: usize,
) -> Result<(Chosen, Vec<Option<Decision>>, i128), PlanError> {
    let mut remaining = budget;
    let mut chosen: Chosen = Vec::new();
    let mut decisions: Vec<Option<Decision>> = vec![None; pool.len()];
    let mut done = vec![false; pool.len()];
    for _ in 0..pool.len() {
        let mut best: Option<(usize, (bool, u64))> = None;
        for (i, c) in pool.iter().enumerate() {
            if done[i] {
                continue;
            }
            let from_media = u32::try_from(
                chosen
                    .iter()
                    .filter(|(j, ..)| pool[*j].media_id == c.media_id)
                    .count(),
            )
            .unwrap_or(u32::MAX);
            let key = (c.preferred, effective_score(c.score, from_media));
            if best.is_none_or(|(_, k)| key > k) {
                best = Some((i, key));
            }
        }
        let Some((index, _)) = best else { break };
        done[index] = true;
        let c = &pool[index];
        let same_media = || {
            chosen
                .iter()
                .filter(|(j, ..)| pool[*j].media_id == c.media_id)
        };
        let skip = if remaining == 0 {
            Some(SkipReason::TargetReached)
        } else if chosen.len() == max_clips {
            Some(SkipReason::BatchLimit)
        } else if same_media()
            .any(|(j, ..)| pool[*j].source_in == c.source_in && pool[*j].source_out == c.source_out)
        {
            Some(SkipReason::Duplicate)
        } else if same_media()
            .any(|(j, out, _)| c.source_in < *out && pool[*j].source_in < c.source_out)
        {
            Some(SkipReason::OverlapsSelection)
        } else {
            // The style cap never shortens a window below one lattice step, so
            // large exact lattices (e.g. 29.97 source on a 30 sequence) stay usable.
            let usable = (c.source_out - c.source_in).min(c.cap.max(c.lattice));
            let units = (usable / c.lattice).min(remaining / c.step);
            if usable / c.lattice == 0 {
                Some(SkipReason::NoAlignedLength {
                    lattice_frames: to_u64(c.lattice)?,
                })
            } else if units == 0 {
                Some(SkipReason::ExceedsRemainingTarget {
                    step_frames: to_u64(c.step)?,
                })
            } else {
                chosen.push((index, c.source_in + units * c.lattice, units * c.step));
                remaining -= units * c.step;
                None
            }
        };
        decisions[index] = skip.map(Decision::Skipped);
    }
    Ok((chosen, decisions, remaining))
}

/// Order the chosen entries for the timeline, assign clip ids and resolve every
/// candidate's final decision.
fn materialize(
    style: Style,
    first_clip_id: ClipId,
    pool: &[Pending],
    mut chosen: Chosen,
    mut decisions: Vec<Option<Decision>>,
    apply_transitions: bool,
) -> Result<(Vec<PlannedClip>, Vec<CandidateOutcome>), PlanError> {
    if style == Style::Cinematic {
        chosen.sort_by_key(|&(j, ..)| (pool[j].media_id, pool[j].source_in));
    }
    let mut clips = Vec::with_capacity(chosen.len());
    for (k, &(j, out, frames)) in chosen.iter().enumerate() {
        let c = &pool[j];
        let clip_id = u64::try_from(k)
            .ok()
            .and_then(|k| first_clip_id.0.checked_add(k))
            .map(ClipId)
            .ok_or(PlanError::ClipIdOverflow(first_clip_id))?;
        decisions[j] = Some(Decision::Selected(clip_id));
        // Cinematic style: 24-frame dissolve between clips (except first).
        // Highlight style: hard cuts (0 frames).
        // Only apply transitions during initial planning, not regeneration.
        let transition_in_frames = if apply_transitions && style == Style::Cinematic && k > 0 {
            24
        } else {
            0
        };
        clips.push(PlannedClip {
            clip_id,
            media_id: c.media_id,
            source_rate: c.rate,
            source_in_frame: to_u64(c.source_in)?,
            source_out_frame: to_u64(out)?,
            sequence_frames: to_u64(frames)?,
            score: c.score,
            reasons: c.reasons.to_vec(),
            transition_in_frames,
            transition_kind: aero_core::model::TransitionKind::Fade,
        });
    }
    let outcomes = pool
        .iter()
        .zip(decisions)
        .map(|(c, decision)| {
            Ok(CandidateOutcome {
                media_id: c.media_id,
                source_in_frame: to_u64(c.source_in)?,
                source_out_frame: to_u64(c.source_out)?,
                score: c.score,
                decision: decision.ok_or(PlanError::Overflow)?,
            })
        })
        .collect::<Result<_, PlanError>>()?;
    Ok((clips, outcomes))
}

/// Edits in one plan of the simple One Tap and of regeneration. Longer batches
/// are allowed; these films have never needed them.
pub(crate) const PLAN_COMMANDS: usize = 50;

/// Build a deterministic plan. Report and candidate input order never affects
/// the result; malformed reports are rejected, overlapping candidates skipped.
pub fn plan(
    request: &PlanRequest,
    media: &[MediaDescriptor],
    reports: &[(MediaId, AnalysisReport)],
) -> Result<Plan, PlanError> {
    let (qn, qd) = request.sequence_rate.fps();
    let (qn, qd) = (i128::from(qn), i128::from(qd));
    let target_frames = i128::from(request.target_seconds) * qn / qd;
    let frame_flicks = i128::from(request.sequence_rate.frame_flicks());
    if target_frames == 0 || target_frames * frame_flicks > i128::from(MAX_SEQUENCE_FLICKS) {
        return Err(PlanError::InvalidTarget(request.target_seconds));
    }

    // Batch command limit: Cinematic style generates 2N+1 commands for N clips
    // (N Append + (N-1) SetTransition + 2 SetAudioFade for bookend fades),
    // so max clips = 24. Highlight style generates N+2 commands (N Append +
    // 2 SetAudioFade), so max clips = 48.
    let max_clips = match request.style {
        Style::Cinematic if request.bookend_fade == BookendFade::None => PLAN_COMMANDS / 2,
        Style::Cinematic => (PLAN_COMMANDS - 1) / 2,
        Style::Highlight if request.bookend_fade == BookendFade::None => PLAN_COMMANDS,
        Style::Highlight => PLAN_COMMANDS - 2,
    };

    let mut pool = build_pool(request.style, request.sequence_rate, media, reports)?;
    sort_pool(&mut pool);
    let (chosen, decisions, remaining) = select(&pool, target_frames, max_clips)?;
    let selected = chosen.len();
    let (clips, outcomes) = materialize(
        request.style,
        request.first_clip_id,
        &pool,
        chosen,
        decisions,
        true, // apply_transitions: initial planning gets transitions
    )?;

    let achieved = target_frames - remaining;
    Ok(Plan {
        style: request.style,
        sequence_rate: request.sequence_rate,
        requested: seconds(i128::from(request.target_seconds), 1, 1)?,
        target_frames: to_u64(target_frames)?,
        target: seconds(target_frames, qn, qd)?,
        achieved_frames: to_u64(achieved)?,
        achieved: seconds(achieved, qn, qd)?,
        shortfall_frames: to_u64(remaining)?,
        shortfall: seconds(remaining, qn, qd)?,
        shortfall_reason: match (remaining, selected) {
            (0, _) => None,
            (_, s) if s == max_clips => Some(Shortfall::BatchLimit),
            _ => Some(Shortfall::InsufficientCandidates),
        },
        clips,
        outcomes,
        bookend_fade: request.bookend_fade,
    })
}

/// Apply a plan to an empty timeline as one revision (one undo step). Every
/// check runs before the single `apply_batch`; any error leaves the session
/// unchanged. The media registry may be non-empty and the project may have
/// history; only existing timeline clips are refused.
pub fn apply_initial_plan(
    session: &mut ProjectSession,
    expected_revision: Rev,
    plan: &Plan,
) -> Result<Rev, ApplyError> {
    let actual = session.revision_state().revision;
    if actual != expected_revision {
        return Err(SessionError::StaleRevision {
            expected: expected_revision,
            actual,
        }
        .into());
    }
    if plan.clips.is_empty() {
        return Err(ApplyError::EmptyPlan);
    }
    let ids: BTreeSet<_> = plan.clips.iter().map(|c| c.clip_id).collect();
    // Validate actual command count, not just clip count.
    // Cinematic style: N clips = 2N+1 commands (N Append + (N-1) SetTransition + 2 SetAudioFade).
    // Highlight style: N clips = N+2 commands (N Append + 2 SetAudioFade).
    let audio_fades = if plan.clips.is_empty() || plan.bookend_fade == BookendFade::None {
        0
    } else {
        2
    };
    let command_count = plan.clips.len()
        + plan
            .clips
            .iter()
            .filter(|c| c.transition_in_frames > 0)
            .count()
        + audio_fades;
    if command_count > PLAN_COMMANDS || ids.len() != plan.clips.len() {
        return Err(ApplyError::InvalidPlan);
    }
    let (rate, _) = session.sequence_settings();
    if rate != plan.sequence_rate {
        return Err(ApplyError::SequenceRateMismatch {
            planned: plan.sequence_rate,
            actual: rate,
        });
    }
    if !session.timeline_view()?.clips.is_empty() {
        return Err(ApplyError::TimelineNotEmpty);
    }
    for clip in &plan.clips {
        let unchanged = session.media_list().iter().any(|m| {
            m.id == clip.media_id
                && m.frame_rate == clip.source_rate
                && clip.source_out_frame <= m.frame_count
        });
        if !unchanged {
            return Err(ApplyError::MediaChanged(clip.media_id));
        }
    }
    let requests = plan.requests().ok_or(ApplyError::InvalidPlan)?;
    Ok(session.apply_automatic_batch(expected_revision, requests)?)
}
