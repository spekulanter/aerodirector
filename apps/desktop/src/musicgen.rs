//! Music generation: what this computer can run, and the "generate music for
//! this video" action. Only a short text description and a length ever leave
//! the computer, and only to the service the person chose.

use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use aero_api::EditRequest;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Emitter, Manager, State};

use super::{ApiError, AppState, autosave, mcp};

const ELEVENLABS_URL: &str = aero_ai::music::DEFAULT_BASE_URL;
const DEFAULT_LOCAL_URL: &str = "http://127.0.0.1:8001";

#[derive(Default)]
pub struct MusicState {
    busy: Mutex<bool>,
    cancel: Arc<AtomicBool>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Type)]
pub struct Hardware {
    pub gpu_name: Option<String>,
    /// Video memory in megabytes (NVIDIA cards only).
    pub vram_mb: Option<u32>,
    pub ram_mb: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
pub enum Fit {
    Recommended,
    Possible,
    TooHeavy,
}

#[derive(Clone, Debug, Serialize, Type)]
pub struct MusicOption {
    pub id: String,
    pub name: String,
    /// `local`, `cloud` or `built_in`.
    pub kind: String,
    pub fit: Fit,
    pub commercial_use: bool,
    pub licence: String,
    pub summary: String,
    pub requirements: String,
    /// Commands to run yourself; nothing is installed for you.
    pub setup: Vec<String>,
    pub url: String,
}

#[derive(Clone, Debug, Serialize, Type)]
pub struct MusicOptions {
    pub hardware: Hardware,
    pub options: Vec<MusicOption>,
}

pub(crate) fn parse_nvidia_smi(text: &str) -> (Option<String>, Option<u32>) {
    let Some(line) = text.lines().map(str::trim).find(|l| !l.is_empty()) else {
        return (None, None);
    };
    let Some((name, mem)) = line.rsplit_once(',') else {
        return (None, None);
    };
    (
        Some(name.trim().to_owned()).filter(|n| !n.is_empty()),
        mem.trim().parse::<u32>().ok(),
    )
}

fn run_hidden(program: &str, args: &[&str]) -> Option<String> {
    let mut command = std::process::Command::new(program);
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = command.output().ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

pub(crate) fn detect_hardware() -> Hardware {
    let (gpu_name, vram_mb) = run_hidden(
        "nvidia-smi",
        &[
            "--query-gpu=name,memory.total",
            "--format=csv,noheader,nounits",
        ],
    )
    .map_or((None, None), |t| parse_nvidia_smi(&t));
    let gpu_name = gpu_name.or_else(|| {
        run_hidden(
            "powershell",
            &[
                "-NoProfile",
                "-Command",
                "(Get-CimInstance Win32_VideoController | Select-Object -First 1).Name",
            ],
        )
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
    });
    let ram_mb = run_hidden(
        "powershell",
        &[
            "-NoProfile",
            "-Command",
            "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory",
        ],
    )
    .and_then(|t| t.trim().parse::<u64>().ok())
    .and_then(|bytes| u32::try_from(bytes / 1_048_576).ok());
    Hardware {
        gpu_name,
        vram_mb,
        ram_mb,
    }
}

/// The ways to get music, with how well each suits this hardware.
pub(crate) fn options_for(hw: &Hardware) -> Vec<MusicOption> {
    let (fit, requirements) = match hw.vram_mb {
        Some(v) if v >= 6_144 => (
            Fit::Recommended,
            format!(
                "Your {} MB of video memory is enough for the full model (language model plus DiT). About 10 GB of disk for the core models; Python 3.11-3.12 and git.",
                v
            ),
        ),
        Some(v) if v >= 4_096 => (
            Fit::Possible,
            format!(
                "With {v} MB of video memory it runs in DiT-only mode: shorter tracks and a simpler reading of the description. About 10 GB of disk; Python 3.11-3.12 and git."
            ),
        ),
        Some(v) => (
            Fit::TooHeavy,
            format!("{v} MB of video memory is below the 4 GB the model needs; it would fall back to the processor and be very slow."),
        ),
        None => (
            Fit::Possible,
            "No NVIDIA video card was found. A card with at least 4 GB (6 GB or more is better) is needed for the local model. About 10 GB of disk; Python 3.11-3.12 and git.".into(),
        ),
    };
    vec![
        MusicOption {
            id: "ace-step".into(),
            name: "ACE-Step 1.5 (local, free)".into(),
            kind: "local".into(),
            fit,
            commercial_use: true,
            licence: "MIT; the project states the generated music may be used commercially".into(),
            summary: "Open music model that runs on your own computer: no account, no cost per track, nothing leaves the computer.".into(),
            requirements,
            setup: vec![
                "git clone https://github.com/ACE-Step/ACE-Step-1.5.git".into(),
                "cd ACE-Step-1.5".into(),
                "uv sync".into(),
                "uv run acestep-api".into(),
            ],
            url: "https://github.com/ACE-Step/ACE-Step-1.5".into(),
        },
        MusicOption {
            id: "ai-composer".into(),
            name: "AI composer (built in, free)".into(),
            kind: "built_in".into(),
            fit: Fit::Recommended,
            commercial_use: true,
            licence: "Yours: the score is written by your AI client".into(),
            summary: "Claude, Codex or another client connected over MCP writes a note score and AeroDirector plays it with its own instruments, from a piano to an orchestra and drums.".into(),
            requirements: "Enable AI control (MCP) in Settings and ask the client to compose music for your video.".into(),
            setup: vec![],
            url: String::new(),
        },
    ]
}

#[derive(Serialize, Deserialize, Default, Clone)]
struct Stored {
    #[serde(default)]
    elevenlabs_key: String,
    #[serde(default)]
    local_url: String,
}

fn store_path(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| fail("music_failed", "config dir"))?;
    std::fs::create_dir_all(&dir).map_err(|_| fail("music_failed", "config dir"))?;
    Ok(dir.join("music.json"))
}

fn load(app: &AppHandle) -> Result<Stored, ApiError> {
    Ok(std::fs::read_to_string(store_path(app)?)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default())
}

fn save(app: &AppHandle, stored: &Stored) -> Result<(), ApiError> {
    let path = store_path(app)?;
    let text = serde_json::to_string_pretty(stored).map_err(|_| fail("music_failed", "config"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text).map_err(|_| fail("music_failed", "config write"))?;
    std::fs::rename(&tmp, &path).map_err(|_| fail("music_failed", "config write"))
}

/// The person's own key, when there is one.
pub(crate) fn elevenlabs_key(app: &AppHandle) -> Option<String> {
    Some(load(app).ok()?.elevenlabs_key).filter(|key| !key.is_empty())
}

/// Keep `key`; an empty one removes it.
pub(crate) fn set_elevenlabs_key(app: &AppHandle, key: &str) -> Result<(), ApiError> {
    let mut stored = load(app)?;
    stored.elevenlabs_key = key.to_owned();
    save(app, &stored)
}

fn fail(code: &str, message: impl Into<String>) -> ApiError {
    ApiError {
        code: code.into(),
        message: message.into(),
    }
}

#[derive(Clone, Serialize, Type)]
pub struct MusicSettings {
    pub has_elevenlabs_key: bool,
    pub local_url: String,
    /// The local server answered `/health` just now.
    pub local_online: bool,
}

fn local_url(stored: &Stored) -> String {
    if stored.local_url.trim().is_empty() {
        DEFAULT_LOCAL_URL.to_owned()
    } else {
        stored.local_url.trim().to_owned()
    }
}

/// The local music server address from Settings (or the default).
pub(crate) fn local_server_url(app: &AppHandle) -> String {
    load(app).map_or_else(|_| DEFAULT_LOCAL_URL.to_owned(), |s| local_url(&s))
}

#[tauri::command]
#[specta::specta]
pub async fn music_options() -> Result<MusicOptions, ApiError> {
    tauri::async_runtime::spawn_blocking(|| {
        let hardware = detect_hardware();
        let options = options_for(&hardware);
        MusicOptions { hardware, options }
    })
    .await
    .map_err(|_| fail("music_failed", "hardware check failed"))
}

#[tauri::command]
#[specta::specta]
pub async fn music_settings(app: AppHandle) -> Result<MusicSettings, ApiError> {
    let stored = load(&app)?;
    let url = local_url(&stored);
    let online = {
        let url = url.clone();
        tauri::async_runtime::spawn_blocking(move || aero_ai::music::local_server_online(&url))
            .await
            .unwrap_or(false)
    };
    Ok(MusicSettings {
        has_elevenlabs_key: !stored.elevenlabs_key.is_empty(),
        local_url: url,
        local_online: online,
    })
}

/// `elevenlabs_key`: `None` keeps the stored key, `Some("")` removes it.
#[tauri::command]
#[specta::specta]
pub fn music_set_settings(
    app: AppHandle,
    elevenlabs_key: Option<String>,
    local_url: String,
) -> Result<(), ApiError> {
    let mut stored = load(&app)?;
    if let Some(key) = elevenlabs_key {
        stored.elevenlabs_key = key.trim().to_owned();
    }
    stored.local_url = local_url.trim().to_owned();
    save(&app, &stored)
}

#[derive(Clone, Serialize, Type)]
pub struct GeneratedMusic {
    pub file_name: String,
    pub seconds: u32,
}

/// Generate a track for the open project, store it in the music library and
/// make it the soundtrack (one undoable edit). `provider` is `elevenlabs` or
/// `local`; `prompt` overrides the description built from the timeline.
#[tauri::command]
#[specta::specta]
pub async fn generate_music(
    app: AppHandle,
    state: State<'_, AppState>,
    music: State<'_, MusicState>,
    provider: String,
    prompt: Option<String>,
) -> Result<GeneratedMusic, ApiError> {
    let stored = load(&app)?;
    let (default_prompt, programme_seconds) = {
        let guard = state
            .project
            .lock()
            .map_err(|_| fail("music_failed", "busy"))?;
        let project = guard
            .as_ref()
            .ok_or_else(|| fail("no_project", "no project is open"))?;
        aero_mcp::music_prompt(&project.session).map_err(|e| fail("music_failed", e))?
    };
    if programme_seconds == 0 {
        return Err(fail(
            "music_empty",
            "add clips to the timeline first, so the music can match its length",
        ));
    }
    let prompt = prompt
        .filter(|p| !p.trim().is_empty())
        .unwrap_or(default_prompt);
    {
        let mut busy = music
            .busy
            .lock()
            .map_err(|_| fail("music_failed", "busy"))?;
        if *busy {
            return Err(fail("music_busy", "music is already being generated"));
        }
        *busy = true;
    }
    music.cancel.store(false, Ordering::Release);
    let cancel = music.cancel.clone();
    // A little longer than the programme: the soundtrack is cut and faded to fit.
    let length_seconds = programme_seconds + 3;
    let result = tauri::async_runtime::spawn_blocking(move || match provider.as_str() {
        "elevenlabs" => aero_ai::music::generate_music(
            ELEVENLABS_URL,
            &stored.elevenlabs_key,
            &prompt,
            length_seconds * 1_000,
        ),
        "local" => aero_ai::music::generate_music_local(
            &local_url(&stored),
            &prompt,
            length_seconds,
            &cancel,
        ),
        _ => Err("choose ElevenLabs or the local model".into()),
    })
    .await;
    if let Ok(mut busy) = music.busy.lock() {
        *busy = false;
    }
    let bytes = result
        .map_err(|_| fail("music_failed", "music generation stopped unexpectedly"))?
        .map_err(|m| fail("music_failed", m))?;

    let dir = mcp::music_dir(&app)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let file_name = aero_studio::store_in_library(&dir, &format!("generated-{stamp}.mp3"), &bytes)
        .map_err(|m| fail("music_failed", m.to_string()))?;
    {
        let mut guard = state
            .project
            .lock()
            .map_err(|_| fail("music_failed", "busy"))?;
        let project = guard
            .as_mut()
            .ok_or_else(|| fail("no_project", "no project is open"))?;
        let revision = project.session.revision_state().revision;
        let volume_db = project
            .session
            .background_music()
            .map_or(0.0, |m| m.volume_db);
        project
            .session
            .apply(
                revision,
                EditRequest::SetBackgroundMusic {
                    file_path: Some(dir.join(&file_name).to_string_lossy().into_owned()),
                    volume_db,
                    start: aero_core::time::SeqTime::ZERO,
                    shape: Default::default(),
                },
            )
            .map_err(ApiError::from)?;
        autosave(project)?;
    }
    let _ = app.emit("project-changed", ());
    Ok(GeneratedMusic {
        file_name,
        seconds: u32::try_from(length_seconds).unwrap_or(u32::MAX),
    })
}

#[tauri::command]
#[specta::specta]
pub fn cancel_music(music: State<'_, MusicState>) {
    music.cancel.store(true, Ordering::Release);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hw(vram: Option<u32>) -> Hardware {
        Hardware {
            gpu_name: Some("GPU".into()),
            vram_mb: vram,
            ram_mb: Some(16_384),
        }
    }

    fn fit_of(vram: Option<u32>) -> Fit {
        options_for(&hw(vram))
            .into_iter()
            .find(|o| o.id == "ace-step")
            .unwrap()
            .fit
    }

    #[test]
    fn nvidia_smi_output_is_read() {
        assert_eq!(
            parse_nvidia_smi("NVIDIA GeForce RTX 3060, 12288\n"),
            (Some("NVIDIA GeForce RTX 3060".into()), Some(12_288))
        );
        assert_eq!(parse_nvidia_smi(""), (None, None));
        assert_eq!(parse_nvidia_smi("garbage"), (None, None));
    }

    #[test]
    fn the_local_model_is_judged_by_video_memory() {
        assert_eq!(fit_of(Some(24_576)), Fit::Recommended);
        assert_eq!(fit_of(Some(6_144)), Fit::Recommended);
        assert_eq!(fit_of(Some(5_000)), Fit::Possible);
        assert_eq!(fit_of(Some(2_048)), Fit::TooHeavy);
        assert_eq!(fit_of(None), Fit::Possible);
    }

    #[test]
    fn every_option_states_its_licence_and_the_built_in_one_needs_no_gpu() {
        let options = options_for(&hw(Some(2_048)));
        assert_eq!(options.len(), 2);
        assert!(options.iter().all(|o| !o.licence.is_empty()));
        assert_eq!(
            options.iter().find(|o| o.id == "ai-composer").unwrap().fit,
            Fit::Recommended
        );
        // Nothing is installed for the person: setup is only text to copy.
        assert!(
            options
                .iter()
                .find(|o| o.id == "ace-step")
                .unwrap()
                .setup
                .len()
                >= 3
        );
    }
}
