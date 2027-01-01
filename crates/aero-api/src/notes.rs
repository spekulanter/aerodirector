//! What is on the shots, as a viewer (usually an AI director) described them.
//!
//! Notes belong to a part of the footage, not to the film: they stay when the
//! film is rebuilt, and a new note replaces the ones it overlaps.

use aero_core::ids::MediaId;
use serde::{Deserialize, Serialize};

use crate::MediaDescriptor;

/// What a shot is good for in a film.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum ShotRole {
    /// Sets the scene.
    Opening,
    /// Carries the film forward.
    #[default]
    Build,
    /// The best moment, for the peak of the music.
    Hero,
    /// A short look at one thing.
    Detail,
    /// Lets the film end.
    Closing,
    /// Leave it out.
    Skip,
}

/// A note about one part of one source video.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct ShotNote {
    pub media_id: MediaId,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub source_in_frame: u64,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub source_out_frame: u64,
    /// 1 (leave it out) to 5 (must be in the film).
    pub rating: u8,
    #[serde(default)]
    pub role: ShotRole,
    /// What is in the picture, in a few words.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub subject: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// Source frame in which the shot is at its best: what it is about is
    /// nearest, the jump is highest.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "specta", specta(type = Option<f64>))]
    pub moment: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum NoteError {
    #[error("note {index} is about unknown media {media}")]
    UnknownMedia { index: usize, media: MediaId },
    #[error("note {index} covers no frames of {media}")]
    BadRange { index: usize, media: MediaId },
    #[error("note {index} has rating {rating}; use 1 to 5")]
    BadRating { index: usize, rating: u8 },
    #[error("a project holds at most {MAX_NOTES} shot notes")]
    TooMany,
}

const MAX_NOTES: usize = 5000;
const MAX_SUBJECT_CHARS: usize = 120;
const MAX_NOTE_CHARS: usize = 300;

/// Notes sorted by media and position, never overlapping.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct ShotNotes(Vec<ShotNote>);

/// One line of plain text no longer than `limit` characters.
fn one_line(text: &str, limit: usize) -> String {
    let words: Vec<&str> = text
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|word| !word.is_empty())
        .collect();
    words.join(" ").chars().take(limit).collect()
}

impl ShotNotes {
    pub(crate) fn all(&self) -> &[ShotNote] {
        &self.0
    }

    /// These notes with `added` on top, or an error that changes nothing.
    pub(crate) fn with(
        &self,
        added: Vec<ShotNote>,
        media: &[MediaDescriptor],
    ) -> Result<Self, NoteError> {
        let mut notes = self.0.clone();
        for (index, mut note) in added.into_iter().enumerate() {
            let video =
                media
                    .iter()
                    .find(|m| m.id == note.media_id)
                    .ok_or(NoteError::UnknownMedia {
                        index,
                        media: note.media_id,
                    })?;
            if note.source_in_frame >= note.source_out_frame
                || note.source_out_frame > video.frame_count
            {
                return Err(NoteError::BadRange {
                    index,
                    media: note.media_id,
                });
            }
            if !(1..=5).contains(&note.rating) {
                return Err(NoteError::BadRating {
                    index,
                    rating: note.rating,
                });
            }
            note.moment = note
                .moment
                .filter(|m| (note.source_in_frame..note.source_out_frame).contains(m));
            note.subject = one_line(&note.subject, MAX_SUBJECT_CHARS);
            note.note = one_line(&note.note, MAX_NOTE_CHARS);
            notes.retain(|old| {
                old.media_id != note.media_id
                    || old.source_out_frame <= note.source_in_frame
                    || note.source_out_frame <= old.source_in_frame
            });
            notes.push(note);
        }
        if notes.len() > MAX_NOTES {
            return Err(NoteError::TooMany);
        }
        notes.sort_by_key(|n| (n.media_id, n.source_in_frame));
        Ok(Self(notes))
    }
}
