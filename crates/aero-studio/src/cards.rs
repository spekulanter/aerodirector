//! What the screen shows of the footage, the music and the templates. Unlike
//! the AI, the app gets places of files, so that it can show and play them.

use crate::{FilmBase, Footage, Origin, Studio, file_fingerprint, footage::working_video};
use aero_api::{MediaDescriptor, ShotRole, TimelineClip};
use aero_core::{ids::MediaId, source::ExactTime, time::Rational32};
use aero_media::runner::background_command;
use aero_planner::Template;
use serde::Serialize;
use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// Pictures of one shot, from its start to its end.
const PICTURES: u64 = 4;
const PICTURE_WORKERS: usize = 6;
/// The one a shot is shown with.
const SHOWN: u64 = 1;
/// Held while pictures are taken; those that cannot be taken.
static TAKING: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

/// A picture to take.
struct Wanted {
    /// Lower ones first: what is shown, what the film uses, the best shots.
    turn: (bool, bool, Reverse<u16>),
    video: PathBuf,
    time: String,
    picture: PathBuf,
}

/// One usable part of a video.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ShotCard {
    pub id: String,
    pub media_id: MediaId,
    pub from: u64,
    pub frames: u64,
    /// The camera move, such as `push_in`.
    pub kind: String,
    /// 0 to 100.
    pub quality: u16,
    pub problems: Vec<String>,
    /// 1 to 5, or 0 when nobody rated it.
    pub rating: u8,
    pub role: Option<ShotRole>,
    pub subject: String,
    pub pictures: Vec<PathBuf>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct FootageCards {
    pub shots: Vec<ShotCard>,
    /// Videos still being looked at.
    pub pending: Vec<MediaId>,
    /// Videos that could not be read.
    pub failed: Vec<MediaId>,
    /// Pictures still to be taken; ask again.
    pub unpictured: u32,
}

