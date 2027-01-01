#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use aero_api::{
    EditRequest, MediaDescriptor, ProjectSession, Resolution, RevisionState, SessionError,
    TimelineView,
};
use aero_core::{
    history::Rev,
    ids::{MediaId, ProjectId},
    time::FrameRate,
};
use serde::Serialize;
use specta::Type;
use std::{
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{Manager, State};
mod ai;
mod closing;
mod crew;
mod download;
mod eleven;
mod export;
mod film;
mod graphics;
mod intros;
mod jobs;
mod mcp;
mod music_wish;
mod musicgen;
mod places;
mod sounds;
mod taste;
mod update;
mod waiting;
mod waveform;

/// Folder name of the app's settings, the same as in `tauri.conf.json`.
const IDENTIFIER: &str = "studio.aerodirector.desktop";

#[derive(Clone, Debug, Serialize, Type)]
pub struct ApiError {
    pub code: String,
    pub message: String,
}
impl From<SessionError> for ApiError {
    fn from(error: SessionError) -> Self {
        let code = match &error {
            SessionError::StaleRevision { .. } => "stale_revision",
            SessionError::UnknownMedia(_) => "unknown_media",
            SessionError::UnknownFormatVersion(_) => "unknown_format_version",
            SessionError::SourceWindowTooShort { .. } => "source_window_too_short",
            SessionError::Io(io_err) => {
                if io_err.kind() == std::io::ErrorKind::NotFound {
                    "not_found"
                } else {
                    "io"
                }
            }
            SessionError::InvalidSourceRange
            | SessionError::InexactDuration
            | SessionError::InvalidMedia
            | SessionError::InvalidProject(_)
            | SessionError::Batch(_)
            | SessionError::History(_)
            | SessionError::Command(_)
            | SessionError::Protection(_)
            | SessionError::NotATitle(_)
            | SessionError::Note(_)
            | SessionError::ManualOnly => "invalid_edit",
            SessionError::Json(_) => "invalid_project",
        };
        Self {
            code: code.into(),
            message: error.to_string(),
        }
    }
}
/// UNC (`\\server\share\…`, `\\?\UNC\…`) or `//server/share/…` paths.
/// A NotFound here (e.g. Win32 53/67) can mean the host or share is merely
/// unreachable, so it is not proof the project file is gone.
fn is_network_path(path: &str) -> bool {
    is_network_path_with(path, &is_mapped_network_drive)
}

/// Testable core: classifies a path using an injectable drive classifier.
/// Production calls `is_mapped_network_drive`; tests inject a fake.
fn is_network_path_with(path: &str, drive_check: &dyn Fn(&str) -> bool) -> bool {
    let p = path.replace('/', "\\");
    // Case-insensitive check for \\?\UNC\ prefix (Windows accepts any case).
    // Use get(..8) instead of [..8] to avoid panicking when a non-ASCII
    // character straddles byte 8 (not a valid char boundary).
    if p.get(..8)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("\\\\?\\UNC\\"))
    {
        return p.len() > 8;
    }
    // Malformed extended-prefix guard: if the path starts with \\? but the
    // fourth character is NOT \, the path is neither a valid extended-length
    // path (\\?\...) nor a valid UNC path (\\server\...).  Reject it before
    // it can fall through to the UNC check below.
    // Examples: \\??\p.json, \\?中:\p.json, \\?中\p.json.
    if p.starts_with("\\\\?") && p.as_bytes().get(3).is_some_and(|&b| b != b'\\') {
        return false;
    }
    // Strip the Windows extended-length path prefix (\\?\) before further
    // classification.  A path like \\?\Z:\project.json is still a mapped-drive
    // path — the prefix only disables path normalisation, it does not change
    // the drive kind.
    let stripped = p.strip_prefix("\\\\?\\").unwrap_or(&p);
    // Check for UNC paths (\\server\share or //server/share)
    if stripped
        .strip_prefix("\\\\")
        .and_then(|rest| rest.split('\\').next())
        .is_some_and(|server| !server.is_empty())
    {
        return true;
    }
    // Check for mapped network drives (e.g., Z:\ where Z: is a network share)
    drive_check(stripped)
}

/// Pure classifier for Windows drive-query results.
///
/// `drive_type` is the value returned by `GetDriveTypeW`.
/// `wnet_result` is the `WIN32_ERROR` returned by `WNetGetConnectionW`, or
/// `None` when the fallback was not invoked (i.e. `GetDriveTypeW` already
/// returned `DRIVE_REMOTE`).
///
/// Classification rules:
/// - `DRIVE_REMOTE` (4) → connected remote drive → `true`.
/// - Any other `drive_type` + `WNetGetConnectionW` success (0) →
///   connected persistent mapping → `true`.
/// - Any other `drive_type` + `ERROR_CONNECTION_UNAVAIL` (1201) →
///   persistent mapping whose connection is currently unavailable → `true`.
/// - `ERROR_NOT_CONNECTED` (2250) → not a mapped drive → `false`.
/// - Any other error → ambiguous → `false` (conservative).
///
/// Uses inline constant values so the function compiles on all platforms
/// for deterministic unit testing without the `windows-sys` crate.
fn classify_drive_result(drive_type: u32, wnet_result: Option<u32>) -> bool {
    const DRIVE_REMOTE: u32 = 4;
    const ERROR_CONNECTION_UNAVAIL: u32 = 1201;
    if drive_type == DRIVE_REMOTE {
        return true;
    }
    matches!(wnet_result, Some(0) | Some(ERROR_CONNECTION_UNAVAIL))
}

