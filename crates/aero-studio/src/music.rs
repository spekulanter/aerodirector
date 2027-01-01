//! The music library: which tracks there are and where their beats fall.

use crate::{Studio, file_fingerprint};
use aero_api::ProjectSession;
use aero_core::{sound::MusicShape, style::ClipEffect};
use aero_media::runner::quiet_command;
use aero_music::{
    Score,
    beats::{BEAT_SAMPLE_RATE, Expected, Rhythm, expected_rhythm, known_rhythm, silent_parts},
    refit::Bars,
};
use aero_planner::Beats;
use aero_render::{BackgroundMusicSpec, RenderGraph};
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    sync::atomic::{AtomicUsize, Ordering},
    thread,
};

const FLICKS_PER_MS: i64 = 705_600;
const EXTENSIONS: [&str; 6] = ["mp3", "wav", "m4a", "flac", "ogg", "aac"];
/// Longest part of a track that is listened to.
const MAX_SECONDS: usize = 1200;
const WORKERS: usize = 6;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MusicError {
    /// Not a plain file name of a track in the library.
    Unknown(String),
    Unreadable(String),
    Full,
}

impl std::fmt::Display for MusicError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unknown(name) => write!(f, "{name:?} is not in the music library"),
            Self::Unreadable(name) => write!(f, "{name:?} could not be read"),
            Self::Full => write!(f, "the track could not be saved in the music library"),
        }
    }
}
impl std::error::Error for MusicError {}

/// A track of the library. `rhythm` is missing for tracks without a beat.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Track {
    pub file: String,
    pub length_ms: u32,
    pub rhythm: Option<Rhythm>,
    /// Loudness from 0 to 100, evenly spread over the track.
    pub wave: Vec<u8>,
}

/// What a track was made from.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Recipe {
    /// The words it was ordered with.
    pub brief: String,
    pub seed: u32,
    /// Its parts, when the maker works with a plan.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<serde_json::Value>,
    /// The kind of music, when it is one the app knows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// The surprises its maker was given.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ideas: Vec<String>,
    /// The tempo and the high point it was made with, as far as they are known.
    /// They lead the ear that looks for its beats.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bpm: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peak_ms: Option<u32>,
}

/// What was heard in a file, as it is remembered.
#[derive(Serialize, Deserialize)]
struct Heard {
    length_ms: u32,
    rhythm: Option<Rhythm>,
    wave: Vec<u8>,
}

impl Heard {
    /// Only a cache: without it the track is heard again next time.
    fn keep(&self, store: &Path) {
        if let (Some(folder), Ok(text)) = (store.parent(), serde_json::to_vec(self)) {
            let _ = std::fs::create_dir_all(folder);
            let _ = std::fs::write(store, text);
        }
    }
}

fn length_ms(samples: &[f32]) -> u32 {
    u32::try_from(samples.len() as u64 * 1000 / u64::from(BEAT_SAMPLE_RATE)).unwrap_or(u32::MAX)
}

/// Both ears at the full rate become one at half of it.
#[allow(clippy::float_arithmetic, reason = "a sound signal, not time")]
fn heard_by_one_ear(played: &[i16]) -> Vec<f32> {
    const { assert!(aero_music::SAMPLE_RATE == 2 * BEAT_SAMPLE_RATE) };
    played
        .chunks(4)
        .map(|four| four.iter().map(|x| f32::from(*x)).sum::<f32>() / 4.0 / 32_768.0)
        .collect()
}

/// Points of the loudness curve: about two per second of a usual song.
const WAVE_POINTS: usize = 480;

/// The loudness curve, scaled so that the loudest point is 100.
#[allow(clippy::float_arithmetic, reason = "loudness, not time")]
#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "between 0 and 100"
)]
fn wave(samples: &[f32]) -> Vec<u8> {
    let step = samples.len().div_ceil(WAVE_POINTS).max(1);
    let loud: Vec<f32> = samples
        .chunks(step)
        .map(|part| (part.iter().map(|v| v * v).sum::<f32>() / part.len() as f32).sqrt())
        .collect();
    let most = loud.iter().copied().fold(0.0, f32::max).max(1e-6);
    loud.iter()
        .map(|v| (v / most * 100.0).round() as u8)
        .collect()
}

