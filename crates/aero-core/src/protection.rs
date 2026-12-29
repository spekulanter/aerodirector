//! Validation of an *automatic* edit's complete candidate result.
//!
//! Automatic actors (planner, AI) edit through the same Commands as humans,
//! but their candidate result is checked here against the base state before it
//! can be accepted. There is no caller-supplied bypass flag: the check compares
//! the two projects only.

use crate::ids::{ClipId, MediaId, TrackId};
use crate::model::{Clip, ClipContent, Project, SourceRuleKind};
use crate::source::SourceMapError;

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ProtectionViolation {
    #[error("protected clip {0} was moved, changed or removed")]
    ProtectedClipChanged(ClipId),
    #[error("protected sound {0} was changed or removed")]
    ProtectedSoundChanged(u32),
    #[error("protected graphic {0} was changed or removed")]
    ProtectedGraphicChanged(u32),
    #[error("pinned range {0} on track {1} was changed")]
    PinnedRangeChanged(usize, TrackId),
    #[error("{clip} uses a never-use source interval")]
    NeverUseSource { clip: ClipId },
    #[error("source interval of {clip} is malformed: {error}")]
    InvalidSource { clip: ClipId, error: SourceMapError },
}

fn locate(project: &Project, id: ClipId) -> Option<(TrackId, &Clip)> {
    project.find_clip(id).map(|(t, c)| (t.id, c))
}

/// Clips of `track` intersecting the half-open range, in start order.
fn in_range(project: &Project, track: TrackId, seq: crate::time::SeqRange) -> Vec<&Clip> {
    project
        .track(track)
        .map(|t| {
            t.ordered()
                .into_iter()
                .filter(|c| c.seq.overlaps(seq))
                .collect()
        })
        .unwrap_or_default()
}

/// Reject `after` unless it keeps every protected clip of `before` exactly
/// (track, position, content, protection), leaves every pinned range exactly
/// as it was, and places no changed/new clip on a never-use source interval.
/// Clips of `closings`, the ready-made videos after the end of the film, are
/// only pushed along when the film gets longer or shorter.
pub fn check_automatic_result(
    before: &Project,
    after: &Project,
    closings: &[MediaId],
) -> Result<(), ProtectionViolation> {
    let pushed = |old: &Clip, new: &Clip| {
        matches!(&old.content, ClipContent::Media { media, .. } if closings.contains(media))
            && old.duration() == new.duration()
            && *old
                == Clip {
                    seq: old.seq,
                    ..new.clone()
                }
    };
    for track in &before.tracks {
        for clip in track.clips.values().filter(|c| c.protected) {
            match locate(after, clip.id) {
                Some((t, c)) if t == track.id && (c == clip || pushed(clip, c)) => {}
                _ => return Err(ProtectionViolation::ProtectedClipChanged(clip.id)),
            }
        }
    }
    for sound in before.sounds.iter().filter(|s| s.protected) {
        if !after.sounds.contains(sound) {
            return Err(ProtectionViolation::ProtectedSoundChanged(sound.id));
        }
    }
    for graphic in before.graphics.iter().filter(|g| g.protected) {
        if !after.graphics.contains(graphic) {
            return Err(ProtectionViolation::ProtectedGraphicChanged(graphic.id));
        }
    }
    for (index, pin) in before.pinned_ranges.iter().enumerate() {
        if in_range(before, pin.track, pin.seq) != in_range(after, pin.track, pin.seq) {
            return Err(ProtectionViolation::PinnedRangeChanged(index, pin.track));
        }
    }
    for track in &after.tracks {
        for clip in track.clips.values() {
            if locate(before, clip.id).is_some_and(|(t, c)| t == track.id && c == clip) {
                continue; // untouched pre-existing material is not re-judged
            }
            let ClipContent::Media { media, source } = &clip.content else {
                continue;
            };
            let map_err = |error| ProtectionViolation::InvalidSource {
                clip: clip.id,
                error,
            };
            let a = source
                .mapped_time(crate::time::SeqTime::ZERO)
                .map_err(map_err)?;
            let b = source.mapped_time(clip.duration()).map_err(map_err)?;
            for rule in after
                .source_rules
                .iter()
                .filter(|r| r.kind == SourceRuleKind::NeverUse && r.media == *media)
            {
                if rule.overlaps(a, b).map_err(map_err)? {
                    return Err(ProtectionViolation::NeverUseSource { clip: clip.id });
                }
            }
        }
    }
    Ok(())
}