/// Detects whether a path refers to a mapped network drive (Windows-only).
///
/// Uses `GetDriveTypeW` as the primary check. For drives that are not
/// currently connected (e.g. persistent mapped drives whose server is
/// unreachable), `GetDriveTypeW` may not return `DRIVE_REMOTE`. In that
/// case, `WNetGetConnectionW` is consulted as a narrowly scoped fallback:
/// `ERROR_CONNECTION_UNAVAIL` (1201) indicates a persistent disconnected
/// mapping, which is still a network drive. `ERROR_NOT_CONNECTED` (2250)
/// means the drive letter is not a mapped network drive at all.
///
/// On non-Windows platforms, always returns false.
#[cfg(windows)]
#[allow(unsafe_code)]
fn is_mapped_network_drive(path: &str) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::NetworkManagement::WNet::WNetGetConnectionW;
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    use windows_sys::Win32::System::WindowsProgramming::DRIVE_REMOTE;

    let p = path.replace('/', "\\");
    if p.len() < 2 || !p.as_bytes()[1..].starts_with(b":") {
        return false;
    }
    let drive_letter = &p[..2];
    let root = format!("{}\\", drive_letter);

    let wide: Vec<u16> = std::ffi::OsStr::new(&root)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let drive_type = unsafe { GetDriveTypeW(wide.as_ptr()) };
    if drive_type == DRIVE_REMOTE {
        return true;
    }

    // Fallback: GetDriveTypeW did not recognise this as remote.
    // WNetGetConnectionW distinguishes persistent disconnected mappings
    // (ERROR_CONNECTION_UNAVAIL) from ordinary non-network drives
    // (ERROR_NOT_CONNECTED).
    let mut buffer = [0u16; 1024];
    let mut len = buffer.len() as u32;
    let err = unsafe { WNetGetConnectionW(wide.as_ptr(), buffer.as_mut_ptr(), &mut len) };

    classify_drive_result(drive_type, Some(err))
}

#[cfg(not(windows))]
fn is_mapped_network_drive(_path: &str) -> bool {
    false
}

/// project_open failure mapping: a NotFound on a network path is reported as
/// "io" (possibly transient) rather than the definite "not_found".
fn open_error(path: &str, error: SessionError) -> ApiError {
    let mut api = ApiError::from(error);
    if api.code == "not_found" && is_network_path(path) {
        api.code = "io".into();
    }
    api
}
struct OpenProject {
    epoch: u64,
    session: ProjectSession,
    path: Option<PathBuf>,
    dirty: bool,
}
#[derive(Default)]
struct AppState {
    project: std::sync::Arc<Mutex<Option<OpenProject>>>,
    jobs: jobs::Jobs,
}
static PROJECT_IDS: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize, Type)]
pub struct ProjectState {
    pub revision: RevisionState,
    pub timeline: TimelineView,
    pub media: Vec<MediaDescriptor>,
    pub project_path: Option<String>,
    pub dirty: bool,
    pub thumbnails: Vec<jobs::Thumbnail>,
    pub background_music: Option<BackgroundMusicState>,
    pub look: aero_core::model::CreativeLook,
    /// Media whose original file is no longer at its recorded path.
    pub missing_media: Vec<MediaId>,
}

#[derive(Clone, Debug, Serialize, Type)]
pub struct BackgroundMusicState {
    pub file_path: String,
    pub volume_db: f64,
}

fn lock(state: &AppState) -> Result<std::sync::MutexGuard<'_, Option<OpenProject>>, ApiError> {
    state.project.lock().map_err(|e| ApiError {
        code: "internal".into(),
        message: e.to_string(),
    })
}
fn current_mut(
    state: &AppState,
) -> Result<std::sync::MutexGuard<'_, Option<OpenProject>>, ApiError> {
    let guard = lock(state)?;
    if guard.is_none() {
        return Err(ApiError {
            code: "no_project".into(),
            message: "no project is open".into(),
        });
    }
    Ok(guard)
}

