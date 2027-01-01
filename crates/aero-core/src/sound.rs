//! What is heard in the film besides the shots' own sound: the shape of the
//! music over time and the sounds of what happens in the picture.
//!
//! All times are whole milliseconds and all levels tenths of a decibel. A
//! moment in a video is a frame of that video.

use crate::ids::{ClipId, MediaId};
use crate::style::is_default;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// The longest film and the longest sound file that make sense here.
const LONGEST_MS: u32 = 4 * 3_600_000;
const MOST_PARTS: usize = 200;
const MOST_POINTS: usize = 200;
const MOST_HOMES: usize = 2_000;
const MOST_SOUNDS: usize = 120;
const MOST_NAME: usize = 80;
/// Quietest and loudest level, in tenths of a decibel.
pub const QUIETEST: i16 = -600;
pub const LOUDEST: i16 = 200;
/// Longest blend or fade.
const LONGEST_FADE_MS: u32 = 30_000;
/// Furthest an accent may be from its cut.
const FURTHEST_MS: i32 = 10_000;
const MOST_MUFFLED: usize = 40;
const SHORTEST_MUFFLED_MS: u32 = 100;

fn level(db_tenths: i16) -> bool {
    (QUIETEST..=LOUDEST).contains(&db_tenths)
}

/// From `at` on, the music is this one, or silence without a file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct MusicPart {
    /// Counted from where the music of the film begins.
    pub at_ms: u32,
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub file_path: Option<PathBuf>,
    /// Where in the track this part starts.
    #[serde(default)]
    pub start_ms: u32,
    /// How long the music before it and this one are heard together.
    #[serde(default)]
    pub blend_ms: u32,
    /// The app made this cut so that the music lasts as long as the film. It
    /// only goes on in the part before it, at another bar.
    #[serde(default, skip_serializing_if = "is_default")]
    pub joined: bool,
}

/// A point of the volume curve. Between two points the level goes straight.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct VolumePoint {
    pub at_ms: u32,
    pub db_tenths: i16,
}

/// A stretch where the music sounds as if from behind a wall. It comes back at
/// once at the end, which is what makes a drop feel like one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Muffled {
    pub from_ms: u32,
    pub to_ms: u32,
}

/// What was heard under a clip where a person, or a whole new film, put the
/// music.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct MusicHome {
    pub clip_id: ClipId,
    /// Place in the track at which the clip began, and for how long it went on.
    pub track_ms: u32,
    pub long_ms: u32,
}

/// The app made the last part of the music as long as the film. From this it
/// does so again after the next change, always from the music as it was meant
/// and not from its own last try.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct MusicFollow {
    /// The film ends with the end of the track.
    pub ends: bool,
    pub homes: Vec<MusicHome>,
}

/// What happens to the music in the course of the film. The default is one
/// track from the start to the end at one level.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct MusicShape {
    /// What follows the first track, in order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub parts: Vec<MusicPart>,
    /// Added to the level of the music.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub volume: Vec<VolumePoint>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub muffled: Vec<Muffled>,
    /// `None` leaves it to the app.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fade_in_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fade_out_ms: Option<u32>,
    /// The music stays as it is when the film gets longer or shorter.
    #[serde(skip_serializing_if = "is_default")]
    pub fixed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub follow: Option<MusicFollow>,
}

impl MusicShape {
    pub fn is_plain(&self) -> bool {
        *self == Self::default()
    }

    /// The level at a moment of the music, without fades.
    pub fn level_at(&self, ms: u32) -> i16 {
        let next = self.volume.partition_point(|p| p.at_ms <= ms);
        let (Some(b), Some(a)) = (
            self.volume.get(next),
            next.checked_sub(1).and_then(|i| self.volume.get(i)),
        ) else {
            let edge = if next == 0 {
                self.volume.first()
            } else {
                self.volume.last()
            };
            return edge.map_or(0, |p| p.db_tenths);
        };
        let (from, to) = (i64::from(a.db_tenths), i64::from(b.db_tenths));
        let part = i64::from(ms - a.at_ms);
        let whole = i64::from(b.at_ms - a.at_ms).max(1);
        i16::try_from(from + (to - from) * part / whole).unwrap_or(0)
    }

