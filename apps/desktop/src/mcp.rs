//! Opt-in local MCP server inside the app (see `aero-mcp`).
//!
//! Off by default. When enabled it listens on 127.0.0.1 only and every request
//! needs the bearer token shown in Settings. AI edits go through the same
//! `ProjectSession` as the UI, are saved like any edit and the UI is told to
//! refresh. Nothing here exposes a path, a command line or a deletion.

use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};

use aero_api::ProjectSession;
use aero_mcp::{Host, HostResult, JobRequest, ServeConfig, serve_http};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio_util::sync::CancellationToken;

use super::{ApiError, AppState, OpenProject, autosave, jobs};

/// Fixed so a client configuration keeps working between runs.
const PORT: u16 = 37411;

#[derive(Clone, Serialize, Deserialize)]
struct Stored {
    enabled: bool,
    token: String,
}

struct Running {
    ct: CancellationToken,
}

#[derive(Default)]
pub struct McpState {
    running: Mutex<Option<Running>>,
    last_error: Mutex<Option<String>>,
}

#[derive(Clone, Serialize, Type)]
pub struct McpStatus {
    pub enabled: bool,
    pub running: bool,
    /// Address to give the AI client, e.g. `http://127.0.0.1:37411/mcp`.
    pub url: String,
    /// Secret the client sends as `Authorization: Bearer <token>`.
    pub token: String,
    pub error: Option<String>,
}

pub(crate) struct DesktopHost {
    project: Arc<Mutex<Option<OpenProject>>>,
    app: AppHandle,
}

impl DesktopHost {
    pub(crate) fn new(app: &AppHandle) -> Self {
        Self {
            project: app.state::<AppState>().project.clone(),
            app: app.clone(),
        }
    }
}

impl Host for DesktopHost {
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult {
        let mut guard = self
            .project
            .lock()
            .map_err(|_| "the project is busy".to_string())?;
        let project = guard.as_mut().ok_or("no project is open")?;
        let outcome = op(&mut project.session)?;
        if outcome.changed {
            autosave(project).map_err(|e| format!("could not save the project: {}", e.code))?;
            let _ = self.app.emit("project-changed", ());
        }
        Ok(outcome)
    }

    fn start_job(&self, request: JobRequest) -> Result<serde_json::Value, String> {
        let id = jobs::mcp_start_job(&self.app, request).map_err(|e| e.code)?;
        Ok(serde_json::json!({ "job_id": id }))
    }

    fn music_files(&self) -> Result<Vec<String>, String> {
        let dir = music_dir(&self.app).map_err(|e| e.message)?;
        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .map_err(|_| "the music library is empty or unreadable".to_string())?
            .filter_map(Result::ok)
            .filter(|e| e.path().is_file())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| is_music_name(n))
            .collect();
        names.sort();
        Ok(names)
    }

    fn store_music(&self, file_name: &str, bytes: Vec<u8>) -> Result<String, String> {
        if file_name.contains(['/', '\\', ':']) || !is_music_name(file_name) {
            return Err("use a plain file name".into());
        }
        let dir = music_dir(&self.app).map_err(|e| e.message)?;
        store_in_library(&dir, file_name, &bytes)
    }

    fn music_path(&self, name: &str) -> Result<String, String> {
        // A plain file name only: no folders, no parent steps, a music extension.
        if name.is_empty()
            || name.contains(['/', '\\', ':'])
            || name == "."
            || name == ".."
            || !is_music_name(name)
        {
            return Err("use a file name from list_music".into());
        }
        let path = music_dir(&self.app).map_err(|e| e.message)?.join(name);
        if !path.is_file() {
            return Err(format!("{name} is not in the music library"));
        }
        Ok(path.to_string_lossy().into_owned())
    }

    fn job_status(&self, job_id: u32) -> Result<serde_json::Value, String> {
        jobs::mcp_job_json(&self.app.state::<AppState>(), job_id).map_err(|e| e.code)
    }

    fn cancel_job(&self, job_id: u32) -> Result<serde_json::Value, String> {
        jobs::mcp_cancel_job(&self.app.state::<AppState>(), job_id).map_err(|e| e.code)?;
        Ok(serde_json::json!({ "job_id": job_id, "cancel_requested": true }))
    }
}

