//! Thin typed adapter over the media queue and the shared renderer.
use super::*;
use aero_core::{
    ids::{ClipId, MediaId},
    source::ExactTime,
};
use aero_media::{import, jobs::JobQueue, runner::SystemRunner};
use aero_planner::{
    ApplyError, Decision, PlanError, PlanRequest, RegenApplyError, RegenError, RegenShortfall,
    Shortfall, Style,
};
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
            let proxy = m.proxy_path.clone()?;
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
    OneTap,
    Regenerate,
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
    /// Present only for One Tap; other job completions are unchanged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub one_tap: Option<OneTapSummary>,
    /// Present only for tail regeneration; other job completions are unchanged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub regeneration: Option<RegenSummary>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize, Type)]
pub enum OneTapStyle {
    Cinematic,
    Highlight,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
pub enum OneTapShortfall {
    InsufficientCandidates,
    BatchLimit,
}
/// Authoritative result of an applied One Tap plan. Frame counts are sequence
/// frames; durations are exact rational seconds, so the UI never recomputes time.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct OneTapSummary {
    pub style: OneTapStyle,
    pub requested_seconds: u32,
    pub sequence_rate: FrameRate,
    #[specta(type = f64)]
    pub target_frames: u64,
    #[specta(type = f64)]
    pub achieved_frames: u64,
    #[specta(type = f64)]
    pub shortfall_frames: u64,
    pub target: ExactTime,
    pub achieved: ExactTime,
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<OneTapShortfall>,
    pub clips: u32,
    /// Media whose proxy was analyzed (from cache or fresh).
    pub analyzed_media: Vec<MediaId>,
    /// Media without a usable proxy in the app cache; not analyzed.
    pub skipped_media: Vec<MediaId>,
    pub candidates: u32,
    pub skipped_candidates: u32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
pub enum RegenShortfallReason {
    InsufficientCandidates,
    BatchLimit,
    PinnedTail,
}
/// Authoritative result of a tail regeneration. Only the unprotected tail after
/// the frozen prefix (through the last protected or pinned clip) is replaced;
/// the plan, rules and batch never reach the UI. Durations are exact rational
/// seconds, so the UI never recomputes time.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct RegenSummary {
    pub style: OneTapStyle,
    pub requested_seconds: u32,
    pub sequence_rate: FrameRate,
    /// False when the tail already matched the plan: no revision was created.
    pub changed: bool,
    #[specta(type = f64)]
    pub anchor_frames: u64,
    #[specta(type = f64)]
    pub target_frames: u64,
    #[specta(type = f64)]
    pub achieved_frames: u64,
    #[specta(type = f64)]
    pub shortfall_frames: u64,
    pub anchor: ExactTime,
    pub target: ExactTime,
    pub achieved: ExactTime,
    pub shortfall: ExactTime,
    pub shortfall_reason: Option<RegenShortfallReason>,
    pub deleted_clips: u32,
    pub added_clips: u32,
    pub analyzed_media: Vec<MediaId>,
    pub skipped_media: Vec<MediaId>,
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
            "invalid_target" => "One Tap target must be a positive whole number of seconds",
            "timeline_not_empty" => "One Tap needs an empty timeline",
            "media_changed" => "Project media or settings changed during One Tap",
            "analysis_failed" => "Media analysis failed; check FFmpeg and the proxies",
            "one_tap_no_media" => "No imported media has a proxy to analyze",
            "one_tap_no_candidates" => "Analysis found no usable shots for One Tap",
            "one_tap_failed" => "One Tap could not build a timeline",
            "soundtrack_not_found" => "Soundtrack file not found",
            "soundtrack_unsupported_format" => "Soundtrack must be WAV or MP3",
            "soundtrack_import_failed" => "Soundtrack import failed; check the audio file",
            "soundtrack_append_failed" => "Could not add soundtrack to timeline",
            "autosave_failed" => "The change was applied but the project could not be saved",
            "regen_no_candidates" => "No valid shots can fill the tail; the timeline is unchanged",
            "regen_target_too_short" => "The target ends before the protected or pinned clips",
            "regen_target_in_pin" => "The target ends inside a pinned range",
            "regen_failed" => "The tail could not be regenerated; the timeline is unchanged",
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
                let is_audio = path.extension()
                    .and_then(|x| x.to_str())
                    .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "wav" | "mp3"))
                    .unwrap_or(false);
                let media = if is_audio {
                    import::import_audio_one(&path, &cache)
                } else {
                    import::import_one_cancellable(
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
                }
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
                one_tap: None,
                regeneration: None,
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
            let ffmpeg = ffmpeg_program();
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
                    ffmpeg.clone(),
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
                    one_tap: None,
                    regeneration: None,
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
                    ffmpeg.clone(),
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
                one_tap: None,
                regeneration: None,
            })
        },
    ))
}
/// The FFmpeg program every job runs: `AERO_FFMPEG`, else `ffmpeg` on PATH.
fn ffmpeg_program() -> PathBuf {
    std::env::var_os("AERO_FFMPEG").map_or_else(|| "ffmpeg".into(), PathBuf::from)
}
/// Soundtrack mix level presets for One Tap: control the gain applied to the
/// optional soundtrack clip. Default is Balanced (-6 dB).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum OneTapSoundtrackMix {
    Subtle,
    #[default]
    Balanced,
    Prominent,
}