    /// From `from` to `to`, or to the end, the music has this level. It gets
    /// there and back within `blend` milliseconds.
    pub fn set_level(&mut self, from: u32, to: Option<u32>, db_tenths: i16, blend: u32) {
        let to = to.filter(|to| *to > from.saturating_add(40));
        let blend = blend.clamp(10, to.map_or(LONGEST_FADE_MS, |to| (to - from) / 3));
        let point = |at_ms, db_tenths| VolumePoint { at_ms, db_tenths };
        let (before, after) = (self.level_at(from), to.map(|to| (to, self.level_at(to))));
        let mut points: Vec<_> = self
            .volume
            .iter()
            .copied()
            .filter(|p| p.at_ms < from)
            .collect();
        if from == 0 {
            points.push(point(0, db_tenths));
        } else {
            points.push(point(from, before));
            points.push(point(from.saturating_add(blend), db_tenths));
        }
        if let Some((to, level)) = after {
            points.push(point(to - blend, db_tenths));
            points.push(point(to, level));
            points.extend(self.volume.iter().copied().filter(|p| p.at_ms > to));
        }
        if points.iter().all(|p| p.db_tenths == 0) {
            points.clear();
        }
        self.volume = points;
    }

    /// Muffle the music from `from` to `to`, or clear what is muffled there.
    pub fn set_muffled(&mut self, from: u32, to: u32, muffled: bool) {
        let mut left: Vec<Muffled> = Vec::new();
        let mut whole = Muffled {
            from_ms: from,
            to_ms: to.max(from),
        };
        for old in self.muffled.drain(..) {
            if old.to_ms < whole.from_ms || old.from_ms > whole.to_ms {
                left.push(old);
            } else if muffled {
                whole.from_ms = whole.from_ms.min(old.from_ms);
                whole.to_ms = whole.to_ms.max(old.to_ms);
            } else {
                left.push(Muffled {
                    to_ms: whole.from_ms,
                    ..old
                });
                left.push(Muffled {
                    from_ms: whole.to_ms,
                    ..old
                });
            }
        }
        if muffled {
            left.push(whole);
        }
        left.retain(|m| m.to_ms >= m.from_ms + SHORTEST_MUFFLED_MS);
        left.sort_by_key(|m| m.from_ms);
        self.muffled = left;
    }

    pub fn is_valid(&self) -> bool {
        let rising = |times: Vec<u32>| times.windows(2).all(|w| w[0] < w[1]);
        self.parts.len() <= MOST_PARTS
            && self.volume.len() <= MOST_POINTS
            && rising(self.parts.iter().map(|p| p.at_ms).collect())
            && rising(self.volume.iter().map(|p| p.at_ms).collect())
            && self.parts.iter().all(|p| {
                p.at_ms > 0
                    && p.at_ms <= LONGEST_MS
                    && p.start_ms <= LONGEST_MS
                    && p.blend_ms <= LONGEST_FADE_MS
                    && p.file_path
                        .as_ref()
                        .is_none_or(|f| !f.as_os_str().is_empty())
            })
            && self
                .volume
                .iter()
                .all(|p| p.at_ms <= LONGEST_MS && level(p.db_tenths))
            && self.muffled.len() <= MOST_MUFFLED
            && self
                .muffled
                .iter()
                .all(|m| m.from_ms < m.to_ms && m.to_ms <= LONGEST_MS)
            && self.muffled.windows(2).all(|w| w[0].to_ms < w[1].from_ms)
            && self.follow.as_ref().is_none_or(|f| {
                f.homes.len() <= MOST_HOMES
                    && f.homes
                        .iter()
                        .all(|h| h.track_ms <= LONGEST_MS && h.long_ms <= LONGEST_MS)
            })
            && [self.fade_in_ms, self.fade_out_ms]
                .into_iter()
                .flatten()
                .all(|ms| ms <= LONGEST_FADE_MS)
    }
}

/// What plays at one moment: the file, or silence, and where in it.
pub type Playing = (Option<PathBuf>, u32);

/// The music of a film from its beginning, with its cuts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Tune {
    pub file_path: PathBuf,
    pub start_ms: u32,
    pub shape: MusicShape,
}