/// A track of the library.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TrackCard {
    pub file: String,
    pub path: PathBuf,
    /// Hundredths of beats per minute; 0 without a beat.
    pub bpm_x100: u32,
    pub length_ms: u32,
    pub beats_ms: Vec<u32>,
    pub first_bar: u32,
    pub peak_ms: u32,
    /// Loudness from 0 to 100, evenly spread over the track.
    pub wave: Vec<u8>,
    pub origin: Origin,
    /// When it came into the library, in seconds since 1970.
    pub came: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ActCard {
    pub name: String,
    pub share: u32,
    pub beats: Vec<u32>,
    pub peak: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TemplateCard {
    pub id: String,
    pub name: String,
    pub about: String,
    pub look: aero_core::model::CreativeLook,
    pub look_strength: u8,
    pub bars: aero_core::style::Bars,
    pub tempo: (u32, u32),
    pub acts: Vec<ActCard>,
}

impl From<Template> for TemplateCard {
    fn from(t: Template) -> Self {
        let mut pattern = t.pattern(64).into_iter();
        Self {
            id: t.id,
            name: t.name,
            about: t.about,
            look: t.look,
            look_strength: t.look_strength,
            bars: t.bars,
            tempo: t.tempo,
            acts: t
                .acts
                .into_iter()
                .map(|a| ActCard {
                    name: a.name,
                    share: a.share,
                    beats: pattern.next().unwrap_or(a.beats),
                    peak: a.peak,
                })
                .collect(),
        }
    }
}

impl Studio {
    /// Everything known about the footage so far. Pictures are taken for up to
    /// `wait`, those of `clips` first; until a shot has its own, it goes without.
    pub fn footage_cards(
        &self,
        base: &FilmBase,
        footage: &Footage,
        clips: &[TimelineClip],
        wait: Duration,
    ) -> FootageCards {
        let shots = base.shots(&footage.reports);
        let videos: BTreeMap<MediaId, &MediaDescriptor> =
            base.media.iter().map(|m| (m.id, m)).collect();
        let mut wanted = Vec::new();
        let mut cards = Vec::with_capacity(shots.len());
        for shot in shots {
            let Some(video) = videos.get(&shot.media_id) else {
                continue;
            };
            let file = working_video(video);
            let name = file_fingerprint(&file);
            let length = shot.out_frame - shot.in_frame;
            let in_film = clips.iter().any(|c| {
                c.media_id == shot.media_id
                    && frame_at(c.source_in, video.frame_rate) < shot.out_frame
                    && frame_at(c.source_out, video.frame_rate) > shot.in_frame
            });
            let pictures: Vec<PathBuf> = (0..PICTURES)
                .map(|i| {
                    let frame = shot.in_frame + length * (2 * i + 1) / (2 * PICTURES);
                    let picture = self
                        .places
                        .cache
                        .join("pictures")
                        .join(&name)
                        .join(format!("{frame}.jpg"));
                    if !picture.is_file() {
                        wanted.push(Wanted {
                            turn: (i != SHOWN, !in_film, Reverse(shot.score)),
                            video: file.clone(),
                            time: frame_time(frame, video.frame_rate),
                            picture: picture.clone(),
                        });
                    }
                    picture
                })
                .collect();
            let note = shot.note.as_ref();
            cards.push(ShotCard {
                media_id: shot.media_id,
                from: shot.in_frame,
                frames: length,
                kind: shot.kind.name().to_owned(),
                quality: shot.score / 10,
                problems: shot.issues.iter().map(|i| (*i).to_owned()).collect(),
                rating: note.map_or(0, |n| n.rating),
                role: note.map(|n| n.role),
                subject: note.map(|n| n.subject.clone()).unwrap_or_default(),
                pictures,
                id: shot.id,
            });
        }
        wanted.sort_by_key(|w| w.turn);
        let unpictured = self.take_pictures(&wanted, wait);
        if !wanted.is_empty() {
            for card in &mut cards {
                stand_in(&mut card.pictures);
            }
        }
        FootageCards {
            shots: cards,
            pending: footage.pending.clone(),
            failed: footage.failed.iter().map(|(id, _)| *id).collect(),
            unpictured,
        }
    }

    /// Says how many are left for the next time.
    fn take_pictures(&self, wanted: &[Wanted], wait: Duration) -> u32 {
        for folder in wanted.iter().filter_map(|w| w.picture.parent()) {
            // Without pictures the cards still work.
            let _ = std::fs::create_dir_all(folder);
        }
        // While videos arrive the screen may ask twice at once. The second one
        // waits, or both would take the same pictures.
        let mut unable = TAKING.lock().unwrap_or_else(PoisonError::into_inner);
        let until = Instant::now() + wait;
        let next = AtomicUsize::new(0);
        let failed = Mutex::new(Vec::new());
        thread::scope(|scope| {
            for _ in 0..PICTURE_WORKERS.min(wanted.len()) {
                scope.spawn(|| {
                    while Instant::now() < until {
                        let Some(w) = wanted.get(next.fetch_add(1, Ordering::Relaxed)) else {
                            return;
                        };
                        if !w.picture.is_file()
                            && !unable.contains(&w.picture)
                            && !take_picture(&self.places.ffmpeg, &w.video, &w.time, &w.picture)
                        {
                            failed
                                .lock()
                                .unwrap_or_else(PoisonError::into_inner)
                                .push(w.picture.clone());
                        }
                    }
                });
            }
        });
        // Asked for again and again, one that cannot be taken would never end.
        unable.extend(failed.into_inner().unwrap_or_else(PoisonError::into_inner));
        let left = wanted
            .iter()
            .filter(|w| !w.picture.is_file() && !unable.contains(&w.picture))
            .count();
        u32::try_from(left).unwrap_or(u32::MAX)
    }

    /// A picture taken earlier near this moment of the video, if there is one.
    pub fn picture_near(&self, media: &MediaDescriptor, at: ExactTime) -> Option<PathBuf> {
        let folder = self
            .places
            .cache
            .join("pictures")
            .join(file_fingerprint(&working_video(media)));
        let wanted = frame_at(at, media.frame_rate);
        std::fs::read_dir(folder)
            .ok()?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter_map(|p| Some((p.file_stem()?.to_str()?.parse::<u64>().ok()?, p)))
            .min_by_key(|(frame, _)| frame.abs_diff(wanted))
            .map(|(_, picture)| picture)
    }

    /// `film` is the open film's name for its music.
    pub fn track_cards(&self, film: Option<&str>) -> Vec<TrackCard> {
        self.tracks(&self.music_files())
            .into_iter()
            .map(|t| {
                let path = self.places.music.join(&t.file);
                let rhythm = t.rhythm;
                TrackCard {
                    origin: self.music_origin(&t.file, film),
                    came: came(&path),
                    path,
                    bpm_x100: rhythm.as_ref().map_or(0, |r| r.bpm_x100),
                    length_ms: t.length_ms,
                    first_bar: rhythm
                        .as_ref()
                        .map_or(0, |r| u32::try_from(r.first_bar).unwrap_or(0)),
                    peak_ms: rhythm.as_ref().map_or(0, |r| r.peak_ms),
                    beats_ms: rhythm.map(|r| r.beats_ms).unwrap_or_default(),
                    wave: t.wave,
                    file: t.file,
                }
            })
            .collect()
    }

    pub fn template_cards(&self) -> Vec<TemplateCard> {
        self.templates().into_iter().map(Into::into).collect()
    }
}

/// A shot is shown with its second picture, so that one is taken first and
/// stands in for those that are not there yet.
fn stand_in(pictures: &mut Vec<PathBuf>) {
    let there: Vec<bool> = pictures.iter().map(|p| p.is_file()).collect();
    if there.iter().all(|t| *t) {
        return;
    }
    let shown = usize::try_from(SHOWN).unwrap_or(0);
    if !there.get(shown).is_some_and(|t| *t) {
        pictures.clear();
        return;
    }
    let other = pictures[shown].clone();
    for (picture, there) in pictures.iter_mut().zip(there) {
        if !there {
            picture.clone_from(&other);
        }
    }
}

fn came(file: &Path) -> u32 {
    std::fs::metadata(file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|d| u32::try_from(d.as_secs()).ok())
        .unwrap_or(0)
}

pub(crate) fn frame_at(time: ExactTime, rate: Rational32) -> u64 {
    let frame = time.num * i128::from(rate.num) / (time.den * i128::from(rate.den)).max(1);
    u64::try_from(frame).unwrap_or(0)
}

/// Start of a frame as FFmpeg seconds, half a frame early so that rounding
/// never lands on the next one.
fn frame_time(frame: u64, rate: Rational32) -> String {
    let (num, den) = (rate.num.max(1).unsigned_abs(), rate.den.unsigned_abs());
    let micros = (u128::from(frame) * 2).saturating_sub(1) * 1_000_000 * u128::from(den)
        / (2 * u128::from(num));
    format!("{}.{:06}", micros / 1_000_000, micros % 1_000_000)
}

fn take_picture(ffmpeg: &Path, video: &Path, time: &str, picture: &Path) -> bool {
    // Written beside and renamed, so the screen never loads half a picture.
    let part = picture.with_extension("part");
    let made = background_command(ffmpeg)
        .args(["-v", "error", "-nostdin", "-y", "-ss", time, "-protocol_whitelist", "file", "-i"])
        .arg(video)
        .args(["-map", "0:v:0", "-frames:v", "1"])
        .args(["-vf", "scale=480:270:force_original_aspect_ratio=decrease:flags=area,pad=480:270:(ow-iw)/2:(oh-ih)/2"])
        .args(["-q:v", "4", "-f", "mjpeg"])
        .arg(&part)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    let kept = made && std::fs::rename(&part, picture).is_ok();
    if !kept {
        let _ = std::fs::remove_file(&part);
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shown_picture_stands_in_for_the_rest() {
        let folder =
            std::env::temp_dir().join(format!("aero-pictures-{}-stand-in", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let all: Vec<PathBuf> = (0..4).map(|i| folder.join(format!("{i}.jpg"))).collect();
        let shown = |there: &[usize]| {
            for (i, picture) in all.iter().enumerate() {
                let _ = std::fs::remove_file(picture);
                if there.contains(&i) {
                    std::fs::write(picture, b"x").unwrap();
                }
            }
            let mut pictures = all.clone();
            stand_in(&mut pictures);
            pictures
        };
        assert_eq!(shown(&[0, 1, 2, 3]), all);
        assert_eq!(
            shown(&[1, 3]),
            [&all[1], &all[1], &all[1], &all[3]].map(Clone::clone)
        );
        // Without the one that is shown the tile stays empty.
        assert!(shown(&[0, 2]).is_empty());
        assert!(shown(&[]).is_empty());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_picture_that_cannot_be_taken_is_not_waited_for() {
        let folder =
            std::env::temp_dir().join(format!("aero-pictures-{}-unable", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let studio = Studio::new(crate::Places {
            ffmpeg: folder.join("no-such-program"),
            cache: folder.clone(),
            music: folder.clone(),
            sounds: folder.clone(),
            templates: folder.clone(),
            titles: folder.join("titles.json"),
            taste: folder.join("taste"),
            intros: folder.clone(),
            ready: folder.clone(),
        });
        let wanted = [Wanted {
            turn: (false, false, Reverse(0)),
            video: folder.join("gone.mp4"),
            time: "0.0".into(),
            picture: folder.join("1.jpg"),
        }];
        // No time at all: it is still to come.
        assert_eq!(studio.take_pictures(&wanted, Duration::ZERO), 1);
        assert_eq!(studio.take_pictures(&wanted, Duration::from_secs(5)), 0);
        assert_eq!(studio.take_pictures(&wanted, Duration::ZERO), 0);
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_moment_of_a_video_has_one_frame() {
        let rate = Rational32::new(30000, 1001);
        let second = |n: i128| ExactTime::new(n, 1).unwrap();
        assert_eq!(frame_at(second(0), rate), 0);
        assert_eq!(frame_at(second(1), rate), 29);
        assert_eq!(frame_at(second(1001), rate), 30_000);
    }
}
