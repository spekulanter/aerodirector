//! What the interface shows and does: the films on this computer, the open
//! film, its footage, its music and changes of it.
//!
//! The interface hands over the whole film as it should be; the session turns
//! what differs into one undo step. The AI's tools work on the same session and
//! the interface hears about it through `project-changed`.

use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::atomic::Ordering,
    time::{Duration, UNIX_EPOCH},
};

use aero_api::{
    Arrangement, MediaDescriptor, MediaRole, ProjectSession, Resolution, RevisionState, ShotNote,
    ShotRole, TimelineClip, TimelineView,
};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    sound::MusicShape,
    style::{ColorAdjust, TitleDecor},
    time::{FrameRate, SeqTime},
};
use aero_planner::{Accents, Effects, FilmApplyError, Pace};
use aero_studio::{
    EdgeOrder, FilmBase, FilmOrder, FootageCards, IntroAbout, IntroCard, IntroTrouble, Left,
    MusicChoice, OwnTitle, TemplateCard, TemplateChoice, TrackCard,
};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager};

use super::{
    ApiError, AppState, OpenProject, PROJECT_IDS, autosave, jobs, lock, mcp, open_error, places,
};

/// File of a film inside its own folder.
const FILE: &str = "film.aero.json";
/// Films offered on the first screen.
const MOST_FILMS: usize = 24;
/// Folders films were kept in before.
const MOST_FOLDERS: usize = 12;
/// Films opened from elsewhere that are remembered.
const MOST_KNOWN: usize = 40;
/// How long one look at the footage waits for something new.
const PATIENCE: Duration = Duration::from_millis(900);

pub(crate) fn fail(code: &str, message: impl Into<String>) -> ApiError {
    ApiError {
        code: code.into(),
        message: message.into(),
    }
}

pub(crate) fn no_project() -> ApiError {
    fail("no_project", "no project is open")
}

/// The open film, everything that is quick to tell.
#[derive(Serialize, Type)]
pub struct FilmScreen {
    pub name: String,
    pub path: Option<String>,
    pub revision: RevisionState,
    /// Steps that can be taken back.
    pub undo_depth: u32,
    pub timeline: TimelineView,
    pub media: Vec<MediaDescriptor>,
    pub sequence: (FrameRate, Resolution),
    pub music: Option<ScreenMusic>,
    /// Videos that are not where they used to be.
    pub missing_media: Vec<MediaId>,
}

#[derive(Serialize, Type)]
pub struct ScreenMusic {
    pub file_path: String,
    pub volume_db: f64,
    pub start: SeqTime,
    /// Cuts, volume curve and fades.
    pub shape: MusicShape,
}

pub(crate) fn name_of(session: &ProjectSession, path: Option<&Path>) -> String {
    session
        .ui_state()
        .get("name")
        .and_then(|n| n.as_str())
        .map(str::to_owned)
        .or_else(|| {
            // Older projects have only a file name.
            let path = path?;
            let stem = path.file_stem()?.to_string_lossy().replace(".aero", "");
            if stem == "film" {
                Some(path.parent()?.file_name()?.to_string_lossy().into_owned())
            } else {
                Some(stem)
            }
        })
        .unwrap_or_else(|| "Nový film".into())
}

fn set_name(session: &mut ProjectSession, name: &str) {
    let mut ui = session.ui_state().clone();
    if !ui.is_object() {
        ui = serde_json::json!({});
    }
    ui["name"] = name.into();
    session.set_ui_state(ui);
}

pub(crate) fn screen_of(project: &OpenProject) -> Result<FilmScreen, ApiError> {
    let session = &project.session;
    Ok(FilmScreen {
        name: name_of(session, project.path.as_deref()),
        path: project
            .path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned()),
        revision: session.revision_state(),
        undo_depth: u32::try_from(session.undo_depth()).unwrap_or(u32::MAX),
        timeline: session.timeline_view()?,
        media: session.media_list().to_vec(),
        sequence: session.sequence_settings(),
        music: session.background_music().map(|m| ScreenMusic {
            file_path: m.file_path.to_string_lossy().into_owned(),
            volume_db: m.volume_db,
            start: m.start,
            shape: m.shape.clone(),
        }),
        missing_media: session
            .media_list()
            .iter()
            .filter(|m| !m.original_path.is_file())
            .map(|m| m.id)
            .collect(),
    })
}

/// Videos without a small copy are played as they are.
fn allow_videos(app: &AppHandle, session: &ProjectSession) {
    for media in session.media_list() {
        let shown = media.proxy_path.as_ref().unwrap_or(&media.original_path);
        let _ = app.asset_protocol_scope().allow_file(shown);
    }
    if let Some(music) = session.background_music() {
        let _ = app.asset_protocol_scope().allow_file(&music.file_path);
    }
}

pub(crate) fn with_project<T>(
    state: &AppState,
    work: impl FnOnce(&mut OpenProject) -> Result<T, ApiError>,
) -> Result<T, ApiError> {
    let mut guard = lock(state)?;
    work(guard.as_mut().ok_or_else(no_project)?)
}

/// Runs work that takes a while away from the window.
pub(crate) async fn aside<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| fail("internal", "the work stopped unexpectedly"))?
}

// ---- Films on this computer