impl OneTapSoundtrackMix {
    /// Returns the gain in dB for this mix level.
    pub fn gain_db(self) -> f64 {
        match self {
            Self::Subtle => -12.0,
            Self::Balanced => -6.0,
            Self::Prominent => 0.0,
        }
    }
}

/// Build and apply a One Tap initial timeline. The plan is applied by the
/// backend only (never replayed by the UI), as one revision on an empty timeline.
/// Optional `soundtrack_path`: a WAV/MP3 file to include as a soundtrack beneath
/// the video clips, trimmed to the output duration. `soundtrack_mix` controls
/// the gain applied to the soundtrack clip (default: Balanced).
#[tauri::command]
#[specta::specta]
pub fn one_tap(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    expected_revision: Rev,
    style: OneTapStyle,
    target_seconds: u32,
    soundtrack_path: Option<String>,
    soundtrack_mix: OneTapSoundtrackMix,
) -> Result<u32, ApiError> {
    start_one_tap(
        &state,
        expected_revision,
        style,
        target_seconds,
        soundtrack_path,
        soundtrack_mix,
        cache_root(&app)?,
        ffmpeg_program(),
        emitter(app),
    )
}
fn apply_error(e: ApplyError) -> ApiError {
    match e {
        ApplyError::Session(e) => e.into(),
        ApplyError::TimelineNotEmpty => error("timeline_not_empty"),
        ApplyError::EmptyPlan => error("one_tap_no_candidates"),
        ApplyError::SequenceRateMismatch { .. } | ApplyError::MediaChanged(_) => {
            error("media_changed")
        }
        ApplyError::InvalidPlan => error("one_tap_failed"),
    }
}
/// Reports live beside the proxy (`<cache>/analysis/<proxy stem>.json`); only
/// proxies inside the app job cache are analyzed, so a project file cannot
/// direct cache writes elsewhere.
fn analysis_target(root: &std::path::Path, m: &MediaDescriptor) -> Option<(PathBuf, PathBuf)> {
    let proxy = m.proxy_path.clone()?;
    let resolved = std::fs::canonicalize(&proxy).ok()?;
    let root = std::fs::canonicalize(root).ok()?;
    if !resolved.is_file() || !resolved.starts_with(&root) {
        return None;
    }
    // FFmpeg gets the registered path, not a `\\?\` canonical form.
    let report = proxy
        .parent()?
        .parent()?
        .join("analysis")
        .join(proxy.file_stem()?)
        .with_extension("json");
    Some((proxy, report))
}
/// Analysis outcome per media: reports from cache or a fresh FFmpeg run.
struct Analysis {
    reports: Vec<(MediaId, aero_analysis::AnalysisReport)>,
    analyzed: Vec<MediaId>,
    skipped: Vec<MediaId>,
}
/// Analyze every media with a cached-app proxy, reporting progress per media.
/// Runs outside the project lock; cancellation also stops FFmpeg.
fn analyze_media(
    jobs: &Jobs,
    id: u32,
    cancel: &AtomicBool,
    root: &std::path::Path,
    ffmpeg: &std::path::Path,
    media: &[MediaDescriptor],
) -> Result<Analysis, ApiError> {
    let (mut reports, mut analyzed, mut skipped) = (Vec::new(), Vec::new(), Vec::new());
    for (n, m) in media.iter().enumerate() {
        if cancel.load(Ordering::Acquire) {
            return Err(error("job_cancelled"));
        }
        let rate = u32::try_from(m.frame_rate.num)
            .ok()
            .zip(u32::try_from(m.frame_rate.den).ok())
            .and_then(|(num, den)| aero_analysis::FrameRate::new(num, den));
        let (Some((proxy, path)), Some(rate)) = (analysis_target(root, m), rate) else {
            skipped.push(m.id);
            continue;
        };
        let report = aero_analysis::cached_report_with(
            &path,
            &proxy,
            m.srt_path.as_deref().map(std::path::Path::new),
            rate,
            m.frame_count,
            aero_analysis::Ffmpeg {
                program: ffmpeg,
                cancel: Some(cancel),
            },
        )
        .map_err(|_| {
            if cancel.load(Ordering::Acquire) {
                error("job_cancelled")
            } else {
                error("analysis_failed")
            }
        })?;
        reports.push((m.id, report));
        analyzed.push(m.id);
        let percent = (n + 1) * 90 / media.len();
        jobs.update(id, |s| s.percent = Some(percent as u8));
    }
    if reports.is_empty() {
        return Err(error("one_tap_no_media"));
    }
    Ok(Analysis {
        reports,
        analyzed,
        skipped,
    })
}
/// The mutation and its terminal status are one session-serialized action: a
/// cancel/close cannot report "cancelled" after the apply. Autosaves like a
/// manual edit.
fn publish_applied(
    jobs: &Jobs,
    id: u32,
    p: &mut OpenProject,
    done: Completion,
) -> Result<Completion, ApiError> {
    let saved = autosave(p);
    jobs.update(id, |s| {
        s.completion = Some(done.clone());
        match &saved {
            Ok(()) => s.state = JobState::Done,
            Err(_) => {
                s.state = JobState::Failed;
                s.error = Some(error("autosave_failed"));
            }
        }
    });
    saved.map(|()| done)
}
fn start_one_tap(
    state: &AppState,
    expected: Rev,
    style: OneTapStyle,
    target_seconds: u32,
    soundtrack_path: Option<String>,
    soundtrack_mix: OneTapSoundtrackMix,
    root: PathBuf,
    ffmpeg: PathBuf,
    emit: Emit,
) -> Result<u32, ApiError> {
    let guard = current_mut(state)?;
    let p = guard.as_ref().expect("project");
    if p.session.revision_state().revision != expected {
        return Err(error("stale_revision"));
    }
    if !p.session.timeline_view()?.clips.is_empty() {
        return Err(error("timeline_not_empty"));
    }
    let settings = p.session.sequence_settings();
    let request = PlanRequest {
        style: match style {
            OneTapStyle::Cinematic => Style::Cinematic,
            OneTapStyle::Highlight => Style::Highlight,
        },
        target_seconds,
        sequence_rate: settings.0,
        // The timeline is empty, so ids start where the UI's `nextId` would.
        first_clip_id: ClipId(1),
    };
    // Validates the target (positive, representable) before queueing.
    aero_planner::plan(&request, &[], &[]).map_err(|_| error("invalid_target"))?;
    let media = p.session.media_list().to_vec();
    let epoch = p.epoch;
    let project = state.project.clone();
    let jobs = state.jobs.clone();
    Ok(state.jobs.submit(
        state.project.clone(),
        epoch,
        JobKind::OneTap,
        emit,
        move |id, cancel, _| {
            let started = Instant::now();
            // Analysis runs without the project lock; publication re-checks everything.
            let Analysis {
                reports,
                analyzed,
                skipped,
            } = analyze_media(&jobs, id, &cancel, &root, &ffmpeg, &media)?;
            let plan = aero_planner::plan(&request, &media, &reports)
                .map_err(|_| error("one_tap_failed"))?;
            if plan.clips.is_empty() {
                return Err(error("one_tap_no_candidates"));
            }
            let mut guard = project.lock().map_err(|_| error("one_tap_failed"))?;
            let p = live(&mut guard, epoch, &cancel)?;
            if p.session.revision_state().revision != expected {
                return Err(error("stale_revision"));
            }
            if p.session.sequence_settings() != settings || p.session.media_list() != media {
                return Err(error("media_changed"));
            }
            let revision = aero_planner::apply_initial_plan(&mut p.session, expected, &plan)
                .map_err(apply_error)?;
            // Soundtrack: import the audio file, register it as media, and
            // append it as a clip trimmed to the achieved output duration.
            // Fails the job if the file is missing or unsupported.
            let revision = if let Some(ref st_path) = soundtrack_path {
                let st_pathbuf = std::path::PathBuf::from(st_path);
                if !st_pathbuf.is_file() {
                    return Err(error("soundtrack_not_found"));
                }
                let ext = st_pathbuf
                    .extension()
                    .and_then(|x| x.to_str())
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                if ext != "wav" && ext != "mp3" {
                    return Err(error("soundtrack_unsupported_format"));
                }
                let cache = root.join("cache");
                let audio = import::import_audio_one(&st_pathbuf, &cache)
                    .map_err(|_| error("soundtrack_import_failed"))?;
                let st_media_id = MediaId(
                    p.session
                        .media_list()
                        .iter()
                        .map(|m| m.id.0)
                        .max()
                        .unwrap_or(0)
                        .checked_add(1)
                        .ok_or_else(|| error("soundtrack_import_failed"))?,
                );
                p.session
                    .register_media(MediaDescriptor {
                        id: st_media_id,
                        original_path: audio.original_path,
                        proxy_path: audio.proxy_path,
                        frame_rate: audio.frame_rate,
                        time_base: audio.time_base,
                        frame_count: audio.frame_count,
                        duration: audio.duration,
                        resolution: Resolution {
                            width: audio.width,
                            height: audio.height,
                        },
                        has_audio: audio.has_audio,
                        dji_summary: audio.dji_summary,
                        srt_path: audio.srt_path,
                    })
                    .map_err(|_| error("soundtrack_import_failed"))?;
                // Trim soundtrack to the achieved output duration. The audio
                // duration is in its own time_base; convert to ExactTime and
                // cap at the achieved target.
                let achieved_flicks = i64::try_from(plan.achieved_frames)
                    .unwrap_or(i64::MAX)
                    .checked_mul(aero_core::time::FLICKS_PER_SECOND)
                    .and_then(|v| v.checked_div(plan.sequence_rate.fps().0))
                    .unwrap_or(0);
                let achieved_time = ExactTime::from_seq(aero_core::time::SeqTime(achieved_flicks));
                let audio_duration_secs = ExactTime::new(
                    i128::from(audio.duration.ticks.parse::<u64>().unwrap_or(0))
                        * i128::from(audio.duration.time_base.num),
                    i128::from(audio.duration.time_base.den),
                )
                .unwrap_or(ExactTime::ZERO);
                let trimmed_out = match audio_duration_secs.cmp_exact(achieved_time) {
                    Ok(std::cmp::Ordering::Greater) => achieved_time,
                    _ => audio_duration_secs,
                };
                let st_clip_id = ClipId(
                    p.session.timeline_view()
                        .map_err(|_| error("soundtrack_import_failed"))?
                        .clips
                        .iter()
                        .map(|c| c.clip_id.0)
                        .max()
                        .unwrap_or(0)
                        .checked_add(1)
                        .ok_or_else(|| error("soundtrack_import_failed"))?,
                );
                let st_request = EditRequest::Append {
                    clip_id: st_clip_id,
                    media_id: st_media_id,
                    source_in: ExactTime::zero(),
                    source_out: trimmed_out,
                };
                let revision = p.session
                    .apply_batch(revision, vec![st_request])
                    .map_err(|_| error("soundtrack_append_failed"))?;
                // Apply the soundtrack mix level gain. The gain is clamped to
                // the backend's valid range [-60, +12] dB by the command.
                let gain_db = soundtrack_mix.gain_db();
                if gain_db.abs() > f64::EPSILON {
                    let gain_request = EditRequest::SetAudioGain {
                        clip_id: st_clip_id,
                        gain_db,
                    };
                    p.session
                        .apply_batch(revision, vec![gain_request])
                        .map_err(|_| error("soundtrack_gain_failed"))?
                } else {
                    revision
                }
            } else {
                revision
            };
            let count = |v: usize| u32::try_from(v).unwrap_or(u32::MAX);
            let skipped_candidates = plan
                .outcomes
                .iter()
                .filter(|o| matches!(o.decision, Decision::Skipped(_)))
                .count();
            let done = Completion {
                path: None,
                revision: Some(revision),
                wall_time_ms: started.elapsed().as_millis() as u64,
                imported: vec![],
                thumbnails: vec![],
                one_tap: Some(OneTapSummary {
                    style,
                    requested_seconds: target_seconds,
                    sequence_rate: plan.sequence_rate,
                    target_frames: plan.target_frames,
                    achieved_frames: plan.achieved_frames,
                    shortfall_frames: plan.shortfall_frames,
                    target: plan.target,
                    achieved: plan.achieved,
                    shortfall: plan.shortfall,
                    shortfall_reason: plan.shortfall_reason.map(|r| match r {
                        Shortfall::InsufficientCandidates => {
                            OneTapShortfall::InsufficientCandidates
                        }
                        Shortfall::BatchLimit => OneTapShortfall::BatchLimit,
                    }),
                    clips: count(plan.clips.len()),
                    analyzed_media: analyzed,
                    skipped_media: skipped,
                    candidates: count(plan.outcomes.len()),
                    skipped_candidates: count(skipped_candidates),
                }),
                regeneration: None,
            };
            publish_applied(&jobs, id, p, done)
        },
    ))
}
/// Replace only the unprotected tail of the timeline. The planner reads
/// protection, pins and source rules from the session itself, so the UI sends
/// only the revision, style and target; the plan never leaves the backend.
#[tauri::command]
#[specta::specta]
pub fn regenerate_tail(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    expected_revision: Rev,
    style: OneTapStyle,
    target_seconds: u32,
) -> Result<u32, ApiError> {
    start_regeneration(
        &state,
        expected_revision,
        style,
        target_seconds,
        cache_root(&app)?,
        ffmpeg_program(),
        emitter(app),
    )
}
fn regen_error(e: RegenApplyError) -> ApiError {
    match e {
        RegenApplyError::Session(e) => e.into(),
        RegenApplyError::SequenceRateMismatch { .. } => error("media_changed"),
        RegenApplyError::Regen(e) => match e {
            RegenError::Plan(PlanError::InvalidTarget(_)) => error("invalid_target"),
            RegenError::NoValidCandidates => error("regen_no_candidates"),
            RegenError::TargetShorterThanAnchors { .. } => error("regen_target_too_short"),
            RegenError::TargetInsidePin => error("regen_target_in_pin"),
            _ => error("regen_failed"),
        },
    }
}
fn start_regeneration(
    state: &AppState,
    expected: Rev,
    style: OneTapStyle,
    target_seconds: u32,
    root: PathBuf,
    ffmpeg: PathBuf,
    emit: Emit,
) -> Result<u32, ApiError> {
    let guard = current_mut(state)?;
    let p = guard.as_ref().expect("project");
    if p.session.revision_state().revision != expected {
        return Err(error("stale_revision"));
    }
    let settings = p.session.sequence_settings();
    // New ids start above every existing clip id, including the tail they replace.
    let first_clip_id = p
        .session
        .timeline_view()?
        .clips
        .iter()
        .map(|c| c.clip_id.0)
        .max()
        .unwrap_or(0)
        .checked_add(1)
        .map(ClipId)
        .ok_or_else(|| error("regen_failed"))?;
    let request = PlanRequest {
        style: match style {
            OneTapStyle::Cinematic => Style::Cinematic,
            OneTapStyle::Highlight => Style::Highlight,
        },
        target_seconds,
        sequence_rate: settings.0,
        first_clip_id,
    };
    // Validates the target (positive, representable) before queueing.
    aero_planner::plan(&request, &[], &[]).map_err(|_| error("invalid_target"))?;
    let media = p.session.media_list().to_vec();
    let epoch = p.epoch;
    let project = state.project.clone();
    let jobs = state.jobs.clone();
    Ok(state.jobs.submit(
        state.project.clone(),
        epoch,
        JobKind::Regenerate,
        emit,
        move |id, cancel, _| {
            let started = Instant::now();
            // Analysis runs without the project lock; publication re-checks everything.
            let Analysis {
                reports,
                analyzed,
                skipped,
            } = analyze_media(&jobs, id, &cancel, &root, &ffmpeg, &media)?;
            let mut guard = project.lock().map_err(|_| error("regen_failed"))?;
            let p = live(&mut guard, epoch, &cancel)?;
            if p.session.revision_state().revision != expected {
                return Err(error("stale_revision"));
            }
            if p.session.sequence_settings() != settings || p.session.media_list() != media {
                return Err(error("media_changed"));
            }
            let outcome =
                aero_planner::apply_regeneration(&mut p.session, expected, &request, &reports)
                    .map_err(regen_error)?;
            let (qn, qd) = settings.0.fps();
            let seconds = |frames: u64| {
                ExactTime::new(i128::from(frames) * i128::from(qd), i128::from(qn))
                    .map_err(|_| error("regen_failed"))
            };
            let count = |v: usize| u32::try_from(v).unwrap_or(u32::MAX);
            let done = Completion {
                path: None,
                revision: Some(outcome.revision),
                wall_time_ms: started.elapsed().as_millis() as u64,
                imported: vec![],
                thumbnails: vec![],
                one_tap: None,
                regeneration: Some(RegenSummary {
                    style,
                    requested_seconds: target_seconds,
                    sequence_rate: settings.0,
                    changed: outcome.changed,
                    anchor_frames: outcome.anchor_frames,
                    target_frames: outcome.target_frames,
                    achieved_frames: outcome.achieved_frames,
                    shortfall_frames: outcome.shortfall_frames,
                    anchor: seconds(outcome.anchor_frames)?,
                    target: seconds(outcome.target_frames)?,
                    achieved: seconds(outcome.achieved_frames)?,
                    shortfall: outcome.shortfall,
                    shortfall_reason: outcome.shortfall_reason.map(|r| match r {
                        RegenShortfall::InsufficientCandidates => {
                            RegenShortfallReason::InsufficientCandidates
                        }
                        RegenShortfall::BatchLimit => RegenShortfallReason::BatchLimit,
                        RegenShortfall::PinnedTail => RegenShortfallReason::PinnedTail,
                    }),
                    deleted_clips: count(outcome.deleted_clips),
                    added_clips: count(outcome.added_clips),
                    analyzed_media: analyzed,
                    skipped_media: skipped,
                }),
            };
            if !outcome.changed {
                // An up-to-date tail made no revision: nothing to save.
                jobs.update(id, |s| {
                    s.state = JobState::Done;
                    s.completion = Some(done.clone());
                });
                return Ok(done);
            }
            publish_applied(&jobs, id, p, done)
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
