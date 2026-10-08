//! Tail regeneration: keep the frozen prefix of the timeline and replan only the
//! unprotected tail after it, through `ProjectSession::apply_automatic_batch`.
//!
//! Policy (all derived from the core protection check, which stays the
//! authority and re-validates the whole result):
//! - Anchors are every protected clip and every clip intersecting a pin (pins
//!   freeze whole clips). The frozen prefix runs from the timeline start through
//!   the last anchor; nothing inside it is edited, even unprotected clips (a
//!   deliberate limitation of this stage; interior gap regeneration is deferred).
//! - Only the clips after the last anchor are deleted and replaced. V1 is
//!   magnetic, so no gaps or padding exist: undersupplied media produce a
//!   shorter timeline whose exact missing duration is reported.
//! - A pin in the empty tail is an occupancy constraint: new content ends at its
//!   start. The tail never skips past it and no anchor moves.
//! - `NeverUse` rules and the source intervals of retained prefix clips are
//!   subtracted from candidates at exact frame boundaries (inward rounding: a
//!   kept frame window never overlaps the excluded interval, touching is fine).
//! - `Prefer` rules rank an overlapping candidate ahead of score ordering; the
//!   core stores them but does not enforce them, so this is the only consumer.
//! - With no usable candidate nothing is deleted: the call fails and the project
//!   is unchanged.
use super::*;
use aero_api::TimelineView;
use aero_core::model::{SourceRuleKind, V1};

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
        build_pool(request.style, request.sequence_rate, media, reports)?,
        &exclude,
        &prefer,
    )?;
    sort_pool(&mut pool);
    let (chosen, decisions, left) = if budget > 0 {
        select(&pool, budget, max_adds)?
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
