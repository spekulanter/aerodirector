//! Tail regeneration and interior gap regeneration: keep the frozen anchors of
//! the timeline and replan the unprotected regions, through
//! `ProjectSession::apply_automatic_batch`.
//!
//! Policy (all derived from the core protection check, which stays the
//! authority and re-validates the whole result):
//! - Anchors are every protected clip and every clip intersecting a pin (pins
//!   freeze whole clips). The frozen prefix runs from the timeline start through
//!   the first anchor; nothing inside it is edited, even unprotected clips.
//! - Interior gaps between consecutive anchors are filled with an exact-sum
//!   search on the flick lattice. Each gap is independent; if any gap cannot be
//!   filled exactly, the project is left unchanged and a typed error is returned.
//! - The tail after the last anchor is filled greedily with shortfall reporting.
//! - V1 is magnetic, so no gaps or padding exist: undersupplied media produce a
//!   shorter timeline whose exact missing duration is reported.
//! - A pin in the empty tail is an occupancy constraint: new content ends at its
//!   start. The tail never skips past it and no anchor moves.
//! - `NeverUse` rules and the source intervals of retained anchor clips are
//!   subtracted from candidates at exact frame boundaries (inward rounding: a
//!   kept frame window never overlaps the excluded interval, touching is fine).
//! - `Prefer` rules rank an overlapping candidate ahead of score ordering; the
//!   core stores them but does not enforce them, so this is the only consumer.
//! - With no usable candidate nothing is deleted: the call fails and the project
//!   is unchanged.
use super::*;
use aero_api::TimelineView;
use aero_core::model::{SourceRuleKind, V1};
use aero_core::time::SeqTime;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RegenShortfall {
    InsufficientCandidates,
    BatchLimit,
    /// A pin in the empty tail ends the available room.
    PinnedTail,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegenPlan {
    pub style: Style,
    pub sequence_rate: FrameRate,
    /// Length of the frozen prefix (through the last anchor) in sequence frames.
    pub anchor_frames: u64,
    pub target_frames: u64,
    /// Whole-timeline length after the plan (`anchor_frames` + added frames).
    pub achieved_frames: u64,
    pub achieved: ExactTime,
    pub shortfall_frames: u64,
    /// Exact missing duration against the floored target; never padded.
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<RegenShortfall>,
    /// Unprotected tail clips to delete, in timeline order.
    pub delete: Vec<ClipId>,
    /// Replacement tail clips, in timeline order.
    pub clips: Vec<PlannedClip>,
    pub outcomes: Vec<CandidateOutcome>,
    /// The tail already equals the plan; applying is a no-op.
    pub unchanged: bool,
}

impl RegenPlan {
    pub fn command_count(&self) -> usize {
        self.delete.len() + self.clips.len()
    }

    /// Deletes then appends, as one batch.
    pub fn requests(&self) -> Option<Vec<EditRequest>> {
        let deletes = self
            .delete
            .iter()
            .map(|&clip_id| EditRequest::Delete { clip_id });
        let adds = self.clips.iter().map(PlannedClip::request);
        deletes.map(Some).chain(adds).collect::<Option<Vec<_>>>()
    }
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum RegenError {
    #[error(transparent)]
    Plan(#[from] PlanError),
    #[error(
        "target of {target_frames} frames ends before the frozen prefix ({anchor_frames} frames)"
    )]
    TargetShorterThanAnchors {
        anchor_frames: u64,
        target_frames: u64,
    },
    #[error("target ends inside a pinned range")]
    TargetInsidePin,
    #[error("timeline is not one contiguous, gap-free run of clips from zero")]
    TimelineNotContiguous,
    #[error("the frozen prefix does not end on a sequence frame boundary")]
    AnchorOffFrameGrid,
    #[error("clip id {0} is already used")]
    ClipIdInUse(ClipId),
    #[error("no valid candidate can fill the tail; nothing was changed")]
    NoValidCandidates,
    #[error("regeneration needs {commands} commands but a batch holds {max}")]
    BatchLimit { commands: usize, max: usize },
}

#[derive(Debug, thiserror::Error)]
pub enum RegenApplyError {
    #[error(transparent)]
    Regen(#[from] RegenError),
    #[error("request is for {planned:?} but the sequence is {actual:?}")]
    SequenceRateMismatch {
        planned: FrameRate,
        actual: FrameRate,
    },
    #[error(transparent)]
    Session(#[from] SessionError),
}

/// What an applied regeneration did. The plan itself never leaves the planner.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RegenOutcome {
    /// Head revision after the call (unchanged for a no-op).
    pub revision: Rev,
    pub changed: bool,
    pub anchor_frames: u64,
    pub target_frames: u64,
    pub achieved_frames: u64,
    pub shortfall_frames: u64,
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<RegenShortfall>,
    pub deleted_clips: usize,
    pub added_clips: usize,
}

/// Floor and ceil of `t * sn / sd` (a source frame position).
fn frame_bounds(t: ExactTime, sn: i128, sd: i128) -> Result<(i128, i128), PlanError> {
    let num = t.num.checked_mul(sn).ok_or(PlanError::Overflow)?;
    let den = t.den.checked_mul(sd).ok_or(PlanError::Overflow)?;
    let floor = num.div_euclid(den);
    Ok((floor, floor + i128::from(num.rem_euclid(den) != 0)))
}

/// Source interval `[start, end)` in frame terms: a frame window `[x, y)`
/// overlaps it exactly when `x < ceil` and `y > floor`.
type FrameInterval = (i128, i128);

fn intervals(
    media: MediaId,
    rate: Rational32,
    list: &[(MediaId, ExactTime, ExactTime)],
) -> Result<Vec<FrameInterval>, PlanError> {
    let (sn, sd) = (i128::from(rate.num), i128::from(rate.den));
    list.iter()
        .filter(|(m, ..)| *m == media)
        .map(|&(_, start, end)| Ok((frame_bounds(start, sn, sd)?.0, frame_bounds(end, sn, sd)?.1)))
        .collect()
}

/// Cut every candidate to its maximal frame windows clear of `exclude`, drop
/// pieces shorter than one lattice step and flag `prefer` overlaps.
fn cut_pool<'a>(
    pool: Vec<Pending<'a>>,
    exclude: &[(MediaId, ExactTime, ExactTime)],
    prefer: &[(MediaId, ExactTime, ExactTime)],
) -> Result<Vec<Pending<'a>>, PlanError> {
    let mut out = Vec::with_capacity(pool.len());
    for c in pool {
        let blocked = intervals(c.media_id, c.rate, exclude)?;
        let liked = intervals(c.media_id, c.rate, prefer)?;
        let mut pieces = vec![(c.source_in, c.source_out)];
        for &(floor, ceil) in &blocked {
            pieces = pieces
                .into_iter()
                .flat_map(|(i, o)| [(i, o.min(floor)), (i.max(ceil), o)])
                .filter(|(i, o)| i < o)
                .collect();
        }
        for (i, o) in pieces {
            if o - i < c.lattice {
                continue;
            }
            let preferred = liked.iter().any(|&(floor, ceil)| i < ceil && o > floor);
            out.push(Pending {
                source_in: i,
                source_out: o,
                preferred,
                ..c.clone()
            });
        }
    }
    Ok(out)
}

