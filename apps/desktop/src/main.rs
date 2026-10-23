#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use aero_api::{
    EditRequest, MediaDescriptor, ProjectSession, Resolution, RevisionState, SessionError,
    TimelineView,
};
use aero_core::{history::Rev, ids::ProjectId, time::FrameRate};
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
            SessionError::Io(_) => "io",
            SessionError::InvalidSourceRange
            | SessionError::InexactDuration
            | SessionError::InvalidMedia
            | SessionError::InvalidProject(_)
            | SessionError::Batch(_)
            | SessionError::History(_)
            | SessionError::Command(_)
            | SessionError::Protection(_)
            | SessionError::ManualOnly => "invalid_edit",
            SessionError::Json(_) => "invalid_project",
        };
        Self {
            code: code.into(),
            message: error.to_string(),
        }
    }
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
    let session = ProjectSession::open(&path).map_err(ApiError::from)?;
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
/// Open the containing folder of a source media file in Explorer, selecting it.
/// Uses SHOpenFolderAndSelectItems to avoid explorer.exe command-line quoting
/// issues with paths containing spaces. Returns an error on failure.
#[tauri::command]
#[specta::specta]
fn reveal_source_file(path: String) -> Result<(), ApiError> {
    if path.is_empty() {
        return Err(ApiError {
            code: "reveal_failed".into(),
            message: "empty path".into(),
        });
    }
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    #[link(name = "shell32")]
    extern "system" {
        fn SHParseDisplayName(
            pszName: *const u16,
            pbc: *mut std::ffi::c_void,
            ppidl: *mut *mut std::ffi::c_void,
            sfgaoIn: u32,
            psfgaoOut: *mut u32,
        ) -> i32;
        fn SHOpenFolderAndSelectItems(
            pidlFolder: *const std::ffi::c_void,
            cidl: u32,
            apidl: *const *const std::ffi::c_void,
            dwFlags: u32,
        ) -> i32;
        fn ILClone(pidl: *const std::ffi::c_void) -> *mut std::ffi::c_void;
        fn ILRemoveLastID(pidl: *mut std::ffi::c_void) -> bool;
        fn ILFindLastID(pidl: *const std::ffi::c_void) -> *const std::ffi::c_void;
    }
    #[link(name = "ole32")]
    extern "system" {
        fn CoTaskMemFree(pv: *mut std::ffi::c_void);
    }
    let wide: Vec<u16> = OsStr::new(&path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let mut file_pidl: *mut std::ffi::c_void = ptr::null_mut();
        let hr = SHParseDisplayName(
            wide.as_ptr(),
            ptr::null_mut(),
            &mut file_pidl,
            0,
            ptr::null_mut(),
        );
        if hr < 0 || file_pidl.is_null() {
            return Err(ApiError {
                code: "reveal_failed".into(),
                message: format!("SHParseDisplayName failed: 0x{:08x}", hr as u32),
            });
        }
        let mut parent_pidl = ILClone(file_pidl);
        if parent_pidl.is_null() || !ILRemoveLastID(parent_pidl) {
            CoTaskMemFree(file_pidl);
            if !parent_pidl.is_null() {
                CoTaskMemFree(parent_pidl);
            }
            return Err(ApiError {
                code: "reveal_failed".into(),
                message: "failed to derive parent folder PIDL".into(),
            });
        }
        let child_ptr = ILFindLastID(file_pidl);
        let apidl = [child_ptr];
        let hr = SHOpenFolderAndSelectItems(parent_pidl, 1, apidl.as_ptr(), 0);
        CoTaskMemFree(file_pidl);
        CoTaskMemFree(parent_pidl);
        if hr < 0 {
            Err(ApiError {
                code: "reveal_failed".into(),
                message: format!("SHOpenFolderAndSelectItems failed: 0x{:08x}", hr as u32),
            })
        } else {
            Ok(())
        }
    }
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
        jobs::import_media,
        jobs::render_preview,
        jobs::export_preset,
        jobs::one_tap,
        jobs::regenerate_tail,
        jobs::regenerate_unprotected,
        jobs::cancel_job,
        jobs::job_status,
        reveal_source_file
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
}