#[derive(Serialize, Type)]
pub struct FilmEntry {
    pub path: String,
    pub name: String,
    pub shots: u32,
    pub milliseconds: u32,
    /// Seconds since 1970.
    pub changed: u32,
    pub picture: Option<String>,
    /// Its footage in the order of the film, without openings and closings.
    pub moments: Vec<Moment>,
}

/// A clip of a film for a silent look at it: which part of which file.
#[derive(Serialize, Type)]
pub struct Moment {
    pub file: String,
    /// Milliseconds.
    pub from: u32,
    pub length: u32,
    /// Percent of the usual speed.
    pub speed: u16,
}

/// More are not seen before the film is opened.
const MOST_MOMENTS: usize = 40;

fn moments(app: &AppHandle, session: &ProjectSession, clips: &[TimelineClip]) -> Vec<Moment> {
    clips
        .iter()
        .filter_map(|c| {
            let media = session.media_list().iter().find(|m| m.id == c.media_id)?;
            // Only the small copies: the originals can lie on a slow disk.
            let small = media.proxy_path.as_ref()?;
            if media.role != MediaRole::Footage || !small.is_file() {
                return None;
            }
            let _ = app.asset_protocol_scope().allow_file(small);
            Some(Moment {
                file: small.to_string_lossy().into_owned(),
                from: u32::try_from(c.source_in.num * 1000 / c.source_in.den.max(1)).unwrap_or(0),
                length: u32::try_from(c.duration.0 / 705_600).unwrap_or(0),
                speed: c.speed_pct,
            })
        })
        .take(MOST_MOMENTS)
        .collect()
}

fn usual_folder(app: &AppHandle) -> Result<PathBuf, ApiError> {
    app.path()
        .video_dir()
        .or_else(|_| app.path().document_dir())
        .map(|dir| dir.join("AeroDirector"))
        .map_err(|_| fail("internal", "videos folder"))
}

/// Where new films go when the person chose a place, and where they went
/// before: films there are still shown.
#[derive(Default, Serialize, Deserialize)]
struct Folders {
    #[serde(default)]
    now: Option<PathBuf>,
    #[serde(default)]
    before: Vec<PathBuf>,
}

impl Folders {
    /// `None` is the usual folder.
    fn choose(&mut self, next: Option<PathBuf>) {
        if let Some(old) = std::mem::replace(&mut self.now, next) {
            self.before.push(old);
        }
        let now = self.now.clone();
        let mut seen = Vec::new();
        self.before.retain(|dir| {
            let new = Some(dir) != now.as_ref() && !seen.contains(dir);
            seen.push(dir.clone());
            new
        });
        let extra = self.before.len().saturating_sub(MOST_FOLDERS);
        self.before.drain(..extra);
    }
}

fn folders_file(app: &AppHandle) -> Result<PathBuf, ApiError> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("folders.json"))
        .map_err(|_| fail("internal", "config dir"))
}

fn folders(app: &AppHandle) -> Folders {
    folders_file(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn films_folder(app: &AppHandle) -> Result<PathBuf, ApiError> {
    folders(app).now.map_or_else(|| usual_folder(app), Ok)
}

/// Every folder with films, the one for new films first.
fn all_folders(app: &AppHandle) -> Vec<PathBuf> {
    let Folders { now, before } = folders(app);
    let mut all: Vec<PathBuf> = now
        .into_iter()
        .chain(usual_folder(app))
        .chain(before)
        .collect();
    let mut seen = Vec::new();
    all.retain(|dir| {
        let new = !seen.contains(dir);
        seen.push(dir.clone());
        new
    });
    all
}

#[derive(Serialize, Type)]
pub struct FilmFolder {
    pub path: String,
    /// The app chose it itself.
    pub usual: bool,
}

/// Where new films and their exports are kept.
#[tauri::command]
#[specta::specta]
pub fn film_folder(app: AppHandle) -> Result<FilmFolder, ApiError> {
    let path = films_folder(&app)?;
    // It is shown in Windows, also before the first film.
    let _ = std::fs::create_dir_all(&path);
    Ok(FilmFolder {
        path: path.to_string_lossy().into_owned(),
        usual: folders(&app).now.is_none(),
    })
}

/// Keep new films somewhere else; nothing is moved. Without a path it is the
/// usual folder again.
#[tauri::command]
#[specta::specta]
pub async fn film_folder_set(app: AppHandle, path: Option<String>) -> Result<FilmFolder, ApiError> {
    let after = app.clone();
    aside(move || {
        let cannot = |_| fail("folder_refused", "nothing can be saved there");
        let next = path.map(PathBuf::from);
        if let Some(dir) = &next {
            if !dir.is_absolute() {
                return Err(fail("folder_refused", "not a folder"));
            }
            std::fs::create_dir_all(dir).map_err(cannot)?;
            // The only sure way to know that films can be saved there.
            let probe = dir.join(".aerodirector");
            std::fs::write(&probe, b"").map_err(cannot)?;
            let _ = std::fs::remove_file(probe);
            places::trust(&app, [dir.as_path()]);
        }
        let mut folders = folders(&app);
        folders.choose(next);
        let text = serde_json::to_vec(&folders).map_err(|_| fail("internal", "folders"))?;
        let file = folders_file(&app)?;
        file.parent()
            .map_or(Ok(()), std::fs::create_dir_all)
            .and_then(|()| std::fs::write(file, text))
            .map_err(|_| fail("io", "the setting was not saved"))
    })
    .await?;
    film_folder(after)
}

fn known_file(app: &AppHandle) -> Result<PathBuf, ApiError> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join("films.json"))
        .map_err(|_| fail("internal", "config dir"))
}

