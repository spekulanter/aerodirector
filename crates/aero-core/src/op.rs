//! Invertible Ops: the only way editable state changes.
//!
//! Each Op carries the full before/after values it needs, so its inverse is
//! another Op and application can verify its precondition exactly. An
//! `OpGroup` is one transaction; its inverse is the reversed list of inverses.

use serde::{Deserialize, Serialize};

use crate::ids::{ClipId, TrackId};
use crate::model::{Clip, Project};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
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
        before: Clip,
        after: Clip,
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
        }
    }

    /// Apply to `project`, checking the exact precondition. On error the
    /// project is unchanged.
    pub fn apply(&self, project: &mut Project) -> Result<(), OpError> {
        let track_id = match self {
            Op::InsertClip { track, .. }
            | Op::DeleteClip { track, .. }
            | Op::UpdateClip { track, .. } => *track,
        };
        let track = project
            .track_mut(track_id)
            .ok_or(OpError::UnknownTrack(track_id))?;
        match self {
            Op::InsertClip { clip, .. } => {
                if track.clips.contains_key(&clip.id) {
                    return Err(OpError::Precondition(clip.id));
                }
                track.clips.insert(clip.id, clip.clone());
            }
            Op::DeleteClip { clip, .. } => {
                if track.clips.get(&clip.id) != Some(clip) {
                    return Err(OpError::Precondition(clip.id));
                }
                track.clips.remove(&clip.id);
            }
            Op::UpdateClip { before, after, .. } => {
                if before.id != after.id || track.clips.get(&before.id) != Some(before) {
                    return Err(OpError::Precondition(before.id));
                }
                track.clips.insert(after.id, after.clone());
            }
        }
        Ok(())
    }
}

/// An Op's precondition did not hold. Never expected for Ops compiled against
/// the state they are applied to; it signals a stale or corrupt Op stream.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum OpError {
    #[error("unknown track {0}")]
    UnknownTrack(TrackId),
    #[error("precondition failed for {0}")]
    Precondition(ClipId),
}

/// One atomic transaction's Ops.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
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
