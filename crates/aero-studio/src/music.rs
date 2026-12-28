//! The music library: which tracks there are and where their beats fall.

use crate::{Studio, file_fingerprint};
use aero_core::style::ClipEffect;
use aero_media::runner::quiet_command;
use aero_music::beats::{BEAT_SAMPLE_RATE, Rhythm, find_rhythm};
use aero_render::RenderGraph;
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::{Path, PathBuf},
    process::Stdio,
    sync::atomic::{AtomicUsize, Ordering},
    thread,
};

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

/// What was heard in a file, as it is remembered.
#[derive(Serialize, Deserialize)]
struct Heard {
    length_ms: u32,
    rhythm: Option<Rhythm>,
    wave: Vec<u8>,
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

    /// Beats of a film's own music in milliseconds of the track, for effects
    /// that follow them. Empty when nothing in the film does.
    pub fn beats_for(&self, music: &Path, graph: &RenderGraph) -> Vec<u32> {
        let follows = |e: ClipEffect| matches!(e, ClipEffect::Pulse | ClipEffect::Shake);
        if !graph.segments.iter().any(|s| follows(s.effect)) {
            return Vec::new();
        }
        self.listen(music)
            .and_then(|heard| heard.rhythm)
            .map(|rhythm| rhythm.beats_ms)
            .unwrap_or_default()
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

    /// Listen to an audio file; `None` when it cannot be read.
    fn listen(&self, path: &Path) -> Option<Heard> {
        let store = self
            .places
            .cache
            .join("rhythm")
            .join(format!("{}-2.json", file_fingerprint(path)));
        if let Some(known) = std::fs::read(&store)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Heard>(&bytes).ok())
        {
            return Some(known);
        }
        let mut child = quiet_command(&self.places.ffmpeg)
            .args(["-v", "error", "-nostdin", "-i"])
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
        let samples: Vec<f32> = bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect();
        let heard = Heard {
            length_ms: u32::try_from(samples.len() as u64 * 1000 / u64::from(BEAT_SAMPLE_RATE))
                .unwrap_or(u32::MAX),
            rhythm: find_rhythm(&samples),
            wave: wave(&samples),
        };
        if let (Some(folder), Ok(text)) = (store.parent(), serde_json::to_vec(&heard)) {
            // Only a cache: without it the track is heard again next time.
            let _ = std::fs::create_dir_all(folder);
            let _ = std::fs::write(&store, text);
        }
        Some(heard)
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