#[tauri::command]
#[specta::specta]
fn project_new(
    state: State<'_, AppState>,
    frame_rate: FrameRate,
    width: u32,
    height: u32,
) -> Result<ProjectState, ApiError> {
    let mut guard = lock(&state)?;
    state.jobs.cancel_all();
    *guard = Some(OpenProject {
        epoch: PROJECT_IDS.fetch_add(1, Ordering::Relaxed),
        session: ProjectSession::new(
            ProjectId(PROJECT_IDS.fetch_add(1, Ordering::Relaxed)),
            frame_rate,
            Resolution { width, height },
        ),
        path: None,
        dirty: true,
    });
    drop(guard);
    get_state_inner(&state)
}
#[tauri::command]
#[specta::specta]
fn project_open(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<ProjectState, ApiError> {
    let session = places::open(&app, Path::new(&path)).map_err(|e| open_error(&path, e))?;
    open_session(state, session, path)
}
/// The tests have no window whose folders tell the known servers.
#[cfg(test)]
fn open_saved(state: State<'_, AppState>, path: String) -> Result<ProjectState, ApiError> {
    let session =
        places::open_from(Path::new(&path), Vec::new()).map_err(|e| open_error(&path, e))?;
    open_session(state, session, path)
}
fn open_session(
    state: State<'_, AppState>,
    session: ProjectSession,
    path: String,
) -> Result<ProjectState, ApiError> {
    let mut guard = lock(&state)?;
    state.jobs.cancel_all();
    *guard = Some(OpenProject {
        epoch: PROJECT_IDS.fetch_add(1, Ordering::Relaxed),
        session,
        path: Some(path.into()),
        dirty: false,
    });
    drop(guard);
    get_state_inner(&state)
}
/// Point a missing media entry at a new file. The file must be the same footage
/// (same rate, length and size), so every clip keeps its exact source mapping.
/// Source media is only read, never modified.
#[tauri::command]
#[specta::specta]
fn relink_media(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    media_id: MediaId,
    new_path: String,
) -> Result<ProjectState, ApiError> {
    let new_path = PathBuf::from(new_path);
    places::trust(&app, [new_path.as_path()]);
    let facts = aero_media::import::probe_facts(&new_path).map_err(|_| ApiError {
        code: "relink_unreadable".into(),
        message: "that file could not be read as video".into(),
    })?;
    {
        let mut guard = current_mut(&state)?;
        let project = guard.as_mut().expect("checked above");
        let mut media = project
            .session
            .media_list()
            .iter()
            .find(|m| m.id == media_id)
            .cloned()
            .ok_or_else(|| ApiError {
                code: "unknown_media".into(),
                message: "no such media".into(),
            })?;
        let same = media.frame_rate == facts.frame_rate
            && media.frame_count == facts.frame_count
            && media.resolution.width == facts.width
            && media.resolution.height == facts.height;
        if !same {
            return Err(ApiError {
                code: "relink_mismatch".into(),
                message: "that file is not the same footage (rate, length or size differ)".into(),
            });
        }
        media.original_path = new_path;
        project
            .session
            .register_media(media)
            .map_err(ApiError::from)?;
        autosave(project)?;
    }
    let _ = tauri::Emitter::emit(&app, "project-changed", ());
    get_state_inner(&state)
}
#[tauri::command]
#[specta::specta]
fn project_save(state: State<'_, AppState>) -> Result<(), ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    let path = project.path.as_ref().ok_or_else(|| ApiError {
        code: "path_required".into(),
        message: "project has not been saved; use save_as".into(),
    })?;
    project.session.save(path).map_err(ApiError::from)?;
    project.dirty = false;
    Ok(())
}
#[tauri::command]
#[specta::specta]
fn project_save_as(state: State<'_, AppState>, path: String) -> Result<(), ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    project.session.save(&path).map_err(ApiError::from)?;
    project.path = Some(path.into());
    project.dirty = false;
    Ok(())
}
#[tauri::command]
#[specta::specta]
fn project_close(state: State<'_, AppState>) -> Result<(), ApiError> {
    let mut guard = lock(&state)?;
    state.jobs.cancel_all();
    *guard = None;
    Ok(())
}
#[tauri::command]
#[specta::specta]
fn get_state(state: State<'_, AppState>) -> Result<ProjectState, ApiError> {
    get_state_inner(&state)
}
fn get_state_inner(state: &AppState) -> Result<ProjectState, ApiError> {
    let guard = lock(state)?;
    let project = guard.as_ref().ok_or_else(|| ApiError {
        code: "no_project".into(),
        message: "no project is open".into(),
    })?;
    Ok(ProjectState {
        revision: project.session.revision_state(),
        timeline: project.session.timeline_view().map_err(ApiError::from)?,
        media: project.session.media_list().to_vec(),
        project_path: project
            .path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned()),
        dirty: project.dirty,
        thumbnails: jobs::thumbnails(project.session.media_list()),
        look: project.session.look(),
        missing_media: project
            .session
            .media_list()
            .iter()
            .filter(|m| !m.original_path.is_file())
            .map(|m| m.id)
            .collect(),
        background_music: project
            .session
            .background_music()
            .map(|bgm| BackgroundMusicState {
                file_path: bgm.file_path.to_string_lossy().into_owned(),
                volume_db: bgm.volume_db,
            }),
    })
}
/// Read-only project settings, straight from the open session.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct ProjectSettings {
    /// The sequence's exact rational frame rate (e.g. `"30000/1001"`).
    pub sequence_rate: FrameRate,
}
#[tauri::command]
#[specta::specta]
fn project_settings(state: State<'_, AppState>) -> Result<ProjectSettings, ApiError> {
    let guard = lock(&state)?;
    let project = guard.as_ref().ok_or_else(|| ApiError {
        code: "no_project".into(),
        message: "no project is open".into(),
    })?;
    Ok(ProjectSettings {
        sequence_rate: project.session.sequence_settings().0,
    })
}
fn autosave(project: &mut OpenProject) -> Result<(), ApiError> {
    if let Some(path) = &project.path {
        project.dirty = true;
        project.session.save(path).map_err(ApiError::from)?;
        project.dirty = false;
    } else {
        project.dirty = true;
    }
    Ok(())
}
#[tauri::command]
#[specta::specta]
fn apply_edit(
    state: State<'_, AppState>,
    expected_revision: Rev,
    request: EditRequest,
) -> Result<Rev, ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    let revision = project
        .session
        .apply(expected_revision, request)
        .map_err(ApiError::from)?;
    autosave(project)?;
    Ok(revision)
}
#[tauri::command]
#[specta::specta]
fn apply_batch(
    state: State<'_, AppState>,
    expected_revision: Rev,
    requests: Vec<EditRequest>,
) -> Result<Rev, ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    let revision = project
        .session
        .apply_batch(expected_revision, requests)
        .map_err(ApiError::from)?;
    autosave(project)?;
    Ok(revision)
}
#[tauri::command]
#[specta::specta]
fn undo(state: State<'_, AppState>, expected_revision: Rev) -> Result<Rev, ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    let revision = project
        .session
        .undo(expected_revision)
        .map_err(ApiError::from)?;
    autosave(project)?;
    Ok(revision)
}
#[tauri::command]
#[specta::specta]
fn redo(state: State<'_, AppState>, expected_revision: Rev) -> Result<Rev, ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    let revision = project
        .session
        .redo(expected_revision)
        .map_err(ApiError::from)?;
    autosave(project)?;
    Ok(revision)
}
#[tauri::command]
#[specta::specta]
fn register_media_dev(
    state: State<'_, AppState>,
    descriptor: MediaDescriptor,
) -> Result<(), ApiError> {
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    project
        .session
        .register_media(descriptor)
        .map_err(ApiError::from)?;
    project.dirty = true;
    Ok(())
}

