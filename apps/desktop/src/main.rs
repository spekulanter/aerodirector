#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use aero_api::{
    EditRequest, MediaDescriptor, ProjectSession, RelinkIdentity, Resolution, RevisionState,
    SessionError, TimelineView,
};
use aero_core::{history::Rev, ids::MediaId, ids::ProjectId, time::FrameRate};
use serde::Serialize;
use specta::Type;
use std::{
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{Manager, State};
mod jobs;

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
            | SessionError::ManualOnly => "invalid_edit",
            SessionError::RelinkMismatch { .. } => "relink_mismatch",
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
    let p = path.replace('/', "\\");
    if let Some(r) = p.strip_prefix("\\\\?\\UNC\\") {
        return !r.is_empty();
    }
    if p.starts_with("\\\\?\\") {
        return false;
    }
    p.strip_prefix("\\\\")
        .and_then(|rest| rest.split('\\').next())
        .is_some_and(|server| !server.is_empty())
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
fn project_open(state: State<'_, AppState>, path: String) -> Result<ProjectState, ApiError> {
    let session = ProjectSession::open(&path).map_err(|e| open_error(&path, e))?;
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

/// Relink a moved source file: probe the candidate, validate its identity
/// against the stored media descriptor, and update the project path.
#[tauri::command]
#[specta::specta]
fn media_relink(
    state: State<'_, AppState>,
    media_id: MediaId,
    new_path: String,
) -> Result<(), ApiError> {
    let new_path_buf = PathBuf::from(&new_path);
    if !new_path_buf.exists() {
        return Err(ApiError {
            code: "not_found".into(),
            message: format!("candidate file not found: {new_path}"),
        });
    }
    let facts = aero_media::import::probe_file(&new_path_buf).map_err(|e| ApiError {
        code: "probe_failed".into(),
        message: format!("failed to probe candidate: {e}"),
    })?;
    let candidate = RelinkIdentity {
        frame_rate: facts.frame_rate,
        time_base: facts.time_base,
        frame_count: facts.frame_count,
        duration: facts.duration,
        resolution: Resolution {
            width: facts.width,
            height: facts.height,
        },
        has_audio: facts.has_audio,
    };
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    project
        .session
        .relink_media(media_id, new_path_buf, candidate)
        .map_err(ApiError::from)?;
    project.dirty = true;
    autosave(project)?;
    Ok(())
}

/// Check which media files exist on disk. Returns a map of media_id -> exists.
#[tauri::command]
#[specta::specta]
fn media_check_exist(
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<String, bool>, ApiError> {
    let guard = lock(&state)?;
    let project = guard.as_ref().ok_or_else(|| ApiError {
        code: "no_project".into(),
        message: "no project is open".into(),
    })?;
    let mut result = std::collections::HashMap::new();
    for descriptor in project.session.media_list() {
        let exists = descriptor.original_path.exists();
        result.insert(descriptor.id.to_string(), exists);
    }
    Ok(result)
}

/// Batch relink multiple missing media files by searching a directory for matching filenames.
/// Returns a map of media_id -> result ("success", "not_found_in_dir", "probe_failed", "mismatch", "error").
#[tauri::command]
#[specta::specta]
fn media_batch_relink(
    state: State<'_, AppState>,
    directory: String,
    media_ids: Vec<String>,
) -> Result<std::collections::HashMap<String, String>, ApiError> {
    let dir_path = PathBuf::from(&directory);
    if !dir_path.is_dir() {
        return Err(ApiError {
            code: "invalid_directory".into(),
            message: format!("directory not found: {directory}"),
        });
    }

    let mut results = std::collections::HashMap::new();
    let mut guard = current_mut(&state)?;
    let project = guard.as_mut().expect("checked above");
    let descriptors = project.session.media_list();

    for media_id_str in &media_ids {
        let media_id = match media_id_str.parse::<aero_core::ids::MediaId>() {
            Ok(id) => id,
            Err(_) => {
                results.insert(media_id_str.clone(), "error".to_string());
                continue;
            }
        };

        let descriptor = match descriptors.iter().find(|d| d.id == media_id) {
            Some(d) => d,
            None => {
                results.insert(media_id_str.clone(), "error".to_string());
                continue;
            }
        };

        let original_filename = descriptor
            .original_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("");

        if original_filename.is_empty() {
            results.insert(media_id_str.clone(), "error".to_string());
            continue;
        }

        let candidate_path = dir_path.join(original_filename);
        if !candidate_path.exists() {
            results.insert(media_id_str.clone(), "not_found_in_dir".to_string());
            continue;
        }

        let facts = match aero_media::import::probe_file(&candidate_path) {
            Ok(f) => f,
            Err(_) => {
                results.insert(media_id_str.clone(), "probe_failed".to_string());
                continue;
            }
        };

        let candidate = RelinkIdentity {
            frame_rate: facts.frame_rate,
            time_base: facts.time_base,
            frame_count: facts.frame_count,
            duration: facts.duration,
            resolution: Resolution {
                width: facts.width,
                height: facts.height,
            },
            has_audio: facts.has_audio,
        };

        match project
            .session
            .relink_media(media_id, candidate_path, candidate)
        {
            Ok(()) => {
                results.insert(media_id_str.clone(), "success".to_string());
            }
            Err(aero_api::SessionError::RelinkMismatch { .. }) => {
                results.insert(media_id_str.clone(), "mismatch".to_string());
            }
            Err(_) => {
                results.insert(media_id_str.clone(), "error".to_string());
            }
        }
    }

    project.dirty = true;
    autosave(project)?;
    Ok(results)
}

fn commands() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new().commands(tauri_specta::collect_commands![
        project_new,
        project_open,
        project_save,
        project_save_as,
        project_close,
        get_state,
        project_settings,
        apply_edit,
        apply_batch,
        undo,
        redo,
        register_media_dev,
        media_relink,
        media_check_exist,
        media_batch_relink,
        jobs::import_media,
        jobs::render_preview,
        jobs::export_preset,
        jobs::one_tap,
        jobs::regenerate_tail,
        jobs::regenerate_unprotected,
        jobs::cancel_job,
        jobs::job_status,
        jobs::reveal_in_explorer
    ])
}
fn main() {
    tauri::Builder::default()
        .manage(AppState::default())
        .setup(|app| {
            let root = app.path().app_cache_dir()?.join("jobs");
            std::fs::create_dir_all(&root)?;
            app.asset_protocol_scope().allow_directory(&root, true)?;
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
    fn generated_bindings_match() {
        let generated = super::commands()
            .export_str(specta_typescript::Typescript::default())
            .expect("export TypeScript bindings");
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("ui/src/bindings.ts");
        if std::env::var_os("AERODIRECTOR_GENERATE_BINDINGS").is_some() {
            std::fs::write(&path, &generated).expect("write generated bindings");
        }
        let checked_in = std::fs::read_to_string(path).expect("read checked-in bindings");
        assert_eq!(
            checked_in.replace("\r\n", "\n"),
            generated.replace("\r\n", "\n")
        );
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
            project_open(state.clone(), path).unwrap();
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
                srt_path: None,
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
        project_open(state_handle, path.to_string_lossy().into_owned()).unwrap();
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
        let err = project_open(state, "/nonexistent/path/that/does/not/exist.json".into())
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
        let err = project_open(state, r"\\aero-offline-host.invalid\share\p.json".into())
            .err()
            .expect("open must fail");
        assert_ne!(err.code, "not_found");
    }
}
