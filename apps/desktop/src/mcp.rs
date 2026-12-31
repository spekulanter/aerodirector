//! Opt-in local MCP server inside the app (see `aero-mcp`).
//!
//! Off by default. When enabled it listens on 127.0.0.1 only and every request
//! needs a bearer token. AI programs get it through `aerodirector --mcp`. AI edits go through the same
//! `ProjectSession` as the UI, are saved like any edit and the UI is told to
//! refresh. Nothing here exposes a path, a command line or a deletion.

use std::{
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use aero_api::ProjectSession;
use aero_mcp::{
    Activity, AppAddress, ExportOrder, Host, HostResult, Ideas, MusicOrder, ServeConfig, serve_http,
};
use aero_studio::{Left, Places, SoundIdea, Studio};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio_util::sync::CancellationToken;

use super::{
    ApiError, AppState, IDENTIFIER, OpenProject, autosave, crew, export, intros, jobs, sounds,
    waiting,
};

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
        let project = guard
            .as_mut()
            .ok_or("no project is open; the person has to open or create one in AeroDirector")?;
        let before = Left::of(&project.session).map_err(|e| e.to_string())?;
        let outcome = op(&mut project.session)?;
        if outcome.changed {
            if let Ok(studio) = studio(&self.app) {
                studio.film_was_left(&before, &mut project.session);
            }
            autosave(project).map_err(|e| format!("could not save the project: {}", e.code))?;
            let _ = self.app.emit("project-changed", ());
        }
        Ok(outcome)
    }

    fn studio(&self) -> Result<Arc<Studio>, String> {
        studio(&self.app).map_err(|e| e.message)
    }

    fn export(&self, order: ExportOrder) -> Result<serde_json::Value, String> {
        let job = export::order(&self.app, order).map_err(|e| e.message)?;
        Ok(serde_json::json!({ "job": job }))
    }

    fn picture(&self, frame: u64) -> Result<String, String> {
        export::picture(&self.app, frame).map_err(|e| e.message)
    }

    fn make_music(&self, order: MusicOrder) -> Result<serde_json::Value, String> {
        if crew::makers(&self.app).music == crew::Who::BuiltIn {
            return Err("no AI makes music here now; use music \"compose\"".into());
        }
        let job = crew::start_music(&self.app, order).map_err(|e| e.message)?;
        Ok(serde_json::json!({ "job": job }))
    }

    fn make_sounds(&self, wanted: Vec<SoundIdea>) -> Result<serde_json::Value, String> {
        if !crew::makers(&self.app).sounds {
            return Err("no AI makes sounds here now; use the library".into());
        }
        let job = sounds::make(&self.app, wanted).map_err(|e| e.message)?;
        Ok(serde_json::json!({ "job": job }))
    }

    fn suggest(&self, ideas: Ideas) -> Result<(), String> {
        sounds::offer(&self.app, ideas).map_err(|e| e.message)
    }

    fn job_status(&self, job: u32) -> Result<serde_json::Value, String> {
        jobs::mcp_job_json(&self.app.state::<AppState>(), job).map_err(|e| e.code)
    }

    fn cancel_job(&self, job: u32) -> Result<serde_json::Value, String> {
        waiting::forget(&self.app, job);
        jobs::mcp_cancel_job(&self.app.state::<AppState>(), job).map_err(|e| e.code)?;
        Ok(serde_json::json!({ "job": job, "cancel_requested": true }))
    }

    fn activity(&self, activity: Activity) {
        if activity.tool == "make_film" && activity.done && activity.ok {
            self.app.state::<crew::CrewState>().film_was_made();
        }
        let _ = self.app.emit("ai-activity", activity);
    }
}

/// Footage analysis, music and film making, shared by the screen and the AI.
#[derive(Default)]
pub struct StudioState(OnceLock<Arc<Studio>>);

pub(crate) fn studio(app: &AppHandle) -> Result<Arc<Studio>, ApiError> {
    let state = app.state::<StudioState>();
    if let Some(studio) = state.0.get() {
        return Ok(studio.clone());
    }
    let places = Places {
        ffmpeg: jobs::ffmpeg_program(),
        cache: app
            .path()
            .app_cache_dir()
            .map_err(|_| internal("cache dir"))?
            .join("studio"),
        music: music_dir(app)?,
        sounds: app
            .path()
            .app_data_dir()
            .map_err(|_| internal("data dir"))?
            .join("sounds"),
        templates: app
            .path()
            .app_config_dir()
            .map_err(|_| internal("config dir"))?
            .join("templates"),
        titles: app
            .path()
            .app_config_dir()
            .map_err(|_| internal("config dir"))?
            .join("titles.json"),
        taste: app
            .path()
            .app_config_dir()
            .map_err(|_| internal("config dir"))?
            .join("taste"),
        intros: app
            .path()
            .app_data_dir()
            .map_err(|_| internal("data dir"))?
            .join("intros"),
        ready: intros::folder(app)?,
    };
    Ok(state
        .0
        .get_or_init(|| Arc::new(Studio::new(places)))
        .clone())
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

pub(crate) fn internal(what: &str) -> ApiError {
    ApiError {
        code: "mcp_failed".into(),
        message: what.into(),
    }
}

pub(crate) fn new_token() -> Result<String, ApiError> {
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

/// `aerodirector --mcp`: what Claude Code, Codex and Claude Desktop start. It
/// passes their calls on to the open app and opens the app when it is closed.
pub fn connect_client() -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    runtime.block_on(aero_mcp::serve_bridge(Arc::new(find_app)))
}

fn answers() -> bool {
    std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], PORT)),
        Duration::from_millis(400),
    )
    .is_ok()
}

/// Open the app the way a click on its icon does. Started directly it would be a
/// part of the AI program: it would hold that program's pipes open, close
/// together with it and, under a packaged one, see another settings folder.
fn start_app() -> Result<(), String> {
    let app = std::env::current_exe().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let mut command = {
        let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        let mut explorer = std::process::Command::new(PathBuf::from(windows).join("explorer.exe"));
        explorer.arg(app);
        explorer
    };
    #[cfg(not(windows))]
    let mut command = std::process::Command::new(app);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|_| "AeroDirector is closed and could not be started".into())
}

fn find_app() -> Result<AppAddress, String> {
    let settings = std::env::var_os("APPDATA")
        .map(|dir| PathBuf::from(dir).join(IDENTIFIER).join("mcp.json"))
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<Stored>(&text).ok())
        .filter(|s| s.enabled)
        .ok_or(
            "The connection is switched off. Ask the person to open AeroDirector and switch on \
             the AI connection in the AI panel, then call again.",
        )?;
    if !answers() {
        start_app()?;
        let until = Instant::now() + Duration::from_secs(20);
        while !answers() {
            if Instant::now() > until {
                return Err("AeroDirector is starting; call again in a moment".into());
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    }
    Ok(AppAddress {
        url: format!("http://127.0.0.1:{PORT}/mcp"),
        token: settings.token,
    })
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
            let _ = serve_http(
                host,
                listener,
                ServeConfig {
                    token,
                    only_looking: false,
                },
                serve_ct,
            )
            .await;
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
