//! Typed Commands and their compilation to invertible Ops (ADR 0002).
//!
//! `compile` is pure: (Command, Project, MediaRegistry) → OpGroup. It emits
//! Ops against a working copy, then validates every timeline invariant on the
//! result, so a Command either yields a valid next state or a typed error.
//!
//! Magnetic-track (V1) semantics: items stay packed from 0, so inserting
//! pushes later items right, removing pulls them left, and trims ripple.
//! Free tracks (V2, T1, A1–A3) place items freely but forbid overlaps.

use crate::source::SourceMapError;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

use crate::ids::{ClipId, TrackId};
use crate::model::{
    AUDIO_GRID, Clip, ClipContent, MediaRegistry, Project, ValidationError, validate,
};
use crate::op::{Op, OpGroup};
use crate::time::{MAX_SEQUENCE_FLICKS, SeqRange, SeqTime};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Edge {
    In,
    Out,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    /// Place a new item. On a magnetic track `start` must be an item boundary
    /// (or the track end) and later items shift right by `duration`.
    AddClip {
        track: TrackId,
        clip_id: ClipId,
        content: ClipContent,
        start: SeqTime,
        duration: SeqTime,
        #[serde(default = "crate::model::default_protected")]
        #[serde(skip_serializing_if = "crate::model::is_true")]
        protected: bool,
    },
    /// Remove an item. On a magnetic track later items close the gap.
    RemoveClip { clip: ClipId },
    /// Move an item to `start` on `track` (same or another compatible track).
    /// A magnetic source closes the gap; a magnetic destination inserts at a
    /// boundary of the track as it is after removal.
    MoveClip {
        clip: ClipId,
        track: TrackId,
        start: SeqTime,
    },
    /// Move one edge by `delta` (positive = later). Source in follows the in
    /// edge exactly. On a magnetic track the item keeps its start and later
    /// items ripple.
    TrimClip {
        clip: ClipId,
        edge: Edge,
        delta: SeqTime,
    },
    /// Split at `at` (strictly inside); the right part gets `new_clip_id`.
    SplitClip {
        clip: ClipId,
        at: SeqTime,
        new_clip_id: ClipId,
    },
    /// Remove `range` from a magnetic track and close the gap. Items crossing
    /// one range edge are trimmed; a range strictly inside one item is
    /// rejected (split first).
    RippleDelete { track: TrackId, range: SeqRange },
    /// Move an item to position `to_index` in a magnetic track's order.
    Reorder { clip: ClipId, to_index: usize },
    /// Explicitly toggle protection on a clip.
    ToggleProtection { clip: ClipId, protected: bool },
    TogglePinnedRange {
        pinned: crate::model::PinnedRange,
        add: bool,
    },
    ToggleSourceRule {
        rule: crate::model::SourceRule,
        add: bool,
    },
    /// Set per-clip audio gain in dB.
    SetAudioGain { clip: ClipId, gain_db: f64 },
    /// Set per-clip audio fade-in duration.
    SetAudioFadeIn { clip: ClipId, duration: SeqTime },
    /// Set per-clip audio fade-out duration.
    SetAudioFadeOut { clip: ClipId, duration: SeqTime },
    /// Set per-clip transition duration in frames (0 = hard cut).
    SetTransition { clip: ClipId, frames: u64 },
    /// Set per-clip color label for visual organization (None = clear label).
    SetColorLabel {
        clip: ClipId,
        color: Option<crate::model::ColorLabel>,
    },
    /// Lock or unlock a clip. Locked clips reject move, trim, split and delete.
    ToggleClipLock { clip: ClipId, locked: bool },
    /// Set per-clip playback speed (0.25 to 8.0). Adjusts sequence duration
    /// proportionally: seq_duration = source_duration / speed.
    SetClipSpeed { clip: ClipId, speed: f64 },
}

