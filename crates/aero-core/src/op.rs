//! Invertible Ops: the only way editable state changes.
//!
//! Each Op carries the full before/after values it needs, so its inverse is
//! another Op and application can verify its precondition exactly. An
//! `OpGroup` is one transaction; its inverse is the reversed list of inverses.

use serde::{Deserialize, Serialize};

use crate::graphic::Graphic;
use crate::ids::{ClipId, TrackId};
use crate::model::{BackgroundMusic, Clip, CreativeLook, PinnedRange, Project, SourceRule};
use crate::sound::Sound;
use crate::style::{ColorAdjust, Finish};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Op {
    InsertClip {
        track: TrackId,
        clip: Clip,
    },
    DeleteClip {
        track: TrackId,
        clip: Clip,
    },
    UpdateClip {
        track: TrackId,
        before: Box<Clip>,
        after: Box<Clip>,
    },
    UpdatePinnedRanges {
        before: Vec<PinnedRange>,
        after: Vec<PinnedRange>,
    },
    UpdateSourceRules {
        before: Vec<SourceRule>,
        after: Vec<SourceRule>,
    },
    UpdateBackgroundMusic {
        before: Option<BackgroundMusic>,
        after: Option<BackgroundMusic>,
    },
    UpdateLook {
        before: CreativeLook,
        after: CreativeLook,
    },
    UpdateAdjust {
        before: ColorAdjust,
        after: ColorAdjust,
    },
    UpdateFinish {
        before: Finish,
        after: Finish,
    },
    UpdateSounds {
        before: Vec<Sound>,
        after: Vec<Sound>,
    },
    UpdateGraphics {
        before: Vec<Graphic>,
        after: Vec<Graphic>,
    },
}

impl Op {
    pub fn inverse(&self) -> Op {
        match self {
            Op::InsertClip { track, clip } => Op::DeleteClip {
                track: *track,
                clip: clip.clone(),
            },
            Op::DeleteClip { track, clip } => Op::InsertClip {
                track: *track,
                clip: clip.clone(),
            },
            Op::UpdateClip {
                track,
                before,
                after,
            } => Op::UpdateClip {
                track: *track,
                before: after.clone(),
                after: before.clone(),
            },
            Op::UpdatePinnedRanges { before, after } => Op::UpdatePinnedRanges {
                before: after.clone(),
                after: before.clone(),
            },
            Op::UpdateSourceRules { before, after } => Op::UpdateSourceRules {
                before: after.clone(),
                after: before.clone(),
            },
            Op::UpdateBackgroundMusic { before, after } => Op::UpdateBackgroundMusic {
                before: after.clone(),
                after: before.clone(),
            },
            Op::UpdateLook { before, after } => Op::UpdateLook {
                before: *after,
                after: *before,
            },
            Op::UpdateAdjust { before, after } => Op::UpdateAdjust {
                before: *after,
                after: *before,
            },
            Op::UpdateFinish { before, after } => Op::UpdateFinish {
                before: *after,
                after: *before,
            },
            Op::UpdateSounds { before, after } => Op::UpdateSounds {
                before: after.clone(),
                after: before.clone(),
            },
            Op::UpdateGraphics { before, after } => Op::UpdateGraphics {
                before: after.clone(),
                after: before.clone(),
            },
        }
    }

    /// Apply to `project`, checking the exact precondition. On error the
    /// project is unchanged.
    pub fn apply(&self, project: &mut Project) -> Result<(), OpError> {
        match self {
            Op::InsertClip { track, clip } => {
                let track_mut = project
                    .track_mut(*track)
                    .ok_or(OpError::UnknownTrack(*track))?;
                if track_mut.clips.contains_key(&clip.id) {
                    return Err(OpError::Precondition(clip.id));
                }
                track_mut.clips.insert(clip.id, clip.clone());
            }
            Op::DeleteClip { track, clip } => {
                let track_mut = project
                    .track_mut(*track)
                    .ok_or(OpError::UnknownTrack(*track))?;
                if track_mut.clips.get(&clip.id) != Some(clip) {
                    return Err(OpError::Precondition(clip.id));
                }
                track_mut.clips.remove(&clip.id);
            }
            Op::UpdateClip {
                track,
                before,
                after,
            } => {
                let track_mut = project
                    .track_mut(*track)
                    .ok_or(OpError::UnknownTrack(*track))?;
                if before.id != after.id || track_mut.clips.get(&before.id) != Some(before) {
                    return Err(OpError::Precondition(before.id));
                }
                track_mut.clips.insert(after.id, Clip::clone(after));
            }
            Op::UpdatePinnedRanges { before, after } => {
                if project.pinned_ranges != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.pinned_ranges = after.clone();
            }
            Op::UpdateSourceRules { before, after } => {
                if project.source_rules != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.source_rules = after.clone();
            }
            Op::UpdateBackgroundMusic { before, after } => {
                if project.background_music != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.background_music = after.clone();
            }
            Op::UpdateLook { before, after } => {
                if project.look != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.look = *after;
            }
            Op::UpdateAdjust { before, after } => {
                if project.adjust != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.adjust = *after;
            }
            Op::UpdateFinish { before, after } => {
                if project.finish != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.finish = *after;
            }
            Op::UpdateSounds { before, after } => {
                if project.sounds != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.sounds = after.clone();
            }
            Op::UpdateGraphics { before, after } => {
                if project.graphics != *before {
                    return Err(OpError::ProjectMetaPrecondition);
                }
                project.graphics = after.clone();
            }
        }
        Ok(())
    }
}

/// An Op's precondition did not hold. Never expected for Ops compiled against
/// the state they are applied to; it signals a stale or corrupt Op stream.
#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum OpError {
    #[error("unknown track {0}")]
    UnknownTrack(TrackId),
    #[error("precondition failed for {0}")]
    Precondition(ClipId),
    #[error("project meta precondition failed")]
    ProjectMetaPrecondition,
}

/// One atomic transaction's Ops.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct OpGroup {
    pub ops: Vec<Op>,
}

impl OpGroup {
    pub fn is_empty(&self) -> bool {
        self.ops.is_empty()
    }

    pub fn inverse(&self) -> OpGroup {
        OpGroup {
            ops: self.ops.iter().rev().map(Op::inverse).collect(),
        }
    }

    /// Apply all Ops atomically: on the first failure, already applied Ops
    /// are rolled back and the project is left unchanged.
    pub fn apply(&self, project: &mut Project) -> Result<(), OpError> {
        for (i, op) in self.ops.iter().enumerate() {
            if let Err(e) = op.apply(project) {
                for done in self.ops[..i].iter().rev() {
                    done.inverse()
                        .apply(project)
                        .expect("rollback of a just-applied op cannot fail");
                }
                return Err(e);
            }
        }
        Ok(())
    }

    /// Concatenate groups into one (used for draft acceptance).
    pub fn concat<'a>(groups: impl IntoIterator<Item = &'a OpGroup>) -> OpGroup {
        OpGroup {
            ops: groups
                .into_iter()
                .flat_map(|g| g.ops.iter().cloned())
                .collect(),
        }
    }
}