impl Tune {
    pub fn playing_at(&self, ms: u32) -> Playing {
        match self.shape.parts.iter().rev().find(|p| p.at_ms <= ms) {
            Some(part) => (
                part.file_path.clone(),
                part.start_ms.saturating_add(ms - part.at_ms),
            ),
            None => (
                Some(self.file_path.clone()),
                self.start_ms.saturating_add(ms),
            ),
        }
    }

    /// From `from` to `to`, or to the next cut, play this instead. What was
    /// there goes on after it as if it had played underneath.
    pub fn set_part(&mut self, from: u32, to: Option<u32>, (file, start): Playing, blend: u32) {
        let to = to.filter(|to| *to > from);
        let after = to.map(|to| (to, self.playing_at(to)));
        // Without an end it lasts until the next cut.
        let kept = |p: &MusicPart| match to {
            Some(to) => p.at_ms < from || p.at_ms > to,
            None => p.at_ms != from.max(1),
        };
        self.shape.parts.retain(kept);
        let mut add = |at_ms: u32, (file_path, start_ms): Playing| {
            self.shape.parts.push(MusicPart {
                at_ms,
                file_path,
                start_ms,
                blend_ms: blend,
                joined: false,
            });
        };
        match file {
            // The first music is not a cut.
            Some(file) if from == 0 => {
                self.file_path = file;
                self.start_ms = start;
            }
            file => add(from.max(1), (file, start)),
        }
        if let Some((to, playing)) = after {
            add(to, playing);
        }
        self.shape.parts.sort_by_key(|p| p.at_ms);
        self.join();
    }

    /// Drop cuts at which nothing changes.
    fn join(&mut self) {
        let parts = std::mem::take(&mut self.shape.parts);
        for part in parts {
            let (file, start) = self.playing_at(part.at_ms);
            let same = file == part.file_path && (file.is_none() || start == part.start_ms);
            if !same {
                self.shape.parts.push(part);
            }
        }
    }
}

/// Where a sound belongs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum SoundPlace {
    /// Something that happens at one moment of a video. It is heard wherever
    /// the film shows that moment, so it follows its shot.
    Moment { media_id: MediaId, frame: u32 },
    /// Heard as long as the film shows any of this part of a video.
    Shot {
        media_id: MediaId,
        from: u32,
        to: u32,
    },
    /// At a fixed time, whatever the picture shows. Counted from the end of a
    /// ready-made opening, like the music.
    Film { at_ms: u32, length_ms: u32 },
    /// An accent of the edit: at the cut on which this clip begins, or in the
    /// middle of its transition. It follows the cut.
    Cut {
        clip_id: ClipId,
        #[serde(default, skip_serializing_if = "is_default")]
        offset_ms: i32,
    },
}

/// Sounds of the edit itself, made by the app.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Accent {
    /// Air rushing past.
    Whoosh,
    /// A short, sharp whoosh.
    Swish,
    /// Rises for seconds and stops at the cut.
    Riser,
    /// A cymbal played backwards into the cut.
    Reverse,
    /// The ground falls away: a deep tone that sinks.
    Drop,
    /// A hard hit.
    Impact,
    /// A soft, distant, deep hit with a long tail.
    Boom,
    /// Light bells for titles and light.
    Shimmer,
    /// A broken signal.
    Glitch,
}

impl Accent {
    pub const ALL: [Self; 9] = [
        Self::Whoosh,
        Self::Swish,
        Self::Riser,
        Self::Reverse,
        Self::Drop,
        Self::Impact,
        Self::Boom,
        Self::Shimmer,
        Self::Glitch,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::Whoosh => "whoosh",
            Self::Swish => "swish",
            Self::Riser => "riser",
            Self::Reverse => "reverse",
            Self::Drop => "drop",
            Self::Impact => "impact",
            Self::Boom => "boom",
            Self::Shimmer => "shimmer",
            Self::Glitch => "glitch",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|a| a.name() == name)
    }
}