pub(crate) fn is_music_name(name: &str) -> bool {
    !name.contains(['/', '\\', ':'])
        && Path::new(name)
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

impl Studio {
    /// File names in the music library, sorted.
    pub fn music_files(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.places.music)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter(|e| e.path().is_file())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| is_music_name(n))
            .collect();
        names.sort_by_key(|n| n.to_lowercase());
        names
    }

    /// Where a track is. Only plain names of files in the library are taken.
    pub fn music_path(&self, name: &str) -> Result<PathBuf, MusicError> {
        let path = self.places.music.join(name);
        if is_music_name(name) && path.is_file() {
            Ok(path)
        } else {
            Err(MusicError::Unknown(name.to_owned()))
        }
    }

    /// Listen to a track, or remember what was heard last time.
    pub fn track(&self, name: &str) -> Result<Track, MusicError> {
        let path = self.music_path(name)?;
        let heard = self
            .listen(&path)
            .ok_or_else(|| MusicError::Unreadable(name.to_owned()))?;
        Ok(Track {
            file: name.to_owned(),
            length_ms: heard.length_ms,
            rhythm: heard.rhythm,
            wave: heard.wave,
        })
    }

    /// Beats of a film's own music in milliseconds from where it begins, for
    /// effects that follow them. Empty when nothing in the film does.
    pub fn beats_for(&self, music: &BackgroundMusicSpec, graph: &RenderGraph) -> Vec<u32> {
        let follows = |e: ClipEffect| matches!(e, ClipEffect::Pulse | ClipEffect::Shake);
        if !graph.segments.iter().any(|s| follows(s.effect)) {
            return Vec::new();
        }
        let start = u32::try_from(music.start.0 / FLICKS_PER_MS).unwrap_or(0);
        self.beats_of(&music.file_path, start, &music.shape)
    }

    /// Where the bar before `ms` begins, both from the start of the music. Four
    /// beats; `None` when the music has no beat there.
    pub fn bar_before(&self, session: &ProjectSession, ms: u32) -> Option<u32> {
        let music = session.background_music()?;
        let start = u32::try_from(music.start.0 / FLICKS_PER_MS).unwrap_or(0);
        let beats = self.beats_of(&music.file_path, start, &music.shape);
        let next = beats.partition_point(|b| *b + 120 < ms);
        beats.get(next.checked_sub(4)?).copied()
    }

    /// Whether the music is strong in the bar after `ms` from its start, so
    /// that a drop there hits something. Unknown music counts as strong.
    pub fn is_strong_after(&self, session: &ProjectSession, ms: u32) -> bool {
        let Some(music) = session.background_music() else {
            return true;
        };
        let part = music.shape.parts.iter().rev().find(|p| p.at_ms <= ms);
        let start = u32::try_from(music.start.0 / FLICKS_PER_MS).unwrap_or(0);
        let (file, from) = part.map_or((Some(&music.file_path), start + ms), |p| {
            (p.file_path.as_ref(), p.start_ms + ms - p.at_ms)
        });
        let Some(file) = file else { return false };
        let Some(rhythm) = self.listen(file).and_then(|h| h.rhythm) else {
            return true;
        };
        let beat = rhythm.beats_ms.partition_point(|b| *b + 120 < from);
        let beats = Beats {
            at_ms: rhythm.beats_ms,
            first_bar: rhythm.first_bar,
            peak_ms: rhythm.peak_ms,
            energy: rhythm.energy,
        };
        beats.is_strong(beat)
    }

    /// Beats of the music with its cuts, in milliseconds from where it begins.
    pub fn beats_of(&self, file: &Path, start: u32, shape: &MusicShape) -> Vec<u32> {
        let mut cuts = vec![(0, Some(file), start)];
        cuts.extend(
            shape
                .parts
                .iter()
                .map(|p| (p.at_ms, p.file_path.as_deref(), p.start_ms)),
        );
        let mut beats = Vec::new();
        for (i, (at, file, start)) in cuts.iter().enumerate() {
            let end = cuts.get(i + 1).map_or(u32::MAX, |next| next.0);
            let rhythm = file.and_then(|f| self.listen(f)).and_then(|h| h.rhythm);
            beats.extend(
                rhythm
                    .iter()
                    .flat_map(|r| &r.beats_ms)
                    .filter_map(|ms| ms.checked_sub(*start)?.checked_add(*at))
                    .filter(|ms| *ms < end),
            );
        }
        beats
    }

    /// Listen to several tracks side by side, skipping unreadable ones.
    pub fn tracks(&self, names: &[String]) -> Vec<Track> {
        let next = AtomicUsize::new(0);
        let mut heard: Vec<(usize, Track)> = thread::scope(|scope| {
            let workers: Vec<_> = (0..WORKERS.min(names.len()))
                .map(|_| {
                    scope.spawn(|| {
                        let mut found = Vec::new();
                        while let Some((i, name)) = {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            names.get(i).map(|n| (i, n))
                        } {
                            if let Ok(track) = self.track(name) {
                                found.push((i, track));
                            }
                        }
                        found
                    })
                })
                .collect();
            workers
                .into_iter()
                .flat_map(|w| w.join().unwrap_or_default())
                .collect()
        });
        heard.sort_by_key(|(i, _)| *i);
        heard.into_iter().map(|(_, track)| track).collect()
    }

    /// The rhythm of any file with sound, also of a video.
    pub(crate) fn rhythm_of(&self, path: &Path) -> Option<Rhythm> {
        self.listen(path)?.rhythm
    }

    /// Listen to an audio file; `None` when it cannot be read.
    fn listen(&self, path: &Path) -> Option<Heard> {
        let store = self.heard_file(path);
        if let Some(known) = std::fs::read(&store)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Heard>(&bytes).ok())
        {
            return Some(known);
        }
        let samples = self.samples_of(path)?;
        let heard = Heard {
            length_ms: length_ms(&samples),
            rhythm: expected_rhythm(&samples, self.expected_of(path)),
            wave: wave(&samples),
        };
        heard.keep(&store);
        Some(heard)
    }

    /// What is known about a file because it was made here.
    fn expected_of(&self, path: &Path) -> Expected {
        let name = path.file_name().and_then(|n| n.to_str());
        let recipe = name
            .filter(|_| path.parent() == Some(self.places.music.as_path()))
            .and_then(|name| self.recipe_of(name));
        recipe.map_or_else(Expected::default, |recipe| Expected {
            bpm: recipe.bpm,
            peak_ms: recipe.peak_ms,
        })
    }

    /// Where a file with sound is nearly silent although it goes on afterwards,
    /// from and to in milliseconds.
    pub fn silent_parts(&self, path: &Path) -> Vec<(u32, u32)> {
        silent_parts(&self.samples_of(path).unwrap_or_default())
    }

    /// The sound of a file for the ear of this program.
    fn samples_of(&self, path: &Path) -> Option<Vec<f32>> {
        let mut child = quiet_command(&self.places.ffmpeg)
            .args([
                "-v",
                "error",
                "-nostdin",
                "-protocol_whitelist",
                "file",
                "-i",
            ])
            .arg(path)
            .args(["-map", "0:a:0", "-ac", "1", "-ar"])
            .arg(BEAT_SAMPLE_RATE.to_string())
            .args(["-t", &MAX_SECONDS.to_string(), "-f", "f32le", "-"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut bytes = Vec::new();
        let read = child
            .stdout
            .take()
            .is_some_and(|mut out| out.read_to_end(&mut bytes).is_ok());
        if !child.wait().ok()?.success() || !read || bytes.is_empty() {
            return None;
        }
        Some(
            bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|b| f32::from_le_bytes(*b))
                .collect(),
        )
    }

    fn heard_file(&self, path: &Path) -> PathBuf {
        self.cached_about(path, "2")
    }

    pub(crate) fn cached_about(&self, path: &Path, what: &str) -> PathBuf {
        let name = format!("{}-{what}.json", file_fingerprint(path));
        self.places.cache.join("rhythm").join(name)
    }

    /// What the bars of a track sound like; only needed when its length has to
    /// change, so it is found out then and remembered.
    pub(crate) fn bars_of(&self, path: &Path) -> Option<Bars> {
        let store = self.cached_about(path, "bars-1");
        let known = std::fs::read(&store).ok();
        if let Some(bars) = known.and_then(|bytes| serde_json::from_slice(&bytes).ok()) {
            return Some(bars);
        }
        let rhythm = self.rhythm_of(path);
        let bars = Bars::listen(&self.samples_of(path)?, rhythm.as_ref())?;
        if let Ok(text) = serde_json::to_vec(&bars) {
            // Only a cache.
            let _ = std::fs::write(&store, text);
        }
        Some(bars)
    }

    /// Play a score and save it in the library. Its beats, and its high point
    /// when it has one, are known and need not be found by listening. Returns
    /// the name it got.
    pub fn store_score(
        &self,
        name: &str,
        score: &Score,
        peak_bar: Option<u32>,
    ) -> Result<String, MusicError> {
        let played =
            aero_music::render(score).map_err(|_| MusicError::Unreadable(name.to_owned()))?;
        let name = self.store_music(name, &aero_music::wav_bytes(&played))?;
        let samples = heard_by_one_ear(&played);
        let heard = Heard {
            length_ms: length_ms(&samples),
            rhythm: known_rhythm(&samples, score.bpm, peak_bar),
            wave: wave(&samples),
        };
        heard.keep(&self.heard_file(&self.places.music.join(&name)));
        Ok(name)
    }

    /// Copy a song into the library. The original is only read. A song that is
    /// already there is not copied again. Returns its name there.
    pub fn add_music(&self, song: &Path) -> Result<String, MusicError> {
        let name = song
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        let unreadable = || MusicError::Unreadable(name.to_owned());
        let bytes = std::fs::read(song).map_err(|_| unreadable())?;
        if std::fs::read(self.places.music.join(name)).is_ok_and(|there| there == bytes) {
            return Ok(name.to_owned());
        }
        self.listen(song).ok_or_else(unreadable)?;
        self.store_music(name, &bytes)
    }

    /// How a track was ordered, so that another take can be made.
    fn recipe_file(&self, name: &str) -> PathBuf {
        let name = format!("{name}.json");
        self.places.music.join(".made").join(name)
    }

    /// When the track was made.
    pub(crate) fn recipe_time(&self, name: &str) -> Option<std::time::SystemTime> {
        std::fs::metadata(self.recipe_file(name))
            .ok()?
            .modified()
            .ok()
    }

    pub fn keep_recipe(&self, name: &str, recipe: &Recipe) {
        let file = self.recipe_file(name);
        // Without it there is just no other take.
        let _ = file.parent().map(std::fs::create_dir_all);
        if let Ok(text) = serde_json::to_vec(recipe) {
            let _ = std::fs::write(file, text);
        }
    }

    pub fn recipe_of(&self, name: &str) -> Option<Recipe> {
        self.music_path(name).ok()?;
        let text = std::fs::read(self.recipe_file(name)).ok()?;
        serde_json::from_slice(&text).ok()
    }

    /// Save a new track in the library. Returns the name it got.
    pub fn store_music(&self, name: &str, bytes: &[u8]) -> Result<String, MusicError> {
        store_in_library(&self.places.music, name, bytes)
    }
}