fn rule_intervals(
    view: &TimelineView,
    kind: SourceRuleKind,
) -> Vec<(MediaId, ExactTime, ExactTime)> {
    view.source_rules
        .iter()
        .filter(|r| r.kind == kind)
        .map(|r| (r.media, r.start, r.end))
        .collect()
}

/// Plan a tail regeneration against the session's authoritative timeline view.
/// Pure: all protection, pin and rule input comes from `view`.
pub fn plan_regeneration(
    request: &PlanRequest,
    media: &[MediaDescriptor],
    reports: &[(MediaId, AnalysisReport)],
    view: &TimelineView,
) -> Result<RegenPlan, RegenError> {
    let (qn, qd) = request.sequence_rate.fps();
    let (qn, qd) = (i128::from(qn), i128::from(qd));
    let target_frames = i128::from(request.target_seconds) * qn / qd;
    let ff = request.sequence_rate.frame_flicks();
    if target_frames == 0 || target_frames * i128::from(ff) > i128::from(MAX_SEQUENCE_FLICKS) {
        return Err(PlanError::InvalidTarget(request.target_seconds).into());
    }

    // V1 is magnetic: the media clips must be one gap-free run from zero.
    let mut clips: Vec<_> = view.clips.iter().collect();
    clips.sort_by_key(|c| c.sequence_start);
    let mut end = 0i64;
    let mut ends = Vec::with_capacity(clips.len());
    for c in &clips {
        if c.sequence_start.0 != end || c.duration.0 <= 0 {
            return Err(RegenError::TimelineNotContiguous);
        }
        end = end
            .checked_add(c.duration.0)
            .ok_or(RegenError::TimelineNotContiguous)?;
        ends.push(end);
    }
    let pins: Vec<_> = view
        .pinned_ranges
        .iter()
        .filter(|p| p.track == V1)
        .collect();
    let anchored = |i: usize| {
        let (start, stop) = (clips[i].sequence_start.0, ends[i]);
        clips[i].protected
            || pins
                .iter()
                .any(|p| start < p.seq.end.0 && p.seq.start.0 < stop)
    };
    let retained = (0..clips.len())
        .rev()
        .find(|&i| anchored(i))
        .map_or(0, |i| i + 1);
    let anchor_flicks = retained.checked_sub(1).map_or(0, |i| ends[i]);
    if anchor_flicks % ff != 0 {
        return Err(RegenError::AnchorOffFrameGrid);
    }
    let anchor_frames = i128::from(anchor_flicks / ff);
    if target_frames < anchor_frames {
        return Err(RegenError::TargetShorterThanAnchors {
            anchor_frames: to_u64(anchor_frames)?,
            target_frames: to_u64(target_frames)?,
        });
    }

    // Pins beyond the timeline end: new content must stop at the first one.
    let target_flicks = target_frames * i128::from(ff);
    let tail_pins = || {
        pins.iter()
            .filter(|p| i128::from(p.seq.start.0) >= i128::from(anchor_flicks))
    };
    if tail_pins().any(|p| {
        i128::from(p.seq.start.0) < target_flicks && target_flicks < i128::from(p.seq.end.0)
    }) {
        return Err(RegenError::TargetInsidePin);
    }
    let limit_flicks = tail_pins()
        .map(|p| i128::from(p.seq.start.0))
        .fold(target_flicks, i128::min);
    let limit_frames = limit_flicks / i128::from(ff);
    let desired = target_frames - anchor_frames;
    let budget = limit_frames - anchor_frames;

    let tail = &clips[retained..];
    if tail.len() > MAX_BATCH_COMMANDS {
        return Err(RegenError::BatchLimit {
            commands: tail.len(),
            max: MAX_BATCH_COMMANDS,
        });
    }
    let max_adds = MAX_BATCH_COMMANDS - tail.len();
    if budget > 0 && max_adds == 0 {
        return Err(RegenError::BatchLimit {
            commands: tail.len() + 1,
            max: MAX_BATCH_COMMANDS,
        });
    }

    let mut exclude = rule_intervals(view, SourceRuleKind::NeverUse);
    exclude.extend(
        clips[..retained]
            .iter()
            .map(|c| (c.media_id, c.source_in, c.source_out)),
    );
    let prefer = rule_intervals(view, SourceRuleKind::Prefer);
    let mut pool = cut_pool(
        build_pool(request.style, request.pacing, request.sequence_rate, media, reports)?,
        &exclude,
        &prefer,
    )?;
    sort_pool(&mut pool);
    let (chosen, decisions, left) = if budget > 0 {
        select(&pool, budget, max_adds, usize::MAX)?
    } else {
        (
            Vec::new(),
            vec![Some(Decision::Skipped(SkipReason::TargetReached)); pool.len()],
            0,
        )
    };
    if budget > 0 && chosen.is_empty() {
        return Err(RegenError::NoValidCandidates);
    }
    let selected = chosen.len();
    let (new_clips, outcomes) = materialize(
        request.style,
        request.first_clip_id,
        &pool,
        chosen,
        decisions,
        false, // apply_transitions: regeneration does not get transitions
    )?;

    let added: i128 = new_clips
        .iter()
        .map(|c| i128::from(c.sequence_frames))
        .sum();
    let achieved = anchor_frames + added;
    let shortfall = target_frames - achieved;
    let shortfall_reason = if shortfall == 0 {
        None
    } else if left > 0 {
        Some(if selected == max_adds {
            RegenShortfall::BatchLimit
        } else {
            RegenShortfall::InsufficientCandidates
        })
    } else {
        Some(RegenShortfall::PinnedTail)
    };
    debug_assert!(desired >= added);

    let unchanged = tail.len() == new_clips.len()
        && tail.iter().zip(&new_clips).all(|(old, new)| {
            matches!(
                new.request(),
                Some(EditRequest::Append { media_id, source_in, source_out, .. })
                    if media_id == old.media_id
                        && source_in == old.source_in
                        && source_out == old.source_out
                        && i128::from(old.duration.0) == i128::from(new.sequence_frames) * i128::from(ff)
            )
        });
    if !unchanged {
        let used: BTreeSet<_> = view.clips.iter().map(|c| c.clip_id).collect();
        if let Some(c) = new_clips.iter().find(|c| used.contains(&c.clip_id)) {
            return Err(RegenError::ClipIdInUse(c.clip_id));
        }
    }

    Ok(RegenPlan {
        style: request.style,
        sequence_rate: request.sequence_rate,
        anchor_frames: to_u64(anchor_frames)?,
        target_frames: to_u64(target_frames)?,
        achieved_frames: to_u64(achieved)?,
        achieved: seconds(achieved, qn, qd)?,
        shortfall_frames: to_u64(shortfall)?,
        shortfall: seconds(shortfall, qn, qd)?,
        shortfall_reason,
        delete: tail.iter().map(|c| c.clip_id).collect(),
        clips: new_clips,
        outcomes,
        unchanged,
    })
}

