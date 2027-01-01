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
    AudioMode, CancellationToken, DescriptorResolver, OutputResolution, RenderGraph, RenderSettings,
};
use std::{
    collections::BTreeMap,
    sync::{Arc, atomic::AtomicBool},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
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
    Music,
    Sounds,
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
    /// User-visible explanation when an export completed with degraded output.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    /// Present only for a creative One Tap; says which film was made.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creative: Option<CreativeSummary>,
}
/// What a creative One Tap decided, so the UI can name it and offer another one.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct CreativeSummary {
    pub recipe: String,
    pub seed: u32,
    pub bpm: u32,
    pub mood: String,
    pub clips: u32,
    pub picture_seconds: u32,
    pub has_music: bool,
    /// The soundtrack came from the local AI music model, not the built-in composer.
    pub ai_music: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize, Type)]
pub enum OneTapStyle {
    Cinematic,
    Highlight,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, serde::Deserialize, Type)]
pub enum OneTapBookendFade {
    None,
    Short,
    #[default]
    Normal,
    Long,
}
impl From<OneTapBookendFade> for aero_planner::BookendFade {
    fn from(fade: OneTapBookendFade) -> Self {
        match fade {
            OneTapBookendFade::None => Self::None,
            OneTapBookendFade::Short => Self::Short,
            OneTapBookendFade::Normal => Self::Normal,
            OneTapBookendFade::Long => Self::Long,
        }
    }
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
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize, Type)]
pub enum RegenScope {
    EndOfTimeline,
    AllUnprotectedParts,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
pub enum RegenShortfallReason {
    InsufficientCandidates,
    BatchLimit,
    PinnedTail,
}
/// Authoritative result of a regeneration (tail or interior gaps).
/// The plan, rules and batch never reach the UI. Durations are exact rational
/// seconds, so the UI never recomputes time.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Type)]
pub struct RegenSummary {
    pub style: OneTapStyle,
    pub scope: RegenScope,
    pub requested_seconds: u32,
    pub sequence_rate: FrameRate,
    /// False when the timeline already matched the plan: no revision was created.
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
    pub gaps_filled: u32,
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
    ExportSource,
    Export720p,
    Export1080p,
    Export4K30,
    Export1080pVertical,
    Export4KVertical,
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
            "autosave_failed" => "The change was applied but the project could not be saved",
            "regen_no_candidates" => "No valid shots can fill the tail; the timeline is unchanged",
            "regen_gap_unfillable" => {
                "An interior gap cannot be filled exactly; the timeline is unchanged"
            }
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
    fn is_running(&self, id: u32) -> bool {
        self.entries
            .lock()
            .expect("jobs lock")
            .get(&id)
            .is_some_and(|e| matches!(e.status.state, JobState::Queued | JobState::Running))
    }
    pub fn cancel_all(&self) {
        for e in self.entries.lock().expect("jobs lock").values_mut() {
            Self::cancel_entry(e);
        }
    }
    /// Jobs use the whole computer and wait for each other. Music is made
    /// elsewhere, so it holds nobody up.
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
        let run = move || {
            if cancel.load(Ordering::Acquire) {
                return;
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
        };
        if matches!(kind, JobKind::Music | JobKind::Sounds) {
            std::thread::spawn(run);
        } else {
            self.queue.submit(move |_, _| {
                run();
                Ok(())
            });
        }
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
    places::trust(&app, paths.iter().map(Path::new));
    let root = cache_root(&app)?;
    let film = current_mut(&state)?.as_ref().and_then(|p| p.path.clone());
    let Some(film) = film else {
        return start_import(&state, paths, root, emitter(app));
    };
    // The app may be closed before all of them are in the film.
    waiting::begin(&app, &film, &paths);
    let tell = emitter(app.clone());
    let emit: Emit = {
        let (app, film, paths) = (app.clone(), film.clone(), paths.clone());
        Arc::new(move |status| {
            match status.state {
                JobState::Done | JobState::Failed => {
                    waiting::finished(&app, status.id, &film, &paths);
                }
                JobState::Cancelled => waiting::interrupted(&app, status.id),
                _ => {}
            }
            tell(status);
        })
    };
    let job = start_import(&state, paths.clone(), root, emit)?;
    waiting::started(&app, job, &film, paths);
    // A very short one may be over already.
    if !state.jobs.is_running(job) {
        waiting::interrupted(&app, job);
    }
    Ok(job)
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
            // A video that is already in the film is not taken twice.
            let known: Vec<PathBuf> = {
                let mut guard = project.lock().map_err(|_| error("import_failed"))?;
                let p = live(&mut guard, epoch, &cancel)?;
                let media = p.session.media_list().iter();
                media.map(|m| m.original_path.clone()).collect()
            };
            let paths: Vec<PathBuf> = paths.into_iter().filter(|p| !known.contains(p)).collect();
            let total = paths.len();
            let mut skipped = 0;
            for (n, path) in paths.into_iter().enumerate() {
                if cancel.load(Ordering::Acquire) {
                    return Err(error("job_cancelled"));
                }
                // `frames` count videos here; percent is of the whole import.
                let report = |percent: u8| {
                    jobs.update(id, |s| {
                        let part = (n * 100 + usize::from(percent)) / total;
                        s.percent = Some(u8::try_from(part).unwrap_or(100));
                        s.frames_done = Some(n as u64);
                        s.total_frames = Some(total as u64);
                    });
                };
                report(0);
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
                    &report,
                );
                let Ok(media) = media else {
                    if cancel.load(Ordering::Acquire) {
                        return Err(error("job_cancelled"));
                    }
                    // One damaged file does not stop the others.
                    skipped += 1;
                    continue;
                };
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
                        filmed_on: media.filmed_on,
                        srt_path: media.srt_path,
                        role: Default::default(),
                    })
                    .map_err(|_| error("import_failed"))?;
                autosave(p)?;
                imported.push(media_id);
            }
            if skipped > 0 && imported.is_empty() {
                return Err(error("import_failed"));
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
                warning: (skipped > 0).then(|| format!("{skipped}")),
                creative: None,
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
    include_audio: bool,
) -> Result<u32, ApiError> {
    start_render(
        &state,
        None,
        Some((preset, PathBuf::from(out_path), overwrite, include_audio).into()),
        cache_root(&app)?,
        emitter(app),
    )
}
/// An export with its settings and its place.
struct Export {
    as_what: AsWhat,
    path: PathBuf,
    replace: bool,
    sound: bool,
}
impl From<(ExportPreset, PathBuf, bool, bool)> for Export {
    fn from((preset, path, replace, sound): (ExportPreset, PathBuf, bool, bool)) -> Self {
        Self {
            as_what: AsWhat::Preset(preset),
            path,
            replace,
            sound,
        }
    }
}
enum AsWhat {
    Preset(ExportPreset),
    Wish(crate::export::ExportWish, Arc<aero_studio::Studio>),
}
fn start_render(
    state: &AppState,
    expected: Option<Rev>,
    export: Option<Export>,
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
    let mut chosen = None;
    let settings = match export.as_ref().map(|e| &e.as_what) {
        None => RenderSettings::Preview,
        Some(AsWhat::Wish(wish, _)) => {
            let (output, size, _) = wish.checked()?;
            chosen = Some(size);
            RenderSettings::Custom(output)
        }
        Some(AsWhat::Preset(preset)) => match preset {
            ExportPreset::ExportSource => RenderSettings::ExportSource,
            ExportPreset::Export720p => RenderSettings::Export720p,
            ExportPreset::Export1080p => RenderSettings::Export1080p,
            ExportPreset::Export4K30 => RenderSettings::Export4K30,
            ExportPreset::Export1080pVertical => RenderSettings::Export1080pVertical,
            ExportPreset::Export4KVertical => RenderSettings::Export4KVertical,
        },
    };
    if matches!(
        settings,
        RenderSettings::Export4K30 | RenderSettings::Export4KVertical
    ) && !matches!(rate, FrameRate::Fps30 | FrameRate::Fps29_97)
    {
        return Err(ApiError {
            code: "unsupported_export_rate".into(),
            message: "4K30 export requires a 30 or 30000/1001 sequence".into(),
        });
    }
    let resolution = match settings {
        RenderSettings::Preview | RenderSettings::ExportSource | RenderSettings::Custom(_) => {
            chosen.unwrap_or(OutputResolution {
                width: resolution.width,
                height: resolution.height,
            })
        }
        RenderSettings::Export720p => OutputResolution {
            width: 1280,
            height: 720,
        },
        RenderSettings::Export1080p => OutputResolution {
            width: 1920,
            height: 1080,
        },
        RenderSettings::Export4K30 => OutputResolution {
            width: 3840,
            height: 2160,
        },
        RenderSettings::Export1080pVertical => OutputResolution {
            width: 1080,
            height: 1920,
        },
        RenderSettings::Export4KVertical => OutputResolution {
            width: 2160,
            height: 3840,
        },
    };
    let mut graph = RenderGraph::from_session(&p.session, rate, resolution)
        .map_err(|_| error("render_failed"))?;
    let session = p.session.clone();
    let media = p.session.media_list().to_vec();
    // Keep the soundtrack paired with the same revision as the graph and
    // media snapshot used by this render job.
    let mut bgm_spec = p
        .session
        .background_music()
        .map(aero_render::BackgroundMusicSpec::from);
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
            let (path, elapsed) = if let Some(Export {
                as_what,
                path,
                replace: overwrite,
                sound: include_audio,
            }) = export
            {
                if let AsWhat::Wish(wish, studio) = &as_what {
                    if !wish.bars {
                        find_subjects(studio, &session, &mut graph);
                    }
                    if let Some(music) = &mut bgm_spec {
                        music.beats_ms = studio.beats_for(music, &graph);
                    }
                }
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
                let stage = TemporaryOutput::new(stage_dir.0.join("export.tmp"));
                let audio_mode = if include_audio {
                    AudioMode::SourceAudio
                } else {
                    AudioMode::Silent
                };
                let (_, _, elapsed, warning) = aero_render::export_with_bgm(
                    &SystemRunner,
                    &graph,
                    &media,
                    &DescriptorResolver,
                    settings,
                    ffmpeg.clone(),
                    &stage.path,
                    false,
                    &token,
                    audio_mode,
                    bgm_spec.as_ref(),
                    progress,
                )
                .map_err(log_render_failure)?;
                let mut guard = project.lock().map_err(|_| error("render_failed"))?;
                live(&mut guard, epoch, &cancel)?;
                if overwrite {
                    std::fs::rename(&stage.path, &path).map_err(|_| error("render_failed"))?;
                } else {
                    // Atomic no-clobber publication, including a destination created during rendering.
                    match std::fs::hard_link(&stage.path, &path) {
                        Ok(()) => {}
                        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                            return Err(error("output_exists"));
                        }
                        Err(e) => {
                            // Some volumes or scanners refuse hard links. Fall back to a
                            // rename, still never replacing a file that appeared meanwhile.
                            eprintln!("hard link failed ({e}); falling back to rename");
                            if path.exists() {
                                return Err(error("output_exists"));
                            }
                            std::fs::rename(&stage.path, &path)
                                .map_err(|_| error("render_failed"))?;
                        }
                    }
                }
                let done = Completion {
                    path: Some(path.to_string_lossy().into_owned()),
                    revision: Some(revision),
                    wall_time_ms: elapsed.as_millis() as u64,
                    imported: vec![],
                    thumbnails: vec![],
                    one_tap: None,
                    regeneration: None,
                    warning,
                    creative: None,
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
                .map_err(log_render_failure)?;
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
                warning: None,
                creative: None,
            })
        },
    ))
}
/// A picture of another shape is cut out around the subject of every clip.
fn find_subjects(
    studio: &aero_studio::Studio,
    session: &aero_api::ProjectSession,
    graph: &mut RenderGraph,
) {
    let (width, height) = (
        u64::from(graph.resolution.width),
        u64::from(graph.resolution.height),
    );
    // Footage is 16:9. What part of it stays, in thousandths?
    let (cut, visible) = if width * 9 < height * 16 {
        (aero_studio::Cut::Sides, width * 9 * 1000 / (height * 16))
    } else {
        (
            aero_studio::Cut::TopAndBottom,
            height * 16 * 1000 / (width * 9),
        )
    };
    if visible > 985 {
        return;
    }
    let found = studio.subjects(session, cut, u16::try_from(visible).unwrap_or(1000));
    for (segment, focus) in graph.segments.iter_mut().zip(found) {
        segment.focus = focus;
    }
}