/// One sound under the film.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Sound {
    pub id: u32,
    /// What is heard.
    pub name: String,
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub file_path: PathBuf,
    /// Length of the whole file.
    pub file_ms: u32,
    /// The part of the file that is used.
    pub start_ms: u32,
    pub length_ms: u32,
    /// How far into the used part the moment is that belongs to the picture.
    #[serde(default, skip_serializing_if = "is_default")]
    pub cue_ms: u32,
    pub place: SoundPlace,
    #[serde(default, skip_serializing_if = "is_default")]
    pub db_tenths: i16,
    /// -100 is left, 100 is right.
    #[serde(default, skip_serializing_if = "is_default")]
    pub side: i8,
    #[serde(default, skip_serializing_if = "is_default")]
    pub fade_in_ms: u32,
    #[serde(default, skip_serializing_if = "is_default")]
    pub fade_out_ms: u32,
    /// How much quieter the music is under it, in tenths of a decibel.
    #[serde(default, skip_serializing_if = "is_default")]
    pub duck_tenths: u16,
    /// The person's own work; automatic edits leave it alone.
    #[serde(default, skip_serializing_if = "is_default")]
    pub protected: bool,
}

impl Sound {
    pub fn is_valid(&self) -> bool {
        let name = self.name.trim();
        let place = match self.place {
            SoundPlace::Moment { .. } => true,
            SoundPlace::Shot { from, to, .. } => from < to,
            SoundPlace::Film { at_ms, length_ms } => at_ms <= LONGEST_MS && length_ms > 0,
            SoundPlace::Cut { offset_ms, .. } => (-FURTHEST_MS..=FURTHEST_MS).contains(&offset_ms),
        };
        place
            && !name.is_empty()
            && name.chars().count() <= MOST_NAME
            && !name.chars().any(char::is_control)
            && !self.file_path.as_os_str().is_empty()
            && self.file_ms <= LONGEST_MS
            && self.length_ms >= 20
            && self
                .start_ms
                .checked_add(self.length_ms)
                .is_some_and(|end| end <= self.file_ms)
            && self.cue_ms <= self.length_ms
            && level(self.db_tenths)
            && (-100..=100).contains(&self.side)
            && self.fade_in_ms <= LONGEST_FADE_MS
            && self.fade_out_ms <= LONGEST_FADE_MS
            && self.duck_tenths <= 400
    }

    pub fn media(&self) -> Option<MediaId> {
        match self.place {
            SoundPlace::Moment { media_id, .. } | SoundPlace::Shot { media_id, .. } => {
                Some(media_id)
            }
            SoundPlace::Film { .. } | SoundPlace::Cut { .. } => None,
        }
    }

    /// The clip whose cut this accent belongs to.
    pub fn cut(&self) -> Option<ClipId> {
        match self.place {
            SoundPlace::Cut { clip_id, .. } => Some(clip_id),
            _ => None,
        }
    }
}