/// Plan and apply a tail regeneration as exactly one automatic batch (one
/// revision, one undo step). The session's own timeline view supplies protection,
/// pins and rules, so a caller cannot override them. Every failure, including a
/// stale revision, leaves the session unchanged; an up-to-date tail is a no-op
/// that creates no revision.
pub fn apply_regeneration(
    session: &mut ProjectSession,
    expected_revision: Rev,
    request: &PlanRequest,
    reports: &[(MediaId, AnalysisReport)],
) -> Result<RegenOutcome, RegenApplyError> {
    let actual = session.revision_state().revision;
    if actual != expected_revision {
        return Err(SessionError::StaleRevision {
            expected: expected_revision,
            actual,
        }
        .into());
    }
    let (rate, _) = session.sequence_settings();
    if rate != request.sequence_rate {
        return Err(RegenApplyError::SequenceRateMismatch {
            planned: request.sequence_rate,
            actual: rate,
        });
    }
    let view = session.timeline_view()?;
    let plan = plan_regeneration(request, session.media_list(), reports, &view)?;
    let outcome = |revision, changed| RegenOutcome {
        revision,
        changed,
        anchor_frames: plan.anchor_frames,
        target_frames: plan.target_frames,
        achieved_frames: plan.achieved_frames,
        shortfall_frames: plan.shortfall_frames,
        shortfall: plan.shortfall,
        shortfall_reason: plan.shortfall_reason,
        deleted_clips: if changed { plan.delete.len() } else { 0 },
        added_clips: if changed { plan.clips.len() } else { 0 },
    };
    if plan.unchanged {
        return Ok(outcome(actual, false));
    }
    let requests = plan
        .requests()
        .ok_or(PlanError::Overflow)
        .map_err(RegenError::from)?;
    let revision = session.apply_automatic_batch(expected_revision, requests)?;
    Ok(outcome(revision, true))
}