/// Keep the renderer's detail (FFmpeg's own message) in the log; the UI only
/// gets the short code.
fn log_render_failure(e: aero_render::RenderError) -> ApiError {
    if matches!(e, aero_render::RenderError::Cancelled) {
        return error("job_cancelled");
    }
    eprintln!("render failed: {e}");
    error("render_failed")
}

/// The FFmpeg program every job runs.
pub(crate) fn ffmpeg_program() -> PathBuf {
    aero_media::tools::ffmpeg()
}
/// Work that does not go on by itself when the app is opened again.
pub(crate) fn would_be_lost(state: &AppState) -> bool {
    let entries = state.jobs.entries.lock().expect("jobs lock");
    entries.values().any(|e| {
        matches!(e.status.state, JobState::Queued | JobState::Running)
            && matches!(
                e.status.kind,
                JobKind::Export | JobKind::Music | JobKind::Sounds
            )
    })
}
/// Something is being read, made or exported.
pub(crate) fn at_work(state: &AppState) -> bool {
    let entries = state.jobs.entries.lock().expect("jobs lock");
    entries
        .values()
        .any(|e| matches!(e.status.state, JobState::Queued | JobState::Running))
}
/// Build and apply a One Tap initial timeline. The plan is applied by the
/// backend only (never replayed by the UI), as one revision on an empty timeline.
#[tauri::command]
#[specta::specta]
pub fn one_tap(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    expected_revision: Rev,
    style: OneTapStyle,
    target_seconds: u32,
    bookend_fade: OneTapBookendFade,
) -> Result<u32, ApiError> {
    start_one_tap(
        &state,
        expected_revision,
        style,
        target_seconds,
        bookend_fade,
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
#[allow(clippy::too_many_arguments)]
fn start_one_tap(
    state: &AppState,
    expected: Rev,
    style: OneTapStyle,
    target_seconds: u32,
    bookend_fade: OneTapBookendFade,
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
        bookend_fade: bookend_fade.into(),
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
                warning: None,
                creative: None,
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
        RegenScope::EndOfTimeline,
        cache_root(&app)?,
        ffmpeg_program(),
        emitter(app),
    )
}
/// Regenerate all unprotected interior parts between anchors, plus the tail.
#[tauri::command]
#[specta::specta]
pub fn regenerate_unprotected(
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
        RegenScope::AllUnprotectedParts,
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
fn gap_regen_error(e: aero_planner::GapRegenApplyError) -> ApiError {
    match e {
        aero_planner::GapRegenApplyError::Session(e) => e.into(),
        aero_planner::GapRegenApplyError::SequenceRateMismatch { .. } => error("media_changed"),
        aero_planner::GapRegenApplyError::GapRegen(e) => match e {
            aero_planner::GapRegenError::Plan(PlanError::InvalidTarget(_)) => {
                error("invalid_target")
            }
            aero_planner::GapRegenError::GapUnfillable { .. } => error("regen_gap_unfillable"),
            aero_planner::GapRegenError::TargetShorterThanAnchors { .. } => {
                error("regen_target_too_short")
            }
            _ => error("regen_failed"),
        },
    }
}
#[allow(clippy::too_many_arguments)]
pub(crate) fn start_regeneration(
    state: &AppState,
    expected: Rev,
    style: OneTapStyle,
    target_seconds: u32,
    scope: RegenScope,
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
        bookend_fade: Default::default(),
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
            let count = |v: usize| u32::try_from(v).unwrap_or(u32::MAX);
            let (
                revision,
                changed,
                anchor_frames,
                target_frames,
                achieved_frames,
                shortfall_frames,
                shortfall,
                shortfall_reason,
                deleted_clips,
                added_clips,
                gaps_filled,
            ) = match scope {
                RegenScope::EndOfTimeline => {
                    let outcome = aero_planner::apply_regeneration(
                        &mut p.session,
                        expected,
                        &request,
                        &reports,
                    )
                    .map_err(regen_error)?;
                    (
                        outcome.revision,
                        outcome.changed,
                        outcome.anchor_frames,
                        outcome.target_frames,
                        outcome.achieved_frames,
                        outcome.shortfall_frames,
                        outcome.shortfall,
                        outcome.shortfall_reason,
                        outcome.deleted_clips,
                        outcome.added_clips,
                        0,
                    )
                }
                RegenScope::AllUnprotectedParts => {
                    let outcome = aero_planner::apply_gap_regeneration(
                        &mut p.session,
                        expected,
                        &request,
                        &reports,
                    )
                    .map_err(gap_regen_error)?;
                    (
                        outcome.revision,
                        outcome.changed,
                        outcome.anchor_frames,
                        outcome.target_frames,
                        outcome.achieved_frames,
                        outcome.shortfall_frames,
                        outcome.shortfall,
                        outcome.shortfall_reason,
                        outcome.deleted_clips,
                        outcome.added_clips,
                        count(outcome.gaps_filled),
                    )
                }
            };
            let (qn, qd) = settings.0.fps();
            let seconds = |frames: u64| {
                ExactTime::new(i128::from(frames) * i128::from(qd), i128::from(qn))
                    .map_err(|_| error("regen_failed"))
            };
            let done = Completion {
                path: None,
                revision: Some(revision),
                wall_time_ms: started.elapsed().as_millis() as u64,
                imported: vec![],
                thumbnails: vec![],
                one_tap: None,
                regeneration: Some(RegenSummary {
                    style,
                    scope,
                    requested_seconds: target_seconds,
                    sequence_rate: settings.0,
                    changed,
                    anchor_frames,
                    target_frames,
                    achieved_frames,
                    shortfall_frames,
                    anchor: seconds(anchor_frames)?,
                    target: seconds(target_frames)?,
                    achieved: seconds(achieved_frames)?,
                    shortfall,
                    shortfall_reason: shortfall_reason.map(|r| match r {
                        RegenShortfall::InsufficientCandidates => {
                            RegenShortfallReason::InsufficientCandidates
                        }
                        RegenShortfall::BatchLimit => RegenShortfallReason::BatchLimit,
                        RegenShortfall::PinnedTail => RegenShortfallReason::PinnedTail,
                    }),
                    deleted_clips: count(deleted_clips),
                    added_clips: count(added_clips),
                    gaps_filled,
                    analyzed_media: analyzed,
                    skipped_media: skipped,
                }),
                warning: None,
                creative: None,
            };
            if !changed {
                // An up-to-date plan made no revision: nothing to save.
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
pub fn cancel_job(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: u32,
) -> Result<(), ApiError> {
    waiting::forget(&app, id);
    mcp_cancel_job(&state, id)
}

/// Export the film with everything chosen by the person or the AI.
pub(crate) fn start_export(
    app: &tauri::AppHandle,
    wish: crate::export::ExportWish,
    path: PathBuf,
    replace: bool,
) -> Result<u32, ApiError> {
    start_render(
        &app.state::<AppState>(),
        None,
        Some(Export {
            as_what: AsWhat::Wish(wish, crate::mcp::studio(app)?),
            path,
            replace,
            sound: wish.audio_kbps > 0,
        }),
        cache_root(app)?,
        emitter(app.clone()),
    )
}

/// What an AI made for the library.
pub(crate) struct Made {
    /// Name in the library, when there is one.
    pub name: Option<String>,
    pub warning: Option<String>,
}

/// Make music or sounds beside everything else.
pub(crate) fn start_making(
    app: &tauri::AppHandle,
    kind: JobKind,
    make: impl FnOnce(&AtomicBool) -> Result<Made, ApiError> + Send + 'static,
) -> Result<u32, ApiError> {
    let state = app.state::<AppState>();
    let epoch = lock(&state)?
        .as_ref()
        .ok_or_else(|| error("no_project"))?
        .epoch;
    let started = Instant::now();
    Ok(state.jobs.submit(
        state.project.clone(),
        epoch,
        kind,
        emitter(app.clone()),
        move |_, cancel, _| {
            let made = make(&cancel)?;
            Ok(Completion {
                path: made.name,
                revision: None,
                wall_time_ms: started.elapsed().as_millis() as u64,
                imported: vec![],
                thumbnails: vec![],
                one_tap: None,
                regeneration: None,
                warning: made.warning,
                creative: None,
            })
        },
    ))
}

/// Job state for the AI: progress and a file name, never a path.
pub(crate) fn mcp_job_json(state: &AppState, id: u32) -> Result<serde_json::Value, ApiError> {
    let status = state
        .jobs
        .entries
        .lock()
        .expect("jobs lock")
        .get(&id)
        .map(|e| e.status.clone())
        .ok_or_else(|| error("unknown_job"))?;
    let done = status.completion.as_ref();
    Ok(serde_json::json!({
        "job": status.id,
        "state": match status.state {
            JobState::Queued => "queued",
            JobState::Running => "running",
            JobState::Done => "done",
            JobState::Failed => "failed",
            JobState::Cancelled => "cancelled",
        },
        "percent": status.frames_done.zip(status.total_frames)
            .map(|(done, total)| done * 100 / total.max(1)),
        "error": status.error.as_ref().map(|e| match e.code.as_str() {
            // Says what to tell the person, never what the helper wrote.
            "helper_limit" => "the allowance of the person's plan is used up".to_owned(),
            "helper_signed_out" => "the program is not signed in".to_owned(),
            "helper_missing" => "the program is not installed".to_owned(),
            code => code.to_owned(),
        }),
        "file": done.and_then(|c| c.path.as_deref())
            .and_then(|p| std::path::Path::new(p).file_name())
            .map(|n| n.to_string_lossy().into_owned()),
        "warning": done.and_then(|c| c.warning.clone()),
    }))
}

pub(crate) fn mcp_cancel_job(state: &AppState, id: u32) -> Result<(), ApiError> {
    let _project = lock(state)?;
    let mut entries = state.jobs.entries.lock().expect("jobs lock");
    Jobs::cancel_entry(entries.get_mut(&id).ok_or_else(|| error("unknown_job"))?);
    Ok(())
}

/// Open the containing folder of an exported file in Explorer, selecting it.
/// Uses SHOpenFolderAndSelectItems to avoid explorer.exe command-line quoting
/// issues with paths containing spaces. Returns an error on failure.
#[tauri::command]
#[specta::specta]
#[allow(unsafe_code)]
pub fn reveal_in_explorer(path: String) -> Result<(), ApiError> {
    if path.is_empty() {
        return Err(error("reveal_failed"));
    }
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;
    #[link(name = "shell32")]
    unsafe extern "system" {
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
        fn ILRemoveLastID(pidl: *mut std::ffi::c_void) -> i32;
        fn ILFindLastID(pidl: *const std::ffi::c_void) -> *const std::ffi::c_void;
    }
    #[link(name = "ole32")]
    unsafe extern "system" {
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
            return Err(error("reveal_failed"));
        }
        let parent_pidl = ILClone(file_pidl);
        if parent_pidl.is_null() || ILRemoveLastID(parent_pidl) == 0 {
            CoTaskMemFree(file_pidl);
            if !parent_pidl.is_null() {
                CoTaskMemFree(parent_pidl);
            }
            return Err(error("reveal_failed"));
        }
        let child_ptr = ILFindLastID(file_pidl);
        let apidl = [child_ptr];
        let hr = SHOpenFolderAndSelectItems(parent_pidl, 1, apidl.as_ptr(), 0);
        CoTaskMemFree(file_pidl);
        CoTaskMemFree(parent_pidl);
        if hr < 0 {
            Err(error("reveal_failed"))
        } else {
            Ok(())
        }
    }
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
pub(crate) fn discover_folders(inputs: &[PathBuf]) -> Result<Vec<PathBuf>, import::ImportError> {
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

/// Build a different, complete film every time: a seeded plan (arc, beat-timed
/// cuts, transitions, slow motion, looks) plus music composed for it, applied
/// as one undoable edit. The same seed repeats the same film.
#[tauri::command]
#[specta::specta]
pub fn one_tap_creative(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    expected_revision: Rev,
    target_seconds: u32,
    seed: Option<u32>,
) -> Result<u32, ApiError> {
    let seed = match seed {
        Some(seed) => seed,
        None => {
            let mut bytes = [0u8; 4];
            getrandom::fill(&mut bytes).map_err(|_| error("one_tap_failed"))?;
            u32::from_le_bytes(bytes)
        }
    };
    start_one_tap_creative(
        &state,
        expected_revision,
        target_seconds,
        seed,
        cache_root(&app)?,
        crate::mcp::music_dir(&app)?,
        crate::musicgen::local_server_url(&app),
        ffmpeg_program(),
        emitter(app),
    )
}

/// Text for the local music model: mood, recipe feel and the cut tempo.
fn creative_music_prompt(mood: &str, recipe: &str, bpm: u32) -> String {
    let feel = match mood {
        "epic" => "epic, soaring, big drums building to a climax",
        "dark" => "dark, moody, brooding low strings and pulse",
        "bright" => "bright, uplifting, driving and playful",
        "warm" => "warm, nostalgic, gentle piano and soft pads",
        _ => "calm, spacious, floating ambient textures",
    };
    format!(
        "Instrumental cinematic soundtrack for an aerial drone film ({recipe}), {feel}, {bpm} BPM, steady beat, clear intro, build and peak, no vocals, clean mix, gentle ending."
    )
}

fn music_mood(name: &str) -> aero_music::Mood {
    match name {
        "epic" => aero_music::Mood::Epic,
        "dark" => aero_music::Mood::Dark,
        "bright" => aero_music::Mood::Bright,
        "warm" => aero_music::Mood::Warm,
        _ => aero_music::Mood::Calm,
    }
}

#[allow(clippy::too_many_arguments)]
fn start_one_tap_creative(
    state: &AppState,
    expected: Rev,
    target_seconds: u32,
    seed: u32,
    root: PathBuf,
    music_dir: PathBuf,
    music_server: String,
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
    let request = aero_planner::CreativeRequest {
        seed: u64::from(seed),
        target_seconds,
        sequence_rate: settings.0,
        first_clip_id: ClipId(1),
        recipe: None,
    };
    aero_planner::plan_creative(&request, &[], &[]).map_or_else(
        |e| match e {
            aero_planner::PlanError::InvalidTarget(_) => Err(error("invalid_target")),
            _ => Ok(()),
        },
        |_| Ok(()),
    )?;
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
            let Analysis {
                reports,
                analyzed,
                skipped,
            } = analyze_media(&jobs, id, &cancel, &root, &ffmpeg, &media)?;
            let plan = aero_planner::plan_creative(&request, &media, &reports)
                .map_err(|_| error("one_tap_no_candidates"))?;
            // Music for this very edit. A running local ACE-Step model writes a real
            // track (up to four minutes of waiting); otherwise, or on any failure, the
            // built-in composer answers instantly.
            let mood = plan.recipe.music_mood();
            let generated = aero_ai::music::local_server_online(&music_server)
                .then(|| {
                    aero_ai::music::generate_music_local_within(
                        &music_server,
                        &creative_music_prompt(mood, plan.recipe.name(), plan.bpm),
                        u64::from(plan.picture_seconds()) + 3,
                        &cancel,
                        Duration::from_secs(240),
                    )
                    .ok()
                })
                .flatten()
                .and_then(|bytes| {
                    aero_studio::store_in_library(
                        &music_dir,
                        &format!("creative-{seed}.mp3"),
                        &bytes,
                    )
                    .ok()
                });
            let ai_music = generated.is_some();
            let composed = generated.or_else(|| {
                aero_music::render_wav(&aero_music::compose(&aero_music::ComposeSpec {
                    seed: u64::from(seed),
                    bpm: plan.bpm,
                    seconds: plan.picture_seconds(),
                    mood: music_mood(mood),
                    peak_bar: None,
                    band: None,
                    course: aero_music::Course::Grows,
                    instruments: Vec::new(),
                    drums: None,
                    scenes: Vec::new(),
                }))
                .ok()
                .and_then(|wav| {
                    aero_studio::store_in_library(&music_dir, &format!("creative-{seed}.wav"), &wav)
                        .ok()
                })
            });
            let music = composed
                .as_ref()
                .map(|name| (music_dir.join(name).to_string_lossy().into_owned(), -8.0));
            let mut guard = project.lock().map_err(|_| error("one_tap_failed"))?;
            let p = live(&mut guard, epoch, &cancel)?;
            if p.session.revision_state().revision != expected {
                return Err(error("stale_revision"));
            }
            if p.session.sequence_settings() != settings || p.session.media_list() != media {
                return Err(error("media_changed"));
            }
            let revision =
                aero_planner::apply_creative_plan(&mut p.session, expected, &plan, music)
                    .map_err(apply_error)?;
            let count = |v: usize| u32::try_from(v).unwrap_or(u32::MAX);
            let (qn, qd) = (
                i128::from(settings.0.fps().0),
                i128::from(settings.0.fps().1),
            );
            let exact = |frames: u64| {
                ExactTime::new(i128::from(frames) * qd, qn)
                    .unwrap_or_else(|_| ExactTime::new(0, 1).expect("zero"))
            };
            let done = Completion {
                path: None,
                revision: Some(revision),
                wall_time_ms: started.elapsed().as_millis() as u64,
                imported: vec![],
                thumbnails: vec![],
                one_tap: Some(OneTapSummary {
                    style: OneTapStyle::Cinematic,
                    requested_seconds: target_seconds,
                    sequence_rate: plan.sequence_rate,
                    target_frames: plan.target_frames,
                    achieved_frames: plan.achieved_frames,
                    shortfall_frames: plan.target_frames.saturating_sub(plan.achieved_frames),
                    target: exact(plan.target_frames),
                    achieved: exact(plan.achieved_frames),
                    shortfall: exact(plan.target_frames.saturating_sub(plan.achieved_frames)),
                    shortfall_reason: None,
                    clips: count(plan.clips.len()),
                    analyzed_media: analyzed,
                    skipped_media: skipped,
                    candidates: count(plan.clips.len()),
                    skipped_candidates: 0,
                }),
                regeneration: None,
                warning: None,
                creative: Some(CreativeSummary {
                    recipe: plan.recipe.name().to_owned(),
                    seed,
                    bpm: plan.bpm,
                    mood: plan.recipe.music_mood().to_owned(),
                    clips: count(plan.clips.len()),
                    picture_seconds: plan.picture_seconds(),
                    has_music: composed.is_some(),
                    ai_music,
                }),
            };
            publish_applied(&jobs, id, p, done)
        },
    ))
}
