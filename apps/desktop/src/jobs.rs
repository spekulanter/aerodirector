//! Thin typed adapter over the media queue and the shared renderer.
use super::*;
use aero_core::ids::MediaId;
use aero_media::{import, jobs::JobQueue, runner::SystemRunner};
use aero_render::{
    CancellationToken, DescriptorResolver, OutputResolution, RenderGraph, RenderSettings,
};
use std::{
    collections::BTreeMap,
    sync::{Arc, atomic::AtomicBool},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;

#[derive(Clone, Debug, Serialize, Type)]
pub struct Thumbnail {
    pub media_id: MediaId,
    pub path: String,
}
pub fn thumbnails(media: &[MediaDescriptor]) -> Vec<Thumbnail> {
    media
        .iter()
        .filter_map(|m| {
            let proxy = PathBuf::from(m.proxy_path.as_ref()?);
            let path = proxy
                .parent()?
                .parent()?
                .join("thumbs")
                .join(proxy.file_stem()?)
                .with_extension("jpg");
            path.is_file().then(|| Thumbnail {
                media_id: m.id,
                path: path.to_string_lossy().into_owned(),
            })
        })
        .collect()
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
pub enum JobKind {
    Import,
    Preview,
    Export,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
pub enum JobState {
    Queued,
    Running,
    Done,
    Failed,
    Cancelled,
}
#[derive(Clone, Debug, Serialize, Type)]
pub struct Completion {
    pub path: Option<String>,
    pub revision: Option<Rev>,
    #[specta(type = f64)]
    pub wall_time_ms: u64,
    pub imported: Vec<MediaId>,
    pub thumbnails: Vec<Thumbnail>,
}
#[derive(Clone, Debug, Serialize, Type)]
pub struct JobStatus {
    pub id: u32,
    pub kind: JobKind,
    pub state: JobState,
    pub percent: Option<u8>,
    #[specta(type = Option<f64>)]
    pub frames_done: Option<u64>,
    #[specta(type = Option<f64>)]
    pub total_frames: Option<u64>,
    pub completion: Option<Completion>,
    pub error: Option<ApiError>,
}
#[derive(Clone, Copy, Debug, Serialize, serde::Deserialize, Type)]
pub enum ExportPreset {
    Export1080p,
    Export4K30,
}
type Emit = Arc<dyn Fn(&JobStatus) + Send + Sync>;
struct Entry {
    status: JobStatus,
    epoch: u64,
    cancel: Arc<AtomicBool>,
    render_cancel: CancellationToken,
    emit: Emit,
}
#[derive(Clone, Default)]
pub struct Jobs {
    queue: JobQueue,
    entries: Arc<Mutex<BTreeMap<u32, Entry>>>,
}
static JOB_IDS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
fn error(code: &str) -> ApiError {
    ApiError {
        code: code.into(),
        message: match code {
            "job_cancelled" => "Job cancelled or session superseded",
            "stale_revision" => "The timeline revision has changed",
            "unknown_job" => "Unknown job",
            "import_failed" => "Media import failed",
            "output_exists" => "Output exists; explicitly enable overwrite to replace it",
            _ => "Render failed; check the media and output destination",
        }
        .into(),
    }
}
impl Jobs {
    fn update(&self, id: u32, f: impl FnOnce(&mut JobStatus)) {
        let mut entries = self.entries.lock().expect("jobs lock");
        let entry = entries.get_mut(&id).expect("job exists");
        if matches!(
            entry.status.state,
            JobState::Done | JobState::Failed | JobState::Cancelled
        ) {
            return;
        }
        f(&mut entry.status);
        (entry.emit)(&entry.status);
    }
    fn cancel_entry(entry: &mut Entry) {
        if matches!(entry.status.state, JobState::Queued | JobState::Running) {
            entry.cancel.store(true, Ordering::Release);
            entry.render_cancel.cancel();
            entry.status.state = JobState::Cancelled;
            entry.status.error = Some(error("job_cancelled"));
            (entry.emit)(&entry.status);
        }
    }
    pub fn cancel_all(&self) {
        for e in self.entries.lock().expect("jobs lock").values_mut() {
            Self::cancel_entry(e);
        }
    }
    fn submit(
        &self,
        project: Arc<Mutex<Option<OpenProject>>>,
        epoch: u64,
        kind: JobKind,
        emit: Emit,
        work: impl FnOnce(u32, Arc<AtomicBool>, CancellationToken) -> Result<Completion, ApiError>
        + Send
        + 'static,
    ) -> u32 {
        let id = JOB_IDS.fetch_add(1, Ordering::Relaxed);
        let cancel = Arc::new(AtomicBool::new(false));
        let token = CancellationToken::default();
        let status = JobStatus {
            id,
            kind,
            state: JobState::Queued,
            percent: None,
            frames_done: None,
            total_frames: None,
            completion: None,
            error: None,
        };
        emit(&status);
        self.entries.lock().expect("jobs lock").insert(
            id,
            Entry {
                status,
                epoch,
                cancel: cancel.clone(),
                render_cancel: token.clone(),
                emit,
            },
        );
        let jobs = self.clone();
        self.queue.submit(move |_, _| {
            if cancel.load(Ordering::Acquire) {
                return Ok(());
            }
            jobs.update(id, |s| s.state = JobState::Running);
            let mut result = work(id, cancel.clone(), token);
            // Serialize final status/event publication with close/reopen/edit commands.
            let mut guard = project.lock().expect("project lock");
            if live(&mut guard, epoch, &cancel).is_err()
                || (kind == JobKind::Preview
                    && result.as_ref().is_ok_and(|done| {
                        done.revision != guard.as_ref().map(|p| p.session.revision_state().revision)
                    }))
            {
                if kind == JobKind::Preview
                    && let Ok(done) = &result
                    && let Some(path) = &done.path
                {
                    let _ = std::fs::remove_file(path);
                }
                result = Err(error("job_cancelled"));
            }
            jobs.update(id, |s| {
                if cancel.load(Ordering::Acquire) {
                    s.state = JobState::Cancelled;
                    s.error = Some(error("job_cancelled"));
                } else {
                    match result {
                        Ok(done) => {
                            s.state = JobState::Done;
                            s.completion = Some(done);
                        }
                        Err(e) => {
                            s.state = if e.code == "job_cancelled" {
                                JobState::Cancelled
                            } else {
                                JobState::Failed
                            };
                            s.error = Some(e);
                        }
                    }
                }
            });
            Ok(())
        });
        id
    }
}
fn emitter(app: tauri::AppHandle) -> Emit {
    Arc::new(move |s| {
        let event = match s.state {
            JobState::Done => "job://done",
            JobState::Failed => "job://error",
            JobState::Cancelled => "job://cancelled",
            _ => "job://progress",
        };
        let _ = app.emit(event, s);
    })
}
fn cache_root(app: &tauri::AppHandle) -> Result<PathBuf, ApiError> {
    app.path()
        .app_cache_dir()
        .map(|p| p.join("jobs"))
        .map_err(|_| error("import_failed"))
}
fn scoped_cache(root: PathBuf, epoch: u64) -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    root.join(format!("{}-{epoch}-{stamp}", std::process::id()))
}
fn live<'a>(
    guard: &'a mut Option<OpenProject>,
    epoch: u64,
    cancel: &AtomicBool,
) -> Result<&'a mut OpenProject, ApiError> {
    guard
        .as_mut()
        .filter(|p| p.epoch == epoch && !cancel.load(Ordering::Acquire))
        .ok_or_else(|| error("job_cancelled"))
}
#[tauri::command]
#[specta::specta]
pub fn import_media(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<u32, ApiError> {
    start_import(&state, paths, cache_root(&app)?, emitter(app))
}
fn start_import(
    state: &AppState,
    paths: Vec<String>,
    root: PathBuf,
    emit: Emit,
) -> Result<u32, ApiError> {
    let guard = current_mut(state)?;
    let epoch = guard.as_ref().expect("project").epoch;
    let project = state.project.clone();
    let jobs = state.jobs.clone();
    let cache = scoped_cache(root, epoch);
    Ok(state.jobs.submit(
        state.project.clone(),
        epoch,
        JobKind::Import,
        emit,
        move |id, cancel, _| {
            let started = Instant::now();
            let mut imported = Vec::new();
            let inputs = paths.into_iter().map(PathBuf::from).collect::<Vec<_>>();
            let paths = discover_folders(&inputs).map_err(|_| error("import_failed"))?;
            if paths.is_empty() {
                return Err(error("import_failed"));
            }
            for path in paths {
                if cancel.load(Ordering::Acquire) {
                    return Err(error("job_cancelled"));
                }
                let media = import::import_one_cancellable(
                    &path,
                    &cache,
                    &[
                        "h264_nvenc".into(),
                        "h264_mf".into(),
                        "h264_qsv".into(),
                        "libx264".into(),
                    ],
                    &cancel,
                    &|percent| jobs.update(id, |s| s.percent = Some(percent)),
                )
                .map_err(|_| {
                    if cancel.load(Ordering::Acquire) {
                        error("job_cancelled")
                    } else {
                        error("import_failed")
                    }
                })?;
                let mut guard = project.lock().map_err(|_| error("import_failed"))?;
                let p = live(&mut guard, epoch, &cancel)?;
                let media_id = MediaId(
                    p.session
                        .media_list()
                        .iter()
                        .map(|m| m.id.0)
                        .max()
                        .unwrap_or(0)
                        .checked_add(1)
                        .ok_or_else(|| error("import_failed"))?,
                );
                p.session
                    .register_media(MediaDescriptor {
                        id: media_id,
                        original_path: media.original_path,
                        proxy_path: media.proxy_path,
                        frame_rate: media.frame_rate,
                        time_base: media.time_base,
                        frame_count: media.frame_count,
                        duration: media.duration,
                        resolution: Resolution {
                            width: media.width,
                            height: media.height,
                        },
                        has_audio: media.has_audio,
                        dji_summary: media.dji_summary,
                        srt_path: media.srt_path,
                    })
                    .map_err(|_| error("import_failed"))?;
                autosave(p)?;
                imported.push(media_id);
            }
            let mut guard = project.lock().map_err(|_| error("import_failed"))?;
            let p = live(&mut guard, epoch, &cancel)?;
            Ok(Completion {
                path: None,
                revision: Some(p.session.revision_state().revision),
                wall_time_ms: started.elapsed().as_millis() as u64,
                thumbnails: thumbnails(p.session.media_list()),
                imported,
            })
        },
    ))
}
#[tauri::command]
#[specta::specta]
pub fn render_preview(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    expected_revision: Rev,
) -> Result<u32, ApiError> {
    start_render(
        &state,
        Some(expected_revision),
        None,
        cache_root(&app)?,
        emitter(app),
    )
}
#[tauri::command]
#[specta::specta]
pub fn export_preset(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    preset: ExportPreset,
    out_path: String,
    overwrite: bool,
) -> Result<u32, ApiError> {
    start_render(
        &state,
        None,
        Some((preset, PathBuf::from(out_path), overwrite)),
        cache_root(&app)?,
        emitter(app),
    )
}
fn start_render(
    state: &AppState,
    expected: Option<Rev>,
    export: Option<(ExportPreset, PathBuf, bool)>,
    root: PathBuf,
    emit: Emit,
) -> Result<u32, ApiError> {
    let guard = current_mut(state)?;
    let p = guard.as_ref().expect("project");
    let revision = p.session.revision_state().revision;
    if expected.is_some_and(|r| r != revision) {
        return Err(error("stale_revision"));
    }
    let epoch = p.epoch;
    let (rate, resolution) = p.session.sequence_settings();
    let settings = match export.as_ref().map(|e| e.0) {
        None => RenderSettings::Preview,
        Some(ExportPreset::Export1080p) => RenderSettings::Export1080p,
        Some(ExportPreset::Export4K30) => RenderSettings::Export4K30,
    };
    if settings == RenderSettings::Export4K30
        && !matches!(rate, FrameRate::Fps30 | FrameRate::Fps29_97)
    {
        return Err(ApiError {
            code: "unsupported_export_rate".into(),
            message: "4K30 export requires a 30 or 30000/1001 sequence".into(),
        });
    }
    let resolution = match settings {
        RenderSettings::Preview => OutputResolution {
            width: resolution.width,
            height: resolution.height,
        },
        RenderSettings::Export1080p => OutputResolution {
            width: 1920,
            height: 1080,
        },
        RenderSettings::Export4K30 => OutputResolution {
            width: 3840,
            height: 2160,
        },
    };
    let graph = RenderGraph::from_session(&p.session, rate, resolution)
        .map_err(|_| error("render_failed"))?;
    let media = p.session.media_list().to_vec();
    if expected.is_some() {
        for entry in state.jobs.entries.lock().expect("jobs lock").values_mut() {
            if entry.epoch == epoch && entry.status.kind == JobKind::Preview {
                Jobs::cancel_entry(entry);
            }
        }
    }
    let project = state.project.clone();
    let jobs = state.jobs.clone();
    let cache = scoped_cache(root, epoch);
    Ok(state.jobs.submit(
        state.project.clone(),
        epoch,
        if expected.is_some() {
            JobKind::Preview
        } else {
            JobKind::Export
        },
        emit,
        move |id, cancel, token| {
            {
                let mut guard = project.lock().map_err(|_| error("render_failed"))?;
                live(&mut guard, epoch, &cancel)?;
            }
            let ffmpeg = std::env::var_os("AERO_FFMPEG").unwrap_or_else(|| "ffmpeg".into());
            let progress = |r: aero_render::RenderProgress| {
                jobs.update(id, |s| {
                    s.frames_done = Some(r.frames_done);
                    s.total_frames = Some(r.total_frames);
                })
            };
            let (path, elapsed) = if let Some((_, path, overwrite)) = export {
                let parent = path
                    .parent()
                    .filter(|p| !p.as_os_str().is_empty())
                    .ok_or_else(|| error("render_failed"))?;
                std::fs::create_dir_all(parent).map_err(|_| error("render_failed"))?;
                let canonical_parent =
                    std::fs::canonicalize(parent).map_err(|_| error("render_failed"))?;
                for m in &media {
                    let source = std::fs::canonicalize(&m.original_path)
                        .map_err(|_| error("render_failed"))?;
                    if source.parent() == Some(canonical_parent.as_path()) {
                        return Err(error("render_failed"));
                    }
                }
                if path.exists() && !overwrite {
                    return Err(error("output_exists"));
                }
                let stamp = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos();
                let stage_dir =
                    parent.join(format!(".aero-job-{}-{id}-{stamp}", std::process::id()));
                // Exclusive directory ownership ensures cleanup cannot remove a preexisting file.
                std::fs::create_dir(&stage_dir).map_err(|_| error("render_failed"))?;
                let stage_dir = TemporaryDirectory(stage_dir);
                let stage = TemporaryOutput::new(stage_dir.0.join("export.mp4"));
                let (_, _, elapsed) = aero_render::export(
                    &SystemRunner,
                    &graph,
                    &media,
                    &DescriptorResolver,
                    settings,
                    PathBuf::from(ffmpeg),
                    &stage.path,
                    false,
                    &token,
                    progress,
                )
                .map_err(|_| error("render_failed"))?;
                let mut guard = project.lock().map_err(|_| error("render_failed"))?;
                live(&mut guard, epoch, &cancel)?;
                if overwrite {
                    std::fs::rename(&stage.path, &path).map_err(|_| error("render_failed"))?;
                } else {
                    // Atomic no-clobber publication, including a destination created during rendering.
                    std::fs::hard_link(&stage.path, &path).map_err(|_| error("output_exists"))?;
                }
                let done = Completion {
                    path: Some(path.to_string_lossy().into_owned()),
                    revision: Some(revision),
                    wall_time_ms: elapsed.as_millis() as u64,
                    imported: vec![],
                    thumbnails: vec![],
                };
                // File publication and terminal status are one session-serialized action.
                jobs.update(id, |s| {
                    s.state = JobState::Done;
                    s.completion = Some(done.clone());
                });
                return Ok(done);
            } else {
                let done = aero_render::render_preview(
                    &SystemRunner,
                    &graph,
                    &media,
                    &DescriptorResolver,
                    PathBuf::from(ffmpeg),
                    &cache,
                    revision.0,
                    &token,
                    progress,
                )
                .map_err(|_| error("render_failed"))?;
                (done.path, done.wall_time)
            };
            let cleanup = expected.map(|_| TemporaryOutput::new(path.clone()));
            let mut guard = project.lock().map_err(|_| error("render_failed"))?;
            let p = live(&mut guard, epoch, &cancel)?;
            if expected.is_some() && p.session.revision_state().revision != revision {
                let _ = std::fs::remove_file(&path);
                return Err(error("job_cancelled"));
            }
            if let Some(cleanup) = cleanup {
                cleanup.retain();
            }
            Ok(Completion {
                path: Some(path.to_string_lossy().into_owned()),
                revision: Some(revision),
                wall_time_ms: elapsed.as_millis() as u64,
                imported: vec![],
                thumbnails: vec![],
            })
        },
    ))
}
#[tauri::command]
#[specta::specta]
pub fn job_status(state: State<'_, AppState>, id: u32) -> Result<JobStatus, ApiError> {
    state
        .jobs
        .entries
        .lock()
        .expect("jobs lock")
        .get(&id)
        .map(|e| e.status.clone())
        .ok_or_else(|| error("unknown_job"))
}
#[tauri::command]
#[specta::specta]
pub fn cancel_job(state: State<'_, AppState>, id: u32) -> Result<(), ApiError> {
    let _project = lock(&state)?;
    let mut entries = state.jobs.entries.lock().expect("jobs lock");
    Jobs::cancel_entry(entries.get_mut(&id).ok_or_else(|| error("unknown_job"))?);
    Ok(())
}

struct TemporaryOutput {
    path: PathBuf,
    remove: bool,
}
impl TemporaryOutput {
    fn new(path: PathBuf) -> Self {
        Self { path, remove: true }
    }
    fn retain(mut self) {
        self.remove = false;
    }
}
impl Drop for TemporaryOutput {
    fn drop(&mut self) {
        if self.remove {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

struct TemporaryDirectory(PathBuf);
impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

// Keep the existing discoverer, including nested DJI directories under a DCIM root.
fn discover_folders(inputs: &[PathBuf]) -> Result<Vec<PathBuf>, import::ImportError> {
    let mut paths = import::discover(inputs)?;
    for input in inputs.iter().filter(|p| p.is_dir()) {
        for entry in std::fs::read_dir(input)? {
            let entry = entry?;
            if entry.file_type()?.is_dir() {
                paths.extend(discover_folders(&[entry.path()])?);
            }
        }
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
}

#[cfg(test)]
#[path = "jobs_tests.rs"]
mod tests;