// ---------------------------------------------------------------------------
// Interior gap regeneration
//
// Fill each unprotected run *between* consecutive anchors with planned content
// that sums to exactly the gap size in sequence frames. Anchors are never
// moved. If any interior gap cannot be filled exactly, the project is left
// unchanged and a typed error is returned.
//
// The tail after the last anchor is filled greedily with shortfall reporting,
// matching tail regeneration.
// ---------------------------------------------------------------------------

/// One interior gap's planned replacement.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GapPlan {
    /// Sequence-frame boundaries `[start, end)` of the gap.
    pub start_frame: u64,
    pub end_frame: u64,
    /// Start position in flicks (for Insert placement).
    pub start_flicks: i64,
    /// Non-anchor clips to delete inside this gap.
    pub delete: Vec<ClipId>,
    /// Replacement clips, in timeline order.
    pub clips: Vec<PlannedClip>,
}

/// Complete plan for interior gap regeneration.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GapRegenPlan {
    pub style: Style,
    pub sequence_rate: FrameRate,
    pub anchor_frames: u64,
    pub target_frames: u64,
    pub achieved_frames: u64,
    pub shortfall_frames: u64,
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<RegenShortfall>,
    /// Tail clips to delete.
    pub tail_delete: Vec<ClipId>,
    /// Tail replacement clips, in timeline order.
    pub clips: Vec<PlannedClip>,
    pub gap_plans: Vec<GapPlan>,
    pub outcomes: Vec<CandidateOutcome>,
    /// The timeline already matches the plan; applying is a no-op.
    pub unchanged: bool,
}

impl GapRegenPlan {
    pub fn command_count(&self) -> usize {
        let gap_deletes: usize = self.gap_plans.iter().map(|g| g.delete.len()).sum();
        let gap_inserts: usize = self.gap_plans.iter().map(|g| g.clips.len()).sum();
        gap_deletes + gap_inserts + self.tail_delete.len() + self.clips.len()
    }

    /// Interleaved deletes+inserts per gap (keeps anchors in place), then
    /// tail deletes and tail appends.
    ///
    /// Because each interior gap is filled exactly (replacement sum equals gap
    /// size), the net position delta for each gap is zero. Insert positions
    /// are computed from the original timeline without tracking cumulative
    /// shifts.
    pub fn requests(&self) -> Option<Vec<EditRequest>> {
        let mut reqs = Vec::new();
        let ff = i128::from(self.sequence_rate.frame_flicks());

        for gap in &self.gap_plans {
            for &clip_id in &gap.delete {
                reqs.push(EditRequest::Delete { clip_id });
            }
            let gap_start = i128::from(gap.start_flicks);
            let mut offset = 0i128;
            for clip in &gap.clips {
                let at_flicks = gap_start + offset;
                let at = SeqTime(i64::try_from(at_flicks).ok()?);
                let (num, den) = (
                    i128::from(clip.source_rate.num),
                    i128::from(clip.source_rate.den),
                );
                let source_in = ExactTime::new(i128::from(clip.source_in_frame) * den, num).ok()?;
                let source_out =
                    ExactTime::new(i128::from(clip.source_out_frame) * den, num).ok()?;
                reqs.push(EditRequest::Insert {
                    clip_id: clip.clip_id,
                    media_id: clip.media_id,
                    at,
                    source_in,
                    source_out,
                });
                offset += i128::from(clip.sequence_frames) * ff;
            }
        }

        for &clip_id in &self.tail_delete {
            reqs.push(EditRequest::Delete { clip_id });
        }
        for clip in &self.clips {
            reqs.push(clip.request()?);
        }
        Some(reqs)
    }
}

/// Outcome of an applied interior gap regeneration.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GapRegenOutcome {
    pub revision: Rev,
    pub changed: bool,
    pub anchor_frames: u64,
    pub target_frames: u64,
    pub achieved_frames: u64,
    pub shortfall_frames: u64,
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<RegenShortfall>,
    pub deleted_clips: usize,
    pub added_clips: usize,
    pub gaps_filled: usize,
}

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum GapRegenError {
    #[error(transparent)]
    Plan(#[from] PlanError),
    #[error(
        "target of {target_frames} frames ends before the frozen prefix ({anchor_frames} frames)"
    )]
    TargetShorterThanAnchors {
        anchor_frames: u64,
        target_frames: u64,
    },
    #[error("timeline is not one contiguous, gap-free run of clips from zero")]
    TimelineNotContiguous,
    #[error("an anchor does not sit on a sequence frame boundary")]
    AnchorOffFrameGrid,
    #[error("clip id {0} is already used")]
    ClipIdInUse(ClipId),
    #[error("interior gap [{start_frame}, {end_frame}) cannot be filled exactly")]
    GapUnfillable { start_frame: u64, end_frame: u64 },
    #[error("regeneration needs {commands} commands but a batch holds {max}")]
    BatchLimit { commands: usize, max: usize },
}