fn known(app: &AppHandle) -> Vec<PathBuf> {
    known_file(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Remember films that are not in the usual folder.
fn remember(app: &AppHandle, path: &Path) {
    // Only films right in their folders are found without help.
    let place = path.parent().and_then(Path::parent);
    let found = place.is_some_and(|dir| all_folders(app).iter().any(|d| d == dir));
    if found && path.file_name().is_some_and(|name| name == FILE) {
        return;
    }
    let mut all = known(app);
    all.retain(|p| p != path);
    all.insert(0, path.to_path_buf());
    all.truncate(MOST_KNOWN);
    if let (Ok(file), Ok(text)) = (known_file(app), serde_json::to_vec(&all)) {
        let _ = file.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(file, text);
    }
}

fn changed(path: &Path) -> u32 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .and_then(|d| u32::try_from(d.as_secs()).ok())
        .unwrap_or(0)
}

fn entry(app: &AppHandle, path: &Path) -> Option<FilmEntry> {
    let session = places::open(app, path).ok()?;
    let view = session.timeline_view().ok()?;
    let length: i64 = view.clips.iter().map(|c| c.duration.0).sum();
    // The first shot without a title over it says most about the film.
    let shown = view.clips.get(1).or(view.clips.first());
    let picture = shown
        .and_then(|c| {
            let media = session.media_list().iter().find(|m| m.id == c.media_id)?;
            mcp::studio(app).ok()?.picture_near(media, c.source_in)
        })
        .or_else(|| {
            let thumbnails = jobs::thumbnails(session.media_list());
            thumbnails.first().map(|t| PathBuf::from(&t.path))
        })
        .filter(|p| p.is_file());
    // The window asks for its films before the start of the app has opened the
    // folder of the pictures to it.
    if let Some(picture) = &picture {
        let _ = app.asset_protocol_scope().allow_file(picture);
    }
    Some(FilmEntry {
        name: name_of(&session, Some(path)),
        path: path.to_string_lossy().into_owned(),
        shots: u32::try_from(view.clips.len()).unwrap_or(0),
        milliseconds: u32::try_from(length / 705_600).unwrap_or(0),
        changed: changed(path),
        picture: picture.map(|p| p.to_string_lossy().into_owned()),
        moments: moments(app, &session, &view.clips),
    })
}

/// The films of this computer, the last changed first.
#[tauri::command]
#[specta::specta]
pub async fn films(app: AppHandle) -> Result<Vec<FilmEntry>, ApiError> {
    aside(move || {
        let mut paths: Vec<PathBuf> = all_folders(&app)
            .iter()
            .filter_map(|dir| std::fs::read_dir(dir).ok())
            .flatten()
            .filter_map(Result::ok)
            .map(|e| e.path().join(FILE))
            .chain(known(&app))
            .filter(|p| p.is_file())
            .collect();
        paths.sort_by_cached_key(|p| (std::cmp::Reverse(changed(p)), p.clone()));
        paths.dedup();
        paths.truncate(MOST_FILMS);
        Ok(paths.iter().filter_map(|p| entry(&app, p)).collect())
    })
    .await
}

/// A folder name Windows accepts.
pub(crate) fn folder_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect();
    let short: String = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = short.chars().take(60).collect();
    let short = short.trim_matches(['.', ' ']).to_owned();
    if short.is_empty() {
        "Film".into()
    } else {
        short
    }
}

/// The folder the videos come from often says what the film is about.
fn first_name(paths: &[PathBuf]) -> String {
    let folder = paths.first().and_then(|p| {
        if p.is_dir() {
            p.file_name()
        } else {
            p.parent().and_then(Path::file_name)
        }
    });
    folder
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| {
            let camera = n.to_ascii_uppercase();
            // Folders a drone or a card makes itself.
            !(camera.contains("DCIM")
                || camera.contains("MEDIA")
                || camera.starts_with("DJI")
                || camera.starts_with("DRON")
                || n.chars().all(|c| !c.is_alphabetic()))
        })
        .unwrap_or_else(|| "Nový film".into())
}

fn first_video(paths: &[PathBuf]) -> Option<PathBuf> {
    jobs::discover_folders(paths).ok()?.into_iter().next()
}

/// The film keeps the rhythm of the footage: its frame rate up to 30 pictures
/// per second, so that faster footage can be slowed down.
fn film_rate(video: Option<&Path>) -> FrameRate {
    let Some(facts) = video.and_then(|v| aero_media::import::probe_facts(v).ok()) else {
        return FrameRate::Fps29_97;
    };
    let (num, den) = (
        i64::from(facts.frame_rate.num),
        i64::from(facts.frame_rate.den),
    );
    let near = |rate: FrameRate, times: i64| {
        let (n, d) = rate.fps();
        n * den * times == num * d
    };
    for rate in [
        FrameRate::Fps23_976,
        FrameRate::Fps24,
        FrameRate::Fps25,
        FrameRate::Fps29_97,
        FrameRate::Fps30,
    ] {
        if [1, 2, 4].iter().any(|times| near(rate, *times)) {
            return rate;
        }
    }
    FrameRate::Fps29_97
}