/// Save a new track under `name`. A taken name gets a number; an existing
/// file is never replaced. Returns the name it got.
pub fn store_in_library(folder: &Path, name: &str, bytes: &[u8]) -> Result<String, MusicError> {
    if !is_music_name(name) {
        return Err(MusicError::Unknown(name.to_owned()));
    }
    std::fs::create_dir_all(folder).map_err(|_| MusicError::Full)?;
    let part =
        |p: Option<&std::ffi::OsStr>| p.and_then(|s| s.to_str()).unwrap_or_default().to_owned();
    let (stem, extension) = (
        part(Path::new(name).file_stem()),
        part(Path::new(name).extension()),
    );
    for n in 1..1000u32 {
        let name = if n == 1 {
            name.to_owned()
        } else {
            format!("{stem}-{n}.{extension}")
        };
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(folder.join(&name))
        {
            Ok(mut file) => {
                use std::io::Write;
                file.write_all(bytes).map_err(|_| MusicError::Full)?;
                return Ok(name);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(MusicError::Full),
        }
    }
    Err(MusicError::Full)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aero_music::{Band, ComposeSpec, Course, Mood, compose};

    #[test]
    fn the_beats_of_a_score_are_known_without_listening() {
        let folder = std::env::temp_dir().join(format!("aero-score-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        let at = |name: &str| folder.join(name);
        let studio = Studio::new(crate::Places {
            // Nothing can be heard with this one.
            ffmpeg: at("no-ffmpeg"),
            cache: at("cache"),
            music: at("music"),
            sounds: at("sounds"),
            templates: at("templates"),
            titles: at("titles.json"),
            taste: at("taste.json"),
            intros: at("intros"),
            ready: at("ready"),
        });
        let score = compose(&ComposeSpec {
            seed: 3,
            bpm: 91,
            seconds: 16,
            mood: Mood::Epic,
            peak_bar: Some(4),
            band: Some(Band::Orchestra),
            course: Course::Grows,
            instruments: Vec::new(),
            drums: None,
            scenes: Vec::new(),
        });
        let name = studio
            .store_score("Jar (appka).wav", &score, Some(4))
            .unwrap();
        let track = studio.track(&name).unwrap();
        let rhythm = track.rhythm.unwrap();
        assert_eq!((rhythm.bpm_x100, rhythm.first_bar), (9100, 0));
        assert_eq!(rhythm.peak_ms, 16 * 60_000 / 91);
        assert!(
            rhythm
                .beats_ms
                .iter()
                .zip(0u32..)
                .all(|(ms, i)| *ms == i * 60_000 / 91)
        );
        assert!(track.length_ms > 16_000 && track.wave.contains(&100));
        let _ = std::fs::remove_dir_all(&folder);
    }
}