#[derive(Debug, thiserror::Error)]
pub enum GapRegenApplyError {
    #[error(transparent)]
    GapRegen(#[from] GapRegenError),
    #[error("request is for {planned:?} but the sequence is {actual:?}")]
    SequenceRateMismatch {
        planned: FrameRate,
        actual: FrameRate,
    },
    #[error(transparent)]
    Session(#[from] SessionError),
}

/// Plan interior gap regeneration. Pure: all protection, pin and rule input
/// comes from `view`.
///
/// - Clips before the first anchor (frozen prefix) are never touched.
/// - Each interior gap between consecutive anchors is solved independently
///   with an exact-sum search on the flick lattice.
/// - The tail after the last anchor is filled greedily with shortfall.
/// - If any interior gap cannot be filled exactly, returns `GapUnfillable`
///   without partial edits.
pub fn plan_gap_regeneration(
    request: &PlanRequest,
    media: &[MediaDescriptor],
    reports: &[(MediaId, AnalysisReport)],
    view: &TimelineView,
) -> Result<GapRegenPlan, GapRegenError> {
    let (qn, qd) = request.sequence_rate.fps();
    let (qn, qd) = (i128::from(qn), i128::from(qd));
    let ff = i128::from(request.sequence_rate.frame_flicks());
    let target_frames = i128::from(request.target_seconds) * qn / qd;
    if target_frames == 0 || target_frames * ff > i128::from(MAX_SEQUENCE_FLICKS) {
        return Err(PlanError::InvalidTarget(request.target_seconds).into());
    }

    // V1 is magnetic: clips must be one gap-free run from zero.
    let mut clips: Vec<_> = view.clips.iter().collect();
    clips.sort_by_key(|c| c.sequence_start);
    let mut end = 0i64;
    let mut ends = Vec::with_capacity(clips.len());
    for c in &clips {
        if c.sequence_start.0 != end || c.duration.0 <= 0 {
            return Err(GapRegenError::TimelineNotContiguous);
        }
        end = end
            .checked_add(c.duration.0)
            .ok_or(GapRegenError::TimelineNotContiguous)?;
        ends.push(end);
    }

    let pins: Vec<_> = view
        .pinned_ranges
        .iter()
        .filter(|p| p.track == V1)
        .collect();
    let anchored = |i: usize| {
        let (start, stop) = (clips[i].sequence_start.0, ends[i]);
        clips[i].protected
            || pins
                .iter()
                .any(|p| start < p.seq.end.0 && p.seq.start.0 < stop)
    };
    let anchored_indices: Vec<usize> = (0..clips.len()).filter(|&i| anchored(i)).collect();

    // Frozen prefix: everything before the first anchor is untouched.
    let prefix_end_flicks = anchored_indices
        .first()
        .map_or(0, |&i| clips[i].sequence_start.0);
    if i128::from(prefix_end_flicks) % ff != 0 {
        return Err(GapRegenError::AnchorOffFrameGrid);
    }
    let prefix_frames = i128::from(prefix_end_flicks) / ff;
    if target_frames < prefix_frames {
        return Err(GapRegenError::TargetShorterThanAnchors {
            anchor_frames: to_u64(prefix_frames)?,
            target_frames: to_u64(target_frames)?,
        });
    }

    let target_flicks = target_frames * ff;

    // Each anchor boundary must sit on a sequence frame boundary.
    let anchor_boundaries: Vec<(i128, i128)> = anchored_indices
        .iter()
        .map(|&i| {
            let s = i128::from(clips[i].sequence_start.0);
            let e = i128::from(ends[i]);
            if s % ff != 0 || e % ff != 0 {
                return Err(GapRegenError::AnchorOffFrameGrid);
            }
            Ok((s / ff, e / ff))
        })
        .collect::<Result<Vec<_>, _>>()?;

    // Total anchor frames (sum of all anchor clip durations).
    let total_anchor_frames: i128 = anchor_boundaries.iter().map(|&(s, e)| e - s).sum();

    // If the target ends before the last fixed anchor, no plan is possible.
    let last_anchor_end = anchor_boundaries.last().map_or(prefix_frames, |&(_, e)| e);
    if target_frames < last_anchor_end {
        return Err(GapRegenError::TargetShorterThanAnchors {
            anchor_frames: to_u64(last_anchor_end)?,
            target_frames: to_u64(target_frames)?,
        });
    }

    // Budget = target - prefix (everything after the frozen prefix).
    let total_budget = target_frames - prefix_frames;

    // Interior gaps: between consecutive anchor boundaries.
    let mut interior_gaps: Vec<(i128, i128)> = Vec::new();
    for w in anchor_boundaries.windows(2) {
        let (gap_start, gap_end) = (w[0].1, w[1].0);
        if gap_end > gap_start {
            interior_gaps.push((gap_start, gap_end));
        }
    }

    // Exclude anchor source windows from candidate reuse, plus NeverUse rules.
    let mut exclude = rule_intervals(view, SourceRuleKind::NeverUse);
    for &i in &anchored_indices {
        exclude.push((clips[i].media_id, clips[i].source_in, clips[i].source_out));
    }
    let prefer = rule_intervals(view, SourceRuleKind::Prefer);

    // Solve each interior gap exactly.
    let mut all_gap_plans = Vec::with_capacity(interior_gaps.len());
    let mut all_gap_clips = Vec::new();
    let mut all_gap_outcomes = Vec::new();
    let mut next_clip_id = request.first_clip_id;
    let mut gap_budget_used: i128 = 0;

    for &(gap_start, gap_end) in &interior_gaps {
        let gap_size = gap_end - gap_start;
        if gap_size > total_budget - gap_budget_used {
            return Err(GapRegenError::GapUnfillable {
                start_frame: to_u64(gap_start)?,
                end_frame: to_u64(gap_end)?,
            });
        }

        let gap_pool = cut_pool(
            build_pool(request.style, request.pacing, request.sequence_rate, media, reports)?,
            &exclude,
            &prefer,
        )?;
        let mut gap_pool_sorted = gap_pool;
        sort_pool(&mut gap_pool_sorted);

        let picks = solve_gap(&gap_pool_sorted, gap_start, gap_end)?;
        let (gap_clips, index_to_clip_id) =
            materialize_gap(&mut next_clip_id, &gap_pool_sorted, &picks)?;

        // Collect outcomes for this gap's pool.
        for (idx, c) in gap_pool_sorted.iter().enumerate() {
            let decision = if let Some(&clip_id) = index_to_clip_id.get(&idx) {
                Decision::Selected(clip_id)
            } else {
                Decision::Skipped(SkipReason::TargetReached)
            };
            all_gap_outcomes.push(CandidateOutcome {
                media_id: c.media_id,
                source_in_frame: to_u64(c.source_in)?,
                source_out_frame: to_u64(c.source_out)?,
                score: c.score,
                decision,
            });
        }

        // Non-anchor clips to delete inside this gap.
        let gap_deletes: Vec<ClipId> = clips
            .iter()
            .enumerate()
            .filter(|(i, c)| {
                let s = i128::from(c.sequence_start.0) / ff;
                s >= gap_start && s < gap_end && !anchored(*i)
            })
            .map(|(_, c)| c.clip_id)
            .collect();

        // Start position in flicks for Insert placement.
        let start_flicks = gap_start * ff;

        // Exclude selected candidate source ranges from subsequent gaps and tail.
        for c in &gap_clips {
            let (num, den) = (i128::from(c.source_rate.num), i128::from(c.source_rate.den));
            let sin = ExactTime::new(i128::from(c.source_in_frame) * den, num)
                .map_err(|_| PlanError::Overflow)?;
            let sout = ExactTime::new(i128::from(c.source_out_frame) * den, num)
                .map_err(|_| PlanError::Overflow)?;
            exclude.push((c.media_id, sin, sout));
        }

        all_gap_clips.extend(gap_clips.clone());
        all_gap_plans.push(GapPlan {
            start_frame: to_u64(gap_start)?,
            end_frame: to_u64(gap_end)?,
            start_flicks: i64::try_from(start_flicks).map_err(|_| PlanError::Overflow)?,
            delete: gap_deletes,
            clips: gap_clips,
        });
        gap_budget_used += gap_size;
    }

    // Tail: greedy selection after the last anchor.
    let last_anchor_end = anchored_indices
        .last()
        .map_or(prefix_end_flicks, |&i| ends[i]);
    let last_anchor_end_frames = i128::from(last_anchor_end) / ff;
    let tail_budget = total_budget - total_anchor_frames - gap_budget_used;

    let tail_pins = || {
        pins.iter()
            .filter(|p| i128::from(p.seq.start.0) >= i128::from(last_anchor_end))
    };
    let limit_flicks = tail_pins()
        .map(|p| i128::from(p.seq.start.0))
        .fold(target_flicks, i128::min);
    let limit_frames = limit_flicks / ff;
    let effective_tail_budget = (limit_frames - last_anchor_end_frames)
        .max(0)
        .min(tail_budget);

    let tail_start_idx = anchored_indices.last().map_or(0, |&i| i + 1);
    let tail = &clips[tail_start_idx..];

    let tail_pool = cut_pool(
        build_pool(request.style, request.pacing, request.sequence_rate, media, reports)?,
        &exclude,
        &prefer,
    )?;
    let mut tail_pool_sorted = tail_pool;
    sort_pool(&mut tail_pool_sorted);

    let gap_delete_count: usize = all_gap_plans.iter().map(|g| g.delete.len()).sum();
    let gap_insert_count: usize = all_gap_plans.iter().map(|g| g.clips.len()).sum();
    let max_adds = MAX_BATCH_COMMANDS
        .checked_sub(gap_delete_count + gap_insert_count + tail.len())
        .ok_or(GapRegenError::BatchLimit {
            commands: gap_delete_count + gap_insert_count + tail.len() + 1,
            max: MAX_BATCH_COMMANDS,
        })?;

    let (chosen, decisions, left) = if effective_tail_budget > 0 {
        select(&tail_pool_sorted, effective_tail_budget, max_adds, usize::MAX)?
    } else {
        (
            Vec::new(),
            vec![Some(Decision::Skipped(SkipReason::TargetReached)); tail_pool_sorted.len()],
            0,
        )
    };

    let tail_selected = chosen.len();
    let (tail_clips, tail_outcomes) = materialize(
        request.style,
        next_clip_id,
        &tail_pool_sorted,
        chosen,
        decisions,
        false, // apply_transitions: regeneration does not get transitions
    )?;

    let tail_added: i128 = tail_clips
        .iter()
        .map(|c| i128::from(c.sequence_frames))
        .sum();
    let achieved = prefix_frames + total_anchor_frames + gap_budget_used + tail_added;
    let shortfall = target_frames - achieved;
    let shortfall_reason = if shortfall == 0 {
        None
    } else if left > 0 {
        Some(if tail_selected == max_adds {
            RegenShortfall::BatchLimit
        } else {
            RegenShortfall::InsufficientCandidates
        })
    } else {
        Some(RegenShortfall::PinnedTail)
    };

    // Check unchanged: all gap replacements match existing clips, and tail matches.
    let ff_i64 = request.sequence_rate.frame_flicks();
    let gap_matches = |gp: &GapPlan| {
        let existing: Vec<_> = clips
            .iter()
            .enumerate()
            .filter(|(i, c)| {
                let s = i128::from(c.sequence_start.0) / ff;
                s >= gp.start_frame as i128 && s < gp.end_frame as i128 && !anchored(*i)
            })
            .collect();
        existing.len() == gp.clips.len()
            && existing.iter().zip(&gp.clips).all(|((_, old), new)| {
                let (num, den) = (
                    i128::from(new.source_rate.num),
                    i128::from(new.source_rate.den),
                );
                let new_in = ExactTime::new(i128::from(new.source_in_frame) * den, num);
                let new_out = ExactTime::new(i128::from(new.source_out_frame) * den, num);
                old.media_id == new.media_id
                    && new_in.is_ok_and(|t| t == old.source_in)
                    && new_out.is_ok_and(|t| t == old.source_out)
                    && old.duration.0 == i64::try_from(new.sequence_frames).unwrap_or(0) * ff_i64
            })
    };
    let unchanged = all_gap_plans.iter().all(gap_matches)
        && tail.len() == tail_clips.len()
        && tail.iter().zip(&tail_clips).all(|(old, new)| {
            matches!(
                new.request(),
                Some(EditRequest::Append { media_id, source_in, source_out, .. })
                    if media_id == old.media_id
                        && source_in == old.source_in
                        && source_out == old.source_out
                        && i128::from(old.duration.0) == i128::from(new.sequence_frames) * ff
            )
        });

    if !unchanged {
        let used: BTreeSet<_> = view.clips.iter().map(|c| c.clip_id).collect();
        if let Some(c) = all_gap_clips
            .iter()
            .chain(tail_clips.iter())
            .find(|c| used.contains(&c.clip_id))
        {
            return Err(GapRegenError::ClipIdInUse(c.clip_id));
        }
    }

    let total_commands = gap_delete_count + gap_insert_count + tail.len() + tail_clips.len();
    if total_commands > MAX_BATCH_COMMANDS {
        return Err(GapRegenError::BatchLimit {
            commands: total_commands,
            max: MAX_BATCH_COMMANDS,
        });
    }

    let tail_delete: Vec<ClipId> = tail.iter().map(|c| c.clip_id).collect();
    let mut outcomes = all_gap_outcomes;
    outcomes.extend(tail_outcomes);

    Ok(GapRegenPlan {
        style: request.style,
        sequence_rate: request.sequence_rate,
        anchor_frames: to_u64(total_anchor_frames)?,
        target_frames: to_u64(target_frames)?,
        achieved_frames: to_u64(achieved)?,
        shortfall_frames: to_u64(shortfall)?,
        shortfall: seconds(shortfall, qn, qd)?,
        shortfall_reason,
        tail_delete,
        clips: tail_clips,
        gap_plans: all_gap_plans,
        outcomes,
        unchanged,
    })
}

/// Plan and apply interior gap regeneration as one automatic batch (one
/// revision, one undo step). Stale revision and rate mismatch leave the
/// session unchanged. An unfillable gap returns a typed error with no
/// partial edit.
pub fn apply_gap_regeneration(
    session: &mut ProjectSession,
    expected_revision: Rev,
    request: &PlanRequest,
    reports: &[(MediaId, AnalysisReport)],
) -> Result<GapRegenOutcome, GapRegenApplyError> {
    let actual = session.revision_state().revision;
    if actual != expected_revision {
        return Err(SessionError::StaleRevision {
            expected: expected_revision,
            actual,
        }
        .into());
    }
    let (rate, _) = session.sequence_settings();
    if rate != request.sequence_rate {
        return Err(GapRegenApplyError::SequenceRateMismatch {
            planned: request.sequence_rate,
            actual: rate,
        });
    }
    let view = session.timeline_view()?;
    let plan = plan_gap_regeneration(request, session.media_list(), reports, &view)?;
    let outcome = |revision, changed| GapRegenOutcome {
        revision,
        changed,
        anchor_frames: plan.anchor_frames,
        target_frames: plan.target_frames,
        achieved_frames: plan.achieved_frames,
        shortfall_frames: plan.shortfall_frames,
        shortfall: plan.shortfall,
        shortfall_reason: plan.shortfall_reason,
        deleted_clips: if changed {
            plan.gap_plans.iter().map(|g| g.delete.len()).sum::<usize>() + plan.tail_delete.len()
        } else {
            0
        },
        added_clips: if changed {
            plan.gap_plans.iter().map(|g| g.clips.len()).sum::<usize>() + plan.clips.len()
        } else {
            0
        },
        gaps_filled: if changed { plan.gap_plans.len() } else { 0 },
    };
    if plan.unchanged
        || (plan.clips.is_empty()
            && plan.tail_delete.is_empty()
            && plan
                .gap_plans
                .iter()
                .all(|g| g.delete.is_empty() && g.clips.is_empty()))
    {
        return Ok(outcome(actual, false));
    }
    let requests = plan
        .requests()
        .ok_or(PlanError::Overflow)
        .map_err(GapRegenError::from)?;
    let revision = session.apply_automatic_batch(expected_revision, requests)?;
    Ok(outcome(revision, true))
}

// ---------------------------------------------------------------------------
// Exact-sum gap solver
// ---------------------------------------------------------------------------

/// A single pick: (pool_index, source_out, sequence_frames).
type GapPick = (usize, i128, i128);

/// Try to fill `gap_frames` exactly using non-overlapping candidates from
/// `pool`. Returns the picks or `GapUnfillable`.
///
/// Uses backtracking over the sorted pool. For each candidate, tries the
/// maximum lattice-aligned usage first (greedy), then backtracks to smaller
/// usages and skips. Overlap within a media is prevented by tracking the
/// last source_out per media in the current partial solution.
fn solve_gap(
    pool: &[Pending],
    gap_start: i128,
    gap_end: i128,
) -> Result<Vec<GapPick>, GapRegenError> {
    let gap_frames = gap_end - gap_start;
    if gap_frames == 0 {
        return Ok(Vec::new());
    }
    let any_usable = pool
        .iter()
        .any(|c| c.step <= gap_frames && c.lattice <= c.source_out - c.source_in);
    if !any_usable {
        return Err(GapRegenError::GapUnfillable {
            start_frame: to_u64(gap_start)?,
            end_frame: to_u64(gap_end)?,
        });
    }
    let mut picks = Vec::new();
    let mut last_out_per_media: Vec<(MediaId, i128)> = Vec::new();
    if gap_backtrack(pool, 0, gap_frames, &mut picks, &mut last_out_per_media) {
        Ok(picks)
    } else {
        Err(GapRegenError::GapUnfillable {
            start_frame: to_u64(gap_start)?,
            end_frame: to_u64(gap_end)?,
        })
    }
}

fn gap_backtrack(
    pool: &[Pending],
    start: usize,
    remaining: i128,
    picks: &mut Vec<GapPick>,
    last_out: &mut Vec<(MediaId, i128)>,
) -> bool {
    if remaining == 0 {
        return true;
    }
    if start >= pool.len() {
        return false;
    }
    // Pruning: can remaining candidates fill the gap?
    let max_possible: i128 = pool[start..]
        .iter()
        .map(|c| {
            let usable = (c.source_out - c.source_in).min(c.cap.max(c.lattice));
            (usable / c.lattice) * c.step
        })
        .sum();
    if max_possible < remaining {
        return false;
    }

    for idx in start..pool.len() {
        let c = &pool[idx];
        if c.step > remaining {
            continue;
        }
        let usable = (c.source_out - c.source_in).min(c.cap.max(c.lattice));
        let max_k = (usable / c.lattice).min(remaining / c.step);
        if max_k == 0 {
            continue;
        }

        // Check overlap with last pick from same media.
        let prev_out = last_out
            .iter()
            .find(|(m, _)| *m == c.media_id)
            .map(|(_, o)| *o);
        if prev_out.is_some_and(|po| c.source_in < po) {
            continue;
        }

        // Try max steps first (greedy), then decreasing.
        for k in (1..=max_k).rev() {
            let new_out = c.source_in + k * c.lattice;
            let frames = k * c.step;

            picks.push((idx, new_out, frames));
            let existing = last_out.iter().position(|(m, _)| *m == c.media_id);
            if let Some(pos) = existing {
                let saved = last_out[pos].1;
                last_out[pos] = (c.media_id, new_out);
                if gap_backtrack(pool, idx + 1, remaining - frames, picks, last_out) {
                    return true;
                }
                last_out[pos].1 = saved;
            } else {
                last_out.push((c.media_id, new_out));
                if gap_backtrack(pool, idx + 1, remaining - frames, picks, last_out) {
                    return true;
                }
                last_out.pop();
            }
            picks.pop();
        }
    }
    false
}

/// Build `PlannedClip`s from gap solver picks, assigning sequential clip ids.
/// Returns the clips and a mapping from pool index to assigned clip id,
/// preserving the exact association between each pick and its clip.
fn materialize_gap(
    next_id: &mut ClipId,
    pool: &[Pending],
    picks: &[GapPick],
) -> Result<(Vec<PlannedClip>, BTreeMap<usize, ClipId>), PlanError> {
    let mut clips = Vec::with_capacity(picks.len());
    let mut index_to_clip_id = BTreeMap::new();
    for &(idx, out, frames) in picks {
        let c = &pool[idx];
        let clip_id = *next_id;
        next_id.0 = next_id
            .0
            .checked_add(1)
            .ok_or(PlanError::ClipIdOverflow(clip_id))?;
        index_to_clip_id.insert(idx, clip_id);
        clips.push(PlannedClip {
            clip_id,
            media_id: c.media_id,
            source_rate: c.rate,
            source_in_frame: to_u64(c.source_in)?,
            source_out_frame: to_u64(out)?,
            sequence_frames: to_u64(frames)?,
            score: c.score,
            reasons: c.reasons.to_vec(),
            transition_in_frames: 0,
        });
    }
    Ok((clips, index_to_clip_id))
}