/// Start a film and save it at once, so nothing is ever lost.
#[tauri::command]
#[specta::specta]
pub async fn film_new(app: AppHandle, paths: Vec<String>) -> Result<FilmScreen, ApiError> {
    aside(move || {
        let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        places::trust(&app, paths.iter().map(PathBuf::as_path));
        let rate = film_rate(first_video(&paths).as_deref());
        let name = first_name(&paths);
        let films = films_folder(&app)?;
        let cannot = |_| fail("io", "the film could not be saved");
        std::fs::create_dir_all(&films).map_err(cannot)?;
        let base = folder_name(&name);
        let (folder, name) = (1..1000)
            .map(|n| {
                if n == 1 {
                    (films.join(&base), name.clone())
                } else {
                    (films.join(format!("{base} {n}")), format!("{name} {n}"))
                }
            })
            // Creating it is the only sure way to know that it is free.
            .find(|(folder, _)| std::fs::create_dir(folder).is_ok())
            .ok_or_else(|| fail("io", "the film could not be saved"))?;
        let mut session = ProjectSession::new(
            ProjectId(PROJECT_IDS.fetch_add(1, Ordering::Relaxed)),
            rate,
            Resolution {
                width: 1920,
                height: 1080,
            },
        );
        set_name(&mut session, &name);
        aero_studio::own_key(&mut session);
        let path = folder.join(FILE);
        session.save(&path)?;
        show(&app, session, path)
    })
    .await
}

fn show(app: &AppHandle, session: ProjectSession, path: PathBuf) -> Result<FilmScreen, ApiError> {
    allow_videos(app, &session);
    let state = app.state::<AppState>();
    let mut guard = lock(&state)?;
    state.jobs.cancel_all();
    let project = guard.insert(OpenProject {
        epoch: PROJECT_IDS.fetch_add(1, Ordering::Relaxed),
        session,
        path: Some(path),
        dirty: false,
    });
    screen_of(project)
}

