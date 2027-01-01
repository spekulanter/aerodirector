//! The film exactly as it will be exported, small and quick, rendered in the
//! background and kept until the film changes.

use crate::{Studio, fingerprint};
use aero_api::{MediaDescriptor, ProjectSession};
use aero_media::runner::{SystemRunner, quiet_command};
use aero_render::{
    BackgroundMusicSpec, CancellationToken, MediaQuality, MediaResolver, OutputResolution,
    RenderGraph, render_film_preview, render_picture, soundtrack,
};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};

/// Rendered films kept on disk.
const KEEP: usize = 6;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FilmVideo {
    Ready(PathBuf),
    /// Percent done.
    Rendering(u8),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VideoError {
    Empty,
    /// The film has something the renderer cannot do, in plain words.
    Impossible(String),
    Failed(String),
}

impl std::fmt::Display for VideoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Empty => write!(f, "the film is empty"),
            Self::Impossible(why) => write!(f, "the film cannot be rendered: {why}"),
            Self::Failed(why) => write!(f, "rendering failed: {why}"),
        }
    }
}
impl std::error::Error for VideoError {}

struct Current {
    key: String,
    percent: u8,
    done: Option<Result<PathBuf, VideoError>>,
    cancel: CancellationToken,
}

#[derive(Default)]
struct Shared {
    current: Mutex<Option<Current>>,
    changed: Condvar,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Option<Current>> {
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[derive(Default)]
pub(crate) struct Room(Arc<Shared>);

impl Drop for Room {
    fn drop(&mut self) {
        if let Some(current) = self.0.lock().as_ref() {
            current.cancel.cancel();
        }
    }
}

/// Small copies where they exist, originals otherwise.
struct Best;
impl MediaResolver for Best {
    fn resolve(&self, media: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
        Some(crate::footage::working_video(media))
    }
}

/// Everything one render needs, taken from the project at one moment.
struct Film {
    graph: RenderGraph,
    media: Vec<MediaDescriptor>,
    music: Option<BackgroundMusicSpec>,
}

/// The videos themselves; a small copy when a disk is not connected.
struct Originals;
impl MediaResolver for Originals {
    fn resolve(&self, media: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
        if media.original_path.is_file() {
            Some(media.original_path.clone())
        } else {
            Some(crate::footage::working_video(media))
        }
    }
}

impl Studio {
    /// Save one frame of the film as a JPEG, in the size of the film and as an
    /// export makes it.
    pub fn film_picture(
        &self,
        session: &ProjectSession,
        frame: u64,
        path: &Path,
    ) -> Result<(), VideoError> {
        let (_, mut film) = prepare(session)?;
        if let Some(music) = film.music.as_mut() {
            music.beats_ms = self.beats_for(music, &film.graph);
        }
        render_picture(
            &SystemRunner,
            &film.graph,
            &film.media,
            &Originals,
            &self.places().ffmpeg,
            frame,
            path,
            film.music.as_ref(),
        )
        // FFmpeg's words may contain paths.
        .map_err(|_| VideoError::Failed("FFmpeg could not make the picture".into()))
    }

    /// The rendered film of `session`, starting it when needed and waiting up
    /// to `wait`. Rendering an older state stops when a newer one is wanted.
    pub fn film_video(
        &self,
        session: &ProjectSession,
        wait: Duration,
    ) -> Result<FilmVideo, VideoError> {
        let (key, film) = prepare(session)?;
        let path = self
            .places()
            .cache
            .join("film")
            .join(&key)
            .with_extension("mp4");
        self.start(&key, film, &path);
        let until = Instant::now() + wait;
        let mut current = self.video.0.lock();
        loop {
            match current.as_ref().filter(|c| c.key == key) {
                // Someone wants a newer film; this one is not needed anymore.
                None => return Ok(FilmVideo::Rendering(0)),
                Some(c) => {
                    if let Some(done) = &c.done {
                        return done.clone().map(FilmVideo::Ready);
                    }
                    let left = until.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        return Ok(FilmVideo::Rendering(c.percent));
                    }
                    current = self
                        .video
                        .0
                        .changed
                        .wait_timeout(current, left)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0;
                }
            }
        }
    }

    /// Everything under the film in one file as long as the film, for the
    /// player, and how many files are missing. `None` when one plain track is
    /// all there is to hear.
    pub fn film_sound(
        &self,
        session: &ProjectSession,
    ) -> Result<Option<(PathBuf, u32)>, VideoError> {
        if session.sounds().is_empty()
            && !has_keys(session)
            && session
                .background_music()
                .is_none_or(|m| m.shape.is_plain())
        {
            return Ok(None);
        }
        self.film_mix(session)
    }

    /// The sound of the film for a model that can hear, small and in one
    /// channel, written to `to`. False when there is nothing to hear.
    pub fn sound_to_hear(&self, session: &ProjectSession, to: &Path) -> Result<bool, VideoError> {
        if session.sounds().is_empty() && session.background_music().is_none() && !has_keys(session)
        {
            return Ok(false);
        }
        let Some((mix, _)) = self.film_mix(session)? else {
            return Ok(false);
        };
        if self.copy_to_hear(&mix, to) {
            Ok(true)
        } else {
            Err(VideoError::Failed("FFmpeg could not mix the sound".into()))
        }
    }

    /// A small copy of a sound in one channel, for a model that can hear. Says
    /// whether it worked.
    pub fn copy_to_hear(&self, sound: &Path, to: &Path) -> bool {
        quiet_command(&self.places().ffmpeg)
            .args(["-v", "error", "-nostdin", "-y", "-i"])
            .arg(sound)
            .args(["-map_metadata", "-1", "-ac", "1", "-ar", "24000"])
            .args(["-c:a", "pcm_s16le", "-f", "wav"])
            .arg(to)
            .status()
            .is_ok_and(|s| s.success())
    }

    /// Music, sounds and accents of the film mixed into one file.
    fn film_mix(&self, session: &ProjectSession) -> Result<Option<(PathBuf, u32)>, VideoError> {
        let impossible = |e: String| VideoError::Impossible(e);
        let view = session
            .timeline_view()
            .map_err(|e| impossible(e.to_string()))?;
        if view.clips.is_empty() {
            return Ok(None);
        }
        let graph = crate::film_graph(session).map_err(impossible)?;
        let music = session.background_music().map(BackgroundMusicSpec::from);
        let media = session.media_list();
        let (recipe, files) = soundtrack::recipe(&graph, media, music.as_ref());
        let mut parts = vec![recipe];
        parts.extend(files.iter().map(|f| crate::file_fingerprint(f)));
        let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
        let folder = self.places().cache.join("mix");
        let path = folder.join(fingerprint(&parts)).with_extension("wav");
        let missing = files.iter().filter(|f| !f.is_file()).count();
        if !path.is_file() {
            soundtrack::render_soundtrack(
                &SystemRunner,
                &graph,
                media,
                music.as_ref(),
                &self.places().ffmpeg,
                &path,
                &CancellationToken::default(),
            )
            // FFmpeg's words may contain paths.
            .map_err(|_| VideoError::Failed("FFmpeg could not mix the sound".into()))?;
            forget_old(&folder, "wav");
        }
        Ok(Some((path, u32::try_from(missing).unwrap_or(u32::MAX))))
    }

    fn start(&self, key: &str, mut film: Film, path: &Path) {
        let mut current = self.video.0.lock();
        let ready = path.is_file();
        if let Some(c) = current.as_ref().filter(|c| c.key == key) {
            match &c.done {
                None => return,
                Some(Ok(_)) if ready => return,
                // Failed or cleaned away: try again.
                Some(_) => {}
            }
        }
        if let Some(c) = current.take() {
            c.cancel.cancel();
        }
        let cancel = CancellationToken::default();
        *current = Some(Current {
            key: key.to_owned(),
            percent: 0,
            done: ready.then(|| Ok(path.to_path_buf())),
            cancel: cancel.clone(),
        });
        drop(current);
        if ready {
            return;
        }
        if let Some(music) = film.music.as_mut() {
            music.beats_ms = self.beats_for(music, &film.graph);
        }
        let shared = self.video.0.clone();
        let ffmpeg = self.places().ffmpeg.clone();
        let (key, path) = (key.to_owned(), path.to_path_buf());
        thread::spawn(move || {
            let result = render_film_preview(
                &SystemRunner,
                &film.graph,
                &film.media,
                &Best,
                ffmpeg,
                &path,
                &cancel,
                film.music.as_ref(),
                |p| {
                    let percent = p.frames_done * 100 / p.total_frames.max(1);
                    if let Some(c) = shared.lock().as_mut().filter(|c| c.key == key) {
                        c.percent = u8::try_from(percent).unwrap_or(100);
                    }
                },
            );
            if let Some(folder) = path.parent() {
                forget_old(folder, "mp4");
            }
            if let Some(c) = shared.lock().as_mut().filter(|c| c.key == key) {
                c.done = Some(match result {
                    Ok(_) => Ok(path),
                    // FFmpeg's words may contain paths.
                    Err(_) => Err(VideoError::Failed("FFmpeg could not make the film".into())),
                });
            }
            shared.changed.notify_all();
        });
    }
}

fn prepare(session: &ProjectSession) -> Result<(String, Film), VideoError> {
    let view = session
        .timeline_view()
        .map_err(|e| VideoError::Impossible(e.to_string()))?;
    if view.clips.is_empty() {
        return Err(VideoError::Empty);
    }
    let (rate, resolution) = session.sequence_settings();
    let graph = RenderGraph::from_session(
        session,
        rate,
        OutputResolution {
            width: resolution.width,
            height: resolution.height,
        },
    )
    .map_err(|e| VideoError::Impossible(e.to_string()))?;
    let media = session.media_list().to_vec();
    let mut parts = vec![session.snapshot_hash().to_string()];
    parts.extend(
        media
            .iter()
            .map(|m| crate::file_fingerprint(&crate::footage::working_video(m))),
    );
    let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
    let music = session.background_music().map(BackgroundMusicSpec::from);
    Ok((
        fingerprint(&parts),
        Film {
            graph,
            media,
            music,
        },
    ))
}

/// Remove the oldest rendered films of this cache folder.
/// Whether the keys of a typed title are heard in the film.
fn has_keys(session: &ProjectSession) -> bool {
    session
        .timeline_view()
        .is_ok_and(|view| view.titles.iter().any(|t| t.design.is_heard()))
}

fn forget_old(folder: &Path, extension: &str) {
    let mut films: Vec<_> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| e.path().extension().is_some_and(|x| x == extension))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    films.sort();
    let extra = films.len().saturating_sub(KEEP);
    for (_, path) in films.into_iter().take(extra) {
        let _ = std::fs::remove_file(path);
    }
}