/// Save `bytes` as a new file in the music library. A taken name gets a number;
/// an existing file is never replaced.
pub(crate) fn store_in_library(
    dir: &std::path::Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<String, String> {
    let stem = std::path::Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("track")
        .to_owned();
    let ext = std::path::Path::new(file_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("wav")
        .to_owned();
    for n in 0..1000u32 {
        let name = if n == 0 {
            file_name.to_owned()
        } else {
            format!("{stem}-{n}.{ext}")
        };
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.join(&name))
        {
            Ok(mut file) => {
                use std::io::Write;
                file.write_all(bytes)
                    .map_err(|_| "could not save the track".to_string())?;
                return Ok(name);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("could not save the track".into()),
        }
    }
    Err("too many tracks with that name".into())
}

const MUSIC_EXTENSIONS: [&str; 6] = ["mp3", "wav", "m4a", "flac", "ogg", "aac"];

fn is_music_name(name: &str) -> bool {
    std::path::Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| MUSIC_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// The folder the AI may choose soundtracks from (created on first use).
pub(crate) fn music_dir(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| internal("config dir"))?
        .join("music");
    std::fs::create_dir_all(&dir).map_err(|_| internal("music folder"))?;
    Ok(dir)
}

fn config_path(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| internal("config dir"))?;
    std::fs::create_dir_all(&dir).map_err(|_| internal("config dir"))?;
    Ok(dir.join("mcp.json"))
}

fn internal(what: &str) -> ApiError {
    ApiError {
        code: "mcp_failed".into(),
        message: what.into(),
    }
}

fn new_token() -> Result<String, ApiError> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| internal("no randomness for the token"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn load(app: &AppHandle) -> Result<Stored, ApiError> {
    let path = config_path(app)?;
    if let Some(stored) = std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<Stored>(&text).ok())
        .filter(|s| s.token.len() >= 32)
    {
        return Ok(stored);
    }
    let stored = Stored {
        enabled: false,
        token: new_token()?,
    };
    store(app, &stored)?;
    Ok(stored)
}

fn store(app: &AppHandle, stored: &Stored) -> Result<(), ApiError> {
    let path = config_path(app)?;
    let text = serde_json::to_string_pretty(stored).map_err(|_| internal("config"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|_| internal("config write"))?;
    std::fs::rename(&tmp, &path).map_err(|_| internal("config write"))
}

fn status(mcp: &McpState, stored: &Stored) -> McpStatus {
    McpStatus {
        enabled: stored.enabled,
        running: mcp.running.lock().map(|r| r.is_some()).unwrap_or(false),
        url: format!("http://127.0.0.1:{PORT}/mcp"),
        token: stored.token.clone(),
        error: mcp.last_error.lock().ok().and_then(|e| e.clone()),
    }
}

fn stop(mcp: &McpState) {
    if let Ok(mut running) = mcp.running.lock()
        && let Some(r) = running.take()
    {
        r.ct.cancel();
    }
}

/// Bind the loopback port and serve until stopped.
fn start(app: &AppHandle, mcp: &McpState, token: String) -> Result<(), String> {
    stop(mcp);
    let std_listener = std::net::TcpListener::bind(("127.0.0.1", PORT))
        .map_err(|e| format!("port {PORT} is not available: {e}"))?;
    std_listener
        .set_nonblocking(true)
        .map_err(|e| e.to_string())?;
    let ct = CancellationToken::new();
    let host = Arc::new(DesktopHost::new(app));
    let serve_ct = ct.clone();
    tauri::async_runtime::spawn(async move {
        if let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) {
            let _ = serve_http(host, listener, ServeConfig { token }, serve_ct).await;
        }
    });
    *mcp.running.lock().map_err(|_| "busy".to_string())? = Some(Running { ct });
    Ok(())
}

/// Start the server at launch when the person enabled it earlier.
pub fn start_if_enabled(app: &AppHandle) {
    let mcp = app.state::<McpState>();
    if let Ok(stored) = load(app).inspect_err(|e| {
        if let Ok(mut err) = mcp.last_error.lock() {
            *err = Some(e.message.clone());
        }
    }) && stored.enabled
        && let Err(e) = start(app, &mcp, stored.token)
        && let Ok(mut err) = mcp.last_error.lock()
    {
        *err = Some(e);
    }
}

#[tauri::command]
#[specta::specta]
pub fn mcp_status(app: AppHandle, mcp: State<'_, McpState>) -> Result<McpStatus, ApiError> {
    let stored = load(&app)?;
    Ok(status(&mcp, &stored))
}

#[tauri::command]
#[specta::specta]
pub fn mcp_set_enabled(
    app: AppHandle,
    mcp: State<'_, McpState>,
    enabled: bool,
) -> Result<McpStatus, ApiError> {
    let mut stored = load(&app)?;
    if let Ok(mut err) = mcp.last_error.lock() {
        *err = None;
    }
    if enabled {
        if let Err(e) = start(&app, &mcp, stored.token.clone())
            && let Ok(mut err) = mcp.last_error.lock()
        {
            *err = Some(e);
        }
    } else {
        stop(&mcp);
    }
    stored.enabled = enabled;
    store(&app, &stored)?;
    Ok(status(&mcp, &stored))
}

/// Open the music library folder in Explorer so tracks can be dropped in.
#[tauri::command]
#[specta::specta]
pub fn open_music_folder(app: AppHandle) -> Result<(), ApiError> {
    let dir = music_dir(&app)?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|_| internal("could not open the folder"))
}
