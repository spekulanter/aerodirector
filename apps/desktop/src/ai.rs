//! In-app AI Director (see `aero-ai`).
//!
//! The person supplies an OpenAI-compatible endpoint, model and (optionally) an
//! API key in Settings. A request sends the project's clip list (file names,
//! frames, no paths) and the request text to that endpoint; the model's tool
//! calls run through the same typed tools as the MCP server. Nothing is sent
//! until the person presses Send.

use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use aero_ai::{AiConfig, OpenAiCompatible, run_director};
use aero_mcp::AeroMcp;
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, Manager, State};

use super::{ApiError, mcp::DesktopHost};

#[derive(Default)]
pub struct AiState {
    busy: Mutex<bool>,
    cancel: Arc<AtomicBool>,
}

#[derive(Clone, Serialize, Type)]
pub struct AiSettings {
    pub base_url: String,
    pub model: String,
    /// The key itself never leaves the backend.
    pub has_key: bool,
}

#[derive(Clone, Serialize, Type)]
pub struct AiResult {
    pub reply: String,
    pub tool_calls: u32,
    /// Undoable edits the request added; undo this many to revert it.
    pub edits_made: u32,
}

fn fail(code: &str, message: impl Into<String>) -> ApiError {
    ApiError {
        code: code.into(),
        message: message.into(),
    }
}

fn config_path(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| fail("ai_failed", "config dir"))?;
    std::fs::create_dir_all(&dir).map_err(|_| fail("ai_failed", "config dir"))?;
    Ok(dir.join("ai.json"))
}

fn load(app: &AppHandle) -> Result<Option<AiConfig>, ApiError> {
    let path = config_path(app)?;
    Ok(std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok()))
}

/// The endpoint when it is ready to be used.
pub(crate) fn configured(app: &AppHandle) -> Option<AiConfig> {
    load(app)
        .ok()?
        .filter(|c| !c.base_url.is_empty() && !c.model.is_empty())
}

fn settings_of(config: Option<&AiConfig>) -> AiSettings {
    AiSettings {
        base_url: config.map(|c| c.base_url.clone()).unwrap_or_default(),
        model: config.map(|c| c.model.clone()).unwrap_or_default(),
        has_key: config.is_some_and(|c| !c.api_key.is_empty()),
    }
}

#[tauri::command]
#[specta::specta]
pub fn ai_settings(app: AppHandle) -> Result<AiSettings, ApiError> {
    Ok(settings_of(load(&app)?.as_ref()))
}

/// `api_key`: `None` keeps the stored key, `Some("")` clears it.
#[tauri::command]
#[specta::specta]
pub fn ai_set_settings(
    app: AppHandle,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> Result<AiSettings, ApiError> {
    let previous = load(&app)?;
    let config = AiConfig {
        base_url: base_url.trim().to_owned(),
        model: model.trim().to_owned(),
        api_key: api_key.unwrap_or_else(|| previous.map(|c| c.api_key).unwrap_or_default()),
    };
    let text = serde_json::to_string_pretty(&config).map_err(|_| fail("ai_failed", "config"))?;
    let path = config_path(&app)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|_| fail("ai_failed", "config write"))?;
    std::fs::rename(&tmp, &path).map_err(|_| fail("ai_failed", "config write"))?;
    Ok(settings_of(Some(&config)))
}

/// Run one request. Blocks a worker thread until the model finishes.
#[tauri::command]
#[specta::specta]
pub async fn ai_direct(
    app: AppHandle,
    state: State<'_, AiState>,
    request: String,
) -> Result<AiResult, ApiError> {
    let request = request.trim().to_owned();
    if request.is_empty() {
        return Err(fail("ai_empty", "type what you want the AI to do"));
    }
    let config = load(&app)?
        .filter(|c| !c.base_url.is_empty() && !c.model.is_empty())
        .ok_or_else(|| {
            fail(
                "ai_not_configured",
                "set the AI endpoint and model in Settings",
            )
        })?;
    {
        let mut busy = state.busy.lock().map_err(|_| fail("ai_failed", "busy"))?;
        if *busy {
            return Err(fail("ai_busy", "the AI is already working on a request"));
        }
        *busy = true;
    }
    state.cancel.store(false, Ordering::Release);
    let cancel = state.cancel.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let llm = OpenAiCompatible::new(config)?;
        let mcp = AeroMcp::new(Arc::new(DesktopHost::new(&app)));
        run_director(&llm, &mcp, &request, &cancel)
    })
    .await;
    if let Ok(mut busy) = state.busy.lock() {
        *busy = false;
    }
    match result {
        Ok(Ok(out)) => Ok(AiResult {
            reply: out.reply,
            tool_calls: out.tool_calls,
            edits_made: out.edits_made,
        }),
        Ok(Err(message)) => Err(fail("ai_failed", message)),
        Err(_) => Err(fail("ai_failed", "the AI request stopped unexpectedly")),
    }
}

#[tauri::command]
#[specta::specta]
pub fn ai_cancel(state: State<'_, AiState>) {
    state.cancel.store(true, Ordering::Release);
}
