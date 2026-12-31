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

use crate::graphic::Graphic;
use crate::ids::{ClipId, TrackId};
use crate::model::{
    AUDIO_GRID, BackgroundMusic, Clip, ClipContent, CreativeLook, MediaRegistry, Project,
    ValidationError, validate,
};
use crate::op::{Op, OpGroup};
use crate::sound::{MusicShape, Sound};
use crate::style::{ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp};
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
    /// Explicitly toggle mute on a clip's audio.
    ToggleMute { clip: ClipId, muted: bool },
    TogglePinnedRange {
        pinned: crate::model::PinnedRange,
        add: bool,
    },
    ToggleSourceRule {
        rule: crate::model::SourceRule,
        add: bool,
    },
    /// Swap what a clip shows while keeping its sequence range, protection,
    /// audio settings and transition. The new content must map onto the same
    /// duration; validation rejects a source range outside the media.
    ReplaceContent { clip: ClipId, content: ClipContent },
    /// Set per-clip audio gain in dB.
    SetAudioGain { clip: ClipId, gain_db: f64 },
    /// Set per-clip audio fade-in duration.
    SetAudioFadeIn { clip: ClipId, duration: SeqTime },
    /// Set per-clip audio fade-out duration.
    SetAudioFadeOut { clip: ClipId, duration: SeqTime },
    /// Set per-clip transition duration in frames (0 = hard cut) and style.
    SetTransition {
        clip: ClipId,
        frames: u64,
        kind: crate::model::TransitionKind,
    },
    /// Set the creative look of one clip (`None` = only the project look).
    SetClipLook {
        clip: ClipId,
        look: crate::model::CreativeLook,
    },
    /// Set the speed change inside one clip.
    SetSpeedRamp { clip: ClipId, ramp: SpeedRamp },
    /// Set the slow digital camera move of one clip.
    SetMotion { clip: ClipId, motion: ClipMotion },
    /// Set what happens to the picture of one clip.
    /// Give a clip an effect, for `range` of it (from its start) or all of it.
    SetEffect {
        clip: ClipId,
        effect: ClipEffect,
        range: Option<SeqRange>,
    },
    /// Set the colour adjustments of one clip.
    SetClipAdjust { clip: ClipId, adjust: ColorAdjust },
    /// Set or clear the project-level background music track.
    SetBackgroundMusic {
        file_path: Option<std::path::PathBuf>,
        volume_db: f64,
        /// Where in the track the film starts.
        #[serde(default)]
        #[serde(skip_serializing_if = "crate::model::is_zero_time")]
        start: SeqTime,
        /// Cuts, volume curve and fades.
        #[serde(default, skip_serializing_if = "crate::style::is_default")]
        shape: MusicShape,
    },
    /// Make these the sounds of the film, whatever it had before.
    SetSounds { sounds: Vec<Sound> },
    /// Make these the moving graphics of the film, whatever it had before.
    SetGraphics { graphics: Vec<Graphic> },
    /// Set the project-wide creative look.
    SetLook { look: CreativeLook },
    /// Set the project-wide colour adjustments.
    SetAdjust { adjust: ColorAdjust },
    /// Set the finishing pass of the whole film.
    SetFinish { finish: Finish },
    /// Make these the items of a track, whatever was on it before. For an
    /// editor that shows the whole film and hands it back changed.
    Arrange { track: TrackId, clips: Vec<Clip> },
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
            Command::ToggleMute { .. } => "toggle_mute",
            Command::TogglePinnedRange { .. } => "toggle_pinned_range",
            Command::ToggleSourceRule { .. } => "toggle_source_rule",
            Command::ReplaceContent { .. } => "replace_content",
            Command::SetAudioGain { .. } => "set_audio_gain",
            Command::SetAudioFadeIn { .. } => "set_audio_fade_in",
            Command::SetAudioFadeOut { .. } => "set_audio_fade_out",
            Command::SetTransition { .. } => "set_transition",
            Command::SetClipLook { .. } => "set_clip_look",
            Command::SetBackgroundMusic { .. } => "set_background_music",
            Command::SetSounds { .. } => "set_sounds",
            Command::SetGraphics { .. } => "set_graphics",
            Command::SetLook { .. } => "set_look",
            Command::SetSpeedRamp { .. } => "set_speed_ramp",
            Command::SetMotion { .. } => "set_motion",
            Command::SetEffect { .. } => "set_effect",
            Command::SetClipAdjust { .. } => "set_clip_adjust",
            Command::SetAdjust { .. } => "set_adjust",
            Command::SetFinish { .. } => "set_finish",
            Command::Arrange { .. } => "arrange",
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
    #[error("{0} is a title, not a shot")]
    NotAShot(ClipId),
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
                before: Box::new(before.clone()),
                after: Box::new(after),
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
                let clip = Clip::new(
                    *clip_id,
                    SeqRange::from_start_duration(*start, *duration)
                        .ok_or(CommandError::Overflow)?,
                    content.clone(),
                    *protected,
                );
                self.insert(*track, clip)
            }
            Command::RemoveClip { clip } => {
                let (track, _, c) = self.locate(*clip)?;
                self.remove(track, &c)
            }
            Command::MoveClip { clip, track, start } => {
                let (from, from_magnetic, c) = self.locate(*clip)?;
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
            Command::TrimClip { clip, edge, delta } => self.trim(*clip, *edge, *delta),
            Command::SplitClip {
                clip,
                at,
                new_clip_id,
            } => {
                let (track, _, c) = self.locate(*clip)?;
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
                let (first, second) = c.motion.halves();
                let frame = self.work.frame_rate.frame_flicks();
                let mut right = Clip {
                    id: *new_clip_id,
                    seq: SeqRange::new(*at, c.seq.end),
                    content: shift_source(&c.content, c.id, offset)?,
                    audio_fade_in: SeqTime::ZERO,
                    audio_fade_out: right_fade_out,
                    transition_in_frames: 0,
                    transition_kind: crate::model::TransitionKind::default(),
                    // Half of a ramp is not the same ramp around the same
                    // average, so both halves play at the constant speed.
                    ramp: SpeedRamp::None,
                    motion: second,
                    // Looks, colours, gain and protection carry over.
                    ..c.clone()
                };
                right.keep_effect(offset, c.duration(), frame);
                let mut left = c.clone();
                left.ramp = SpeedRamp::None;
                left.motion = first;
                left.seq.end = *at;
                left.keep_effect(SeqTime::ZERO, c.duration(), frame);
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
            Command::ToggleMute { clip, muted } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.muted = *muted;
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
            Command::ReplaceContent { clip, content } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.content = content.clone();
                self.update(track, &c, after);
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
            Command::SetTransition { clip, frames, kind } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.transition_in_frames = *frames;
                after.transition_kind = *kind;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetClipLook { clip, look } => {
                let (track, _, c) = self.locate(*clip)?;
                let mut after = c.clone();
                after.look = *look;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetSpeedRamp { clip, ramp } => {
                let (track, _, c) = self.locate(*clip)?;
                if !matches!(c.content, ClipContent::Media { .. }) {
                    return Err(CommandError::NotAShot(*clip));
                }
                let mut after = c.clone();
                after.ramp = *ramp;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetMotion { clip, motion } => {
                let (track, _, c) = self.locate(*clip)?;
                if !matches!(c.content, ClipContent::Media { .. }) {
                    return Err(CommandError::NotAShot(*clip));
                }
                let mut after = c.clone();
                after.motion = *motion;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetEffect {
                clip,
                effect,
                range,
            } => {
                let (track, _, c) = self.locate(*clip)?;
                if !matches!(c.content, ClipContent::Media { .. }) {
                    return Err(CommandError::NotAShot(*clip));
                }
                let mut after = c.clone();
                let frame = self.work.frame_rate.frame_flicks();
                after.set_effect(*effect, *range, frame);
                if *effect != after.effect || (range.is_some() && !effect.has_range()) {
                    return Err(ValidationError::InvalidEffectRange { clip: *clip }.into());
                }
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetClipAdjust { clip, adjust } => {
                let (track, _, c) = self.locate(*clip)?;
                if !matches!(c.content, ClipContent::Media { .. }) {
                    return Err(CommandError::NotAShot(*clip));
                }
                let mut after = c.clone();
                after.adjust = *adjust;
                self.update(track, &c, after);
                Ok(())
            }
            Command::SetBackgroundMusic {
                file_path,
                volume_db,
                start,
                shape,
            } => {
                let before = self.work.background_music.clone();
                let after = file_path.as_ref().map(|path| BackgroundMusic {
                    file_path: path.clone(),
                    volume_db: *volume_db,
                    start: *start,
                    shape: shape.clone(),
                });
                if before == after {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateBackgroundMusic { before, after });
                Ok(())
            }
            Command::SetSounds { sounds } => {
                if self.work.sounds == *sounds {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateSounds {
                    before: self.work.sounds.clone(),
                    after: sounds.clone(),
                });
                Ok(())
            }
            Command::SetGraphics { graphics } => {
                if self.work.graphics == *graphics {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateGraphics {
                    before: self.work.graphics.clone(),
                    after: graphics.clone(),
                });
                Ok(())
            }
            Command::SetLook { look } => {
                let before = self.work.look;
                if before == *look {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateLook {
                    before,
                    after: *look,
                });
                Ok(())
            }
            Command::SetAdjust { adjust } => {
                let before = self.work.adjust;
                if before == *adjust {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateAdjust {
                    before,
                    after: *adjust,
                });
                Ok(())
            }
            Command::SetFinish { finish } => {
                let before = self.work.finish;
                if before == *finish {
                    return Err(CommandError::NoChange);
                }
                self.emit(Op::UpdateFinish {
                    before,
                    after: *finish,
                });
                Ok(())
            }
            Command::Arrange { track, clips } => {
                let mut old = self
                    .work
                    .track(*track)
                    .ok_or(CommandError::UnknownTrack(*track))?
                    .clips
                    .clone();
                for (index, clip) in clips.iter().enumerate() {
                    if clips[..index].iter().any(|c| c.id == clip.id) {
                        return Err(CommandError::ClipIdInUse(clip.id));
                    }
                }
                let kept: Vec<(Option<Clip>, &Clip)> =
                    clips.iter().map(|c| (old.remove(&c.id), c)).collect();
                for clip in old.into_values() {
                    self.emit(Op::DeleteClip {
                        track: *track,
                        clip,
                    });
                }
                for (before, after) in kept {
                    match before {
                        Some(before) => self.update(*track, &before, after.clone()),
                        None if self.work.find_clip(after.id).is_some() => {
                            return Err(CommandError::ClipIdInUse(after.id));
                        }
                        None => self.emit(Op::InsertClip {
                            track: *track,
                            clip: after.clone(),
                        }),
                    }
                }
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
                let reduced = after.audio_fade_in.0.saturating_sub(removed).max(0);
                after.audio_fade_in = SeqTime((reduced / grid) * grid);
            }
            Edge::Out if delta.0 < 0 && after.audio_fade_out.0 > 0 => {
                let reduced = after.audio_fade_out.0.saturating_sub(removed).max(0);
                after.audio_fade_out = SeqTime((reduced / grid) * grid);
            }
            _ => {}
        }
        // Safety cap: fades must not exceed half the new duration.
        clamp_fades(&mut after);
        let moved = match edge {
            Edge::In => delta,
            Edge::Out => SeqTime::ZERO,
        };
        after.keep_effect(moved, c.duration(), self.work.frame_rate.frame_flicks());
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
                    let reduced = after.audio_fade_out.0.saturating_sub(removed_dur).max(0);
                    after.audio_fade_out = SeqTime((reduced / audio_grid) * audio_grid);
                }
                clamp_fades(&mut after);
                after.keep_effect(SeqTime::ZERO, c.duration(), grid);
                self.update(track, &c, after);
            } else {
                // crosses the range end: keep the tail, moved to range.start (trimmed from In edge)
                let cut = sub(range.end, s.start)?;
                let removed_dur = cut.0;
                let mut after = Clip {
                    id: c.id,
                    seq: SeqRange::new(range.start, sub(s.end, len)?),
                    content: shift_source(&c.content, c.id, cut)?,
                    ..c.clone()
                };
                // Reduce fade_in by the removed duration from the start.
                let audio_grid = AUDIO_GRID.sample_flicks();
                if after.audio_fade_in.0 > 0 {
                    let reduced = after.audio_fade_in.0.saturating_sub(removed_dur).max(0);
                    after.audio_fade_in = SeqTime((reduced / audio_grid) * audio_grid);
                }
                clamp_fades(&mut after);
                after.keep_effect(cut, c.duration(), grid);
                self.update(track, &c, after);
            }
        }
        if !changed {
            return Err(CommandError::NoChange);
        }
        Ok(())
    }
}