#[tauri::command]
#[specta::specta]
pub async fn film_open(app: AppHandle, path: String) -> Result<FilmScreen, ApiError> {
    aside(move || {
        // It is still open, perhaps with work going on: leave it as it is.
        if let Some(project) = lock(&app.state::<AppState>())?
            .as_ref()
            .filter(|p| p.path.as_deref() == Some(Path::new(&path)))
        {
            return screen_of(project);
        }
        let mut session = places::open(&app, Path::new(&path)).map_err(|e| open_error(&path, e))?;
        mcp::studio(&app)?.restore_intros(&mut session);
        let path = PathBuf::from(path);
        remember(&app, &path);
        show(&app, session, path)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn film_screen(app: AppHandle) -> Result<FilmScreen, ApiError> {
    aside(move || {
        with_project(&app.state::<AppState>(), |project| {
            allow_videos(&app, &project.session);
            screen_of(project)
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn film_rename(app: AppHandle, name: String) -> Result<FilmScreen, ApiError> {
    let name: String = name.trim().chars().take(80).collect();
    if name.is_empty() {
        return Err(fail("invalid_edit", "a film needs a name"));
    }
    aside(move || {
        with_project(&app.state::<AppState>(), |project| {
            set_name(&mut project.session, &name);
            autosave(project)?;
            screen_of(project)
        })
    })
    .await
}

// ---- Footage, music and templates

/// The shots found so far. Waits a moment for news, so the interface can ask
/// again and again while something is `pending` or `unpictured`.
#[tauri::command]
#[specta::specta]
pub async fn film_footage(app: AppHandle) -> Result<FootageCards, ApiError> {
    aside(move || {
        let state = app.state::<AppState>();
        let (base, clips) = with_project(&state, |p| {
            Ok((FilmBase::of(&p.session)?, p.session.timeline_view()?.clips))
        })?;
        let seen: BTreeSet<_> = clips.iter().map(|c| c.media_id).collect();
        let studio = mcp::studio(&app)?;
        // What the film shows comes first, so its pictures do not wait for the
        // rest.
        let (used, _): (Vec<_>, Vec<_>) = base
            .media
            .iter()
            .cloned()
            .partition(|m| seen.contains(&m.id));
        studio.look_through(&used);
        let footage = studio.footage(&base.media, PATIENCE);
        Ok(studio.footage_cards(&base, &footage, &clips, PATIENCE))
    })
    .await
}

/// How good the person finds a shot, from 1 (leave it out) to 5.
#[tauri::command]
#[specta::specta]
pub async fn film_rate_shot(app: AppHandle, shot: String, rating: u8) -> Result<(), ApiError> {
    aside(move || {
        let state = app.state::<AppState>();
        let base = with_project(&state, |p| Ok(FilmBase::of(&p.session)?))?;
        let studio = mcp::studio(&app)?;
        let footage = studio.footage(&base.media, Duration::ZERO);
        let found = base
            .shots(&footage.reports)
            .into_iter()
            .find(|s| s.id == shot)
            .ok_or_else(|| fail("unknown_shot", "there is no such shot"))?;
        let old = found.note;
        let note = ShotNote {
            media_id: found.media_id,
            source_in_frame: found.in_frame,
            source_out_frame: found.out_frame,
            rating: rating.clamp(1, 5),
            role: old.as_ref().map_or(ShotRole::Build, |n| n.role),
            subject: old.as_ref().map(|n| n.subject.clone()).unwrap_or_default(),
            moment: old.as_ref().and_then(|n| n.moment),
            note: old.map(|n| n.note).unwrap_or_default(),
        };
        with_project(&state, |project| {
            project.session.note_shots(vec![note])?;
            autosave(project)
        })
    })
    .await
}

#[derive(Serialize, Type)]
pub struct FilmLibrary {
    pub tracks: Vec<TrackCard>,
    pub templates: Vec<TemplateCard>,
    pub intros: Vec<IntroCard>,
    /// Built-in openings the person does not want to see.
    pub hidden_intros: u32,
    /// Kinds of new music.
    pub genres: Vec<GenreCard>,
}

#[derive(Serialize, Type)]
pub struct GenreCard {
    pub id: String,
    pub name: String,
    pub about: String,
    pub tempo: (u32, u32),
    /// Styles that suit it, the best one first.
    pub templates: Vec<String>,
}

fn genre_cards() -> Vec<GenreCard> {
    aero_planner::Genre::all()
        .into_iter()
        .map(|g| GenreCard {
            id: g.id,
            name: g.name,
            about: g.about,
            tempo: g.tempo,
            templates: g.templates,
        })
        .collect()
}

/// The music of the library and the styles. The first time every track is
/// listened to, which takes a while.
#[tauri::command]
#[specta::specta]
pub async fn film_library(app: AppHandle) -> Result<FilmLibrary, ApiError> {
    aside(move || {
        let studio = mcp::studio(&app)?;
        let (intros, hidden) = studio.intro_cards();
        // Without an open film there is only what belongs to all of them.
        let film = with_project(&app.state::<AppState>(), |project| {
            let (film, new) = studio.settle(&mut project.session);
            if new {
                autosave(project)?;
            }
            Ok(film)
        })
        .unwrap_or_default();
        Ok(FilmLibrary {
            tracks: studio.track_cards(film.as_deref()),
            templates: studio.template_cards(),
            intros,
            hidden_intros: u32::try_from(hidden).unwrap_or(0),
            genres: genre_cards(),
        })
    })
    .await
}

/// Put copies of songs into the library. The originals stay as they are.
#[tauri::command]
#[specta::specta]
pub async fn music_add(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>, ApiError> {
    aside(move || {
        let studio = mcp::studio(&app)?;
        paths
            .iter()
            .map(|p| {
                studio
                    .add_music(Path::new(p))
                    .map_err(|e| fail("music_failed", e.to_string()))
            })
            .collect()
    })
    .await
}

// ---- Changes

/// Make the film exactly this. `film.music.file_path` is a name from the
/// library, or the name of the music that already plays. `whole` says that the
/// program changed many shots at once for the person, such as their colours: no
/// shot becomes the person's own work by it, so an AI may go on with them.
#[tauri::command]
#[specta::specta]
pub async fn film_arrange(
    app: AppHandle,
    expected_revision: Rev,
    film: Arrangement,
    whole: bool,
) -> Result<FilmScreen, ApiError> {
    aside(move || arrange(&app, expected_revision, film, whole)).await
}

fn arrange(
    app: &AppHandle,
    expected_revision: Rev,
    mut film: Arrangement,
    whole: bool,
) -> Result<FilmScreen, ApiError> {
    let studio = mcp::studio(app)?;
    with_project(&app.state::<AppState>(), |project| {
        if let Some(music) = &mut film.music {
            let playing = project.session.background_music().map(|m| &m.file_path);
            music.file_path = match playing {
                Some(path) if path.file_name() == music.file_path.file_name() => path.clone(),
                _ => studio
                    .music_path(&music.file_path.to_string_lossy())
                    .map_err(|e| fail("music_failed", e.to_string()))?,
            };
            let _ = app.asset_protocol_scope().allow_file(&music.file_path);
            // Parts of the music come by name, too.
            let known: Vec<PathBuf> = project
                .session
                .background_music()
                .into_iter()
                .flat_map(|m| m.shape.parts.iter().filter_map(|p| p.file_path.clone()))
                .chain([music.file_path.clone()])
                .collect();
            for file in music
                .shape
                .parts
                .iter_mut()
                .filter_map(|p| p.file_path.as_mut())
            {
                *file = place_of(file, &known, |name| studio.music_path(name))?;
            }
        }
        let known: Vec<PathBuf> = project
            .session
            .sounds()
            .iter()
            .map(|s| s.file_path.clone())
            .collect();
        for sound in &mut film.sounds {
            sound.file_path = place_of(&sound.file_path, &known, |name| studio.sound_path(name))?;
        }
        // The person's change first, on a copy: what the program adds to it is
        // not their own work.
        let mut changed = project.session.clone();
        let person = |session: &mut ProjectSession| {
            if whole {
                session.arrange_by_program(expected_revision, &film)
            } else {
                session.arrange(expected_revision, &film)
            }
        };
        person(&mut changed)?;
        let mut result = changed.arrangement()?;
        let before = project.session.arrangement()?;
        let in_lens = studio.begin_in_lens(&changed, &before, &mut result);
        // The music stays as long as the film.
        let fitted = studio.fit_music(&changed, Some(&before), &mut result);
        let revision = if in_lens || fitted {
            project
                .session
                .arrange_by_program(expected_revision, &result)?
        } else {
            person(&mut project.session)?
        };
        if revision != expected_revision {
            autosave(project)?;
        }
        screen_of(project)
    })
}

/// The place of a file that came by its name: what the film uses already, or
/// what is in the library.
fn place_of(
    name: &Path,
    known: &[PathBuf],
    library: impl Fn(&str) -> Result<PathBuf, aero_studio::MusicError>,
) -> Result<PathBuf, ApiError> {
    if let Some(path) = known.iter().find(|p| p.file_name() == name.file_name()) {
        return Ok(path.clone());
    }
    library(&name.to_string_lossy()).map_err(|e| fail("music_failed", e.to_string()))
}

#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum WishedPace {
    Calm,
    Style,
    Fast,
}

#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum WishedEffects {
    None,
    Style,
    Many,
}

/// How much the edit itself is heard.
#[derive(Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum WishedAccents {
    None,
    Style,
    Full,
}

/// What the person wants when no AI directs.
#[derive(Deserialize, Type)]
pub struct FilmWish {
    pub template: String,
    pub seconds: u32,
    pub title: String,
    /// Under the name; without one a small caption, for example the day.
    pub subtitle: String,
    /// What is drawn around the name; nothing leaves it to the style.
    pub title_decor: Option<TitleDecor>,
    /// "auto", "none", "compose" or a file of the library.
    pub music: String,
    pub pace: WishedPace,
    pub effects: WishedEffects,
    /// A name over the last picture; empty for none.
    pub sign_off: String,
    pub accents: WishedAccents,
    /// A ready-made opening, "none", or nothing to keep what the film has.
    pub intro: Option<String>,
    pub outro: Option<String>,
    /// Another number gives another film.
    pub variant: u32,
    /// Also give up shots and titles the person changed.
    pub replace_own: bool,
}

/// Make a whole film without an AI: the measured quality, the person's stars
/// and the style decide.
#[tauri::command]
#[specta::specta]
pub async fn film_make(app: AppHandle, wish: FilmWish) -> Result<FilmScreen, ApiError> {
    aside(move || {
        let state = app.state::<AppState>();
        let studio = mcp::studio(&app)?;
        let title = wish.title.trim().to_owned();
        let subtitle = wish.subtitle.trim().to_owned();
        let edges = EdgeOrder {
            intro: wish.intro,
            outro: wish.outro,
            title: (!title.is_empty()).then(|| title.clone()),
            subtitle: (!subtitle.is_empty()).then(|| subtitle.clone()),
        };
        let rate = with_project(&state, |p| Ok(p.session.sequence_settings().0))?;
        let ready = studio
            .ready_edges(&edges, rate)
            .map_err(|e| fail("make_failed", e))?;
        let (base, own, named) = with_project(&state, |p| {
            let (film, _) = p
                .session
                .arrangement()?
                .without_edges(p.session.media_list());
            Ok((
                FilmBase::of(&p.session)?,
                film.own_work(),
                ready.names(&p.session),
            ))
        })?;
        if own > 0 && !wish.replace_own {
            return Err(fail("own_changes", own.to_string()));
        }
        let footage = studio.footage(&base.media, Duration::from_secs(600));
        let shots = base.shots(&footage.reports);
        let pace = match wish.pace {
            WishedPace::Calm => Pace::Calm,
            WishedPace::Style => Pace::AsTemplate,
            WishedPace::Fast => Pace::Fast,
        };
        let effects = match wish.effects {
            WishedEffects::None => Effects::None,
            WishedEffects::Style => Effects::AsTemplate,
            WishedEffects::Many => Effects::Many,
        };
        let template = studio
            .templates()
            .into_iter()
            .find(|t| t.id == wish.template)
            .ok_or_else(|| fail("make_failed", "unknown template"))?
            .tuned(pace, effects);
        let template = studio.to_taste(template);
        let order = FilmOrder {
            template: TemplateChoice::Own(Box::new(template)),
            seconds: Some(wish.seconds),
            picks: Vec::new(),
            // An opening the person added may show it.
            title: if named { String::new() } else { title },
            subtitle: if named { String::new() } else { subtitle },
            decor: wish.title_decor,
            sign_off: wish.sign_off.trim().to_owned(),
            accents: match wish.accents {
                WishedAccents::None => Some(Accents::None),
                WishedAccents::Style => None,
                WishedAccents::Full => Some(Accents::Full),
            },
            music: match wish.music.as_str() {
                "" | "auto" => MusicChoice::Auto,
                "none" => MusicChoice::Silent,
                "compose" => MusicChoice::Compose,
                file => MusicChoice::Track(file.to_owned()),
            },
            seed: u64::from(wish.variant),
        };
        let plan = studio
            .plan(&order, &base, &shots, false)
            .map_err(|e| fail("make_failed", e))?;
        with_project(&state, |project| {
            let before = Left::of(&project.session)?;
            let revision = ready
                .put_film(&studio, &mut project.session, base.revision, &plan, true)
                .map_err(|e| match e {
                    FilmApplyError::Session(e) => e.into(),
                    FilmApplyError::Film(e) => fail("make_failed", e.to_string()),
                })?;
            if revision != base.revision {
                studio.film_was_left(&before, &mut project.session);
                autosave(project)?;
            }
            allow_videos(&app, &project.session);
            screen_of(project)
        })
    })
    .await
}

/// Put a ready-made opening or closing around the film. Nothing said keeps what
/// is there, "none" takes it away.
#[tauri::command]
#[specta::specta]
pub async fn film_edges(
    app: AppHandle,
    expected_revision: Rev,
    intro: Option<String>,
    outro: Option<String>,
) -> Result<FilmScreen, ApiError> {
    aside(move || {
        let order = EdgeOrder {
            intro,
            outro,
            ..EdgeOrder::default()
        };
        let state = app.state::<AppState>();
        let rate = with_project(&state, |p| Ok(p.session.sequence_settings().0))?;
        let studio = mcp::studio(&app)?;
        let ready = studio
            .ready_edges(&order, rate)
            .map_err(|e| fail("intro_failed", e))?;
        with_project(&state, |project| {
            if ready.put(&studio, &mut project.session, expected_revision)? != expected_revision {
                autosave(project)?;
            }
            allow_videos(&app, &project.session);
            screen_of(project)
        })
    })
    .await
}

/// Titles the person saved for other films.
#[tauri::command]
#[specta::specta]
pub fn own_titles(app: AppHandle) -> Result<Vec<OwnTitle>, ApiError> {
    Ok(mcp::studio(&app)?.own_titles())
}

#[tauri::command]
#[specta::specta]
pub fn own_title_keep(app: AppHandle, title: OwnTitle) -> Result<Vec<OwnTitle>, ApiError> {
    mcp::studio(&app)?
        .keep_title(title)
        .map_err(|e| fail("title_not_saved", e))
}

#[tauri::command]
#[specta::specta]
pub fn own_title_forget(app: AppHandle, text: String) -> Result<Vec<OwnTitle>, ApiError> {
    mcp::studio(&app)?
        .forget_title(&text)
        .map_err(|e| fail("title_not_saved", e))
}

/// Colours that make clips fit together; the film is not changed by it.
#[derive(Serialize, Type)]
pub struct MatchedColours {
    /// The clip the others were brought to.
    pub like: ClipId,
    pub changes: Vec<ClipColours>,
}

#[derive(Serialize, Type)]
pub struct ClipColours {
    pub clip_id: ClipId,
    pub adjust: ColorAdjust,
}

/// How much of the difference between two shots is evened out, in percent.
const MATCH_STRENGTH: u8 = 85;

/// Look at the clips and say which adjustments bring their colours together.
/// Without `clips` all of them, without `like` to the most usual one.
#[tauri::command]
#[specta::specta]
pub async fn film_match_colours(
    app: AppHandle,
    clips: Option<Vec<ClipId>>,
    like: Option<ClipId>,
) -> Result<MatchedColours, ApiError> {
    aside(move || {
        let state = app.state::<AppState>();
        let session = with_project(&state, |p| Ok(p.session.clone()))?;
        let found = mcp::studio(&app)?
            .match_colours(&session, clips.as_deref(), like, MATCH_STRENGTH)
            .map_err(|e| fail("match_failed", e))?;
        Ok(MatchedColours {
            like: found.like,
            changes: found
                .changes
                .into_iter()
                .map(|(clip_id, adjust)| ClipColours { clip_id, adjust })
                .collect(),
        })
    })
    .await
}

pub(crate) fn intro_error(trouble: IntroTrouble) -> ApiError {
    let (code, message) = match trouble {
        IntroTrouble::TooLong => ("intro_too_long", "an opening has at most 30 seconds"),
        IntroTrouble::TooShort => ("intro_too_short", "an opening has at least 1 second"),
        IntroTrouble::Incomplete => ("intro_incomplete", "an opening needs a name"),
        IntroTrouble::Unreadable => ("intro_unreadable", "the video cannot be read"),
        IntroTrouble::Unknown => ("intro_failed", "there is no such opening"),
        IntroTrouble::Disk => ("intro_failed", "the folder cannot be written"),
    };
    fail(code, message)
}

/// Where the open film can be exported to, to become an opening.
#[tauri::command]
#[specta::specta]
pub fn intro_draft(app: AppHandle) -> Result<String, ApiError> {
    let path = mcp::studio(&app)?.intro_draft().map_err(intro_error)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Copy a video into the person's openings and closings. Returns its id.
#[tauri::command]
#[specta::specta]
pub async fn intro_add(
    app: AppHandle,
    path: String,
    about: IntroAbout,
) -> Result<String, ApiError> {
    aside(move || {
        mcp::studio(&app)?
            .add_intro(Path::new(&path), about)
            .map_err(intro_error)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub fn intro_change(app: AppHandle, id: String, about: IntroAbout) -> Result<(), ApiError> {
    mcp::studio(&app)?
        .change_intro(&id, about)
        .map_err(intro_error)
}

/// Delete an own opening, or hide a built-in one. Films keep theirs.
#[tauri::command]
#[specta::specta]
pub fn intro_delete(app: AppHandle, id: String) -> Result<(), ApiError> {
    mcp::studio(&app)?.delete_intro(&id).map_err(intro_error)
}

#[tauri::command]
#[specta::specta]
pub fn intros_restore(app: AppHandle) -> Result<(), ApiError> {
    mcp::studio(&app)?.show_hidden_intros().map_err(intro_error)
}

/// Take back or repeat steps, whoever made them.
#[tauri::command]
#[specta::specta]
pub async fn film_history(app: AppHandle, steps: i32) -> Result<FilmScreen, ApiError> {
    aside(move || {
        with_project(&app.state::<AppState>(), |project| {
            for _ in 0..steps.unsigned_abs() {
                let now = project.session.revision_state();
                if steps < 0 && now.can_undo {
                    project.session.undo(now.revision)?;
                } else if steps > 0 && now.can_redo {
                    project.session.redo(now.revision)?;
                } else {
                    break;
                }
            }
            autosave(project)?;
            screen_of(project)
        })
    })
    .await
}

/// Find videos that were moved: every missing one that lies somewhere in
/// `folder` under its old name and is the same footage. Says how many.
#[tauri::command]
#[specta::specta]
pub async fn film_find_videos(app: AppHandle, folder: String) -> Result<u32, ApiError> {
    aside(move || {
        places::trust(&app, [Path::new(&folder)]);
        let state = app.state::<AppState>();
        let missing: Vec<MediaDescriptor> = with_project(&state, |p| {
            Ok(p.session
                .media_list()
                .iter()
                .filter(|m| !m.original_path.is_file())
                .cloned()
                .collect())
        })?;
        let files = jobs::discover_folders(&[PathBuf::from(folder)])
            .map_err(|_| fail("io", "the folder could not be read"))?;
        let mut found = 0;
        for mut media in missing {
            let Some(file) = files.iter().find(|f| {
                f.file_name() == media.original_path.file_name()
                    && aero_media::import::probe_facts(f).is_ok_and(|facts| {
                        facts.frame_rate == media.frame_rate
                            && facts.frame_count == media.frame_count
                            && facts.width == media.resolution.width
                    })
            }) else {
                continue;
            };
            media.original_path.clone_from(file);
            with_project(&state, |project| {
                project.session.register_media(media)?;
                autosave(project)
            })?;
            found += 1;
        }
        Ok(found)
    })
    .await
}

/// The film exactly as it will be exported, for checking what the live player
/// only comes close to. Empty until it is rendered; ask again.
#[tauri::command]
#[specta::specta]
pub async fn film_exact(app: AppHandle) -> Result<ExactFilm, ApiError> {
    aside(move || {
        let state = app.state::<AppState>();
        let session = with_project(&state, |p| Ok(p.session.clone()))?;
        let video = mcp::studio(&app)?
            .film_video(&session, PATIENCE)
            .map_err(|e| fail("render_failed", e.to_string()))?;
        Ok(match video {
            aero_studio::FilmVideo::Ready(path) => ExactFilm {
                percent: 100,
                path: Some(path.to_string_lossy().into_owned()),
            },
            aero_studio::FilmVideo::Rendering(percent) => ExactFilm {
                percent,
                path: None,
            },
        })
    })
    .await
}

#[derive(Serialize, Type)]
pub struct ExactFilm {
    pub percent: u8,
    pub path: Option<String>,
}

/// Folders the window may show files from.
pub(crate) fn allow_folders(app: &AppHandle) {
    let scope = app.asset_protocol_scope();
    if let Ok(studio) = mcp::studio(app) {
        let own_intros = studio.places().intros.join("own");
        for folder in [
            &studio.places().cache,
            &studio.places().music,
            &own_intros,
            &studio.places().ready,
        ] {
            let _ = std::fs::create_dir_all(folder);
            let _ = scope.allow_directory(folder, true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn films_of_an_earlier_folder_are_not_forgotten() {
        let dir = |name: &str| PathBuf::from(name);
        let mut folders = Folders::default();
        for next in [Some(dir("a")), Some(dir("b")), None, Some(dir("a"))] {
            folders.choose(next);
        }
        assert_eq!(folders.now, Some(dir("a")));
        assert_eq!(folders.before, [dir("b")]);
        for n in 0..40 {
            folders.choose(Some(dir(&n.to_string())));
        }
        assert_eq!(folders.before.len(), MOST_FOLDERS);
        assert_eq!(folders.before.last(), Some(&dir("38")));
    }

    #[test]
    fn a_new_film_is_named_after_its_folder_unless_a_camera_named_it() {
        let name = |path: &str| first_name(&[PathBuf::from(path)]);
        assert_eq!(
            name("D:/Videa/Dovolenka 2026/DJI_0001.MP4"),
            "Dovolenka 2026"
        );
        for folder in ["DCIM", "100MEDIA", "DJI_001", "2026-04-14", "DRON"] {
            assert_eq!(name(&format!("H:/{folder}/a.mp4")), "Nový film");
        }
    }

    #[test]
    fn folder_names_are_safe() {
        assert_eq!(folder_name("Jar: na/dedine?"), "Jar na dedine");
        assert_eq!(folder_name(" ..  "), "Film");
        assert_eq!(folder_name("Kráľova hoľa"), "Kráľova hoľa");
    }
}