impl Command {
    /// Short stable name for logs and receipts.
    pub fn name(&self) -> &'static str {
        match self {
            Command::AddClip { .. } => "add_clip",
            Command::RemoveClip { .. } => "remove_clip",
            Command::MoveClip { .. } => "move_clip",
            Command::TrimClip { .. } => "trim_clip",
            Command::SplitClip { .. } => "split_clip",
            Command::RippleDelete { .. } => "ripple_delete",
            Command::Reorder { .. } => "reorder",
            Command::ToggleProtection { .. } => "toggle_protection",
            Command::TogglePinnedRange { .. } => "toggle_pinned_range",
            Command::ToggleSourceRule { .. } => "toggle_source_rule",
            Command::SetAudioGain { .. } => "set_audio_gain",
            Command::SetAudioFadeIn { .. } => "set_audio_fade_in",
            Command::SetAudioFadeOut { .. } => "set_audio_fade_out",
            Command::SetTransition { .. } => "set_transition",
            Command::SetColorLabel { .. } => "set_color_label",
            Command::ToggleClipLock { .. } => "toggle_clip_lock",
            Command::SetClipSpeed { .. } => "set_clip_speed",
        }
    }
}

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum CommandError {
    #[error("editable revision exhausted")]
    RevisionExhausted,
    #[error("compiled operations failed: {0}")]
    Operations(#[from] crate::op::OpError),
    #[error(transparent)]
    Publication(#[from] crate::history::PublishError),
    #[error("unknown track {0}")]
    UnknownTrack(TrackId),
    #[error("unknown clip {0}")]
    UnknownClip(ClipId),
    #[error("clip id {0} is already in use")]
    ClipIdInUse(ClipId),
    #[error("track {0} is not magnetic")]
    NotMagneticTrack(TrackId),
    #[error("{at} is not an item boundary on magnetic track {track}")]
    NotOnBoundary { track: TrackId, at: SeqTime },
    #[error("split point {at} is not strictly inside {clip}")]
    SplitOutsideClip { clip: ClipId, at: SeqTime },
    #[error("ripple-delete range lies strictly inside {clip}; split it first")]
    RangeInsideClip { clip: ClipId },
    #[error("range is empty")]
    EmptyRange,
    #[error("range lies outside [0, 24 h]")]
    RangeOutOfBounds,
    #[error("range endpoints are not on the sequence frame grid")]
    RangeMisaligned,
    #[error("duration must be positive")]
    NonPositiveDuration,
    #[error("index {index} is out of range for {len} items")]
    IndexOutOfRange { index: usize, len: usize },
    #[error("{clip} source map is invalid: {error}")]
    InvalidSourceMap { clip: ClipId, error: SourceMapError },
    #[error("time arithmetic overflow")]
    Overflow,
    #[error("command changes nothing")]
    NoChange,
    #[error("{clip} is locked and cannot be modified")]
    Locked { clip: ClipId },
    #[error("speed {speed} is out of range [{min}, {max}]")]
    InvalidSpeed { speed: f64, min: f64, max: f64 },
    #[error(transparent)]
    Invalid(#[from] ValidationError),
}

/// Compile `cmd` against `project` into Ops whose application yields a valid
/// state. `project` must itself be valid.
pub fn compile(
    cmd: &Command,
    project: &Project,
    media: &MediaRegistry,
) -> Result<OpGroup, CommandError> {
    let mut c = Compiler {
        work: project.clone(),
        ops: Vec::new(),
    };
    c.command(cmd)?;
    if c.ops.is_empty() {
        return Err(CommandError::NoChange);
    }
    validate(&c.work, media)?;
    if c.work == *project {
        return Err(CommandError::NoChange);
    }
    Ok(OpGroup { ops: c.ops })
}

struct Compiler {
    work: Project,
    ops: Vec<Op>,
}

fn add(a: SeqTime, b: SeqTime) -> Result<SeqTime, CommandError> {
    a.checked_add(b).ok_or(CommandError::Overflow)
}

fn sub(a: SeqTime, b: SeqTime) -> Result<SeqTime, CommandError> {
    a.checked_sub(b).ok_or(CommandError::Overflow)
}

/// Clamp audio fades to half the clip duration, aligned to the audio sample
/// grid. Called after duration-changing operations (trim, ripple-delete) to
/// ensure the resulting fades remain valid. Fades are rounded down to the
/// nearest grid multiple so they never exceed the half-duration boundary.
fn clamp_fades(clip: &mut Clip) {
    let half_dur = clip.seq.saturating_duration().0 / 2;
    let grid = AUDIO_GRID.sample_flicks();
    let max_aligned = (half_dur / grid) * grid;
    if clip.audio_fade_in.0 > max_aligned {
        clip.audio_fade_in = SeqTime(max_aligned);
    }
    if clip.audio_fade_out.0 > max_aligned {
        clip.audio_fade_out = SeqTime(max_aligned);
    }
}

/// Advance a clip's source in by `delta` (exactly) for an in-edge change.
fn shift_source(
    content: &ClipContent,
    id: ClipId,
    delta: SeqTime,
) -> Result<ClipContent, CommandError> {
    Ok(match content {
        ClipContent::Media { media, source } => ClipContent::Media {
            media: *media,
            source: source
                .shifted(delta)
                .map_err(|error| CommandError::InvalidSourceMap { clip: id, error })?,
        },
        ClipContent::Title { .. } => content.clone(),
    })
}

impl Compiler {
    fn emit(&mut self, op: Op) {
        op.apply(&mut self.work)
            .expect("compiler emits ops against its own working copy");
        self.ops.push(op);
    }

    fn update(&mut self, track: TrackId, before: &Clip, after: Clip) {
        if *before != after {
            self.emit(Op::UpdateClip {
                track,
                before: before.clone(),
                after,
            });
        }
    }

    fn locate(&self, clip: ClipId) -> Result<(TrackId, bool, Clip), CommandError> {
        let (track, c) = self
            .work
            .find_clip(clip)
            .ok_or(CommandError::UnknownClip(clip))?;
        Ok((track.id, track.magnetic, c.clone()))
    }

    fn track_info(&self, track: TrackId) -> Result<bool, CommandError> {
        self.work
            .track(track)
            .map(|t| t.magnetic)
            .ok_or(CommandError::UnknownTrack(track))
    }

    /// Shift every item on `track` starting at or after `from` by `delta`,
    /// excluding `except`.
    fn shift_from(
        &mut self,
        track: TrackId,
        from: SeqTime,
        delta: SeqTime,
        except: Option<ClipId>,
    ) -> Result<(), CommandError> {
        if delta == SeqTime::ZERO {
            return Ok(());
        }
        let affected: Vec<Clip> = self
            .work
            .track(track)
            .ok_or(CommandError::UnknownTrack(track))?
            .clips
            .values()
            .filter(|c| c.seq.start >= from && Some(c.id) != except)
            .cloned()
            .collect();
        for before in affected {
            let mut after = before.clone();
            after.seq = before
                .seq
                .checked_shift(delta)
                .ok_or(CommandError::Overflow)?;
            self.update(track, &before, after);
        }
        Ok(())
    }

    /// Item starts plus the end, i.e. every legal magnetic insert point.
    fn boundaries(&self, track: TrackId) -> Vec<SeqTime> {
        let t = self.work.track(track).expect("track checked by caller");
        let mut b: Vec<SeqTime> = t.clips.values().map(|c| c.seq.start).collect();
        b.push(t.end());
        b
    }

    fn command(&mut self, cmd: &Command) -> Result<(), CommandError> {
        match cmd {
            Command::AddClip {
                track,
                clip_id,
                content,
                start,
                duration,
                protected,
            } => {
                if self.work.contains_clip(*clip_id) {
                    return Err(CommandError::ClipIdInUse(*clip_id));
                }
                if *duration <= SeqTime::ZERO {
                    return Err(CommandError::NonPositiveDuration);
                }
                let clip = Clip {
                    id: *clip_id,
                    seq: SeqRange::from_start_duration(*start, *duration)
                        .ok_or(CommandError::Overflow)?,
                    content: content.clone(),
                    protected: *protected,
                    audio_gain_db: 0.0,
                    audio_fade_in: SeqTime::ZERO,
                    audio_fade_out: SeqTime::ZERO,
                    transition_in_frames: 0,
                    color_label: None,
                    locked: false,
                    speed: 1.0,
                };
                self.insert(*track, clip)
            }
            Command::RemoveClip { clip } => {
                let (track, _, c) = self.locate(*clip)?;
                if c.locked {
                    return Err(CommandError::Locked { clip: *clip });
                }
                self.remove(track, &c)
            }
            Command::MoveClip { clip, track, start } => {
                let (from, from_magnetic, c) = self.locate(*clip)?;
                if c.locked {
                    return Err(CommandError::Locked { clip: *clip });
                }
                let to_magnetic = self.track_info(*track)?;
                let mut moved = c.clone();
                moved.seq = SeqRange::from_start_duration(
                    *start,
                    c.seq.checked_duration().ok_or(CommandError::Overflow)?,
                )
                .ok_or(CommandError::Overflow)?;
                if from == *track && !from_magnetic && !to_magnetic {
                    self.update(from, &c, moved);
                    Ok(())
                } else {
                    self.remove(from, &c)?;
                    self.insert(*track, moved)
                }
            }
            Command::TrimClip { clip, edge, delta } => {
                if self.locate(*clip)?.2.locked {
                    return Err(CommandError::Locked { clip: *clip });
                }
                self.trim(*clip, *edge, *delta)
            }
            Command::SplitClip {
                clip,
                at,
                new_clip_id,
            } => {
                let (track, _, c) = self.locate(*clip)?;
                if c.locked {
                    return Err(CommandError::Locked { clip: *clip });
                }
                if self.work.contains_clip(*new_clip_id) {
                    return Err(CommandError::ClipIdInUse(*new_clip_id));
                }
                if !(c.seq.start < *at && *at < c.seq.end) {
                    return Err(CommandError::SplitOutsideClip {
                        clip: *clip,
                        at: *at,
                    });
                }
                let offset = sub(*at, c.seq.start)?;
                // Split semantics: the cut point is an internal boundary.
                // Left half keeps fade_in (external start), clears fade_out
                // (the cut is not a real ending). Right half keeps fade_out
                // (external end), clears fade_in (the cut is not a real start).
                // Gain applies uniformly to both halves.
                // If the cut lies inside a retained fade, clamp it to the new
                // segment extent and grid-align downward.
                let grid = AUDIO_GRID.sample_flicks();
                let left_dur = sub(*at, c.seq.start)?.0;
                let right_dur = sub(c.seq.end, *at)?.0;
                // Clamp retained fades to both the new segment extent AND
                // the half-duration (whichever is smaller), then grid-align.
                let left_half = left_dur / 2;
                let left_fade_in = if c.audio_fade_in.0 > left_half {
                    SeqTime((left_half / grid) * grid)
                } else {
                    c.audio_fade_in
                };
                let right_half = right_dur / 2;
                let right_fade_out = if c.audio_fade_out.0 > right_half {
                    SeqTime((right_half / grid) * grid)
                } else {
                    c.audio_fade_out
                };
                let right = Clip {
                    id: *new_clip_id,
                    seq: SeqRange::new(*at, c.seq.end),
                    content: shift_source(&c.content, c.id, offset)?,
                    protected: c.protected,
                    audio_gain_db: c.audio_gain_db,
                    audio_fade_in: SeqTime::ZERO,
                    audio_fade_out: right_fade_out,
                    transition_in_frames: 0,
                    color_label: c.color_label,
                    locked: c.locked,
                    speed: c.speed,
                };
                let mut left = c.clone();
                left.seq.end = *at;
                left.audio_fade_in = left_fade_in;
                left.audio_fade_out = SeqTime::ZERO;
                self.update(track, &c, left);
                self.emit(Op::InsertClip { track, clip: right });
                Ok(())
            }
            Command::RippleDelete { track, range } => self.ripple_delete(*track, *range),
            Command::Reorder { clip, to_index } => {
                let (track, magnetic, _) = self.locate(*clip)?;
                if !magnetic {
                    return Err(CommandError::NotMagneticTrack(track));
                }
                let t = self.work.track(track).expect("located");
                let mut order: Vec<Clip> = t.ordered().into_iter().cloned().collect();
                if *to_index >= order.len() {
                    return Err(CommandError::IndexOutOfRange {
                        index: *to_index,
                        len: order.len(),
                    });
                }
                let from_index = order.iter().position(|c| c.id == *clip).expect("located");
                let moving = order.remove(from_index);
                order.insert(*to_index, moving);
                let mut cursor = SeqTime::ZERO;
                for before in order {
                    let end = add(
                        cursor,
                        before
                            .seq
                            .checked_duration()
                            .ok_or(CommandError::Overflow)?,
                    )?;
                    let mut after = before.clone();
                    after.seq = SeqRange::new(cursor, end);
                    self.update(track, &before, after);
                    cursor = end;
                }
                Ok(())
            }
            Command::ToggleProtection { clip, protected } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.protected = *protected;
                self.update(track, &c, after);
                Ok(())
            }
            Command::TogglePinnedRange { pinned, add } => {
                let after = self.work.with_pin(pinned, *add);
                if after == self.work.pinned_ranges {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdatePinnedRanges {
                    before: self.work.pinned_ranges.clone(),
                    after,
                });
                Ok(())
            }
            Command::ToggleSourceRule { rule, add } => {
                // Untrusted exact times are validated before any comparison
                // so sorting only ever sees a total order.
                if *add
                    && !(rule.start.validate().is_ok()
                        && rule.end.validate().is_ok()
                        && rule.start.cmp_exact(rule.end).is_ok_and(Ordering::is_lt))
                {
                    return Err(ValidationError::InvalidSourceRule {
                        index: self.work.source_rules.len(),
                    }
                    .into());
                }
                let after = self.work.with_source_rule(rule, *add);
                if after == self.work.source_rules {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateSourceRules {
                    before: self.work.source_rules.clone(),
                    after,
                });
                Ok(())
            }
            Command::SetAudioGain { clip, gain_db } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.audio_gain_db = *gain_db;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetAudioFadeIn { clip, duration } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.audio_fade_in = *duration;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetAudioFadeOut { clip, duration } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.audio_fade_out = *duration;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetTransition { clip, frames } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.transition_in_frames = *frames;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetColorLabel { clip, color } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.color_label = *color;
                self.update(track, &c, after);
                Ok(())
            }
            Command::ToggleClipLock { clip, locked } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.locked = *locked;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetClipSpeed { clip, speed } => {
                use crate::model::{MAX_CLIP_SPEED, MIN_CLIP_SPEED};
                if *speed < MIN_CLIP_SPEED || *speed > MAX_CLIP_SPEED {
                    return Err(CommandError::InvalidSpeed {
                        speed: *speed,
                        min: MIN_CLIP_SPEED,
                        max: MAX_CLIP_SPEED,
                    });
                }
                let (track, magnetic, c) = self.locate(*clip)?;
                if (c.speed - *speed).abs() < f64::EPSILON {
                    return Err(CommandError::NoChange);
                }
                let old_speed = c.speed;
                let old_dur = c.seq.saturating_duration().0;
                let new_dur_flicks = crate::model::Clip::compute_seq_duration_at_speed(old_dur, *speed)
                    .ok_or(CommandError::Overflow)?;
                let new_dur = SeqTime(new_dur_flicks);
                let mut after = c.clone();
                after.speed = *speed;
                after.seq.end = c.seq.start.checked_add(new_dur).ok_or(CommandError::Overflow)?;
                let delta = new_dur.0 - old_dur;
                if magnetic && delta != 0 {
                    self.shift_from(track, c.seq.end, SeqTime(delta), Some(*clip))?;
                }
                self.update(track, &c, after);
                let _ = old_speed;
                Ok(())
            }
        }
    }

    fn insert(&mut self, track: TrackId, mut clip: Clip) -> Result<(), CommandError> {
        if self.track_info(track)? {
            let at = clip.seq.start;
            if !self.boundaries(track).contains(&at) {
                return Err(CommandError::NotOnBoundary { track, at });
            }
            self.shift_from(
                track,
                at,
                clip.seq.checked_duration().ok_or(CommandError::Overflow)?,
                Some(clip.id),
            )?;
            clip.seq = SeqRange::from_start_duration(
                at,
                clip.seq.checked_duration().ok_or(CommandError::Overflow)?,
            )
            .ok_or(CommandError::Overflow)?;
        }
        self.emit(Op::InsertClip { track, clip });
        Ok(())
    }

    fn remove(&mut self, track: TrackId, clip: &Clip) -> Result<(), CommandError> {
        let magnetic = self.track_info(track)?;
        self.emit(Op::DeleteClip {
            track,
            clip: clip.clone(),
        });
        if magnetic {
            let back = clip
                .seq
                .checked_duration()
                .ok_or(CommandError::Overflow)?
                .checked_neg()
                .ok_or(CommandError::Overflow)?;
            self.shift_from(track, clip.seq.end, back, None)?;
        }
        Ok(())
    }

    fn trim(&mut self, id: ClipId, edge: Edge, delta: SeqTime) -> Result<(), CommandError> {
        if delta == SeqTime::ZERO {
            return Err(CommandError::NoChange);
        }
        let (track, magnetic, c) = self.locate(id)?;
        let mut after = c.clone();
        // Signed change of the item's duration.
        let growth = match edge {
            Edge::In => {
                after.content = shift_source(&c.content, id, delta)?;
                if !magnetic {
                    after.seq.start = add(c.seq.start, delta)?;
                } else {
                    after.seq.end = sub(c.seq.end, delta)?;
                }
                delta.checked_neg().ok_or(CommandError::Overflow)?
            }
            Edge::Out => {
                after.seq.end = add(c.seq.end, delta)?;
                delta
            }
        };
        if after.seq.is_empty() {
            return Err(ValidationError::EmptyClip { clip: id }.into());
        }
        // Trim-relative fade adjustment: when shortening from a fade's edge,
        // reduce that fade by the removed duration. Then cap at the
        // grid-aligned half-duration as a safety net.
        // Edge::In always trims the media in-point (start), so it adjusts
        // audio_fade_in regardless of magnetic track packing.
        let grid = AUDIO_GRID.sample_flicks();
        let removed = delta.0.abs();
        match edge {
            Edge::In if delta.0 > 0 && after.audio_fade_in.0 > 0 => {
                let reduced = after.audio_fade_in.0.saturating_sub(removed);
                after.audio_fade_in = SeqTime((reduced / grid) * grid);
            }
            Edge::Out if delta.0 < 0 && after.audio_fade_out.0 > 0 => {
                let reduced = after.audio_fade_out.0.saturating_sub(removed);
                after.audio_fade_out = SeqTime((reduced / grid) * grid);
            }
            _ => {}
        }
        // Safety cap: fades must not exceed half the new duration.
        clamp_fades(&mut after);
        if magnetic {
            // Shift later items first so the trimmed item never overlaps them.
            self.shift_from(track, c.seq.end, growth, Some(id))?;
        }
        self.update(track, &c, after);
        Ok(())
    }

    fn ripple_delete(&mut self, track: TrackId, range: SeqRange) -> Result<(), CommandError> {
        if !self.track_info(track)? {
            return Err(CommandError::NotMagneticTrack(track));
        }
        if range.is_empty() {
            return Err(CommandError::EmptyRange);
        }
        // Validate untrusted endpoints before any arithmetic on them.
        if range.start < SeqTime::ZERO || range.end.flicks() > MAX_SEQUENCE_FLICKS {
            return Err(CommandError::RangeOutOfBounds);
        }
        let grid = self.work.frame_rate.frame_flicks();
        if !(range.start.is_multiple_of(grid) && range.end.is_multiple_of(grid)) {
            return Err(CommandError::RangeMisaligned);
        }
        let len = range.checked_duration().ok_or(CommandError::Overflow)?;
        let neg_len = len.checked_neg().ok_or(CommandError::Overflow)?;
        let items: Vec<Clip> = self
            .work
            .track(track)
            .expect("checked")
            .ordered()
            .into_iter()
            .cloned()
            .collect();
        let mut changed = false;
        for c in items {
            let s = c.seq;
            if s.end <= range.start {
                continue; // entirely before
            }
            if c.locked {
                return Err(CommandError::Locked { clip: c.id });
            }
            changed = true;
            if s.start >= range.end {
                let mut after = c.clone();
                after.seq = s.checked_shift(neg_len).ok_or(CommandError::Overflow)?;
                self.update(track, &c, after);
            } else if s.start >= range.start && s.end <= range.end {
                self.emit(Op::DeleteClip { track, clip: c });
            } else if s.start < range.start && s.end > range.end {
                return Err(CommandError::RangeInsideClip { clip: c.id });
            } else if s.start < range.start {
                // crosses the range start: keep the head (trimmed from Out edge)
                let mut after = c.clone();
                let removed_dur = sub(s.end, range.start)?.0;
                after.seq.end = range.start;
                // Reduce fade_out by the removed duration from the end.
                let audio_grid = AUDIO_GRID.sample_flicks();
                if after.audio_fade_out.0 > 0 {
                    let reduced = after.audio_fade_out.0.saturating_sub(removed_dur);
                    after.audio_fade_out = SeqTime((reduced / audio_grid) * audio_grid);
                }
                clamp_fades(&mut after);
                self.update(track, &c, after);
            } else {
                // crosses the range end: keep the tail, moved to range.start (trimmed from In edge)
                let cut = sub(range.end, s.start)?;
                let removed_dur = cut.0;
                let mut after = Clip {
                    id: c.id,
                    seq: SeqRange::new(range.start, sub(s.end, len)?),
                    content: shift_source(&c.content, c.id, cut)?,
                    protected: c.protected,
                    audio_gain_db: c.audio_gain_db,
                    audio_fade_in: c.audio_fade_in,
                    audio_fade_out: c.audio_fade_out,
                    transition_in_frames: c.transition_in_frames,
                    color_label: c.color_label,
                    locked: c.locked,
                    speed: c.speed,
                };
                // Reduce fade_in by the removed duration from the start.
                let audio_grid = AUDIO_GRID.sample_flicks();
                if after.audio_fade_in.0 > 0 {
                    let reduced = after.audio_fade_in.0.saturating_sub(removed_dur);
                    after.audio_fade_in = SeqTime((reduced / audio_grid) * audio_grid);
                }
                clamp_fades(&mut after);
                self.update(track, &c, after);
            }
        }
        if !changed {
            return Err(CommandError::NoChange);
        }
        Ok(())
    }
}