/// Open the containing directory of `path` in the platform file manager,
/// selecting the file where the OS supports it. The path is passed as a
/// process argument — never interpolated into a shell string — so special
/// characters in file names are safe.
#[tauri::command]
#[specta::specta]
fn show_in_folder(path: String) -> Result<(), ApiError> {
    let file_path = std::path::Path::new(&path);
    let parent = file_path.parent().ok_or_else(|| ApiError {
        code: "no_parent".into(),
        message: "export path has no parent directory".into(),
    })?;
    let dir = if parent.as_os_str().is_empty() {
        file_path
    } else {
        parent
    };
    open_in_file_manager(dir);
    Ok(())
}

#[cfg(target_os = "windows")]
fn open_in_file_manager(path: &std::path::Path) {
    use std::process::Command;
    let _ = Command::new("explorer")
        .arg(format!("/select,{}", path.display()))
        .spawn();
}

#[cfg(target_os = "macos")]
fn open_in_file_manager(path: &std::path::Path) {
    use std::process::Command;
    let _ = Command::new("open").arg("-R").arg(path).spawn();
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn open_in_file_manager(path: &std::path::Path) {
    use std::process::Command;
    let _ = Command::new("xdg-open").arg(path).spawn();
}

fn commands() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new().commands(tauri_specta::collect_commands![
        project_new,
        project_open,
        project_save,
        relink_media,
        project_save_as,
        project_close,
        get_state,
        project_settings,
        apply_edit,
        apply_batch,
        undo,
        redo,
        register_media_dev,
        jobs::import_media,
        jobs::render_preview,
        jobs::export_preset,
        jobs::one_tap,
        jobs::one_tap_creative,
        jobs::regenerate_tail,
        jobs::regenerate_unprotected,
        jobs::cancel_job,
        jobs::job_status,
        jobs::reveal_in_explorer,
        show_in_folder,
        musicgen::music_options,
        musicgen::music_settings,
        musicgen::music_set_settings,
        musicgen::generate_music,
        musicgen::cancel_music,
        waveform::music_waveform,
        waveform::media_waveform,
        ai::ai_settings,
        ai::ai_set_settings,
        ai::ai_direct,
        ai::ai_cancel,
        mcp::open_music_folder,
        mcp::mcp_status,
        mcp::mcp_set_enabled,
        film::films,
        film::film_new,
        film::film_open,
        film::film_folder,
        film::film_folder_set,
        waiting::film_waiting,
        film::film_screen,
        film::film_rename,
        film::film_footage,
        film::film_rate_shot,
        film::film_library,
        film::music_add,
        film::film_arrange,
        film::film_make,
        film::film_edges,
        film::film_match_colours,
        film::own_titles,
        film::own_title_keep,
        film::own_title_forget,
        film::intro_draft,
        film::intro_add,
        film::intro_change,
        film::intro_delete,
        film::intros_restore,
        film::film_history,
        film::film_find_videos,
        film::film_exact,
        export::export_plan,
        export::film_export,
        export::film_save_picture,
        crew::crew,
        crew::crew_limits,
        crew::crew_set,
        crew::crew_talk,
        crew::crew_forget,
        crew::crew_ask,
        crew::crew_review,
        crew::crew_stop,
        music_wish::crew_music,
        music_wish::music_bands,
        eleven::eleven_set_key,
        crew::crew_sign_in,
        crew::crew_open,
        sounds::ideas,
        sounds::ideas_drop,
        sounds::idea_use,
        sounds::crew_find_sounds,
        sounds::crew_tune_music,
        sounds::crew_make_sounds,
        sounds::sound_library,
        graphics::graphic_hold,
        sounds::accent_library,
        sounds::sound_add,
        sounds::film_sound,
        closing::app_close,
        intros::intros_fetching,
        intros::intros_fetch,
        intros::intros_stop,
        intros::intro_remove,
        taste::taste_now,
        taste::taste_learn,
        taste::taste_set,
        taste::taste_forget,
        update::about_app,
        update::update_look,
        update::update_fetch,
        update::update_install,
        update::update_automatic,
        update::ffmpeg_install
    ])
}
fn main() {
    // Started by an AI client: no window, only the connection to the app.
    if std::env::args().nth(1).as_deref() == Some("--mcp") {
        if let Err(why) = mcp::connect_client() {
            eprintln!("{why}");
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        // Two copies would write into the same film: a second start only
        // brings the open window to the front.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(AppState::default())
        .manage(mcp::McpState::default())
        .manage(mcp::StudioState::default())
        .manage(ai::AiState::default())
        .manage(crew::CrewState::default())
        .manage(sounds::IdeasState::default())
        .manage(musicgen::MusicState::default())
        .manage(update::UpdateState::default())
        .manage(intros::IntroState::default())
        .manage(waiting::WaitingState::default())
        .manage(closing::ClosingState::default())
        .on_window_event(closing::heard)
        .setup(|app| {
            let root = app.path().app_cache_dir()?.join("jobs");
            std::fs::create_dir_all(&root)?;
            app.asset_protocol_scope().allow_directory(&root, true)?;
            film::allow_folders(app.handle());
            mcp::start_if_enabled(app.handle());
            update::tidy(app.handle());
            intros::begin(app.handle());
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(commands().invoke_handler())
        .run(tauri::generate_context!())
        .expect("run AeroDirector");
}

#[cfg(test)]
mod tests {
    use super::*;
    use aero_core::{
        ids::{ClipId, MediaId},
        source::ExactTime,
        time::{Rational32, SrcTime},
    };
    use tauri::Manager;

    #[test]
    fn the_ai_connection_reads_the_settings_of_this_app() {
        let config = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"),
        )
        .unwrap();
        let config: serde_json::Value = serde_json::from_str(&config).unwrap();
        assert_eq!(config["identifier"], IDENTIFIER);
    }

    #[test]
    fn generated_bindings_match() {
        let generated = super::commands()
            .export_str(
                specta_typescript::Typescript::default()
                    .bigint(specta_typescript::BigIntExportBehavior::Number),
            )
            .expect("export TypeScript bindings");
        // Post-generation formatting: strip trailing whitespace from each line.
        // The specta-typescript generator emits trailing spaces after union
        // separators (e.g., `| ` before doc comments); git diff --check flags
        // these as errors. This cleanup is part of the supported generation
        // mechanism, not a hand-edit.
        let cleaned = generated
            .lines()
            .map(|line| line.trim_end())
            .collect::<Vec<_>>()
            .join("\n");
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("ui/src/bindings.ts");
        if std::env::var_os("AERODIRECTOR_GENERATE_BINDINGS").is_some() {
            std::fs::write(&path, &cleaned).expect("write generated bindings");
        }
        let checked_in = std::fs::read_to_string(path).expect("read checked-in bindings");
        assert_eq!(
            checked_in.replace("\r\n", "\n"),
            cleaned.replace("\r\n", "\n")
        );
    }
    /// Every window but the main one would keep the app running unseen after the
    /// main one is closed, and nobody could open it again.
    #[test]
    fn the_app_has_one_window() {
        let config = std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"),
        )
        .unwrap();
        let config: serde_json::Value = serde_json::from_str(&config).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0]["label"], "main");
    }

    // Registered commands come from the generated bindings (already pinned to
    // `commands()` by `generated_bindings_match`); the ACL manifest and the main
    // capability must grant exactly those, minus the test-only seeding hook.
    #[test]
    fn permissions_match_registered_commands() {
        const DEV_ONLY: &[&str] = &["register_media_dev"];
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let read = |p: &str| std::fs::read_to_string(root.join(p)).expect(p);
        let quoted = |text: &str| -> Vec<String> {
            text.split('"')
                .skip(1)
                .step_by(2)
                .map(String::from)
                .collect()
        };
        let mut registered: Vec<String> = read("ui/src/bindings.ts")
            .split("TAURI_INVOKE(\"")
            .skip(1)
            .filter_map(|t| t.split('"').next().map(String::from))
            .filter(|s| !DEV_ONLY.contains(&s.as_str()))
            .collect();
        registered.sort();
        registered.dedup();
        assert!(
            registered.len() >= 18,
            "bindings parse found {registered:?}"
        );

        let build = read("build.rs");
        let list = build
            .split("APP_COMMANDS: &[&str] = &[")
            .nth(1)
            .expect("list");
        let mut manifest = quoted(list.split("];").next().expect("end"));
        manifest.sort();
        assert_eq!(manifest, registered, "build.rs APP_COMMANDS");

        let mut granted: Vec<String> = quoted(&read("capabilities/main.json"))
            .iter()
            .filter_map(|p| p.strip_prefix("allow-").map(|n| n.replace('-', "_")))
            .collect();
        granted.sort();
        assert_eq!(granted, registered, "capability app permissions");
    }
    #[test]
    fn show_in_folder_extracts_parent_directory() {
        // Normal absolute path: parent is the containing directory.
        let result = show_in_folder("C:\\Users\\demo\\Videos\\export-1080p.mp4".into());
        assert!(result.is_ok(), "absolute path accepted");

        // Relative path with a directory component.
        let result = show_in_folder("output/export.mp4".into());
        assert!(result.is_ok(), "relative path with parent accepted");

        // Bare filename: parent is empty, falls back to the path itself.
        let result = show_in_folder("export.mp4".into());
        assert!(result.is_ok(), "bare filename accepted (opens cwd)");
    }
    #[test]
    fn project_settings_reports_the_actual_rate_across_save_open_and_close() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        let state = app.state::<AppState>();
        assert_eq!(
            project_settings(state.clone()).unwrap_err().code,
            "no_project"
        );
        let dir = std::env::temp_dir().join(format!(
            "aero-settings-{}",
            PROJECT_IDS.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        for rate in [FrameRate::Fps48, FrameRate::Fps24, FrameRate::Fps29_97] {
            project_new(state.clone(), rate, 1920, 1080).unwrap();
            let revision = get_state(state.clone()).unwrap().revision;
            assert_eq!(project_settings(state.clone()).unwrap().sequence_rate, rate);
            let path = dir.join(format!("{}.json", rate.fps().0));
            let path = path.to_string_lossy().into_owned();
            project_save_as(state.clone(), path.clone()).unwrap();
            project_close(state.clone()).unwrap();
            assert_eq!(
                project_settings(state.clone()).unwrap_err().code,
                "no_project"
            );
            open_saved(state.clone(), path).unwrap();
            // Reads the opened session's rate with no clips; never mutates.
            assert_eq!(project_settings(state.clone()).unwrap().sequence_rate, rate);
            assert_eq!(get_state(state.clone()).unwrap().revision, revision);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn command_reopen_preserves_timeline_and_revision() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        let state_handle = app.state::<AppState>();
        project_new(state_handle.clone(), FrameRate::Fps29_97, 3840, 2160).unwrap();
        register_media_dev(
            state_handle.clone(),
            MediaDescriptor {
                id: MediaId(1),
                original_path: "dev.mp4".into(),
                proxy_path: None,
                frame_rate: Rational32::new(30_000, 1001),
                time_base: Rational32::new(1, 30_000),
                frame_count: 300,
                duration: SrcTime::new(300_000, Rational32::new(1, 30_000)),
                resolution: Resolution {
                    width: 3840,
                    height: 2160,
                },
                has_audio: true,
                dji_summary: None,
                filmed_on: None,
                srt_path: None,
                role: Default::default(),
            },
        )
        .unwrap();
        apply_edit(
            state_handle.clone(),
            Rev(0),
            EditRequest::Append {
                clip_id: ClipId(2),
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 1).unwrap(),
                source_out: ExactTime::new(1001, 1000).unwrap(),
            },
        )
        .unwrap();
        apply_edit(
            state_handle.clone(),
            Rev(1),
            EditRequest::Split {
                clip_id: ClipId(2),
                at: aero_core::time::SeqTime(FrameRate::Fps29_97.frame_flicks()),
                right_clip_id: ClipId(3),
            },
        )
        .unwrap();
        undo(state_handle.clone(), Rev(2)).unwrap();
        let before = get_state(state_handle.clone()).unwrap();
        assert_eq!(before.revision.revision, Rev(3));
        let dir = std::env::temp_dir().join(format!(
            "aero-host-{}",
            PROJECT_IDS.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("project.json");
        project_save_as(state_handle.clone(), path.to_string_lossy().into_owned()).unwrap();
        project_close(state_handle.clone()).unwrap();
        open_saved(state_handle, path.to_string_lossy().into_owned()).unwrap();
        let after = get_state(app.state::<AppState>()).unwrap();
        assert_eq!(before.timeline, after.timeline);
        assert_eq!(
            after.revision,
            RevisionState {
                revision: Rev(0),
                can_undo: false,
                can_redo: false,
            }
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn api_error_maps_not_found_io_to_not_found_code() {
        let io_err = std::io::Error::new(std::io::ErrorKind::NotFound, "no such file");
        let api_err = ApiError::from(SessionError::Io(io_err));
        assert_eq!(api_err.code, "not_found");
        assert!(api_err.message.contains("no such file"));
    }

    #[test]
    fn api_error_maps_permission_denied_io_to_io_code() {
        let io_err = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "access denied");
        let api_err = ApiError::from(SessionError::Io(io_err));
        assert_eq!(api_err.code, "io");
    }

    #[test]
    fn api_error_maps_other_io_kinds_to_io_code() {
        for kind in [
            std::io::ErrorKind::ConnectionRefused,
            std::io::ErrorKind::TimedOut,
            std::io::ErrorKind::Interrupted,
        ] {
            let io_err = std::io::Error::new(kind, "transient");
            let api_err = ApiError::from(SessionError::Io(io_err));
            assert_eq!(api_err.code, "io", "kind {kind:?} should map to io");
        }
    }

    #[test]
    fn project_open_nonexistent_path_returns_not_found() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        let state = app.state::<AppState>();
        let err = open_saved(state, "/nonexistent/path/that/does/not/exist.json".into())
            .err()
            .expect("open must fail");
        assert_eq!(err.code, "not_found");
    }

    #[test]
    fn network_path_detection() {
        for p in [
            r"\\server\share\p.json",
            "//server/share/p.json",
            r"\\?\UNC\server\share\p.json",
        ] {
            assert!(is_network_path(p), "{p}");
        }
        for p in [
            "/nonexistent/p.json",
            r"C:\p.json",
            r"\\?\C:\p.json",
            r"\\",
            "",
        ] {
            assert!(!is_network_path(p), "{p}");
        }
    }

    #[test]
    fn mapped_drive_detection_non_drive_paths() {
        // Non-drive paths (no colon at position 1) should never be detected as mapped drives
        for p in [
            "/unix/path.json",
            r"\\server\share\p.json",
            r"\\?\UNC\server\share\p.json",
            "",
            r"\\",
        ] {
            assert!(!is_mapped_network_drive(p), "non-drive path: {p}");
        }
    }

    #[test]
    fn mapped_drive_detection_local_drive_not_network() {
        // Local fixed drives (C:, D:, etc.) must never be classified as network drives.
        // On non-Windows, is_mapped_network_drive is a stub returning false.
        // On Windows, GetDriveTypeW returns DRIVE_FIXED (3) for local drives, not DRIVE_REMOTE (4).
        for p in [r"C:\p.json", r"D:\project\file.json"] {
            assert!(
                !is_mapped_network_drive(p),
                "local drive should not be network: {p}"
            );
        }
        // On non-Windows, any drive letter returns false (stub implementation)
        #[cfg(not(windows))]
        for p in [r"Z:\p.json", r"X:\", r"Y:\project.json"] {
            assert!(
                !is_mapped_network_drive(p),
                "non-windows stub should return false: {p}"
            );
        }
    }

    #[test]
    fn extended_length_prefix_does_not_bypass_mapped_drive_check() {
        // Regression: \\?\Z:\project.json must NOT be short-circuited to "not network".
        // The \\?\ prefix is a Windows extended-length path marker; it does not change
        // the drive kind.  After stripping, Z:\project.json reaches the drive check.
        //
        // Inject a fake drive classifier that returns true ONLY for Z: so the
        // test is platform-independent and actually fails on the pre-fix base
        // (which short-circuited \\?\ before reaching the drive check).
        // Restricting to Z: ensures negative assertions for C:/D: are meaningful
        // (a classifier that accepts every drive letter would make them trivially false).
        let fake_drive_check = |path: &str| -> bool {
            let p = path.replace('/', "\\");
            p.len() >= 2
                && p.as_bytes()[1..].starts_with(b":")
                && p.bytes().next().is_some_and(|b| b == b'Z' || b == b'z')
        };

        // \\?\Z:\... must reach the drive classifier and return true (same as Z:\...)
        assert!(
            is_network_path_with(r"\\?\Z:\project.json", &fake_drive_check),
            "extended-length prefix must not bypass mapped-drive classification"
        );
        assert!(
            is_network_path_with(r"Z:\project.json", &fake_drive_check),
            "plain Z:\\ path must be classified as network"
        );
        // Local drive with extended-length prefix stays non-network
        assert!(!is_network_path_with(r"\\?\C:\p.json", &fake_drive_check));
        assert!(!is_network_path_with(
            r"\\?\D:\project\file.json",
            &fake_drive_check
        ));
        // UNC under extended-length prefix still detected (no drive check needed)
        assert!(is_network_path(r"\\?\UNC\server\share\p.json"));
        // Case-insensitive UNC prefix (Windows accepts any case)
        assert!(
            is_network_path(r"\\?\unc\server\share\p.json"),
            "lowercase unc must be recognized as UNC"
        );
        assert!(
            is_network_path(r"\\?\Unc\server\share\p.json"),
            "mixed-case Unc must be recognized as UNC"
        );
        // Malformed extended drive prefixes: drive_check must reject gracefully
        // (non-ASCII byte at position 0, non-letter at position 0, extra letter before colon).
        assert!(!is_network_path_with(r"\\?中:\p.json", &fake_drive_check));
        assert!(!is_network_path_with(r"\\??\p.json", &fake_drive_check));
        assert!(!is_network_path_with(r"\\?\AB:\p.json", &fake_drive_check));
        assert!(!is_network_path_with("", &fake_drive_check));
    }

    #[test]
    fn malformed_extended_prefixes_are_not_network() {
        // Regression: malformed \\?\-like prefixes must not fall through to
        // generic UNC classification.  Production is_network_path (which uses
        // the real is_mapped_network_drive stub on non-Windows) must reject
        // all of these as non-network.
        //
        // \\??\p.json — double-question-mark, not a valid extended prefix.
        // After stripping \\?\, remainder is ?\p.json — not UNC, not a drive.
        assert!(!is_network_path(r"\\??\p.json"));
        // \\?e<TAB>a — fourth byte is 'e' not '\', so \\?\ strip does not match.
        // Full path does not start with \\ either (byte[2] is '?'), so UNC check fails.
        assert!(!is_network_path("\\?e\ta"));
        // \\?eile — same: fourth byte is 'e', no \\?\ match, no UNC match.
        assert!(!is_network_path(r"\\?eile"));
        // \\?中:\p.json — non-ASCII at position 3, no prefix match.
        assert!(!is_network_path(r"\\?中:\p.json"));
        // \\?\AB:\p.json — two letters before colon, not a valid drive.
        assert!(!is_network_path(r"\\?\AB:\p.json"));
        // Empty string
        assert!(!is_network_path(""));
    }

    #[test]
    fn valid_extended_and_ordinary_paths_still_classified_correctly() {
        // Ensure the malformed-prefix fix does not break legitimate paths.
        //
        // Ordinary UNC
        assert!(is_network_path(r"\\server\share\file.txt"));
        assert!(is_network_path(r"//server/share/file.txt"));
        // Valid extended mapped drive (Z: is a mapped drive on Windows)
        // On non-Windows, is_mapped_network_drive is a stub returning false,
        // so \\?\Z:\... reaches the stub and returns false — that is expected.
        // The injectable-classifier test above covers the Windows behaviour.
        //
        // Valid extended UNC
        assert!(is_network_path(r"\\?\UNC\server\share\file.txt"));
        // Case-insensitive extended UNC (Windows accepts any case)
        assert!(is_network_path(r"\\?\unc\server\share\file.txt"));
        assert!(is_network_path(r"\\?\Unc\server\share\file.txt"));
        // Extended local path — not network
        assert!(!is_network_path(r"\\?\C:\file.txt"));
        assert!(!is_network_path(r"\\?\D:\project\file.txt"));
        // Forward-slash variants
        assert!(is_network_path("//server/share"));
        assert!(!is_network_path("C:/file.txt"));
    }

    #[test]
    fn non_ascii_byte_boundary_does_not_panic() {
        // Regression: a multibyte UTF-8 character straddling byte 8 must not
        // panic the UNC prefix check.  In `\\?\UNC中`, the character 中
        // (U+4E2D, UTF-8: E4 B8 AD) starts at byte 7, so byte 8 falls inside
        // the character — p[..8] would panic, p.get(..8) returns None.
        assert!(!is_network_path(r"\\?\UNC中"));
        // Non-ASCII at other prefix positions must also be safe
        assert!(!is_network_path(r"\\?中\p.json"));
    }

    #[test]
    fn open_error_extended_length_local_path_stays_not_found() {
        let nf = || SessionError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, "gone"));
        // \\?\C:\... is a local path — not_found must NOT be downgraded
        assert_eq!(open_error(r"\\?\C:\gone\p.json", nf()).code, "not_found");
    }

    #[test]
    fn classify_drive_result_connected_remote() {
        // GetDriveTypeW returns DRIVE_REMOTE (4) → network, regardless of wnet_result.
        assert!(classify_drive_result(4, None));
        assert!(classify_drive_result(4, Some(0)));
        assert!(classify_drive_result(4, Some(2250)));
    }

    #[test]
    fn classify_drive_result_persistent_disconnected() {
        // GetDriveTypeW returned non-remote (e.g. DRIVE_UNKNOWN=0 or DRIVE_NO_ROOT_DIR=1),
        // but WNetGetConnectionW returned ERROR_CONNECTION_UNAVAIL (1201) → persistent
        // disconnected mapping → still a network drive.
        assert!(classify_drive_result(0, Some(1201)));
        assert!(classify_drive_result(1, Some(1201)));
        assert!(classify_drive_result(2, Some(1201)));
        assert!(classify_drive_result(3, Some(1201)));
    }

    #[test]
    fn classify_drive_result_unmapped_local() {
        // ERROR_NOT_CONNECTED (2250) → drive letter is not a mapped network drive.
        assert!(!classify_drive_result(3, Some(2250)));
        assert!(!classify_drive_result(0, Some(2250)));
        assert!(!classify_drive_result(1, Some(2250)));
    }

    #[test]
    fn classify_drive_result_ambiguous_errors_are_conservative() {
        // Any unrecognised error code → conservative false (not network).
        assert!(!classify_drive_result(3, Some(9999)));
        assert!(!classify_drive_result(0, Some(53)));
        assert!(!classify_drive_result(2, Some(67)));
        // No fallback invoked and not DRIVE_REMOTE → false.
        assert!(!classify_drive_result(3, None));
        assert!(!classify_drive_result(0, None));
    }

    #[test]
    fn classify_drive_result_connected_via_wnet_success() {
        // GetDriveTypeW did not return DRIVE_REMOTE, but WNetGetConnectionW
        // returned ERROR_SUCCESS (0) → connected mapped drive → network.
        assert!(classify_drive_result(0, Some(0)));
        assert!(classify_drive_result(3, Some(0)));
    }

    #[test]
    fn open_error_unavailable_network_path_is_io_not_not_found() {
        let nf = || {
            SessionError::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "bad netpath",
            ))
        };
        let err = open_error(r"\\offline-host\share\p.json", nf());
        assert_eq!(err.code, "io");
        assert!(err.message.contains("bad netpath"));
        // truly missing local paths stay definite
        assert_eq!(open_error("/nonexistent/p.json", nf()).code, "not_found");
        assert_eq!(open_error(r"C:\gone\p.json", nf()).code, "not_found");
    }

    #[test]
    fn project_open_unavailable_unc_path_is_not_definitely_missing() {
        let app = tauri::test::mock_app();
        app.manage(AppState::default());
        let state = app.state::<AppState>();
        let err = open_saved(state, r"\\aero-offline-host.invalid\share\p.json".into())
            .err()
            .expect("open must fail");
        assert_ne!(err.code, "not_found");
    }
}