/// Every sound is sound, its number is its own and there are not too many.
pub fn are_valid(sounds: &[Sound]) -> bool {
    let mut ids: Vec<u32> = sounds.iter().map(|s| s.id).collect();
    ids.sort_unstable();
    ids.dedup();
    ids.len() == sounds.len() && sounds.len() <= MOST_SOUNDS && sounds.iter().all(Sound::is_valid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn muffled_stretches_join_and_split() {
        let mut shape = MusicShape::default();
        let as_pairs = |s: &MusicShape| -> Vec<(u32, u32)> {
            s.muffled.iter().map(|m| (m.from_ms, m.to_ms)).collect()
        };
        shape.set_muffled(4000, 6000, true);
        shape.set_muffled(5000, 8000, true);
        shape.set_muffled(10_000, 11_000, true);
        assert_eq!(as_pairs(&shape), [(4000, 8000), (10_000, 11_000)]);
        assert!(shape.is_valid() && !shape.is_plain());
        shape.set_muffled(5000, 6000, false);
        assert_eq!(
            as_pairs(&shape),
            [(4000, 5000), (6000, 8000), (10_000, 11_000)]
        );
        shape.set_muffled(0, 20_000, false);
        assert!(shape.is_plain());
    }

    #[test]
    fn the_curve_goes_straight_between_its_points() {
        let point = |at_ms, db_tenths| VolumePoint { at_ms, db_tenths };
        let shape = MusicShape {
            volume: vec![point(1000, 0), point(3000, -120), point(4000, -120)],
            ..MusicShape::default()
        };
        assert!(shape.is_valid());
        let heard = [0, 1000, 2000, 3000, 3500, 9000].map(|ms| shape.level_at(ms));
        assert_eq!(heard, [0, 0, -60, -120, -120, -120]);
        assert_eq!(MusicShape::default().level_at(5), 0);
    }

    #[test]
    fn a_part_of_the_music_gets_another_level_and_goes_back() {
        let mut shape = MusicShape::default();
        shape.set_level(2000, Some(5000), -120, 500);
        let heard = [0, 2000, 2500, 4500, 5000, 9000].map(|ms| shape.level_at(ms));
        assert_eq!(heard, [0, 0, -120, -120, 0, 0]);
        // Inside it, and to the end.
        shape.set_level(3000, Some(4000), -60, 100);
        shape.set_level(8000, None, 30, 100);
        let heard = [2600, 3500, 4200, 6000, 8100, 60_000].map(|ms| shape.level_at(ms));
        assert_eq!(heard, [-120, -60, -120, 0, 30, 30]);
        assert!(shape.is_valid());
        shape.set_level(0, None, 0, 500);
        assert!(shape.is_plain());
    }

    #[test]
    fn music_is_replaced_and_goes_on_underneath() {
        let file = |name: &str| Some(PathBuf::from(name));
        let mut tune = Tune {
            file_path: "a".into(),
            start_ms: 1000,
            shape: MusicShape::default(),
        };
        tune.set_part(5000, Some(8000), (file("b"), 200), 300);
        tune.set_part(6000, Some(6500), (None, 0), 0);
        let playing = [0, 5500, 6200, 7000, 8000].map(|ms| tune.playing_at(ms));
        let wanted = [
            (file("a"), 1000),
            (file("b"), 700),
            (None, 200),
            (file("b"), 2200),
            (file("a"), 9000),
        ];
        assert_eq!(playing, wanted);
        assert!(tune.shape.is_valid());
        // Playing the first track again takes the cuts away.
        tune.set_part(5000, Some(8000), (file("a"), 6000), 300);
        assert!(tune.shape.is_plain());
        // At the start there is another first track, or silence before it.
        tune.set_part(0, Some(2000), (file("c"), 0), 0);
        assert_eq!(
            (tune.file_path.clone(), tune.shape.parts.len()),
            ("c".into(), 1)
        );
        tune.set_part(0, Some(500), (None, 0), 0);
        assert_eq!(tune.playing_at(400).0, None);
        assert_eq!(tune.playing_at(500), (file("c"), 500));
        assert!(tune.shape.is_valid());
    }

    #[test]
    fn shapes_and_sounds_outside_their_limits_are_refused() {
        let part = |at_ms| MusicPart {
            at_ms,
            file_path: None,
            start_ms: 0,
            blend_ms: 0,
            joined: false,
        };
        for parts in [
            vec![part(0)],
            vec![part(5), part(5)],
            vec![part(9), part(5)],
        ] {
            let shape = MusicShape {
                parts,
                ..MusicShape::default()
            };
            assert!(!shape.is_valid(), "{shape:?}");
        }
        let good = Sound {
            id: 1,
            name: "auto".into(),
            file_path: "auto.wav".into(),
            file_ms: 4000,
            start_ms: 500,
            length_ms: 3500,
            cue_ms: 1800,
            place: SoundPlace::Moment {
                media_id: MediaId(1),
                frame: 90,
            },
            db_tenths: -30,
            side: -20,
            fade_in_ms: 100,
            fade_out_ms: 400,
            duck_tenths: 40,
            protected: false,
        };
        assert!(are_valid(std::slice::from_ref(&good)));
        assert!(!are_valid(&[good.clone(), good.clone()]));
        let bad: [fn(&mut Sound); 7] = [
            |s| s.name = " ".into(),
            |s| s.name = "a\nb".into(),
            |s| s.length_ms = 3501,
            |s| s.cue_ms = 3600,
            |s| s.db_tenths = 300,
            |s| s.side = 101,
            |s| {
                s.place = SoundPlace::Shot {
                    media_id: MediaId(1),
                    from: 5,
                    to: 5,
                }
            },
        ];
        for change in bad {
            let mut sound = good.clone();
            change(&mut sound);
            assert!(!sound.is_valid(), "{sound:?}");
        }
        let text = serde_json::to_string(&good).unwrap();
        assert_eq!(serde_json::from_str::<Sound>(&text).unwrap(), good);
    }
}
