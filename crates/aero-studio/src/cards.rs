//! What the screen shows of the footage, the music and the templates. Unlike
//! the AI, the app gets places of files, so that it can show and play them.

use crate::{FilmBase, Footage, Studio, file_fingerprint, footage::working_video};
use aero_api::{MediaDescriptor, ShotRole};
use aero_core::ids::MediaId;
use aero_media::runner::quiet_command;
use aero_planner::Template;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
};

/// Pictures of one shot, from its start to its end.
const PICTURES: u64 = 4;
const PICTURE_WORKERS: usize = 6;
static TAKING: Mutex<()> = Mutex::new(());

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
    /// Everything known about the footage so far, with pictures.
    pub fn footage_cards(&self, base: &FilmBase, footage: &Footage) -> FootageCards {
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
                        wanted.push((
                            file.clone(),
                            frame_time(frame, video.frame_rate),
                            picture.clone(),
                        ));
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
        self.take_pictures(&wanted);
        FootageCards {
            shots: cards,
            pending: footage.pending.clone(),
            failed: footage.failed.iter().map(|(id, _)| *id).collect(),
        }
    }

    fn take_pictures(&self, wanted: &[(PathBuf, String, PathBuf)]) {
        for folder in wanted.iter().filter_map(|(_, _, p)| p.parent()) {
            // Without pictures the cards still work.
            let _ = std::fs::create_dir_all(folder);
        }
        // While videos arrive the screen may ask twice at once. The second one
        // waits, or it would be told about pictures that are not there yet.
        let _one_at_a_time = TAKING.lock().unwrap_or_else(PoisonError::into_inner);
        let next = AtomicUsize::new(0);
        thread::scope(|scope| {
            for _ in 0..PICTURE_WORKERS.min(wanted.len()) {
                scope.spawn(|| {
                    while let Some((video, time, picture)) =
                        wanted.get(next.fetch_add(1, Ordering::Relaxed))
                    {
                        if !picture.is_file() {
                            take_picture(&self.places.ffmpeg, video, time, picture);
                        }
                    }
                });
            }
        });
    }

    /// A picture taken earlier near this moment of the video, if there is one.
    pub fn picture_near(
        &self,
        media: &MediaDescriptor,
        at: aero_core::source::ExactTime,
    ) -> Option<PathBuf> {
        let folder = self
            .places
            .cache
            .join("pictures")
            .join(file_fingerprint(&working_video(media)));
        let wanted = u64::try_from(
            at.num * i128::from(media.frame_rate.num)
                / (at.den * i128::from(media.frame_rate.den)).max(1),
        )
        .ok()?;
        std::fs::read_dir(folder)
            .ok()?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter_map(|p| Some((p.file_stem()?.to_str()?.parse::<u64>().ok()?, p)))
            .min_by_key(|(frame, _)| frame.abs_diff(wanted))
            .map(|(_, picture)| picture)
    }

    pub fn track_cards(&self) -> Vec<TrackCard> {
        self.tracks(&self.music_files())
            .into_iter()
            .map(|t| {
                let path = self.places.music.join(&t.file);
                let rhythm = t.rhythm;
                TrackCard {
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

/// Start of a frame as FFmpeg seconds, half a frame early so that rounding
/// never lands on the next one.
fn frame_time(frame: u64, rate: aero_core::time::Rational32) -> String {
    let (num, den) = (rate.num.max(1).unsigned_abs(), rate.den.unsigned_abs());
    let micros = (u128::from(frame) * 2).saturating_sub(1) * 1_000_000 * u128::from(den)
        / (2 * u128::from(num));
    format!("{}.{:06}", micros / 1_000_000, micros % 1_000_000)
}

fn take_picture(ffmpeg: &Path, video: &Path, time: &str, picture: &Path) {
    // Written beside and renamed, so the screen never loads half a picture.
    let part = picture.with_extension("part");
    let made = quiet_command(ffmpeg)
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
    if made {
        let _ = std::fs::rename(&part, picture);
    } else {
        let _ = std::fs::remove_file(&part);
    }
}
