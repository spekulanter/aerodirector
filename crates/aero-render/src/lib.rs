//! Canonical, path-free render graph and FFmpeg adapter.
use aero_api::{MediaDescriptor, ProjectSession, TimelineView};
use aero_core::{
    ids::MediaId,
    source::ExactTime,
    time::{FLICKS_PER_SECOND, FrameRate, Rational32, SeqTime},
};
use aero_media::runner::{ProcessRunner, ProcessSpec};
use std::{
    collections::BTreeMap,
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OutputResolution {
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RenderSegment {
    pub media_id: MediaId,
    pub source_in: ExactTime,
    pub source_out: ExactTime,
    pub seq_start: SeqTime,
    pub duration: SeqTime,
    pub source_first_frame: i64,
    pub source_end_frame: i64,
    pub sequence_first_frame: i64,
    pub frame_count: u64,
    pub muted: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RenderGraph {
    pub frame_rate: Rational32,
    pub resolution: OutputResolution,
    pub segments: Vec<RenderSegment>,
    pub total_frames: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum RenderError {
    #[error("timeline boundary does not map to an exact frame")]
    InexactBoundary,
    #[error("timeline has a gap, overlap, or invalid segment")]
    NonContiguous,
    #[error("media {0:?} is missing")]
    MissingMedia(MediaId),
    #[error("media path is unavailable for requested quality")]
    MissingPath,
    #[error("decode mode {0:?} is incompatible with the render graph")]
    IncompatibleDecodeMode(DecodeMode),
    #[error("render was cancelled")]
    Cancelled,
    #[error("render process failed: {0}")]
    Process(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

impl RenderGraph {
    pub fn from_session(
        session: &ProjectSession,
        frame_rate: FrameRate,
        resolution: OutputResolution,
    ) -> Result<Self, RenderError> {
        let timeline = session
            .timeline_view()
            .map_err(|e| RenderError::Process(e.to_string()))?;
        Self::from_read_models(&timeline, session.media_list(), frame_rate, resolution)
    }

    pub fn from_read_models(
        timeline: &TimelineView,
        descriptors: &[MediaDescriptor],
        frame_rate: FrameRate,
        resolution: OutputResolution,
    ) -> Result<Self, RenderError> {
        let (num, den) = frame_rate.fps();
        let mut clips = timeline.clips.clone();
        let media: BTreeMap<_, _> = descriptors.iter().map(|m| (m.id, m)).collect();
        clips.sort_by_key(|c| c.sequence_start);
        let mut segments = Vec::with_capacity(clips.len());
        let mut expected_seq = SeqTime::ZERO;
        let mut total_frames = 0u64;
        for clip in clips {
            if clip.sequence_start != expected_seq || clip.duration.0 <= 0 {
                return Err(RenderError::NonContiguous);
            }
            let sequence_end = clip
                .sequence_start
                .checked_add(clip.duration)
                .ok_or(RenderError::NonContiguous)?;
            let seq_first = frame_rate
                .seq_to_frame_exact(clip.sequence_start)
                .ok_or(RenderError::InexactBoundary)?;
            let seq_end = frame_rate
                .seq_to_frame_exact(sequence_end)
                .ok_or(RenderError::InexactBoundary)?;
            let descriptor = media
                .get(&clip.media_id)
                .ok_or(RenderError::MissingMedia(clip.media_id))?;
            let source_first = source_frame(
                clip.source_in,
                i64::from(descriptor.frame_rate.num),
                i64::from(descriptor.frame_rate.den),
            )?;
            let source_end = source_frame(
                clip.source_out,
                i64::from(descriptor.frame_rate.num),
                i64::from(descriptor.frame_rate.den),
            )?;
            if source_end <= source_first || seq_end <= seq_first {
                return Err(RenderError::InexactBoundary);
            }
            let source_rate_num = i128::from(descriptor.frame_rate.num);
            let source_rate_den = i128::from(descriptor.frame_rate.den);
            let source_duration = i128::from(source_end - source_first)
                .checked_mul(source_rate_den)
                .and_then(|v| v.checked_mul(i128::from(FLICKS_PER_SECOND)))
                .ok_or(RenderError::InexactBoundary)?;
            let sequence_duration = i128::from(clip.duration.0)
                .checked_mul(source_rate_num)
                .ok_or(RenderError::InexactBoundary)?;
            if source_duration != sequence_duration {
                return Err(RenderError::InexactBoundary);
            }
            let count =
                u64::try_from(seq_end - seq_first).map_err(|_| RenderError::NonContiguous)?;
            total_frames = total_frames
                .checked_add(count)
                .ok_or(RenderError::NonContiguous)?;
            segments.push(RenderSegment {
                media_id: clip.media_id,
                source_in: clip.source_in,
                source_out: clip.source_out,
                seq_start: clip.sequence_start,
                duration: clip.duration,
                source_first_frame: source_first,
                source_end_frame: source_end,
                sequence_first_frame: seq_first,
                frame_count: count,
                muted: clip.muted,
            });
            expected_seq = sequence_end;
        }
        if segments.is_empty() {
            return Err(RenderError::NonContiguous);
        }
        Ok(Self {
            frame_rate: Rational32::new(num as i32, den as i32),
            resolution,
            segments,
            total_frames,
        })
    }
}

fn source_frame(t: ExactTime, fps_num: i64, fps_den: i64) -> Result<i64, RenderError> {
    t.validate().map_err(|_| RenderError::InexactBoundary)?;
    let n = t
        .num
        .checked_mul(i128::from(fps_num))
        .ok_or(RenderError::InexactBoundary)?;
    let d = t
        .den
        .checked_mul(i128::from(fps_den))
        .ok_or(RenderError::InexactBoundary)?;
    if n % d != 0 {
        return Err(RenderError::InexactBoundary);
    }
    i64::try_from(n / d).map_err(|_| RenderError::InexactBoundary)
}

fn time_for_frame(frame: i64, fps_num: i32, fps_den: i32) -> Result<String, RenderError> {
    if frame == 0 {
        return Ok("0.000000000".into());
    }
    let numerator = i128::from(frame)
        .checked_mul(i128::from(fps_den))
        .and_then(|v| v.checked_mul(1_000_000_000))
        .ok_or(RenderError::InexactBoundary)?;
    let nanos = numerator / i128::from(fps_num);
    Ok(format!(
        "{}.{:09}",
        nanos / 1_000_000_000,
        nanos % 1_000_000_000
    ))
}

fn time_for_frame_ceil(frame: i64, fps_num: i32, fps_den: i32) -> Result<String, RenderError> {
    if frame == 0 {
        return Ok("0.000000000".into());
    }
    let numerator = i128::from(frame)
        .checked_mul(i128::from(fps_den))
        .and_then(|v| v.checked_mul(1_000_000_000))
        .ok_or(RenderError::InexactBoundary)?;
    let fps = i128::from(fps_num);
    let nanos = (numerator + fps - 1) / fps;
    Ok(format!(
        "{}.{:09}",
        nanos / 1_000_000_000,
        nanos % 1_000_000_000
    ))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderSettings {
    Preview,
    Export1080p,
    Export4K30,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MediaQuality {
    Proxy,
    Original,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DecodeMode {
    Cuda,
    D3d11va,
    Software,
}
impl DecodeMode {
    pub fn name(self) -> &'static str {
        match self {
            Self::Cuda => "cuda",
            Self::D3d11va => "d3d11va",
            Self::Software => "software",
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Encoder {
    Nvenc,
    MediaFoundation,
    Qsv,
    Libx264,
}
impl Encoder {
    pub const FALLBACK: [Encoder; 4] = [
        Encoder::Nvenc,
        Encoder::MediaFoundation,
        Encoder::Qsv,
        Encoder::Libx264,
    ];
    pub fn name(self) -> &'static str {
        match self {
            Self::Nvenc => "h264_nvenc",
            Self::MediaFoundation => "h264_mf",
            Self::Qsv => "h264_qsv",
            Self::Libx264 => "libx264",
        }
    }
}
fn decode_modes(encoder: Encoder) -> &'static [DecodeMode] {
    const NVENC: &[DecodeMode] = &[DecodeMode::Cuda, DecodeMode::D3d11va, DecodeMode::Software];
    const OTHER: &[DecodeMode] = &[DecodeMode::D3d11va, DecodeMode::Software];
    if encoder == Encoder::Nvenc {
        NVENC
    } else {
        OTHER
    }
}

pub trait MediaResolver {
    fn resolve(&self, media: &MediaDescriptor, quality: MediaQuality) -> Option<PathBuf>;
}
pub struct DescriptorResolver;
impl MediaResolver for DescriptorResolver {
    fn resolve(&self, m: &MediaDescriptor, q: MediaQuality) -> Option<PathBuf> {
        match q {
            MediaQuality::Original => Some(m.original_path.clone()),
            MediaQuality::Proxy => m.proxy_path.clone(),
        }
    }
}

pub fn filter_script(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
) -> Result<String, RenderError> {
    filter_script_for_decode(graph, media, resolver, settings, DecodeMode::Software)
}

fn filter_script_for_decode(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    decode_mode: DecodeMode,
) -> Result<String, RenderError> {
    let quality = if settings == RenderSettings::Preview {
        MediaQuality::Proxy
    } else {
        MediaQuality::Original
    };
    let paths: BTreeMap<_, _> = media.iter().map(|m| (m.id, m)).collect();
    let (fpsn, fpsd) = (graph.frame_rate.num, graph.frame_rate.den);
    let (width, height) = if settings == RenderSettings::Preview {
        (960, 540)
    } else {
        (graph.resolution.width, graph.resolution.height)
    };
    let mut script = String::new();
    let mut concat_labels = String::new();
    for (i, s) in graph.segments.iter().enumerate() {
        let m = paths
            .get(&s.media_id)
            .ok_or(RenderError::MissingMedia(s.media_id))?;
        let path = resolver
            .resolve(m, quality)
            .ok_or(RenderError::MissingPath)?;
        let _ = path;
        let (src_fpsn, src_fpsd) = (m.frame_rate.num, m.frame_rate.den);
        let start_time = time_for_frame(s.source_first_frame, src_fpsn, src_fpsd)?;
        let end_time = time_for_frame_ceil(s.source_end_frame, src_fpsn, src_fpsd)?;
        if decode_mode == DecodeMode::Cuda {
            if m.frame_rate != graph.frame_rate {
                return Err(RenderError::IncompatibleDecodeMode(decode_mode));
            }
            let resize = if m.resolution.width == width && m.resolution.height == height {
                String::new()
            } else {
                format!(
                    ",scale_cuda={width}:{height}:force_original_aspect_ratio=decrease,pad_cuda={width}:{height}:(ow-iw)/2:(oh-ih)/2"
                )
            };
            script.push_str(&format!(
                "[{i}:v:0]trim=start_frame={}:end_frame={}{resize},setpts=PTS-STARTPTS[v{i}];\n",
                s.source_first_frame, s.source_end_frame
            ));
        } else {
            script.push_str(&format!(
                "[{i}:v:0]trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS,scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,fps={fpsn}/{fpsd},format=yuv420p[v{i}];\n",
                s.source_first_frame, s.source_end_frame
            ));
        }
        concat_labels.push_str(&format!("[v{i}]"));
        let mute_filter = if s.muted { "volume=0," } else { "" };
        if m.has_audio {
            script.push_str(&format!(
                "[{i}:a:0]atrim=start={start_time}:end={end_time},asetpts=PTS-STARTPTS,{mute_filter}aresample=async=1[a{i}];\n"
            ));
        } else {
            let duration_time = time_for_frame_ceil(
                s.source_end_frame - s.source_first_frame,
                src_fpsn,
                src_fpsd,
            )?;
            script.push_str(&format!(
                "anullsrc=r=48000:cl=stereo,atrim=start=0:end={duration_time},asetpts=PTS-STARTPTS,{mute_filter}aresample=async=1[a{i}];\n"
            ));
        }
        concat_labels.push_str(&format!("[a{i}]"));
    }
    script.push_str(&format!(
        "{}concat=n={}:v=1:a=1[outv][outa]\n",
        concat_labels,
        graph.segments.len()
    ));
    Ok(script)
}

#[derive(Clone, Debug)]
pub struct RenderProgress {
    pub frames_done: u64,
    pub total_frames: u64,
    pub encoder: Option<Encoder>,
}
#[derive(Clone)]
pub struct CancellationToken(Arc<AtomicBool>);
impl Default for CancellationToken {
    fn default() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }
}
impl CancellationToken {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release)
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

#[allow(clippy::too_many_arguments)]
pub fn build_spec(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    ffmpeg: impl Into<PathBuf>,
    script_path: &Path,
    output: &Path,
    encoder: Encoder,
) -> Result<ProcessSpec, RenderError> {
    build_spec_with_decode(
        graph,
        media,
        resolver,
        settings,
        ffmpeg,
        script_path,
        output,
        encoder,
        DecodeMode::Software,
    )
}

#[allow(clippy::too_many_arguments)]
fn build_spec_with_decode(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    ffmpeg: impl Into<PathBuf>,
    script_path: &Path,
    output: &Path,
    encoder: Encoder,
    decode_mode: DecodeMode,
) -> Result<ProcessSpec, RenderError> {
    let quality = if settings == RenderSettings::Preview {
        MediaQuality::Proxy
    } else {
        MediaQuality::Original
    };
    let by_id: BTreeMap<_, _> = media.iter().map(|m| (m.id, m)).collect();
    let mut args: Vec<OsString> = vec![
        "-hide_banner".into(),
        "-y".into(),
        "-progress".into(),
        "pipe:1".into(),
    ];
    for s in &graph.segments {
        let m = by_id
            .get(&s.media_id)
            .ok_or(RenderError::MissingMedia(s.media_id))?;
        let p = resolver
            .resolve(m, quality)
            .ok_or(RenderError::MissingPath)?;
        match decode_mode {
            DecodeMode::Cuda => args.extend([
                "-hwaccel".into(),
                "cuda".into(),
                "-hwaccel_output_format".into(),
                "cuda".into(),
            ]),
            DecodeMode::D3d11va => args.extend(["-hwaccel".into(), "d3d11va".into()]),
            DecodeMode::Software => {}
        }
        args.extend(["-i".into(), p.into_os_string()]);
    }
    let script = filter_script_for_decode(graph, media, resolver, settings, decode_mode)?;
    fs::write(script_path, &script)?;
    args.extend([
        "-/filter_complex".into(),
        script_path.as_os_str().to_owned(),
        "-map".into(),
        "[outv]".into(),
        "-map".into(),
        "[outa]".into(),
        "-r".into(),
        format!("{}/{}", graph.frame_rate.num, graph.frame_rate.den).into(),
        "-frames:v".into(),
        graph.total_frames.to_string().into(),
        "-c:v".into(),
        encoder.name().into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-color_primaries".into(),
        "bt709".into(),
        "-color_trc".into(),
        "bt709".into(),
        "-colorspace".into(),
        "bt709".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "192k".into(),
        "-movflags".into(),
        "+faststart".into(),
        "-b:v".into(),
        bitrate(settings).into(),
    ]);
    if encoder != Encoder::MediaFoundation {
        let preset = match (encoder, settings) {
            (Encoder::Nvenc, RenderSettings::Preview) => "p1",
            (Encoder::Qsv, RenderSettings::Preview) => "veryfast",
            (Encoder::Libx264, RenderSettings::Preview) => "ultrafast",
            _ => "fast",
        };
        args.extend(["-preset".into(), preset.into()]);
    }
    args.extend(["-f".into(), "mp4".into(), output.as_os_str().to_owned()]);
    Ok(ProcessSpec {
        program: ffmpeg.into(),
        args,
        env: vec![],
        timeout: Duration::from_secs(7200),
        capture_limit: 1024 * 1024,
    })
}
fn bitrate(s: RenderSettings) -> &'static str {
    match s {
        RenderSettings::Preview => "1500k",
        RenderSettings::Export1080p => "16M",
        RenderSettings::Export4K30 => "60M",
    }
}

#[allow(clippy::too_many_arguments)]
pub fn export<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    ffmpeg: impl Into<PathBuf>,
    out_path: &Path,
    overwrite: bool,
    cancel: &CancellationToken,
    mut progress: impl FnMut(RenderProgress),
) -> Result<(Encoder, DecodeMode, Duration), RenderError> {
    let ffmpeg = ffmpeg.into();
    if settings == RenderSettings::Preview {
        return Err(RenderError::Process(
            "preview is not an export preset".into(),
        ));
    }
    let parent = out_path.parent().ok_or(RenderError::MissingPath)?;
    fs::create_dir_all(parent)?;
    let target_parent = fs::canonicalize(parent)?;
    let originals: BTreeMap<_, _> = media.iter().map(|m| (m.id, m)).collect();
    for segment in &graph.segments {
        let descriptor = originals
            .get(&segment.media_id)
            .ok_or(RenderError::MissingMedia(segment.media_id))?;
        let source = fs::canonicalize(
            resolver
                .resolve(descriptor, MediaQuality::Original)
                .ok_or(RenderError::MissingPath)?,
        )?;
        if source.parent() == Some(target_parent.as_path()) {
            return Err(RenderError::Process(
                "exports cannot be written beside source media".into(),
            ));
        }
    }
    if out_path.exists() && !overwrite {
        return Err(RenderError::Process("output already exists".into()));
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp = parent.join(format!(".aero-render-{stamp}.tmp.mp4"));
    let script = parent.join(format!(".aero-render-{stamp}.ffscript"));
    let start = Instant::now();
    let mut last = Err(RenderError::Process("all encoders failed".into()));
    'attempts: for encoder in Encoder::FALLBACK {
        for &decode_mode in decode_modes(encoder) {
            if cancel.is_cancelled() {
                last = Err(RenderError::Cancelled);
                break 'attempts;
            }
            let spec = match build_spec_with_decode(
                graph,
                media,
                resolver,
                settings,
                ffmpeg.clone(),
                &script,
                &temp,
                encoder,
                decode_mode,
            ) {
                Ok(spec) => spec,
                Err(RenderError::IncompatibleDecodeMode(_)) => continue,
                Err(error) => return Err(error),
            };
            progress(RenderProgress {
                frames_done: 0,
                total_frames: graph.total_frames,
                encoder: Some(encoder),
            });
            let mut on_line = |line: &str| {
                if let Some(value) = line
                    .strip_prefix("frame=")
                    .and_then(|v| v.trim().parse::<u64>().ok())
                {
                    progress(RenderProgress {
                        frames_done: value.min(graph.total_frames),
                        total_frames: graph.total_frames,
                        encoder: Some(encoder),
                    });
                }
            };
            match runner.run_controlled(&spec, &|| cancel.is_cancelled(), &mut on_line) {
                Ok(out) if out.success() && temp.exists() => {
                    if cancel.is_cancelled() {
                        let _ = fs::remove_file(&temp);
                        last = Err(RenderError::Cancelled);
                        break;
                    }
                    if out_path.exists() {
                        if !overwrite {
                            let _ = fs::remove_file(&temp);
                            last =
                                Err(RenderError::Process("output appeared during render".into()));
                            break;
                        }
                        fs::remove_file(out_path)?;
                    }
                    fs::rename(&temp, out_path)?;
                    let _ = fs::remove_file(script);
                    progress(RenderProgress {
                        frames_done: graph.total_frames,
                        total_frames: graph.total_frames,
                        encoder: Some(encoder),
                    });
                    return Ok((encoder, decode_mode, start.elapsed()));
                }
                Ok(_) if cancel.is_cancelled() => {
                    last = Err(RenderError::Cancelled);
                    break 'attempts;
                }
                Ok(out) => {
                    last = Err(RenderError::Process(format!(
                        "{}: {:?}: {}",
                        encoder.name(),
                        out.termination,
                        out.stderr.text()
                    )))
                }
                Err(aero_media::runner::RunError::Cancelled) => {
                    last = Err(RenderError::Cancelled);
                    break 'attempts;
                }
                Err(e) => last = Err(RenderError::Process(e.to_string())),
            }
        }
    }
    let _ = fs::remove_file(temp);
    let _ = fs::remove_file(script);
    last
}

pub struct PreviewJob {
    pub path: PathBuf,
    pub wall_time: Duration,
    pub encoder: Encoder,
    pub decode_mode: DecodeMode,
}
/// Render a replacement preview, retaining the existing file if rendering fails.
#[allow(clippy::too_many_arguments)]
pub fn render_preview<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    ffmpeg: impl Into<PathBuf>,
    cache: &Path,
    revision: u64,
    cancel: &CancellationToken,
    progress: impl FnMut(RenderProgress),
) -> Result<PreviewJob, RenderError> {
    let path = cache.join("preview").join(format!("{revision}.mp4"));
    fs::create_dir_all(path.parent().ok_or(RenderError::MissingPath)?)?;
    let (encoder, decode_mode, wall_time) = export_preview_inner(
        runner,
        graph,
        media,
        resolver,
        ffmpeg.into(),
        &path,
        cancel,
        progress,
    )?;
    Ok(PreviewJob {
        path,
        wall_time,
        encoder,
        decode_mode,
    })
}
#[allow(clippy::too_many_arguments)]
fn export_preview_inner<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    ffmpeg: PathBuf,
    path: &Path,
    cancel: &CancellationToken,
    mut progress: impl FnMut(RenderProgress),
) -> Result<(Encoder, DecodeMode, Duration), RenderError> {
    // Preview uses the same graph and temp+rename publishing policy.
    // Requests for the same revision can overlap while cancellation takes effect.
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let attempt = NEXT.fetch_add(1, Ordering::Relaxed);
    let suffix = format!("{}-{attempt}", std::process::id());
    let temp = path.with_extension(format!("{suffix}.tmp.mp4"));
    let script = path.with_extension(format!("{suffix}.ffscript"));
    let start = Instant::now();
    for encoder in Encoder::FALLBACK {
        for &decode_mode in decode_modes(encoder) {
            if cancel.is_cancelled() {
                return Err(RenderError::Cancelled);
            }
            let spec = match build_spec_with_decode(
                graph,
                media,
                resolver,
                RenderSettings::Preview,
                ffmpeg.clone(),
                &script,
                &temp,
                encoder,
                decode_mode,
            ) {
                Ok(spec) => spec,
                Err(RenderError::IncompatibleDecodeMode(_)) => continue,
                Err(error) => return Err(error),
            };
            let mut on_line = |line: &str| {
                if let Some(value) = line
                    .strip_prefix("frame=")
                    .and_then(|v| v.trim().parse::<u64>().ok())
                {
                    progress(RenderProgress {
                        frames_done: value.min(graph.total_frames),
                        total_frames: graph.total_frames,
                        encoder: Some(encoder),
                    });
                }
            };
            match runner.run_controlled(&spec, &|| cancel.is_cancelled(), &mut on_line) {
                Ok(o) if o.success() && temp.exists() => {
                    if cancel.is_cancelled() {
                        let _ = fs::remove_file(&temp);
                        return Err(RenderError::Cancelled);
                    }
                    // Windows rename cannot replace an existing file. Keep the last
                    // good preview until the replacement has finished rendering.
                    if path.exists() {
                        fs::remove_file(path)?;
                    }
                    fs::rename(&temp, path)?;
                    let _ = fs::remove_file(script);
                    return Ok((encoder, decode_mode, start.elapsed()));
                }
                Ok(_) if cancel.is_cancelled() => {
                    return Err(RenderError::Cancelled);
                }
                Err(aero_media::runner::RunError::Cancelled) => return Err(RenderError::Cancelled),
                _ => {}
            }
        }
    }
    let _ = fs::remove_file(temp);
    let _ = fs::remove_file(script);
    Err(RenderError::Process("all preview encoders failed".into()))
}

/// Cancels the previous token when the same or a newer preview revision starts.
#[derive(Default)]
pub struct PreviewCoordinator {
    current: std::sync::Mutex<Option<(u64, CancellationToken)>>,
}
impl PreviewCoordinator {
    pub fn begin(&self, revision: u64) -> CancellationToken {
        let mut guard = self.current.lock().expect("preview mutex poisoned");
        if let Some((r, t)) = guard.as_ref()
            && *r <= revision
        {
            t.cancel()
        }
        let token = CancellationToken::default();
        *guard = Some((revision, token.clone()));
        token
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aero_api::{EditRequest, Resolution};
    use aero_core::{
        history::Rev,
        ids::{ClipId, ProjectId},
        time::SrcTime,
    };
    fn session(
        rate: FrameRate,
        src_rate: (i32, i32),
        tb: Rational32,
    ) -> (ProjectSession, Vec<MediaDescriptor>) {
        let mut s = ProjectSession::new(
            ProjectId(9),
            rate,
            Resolution {
                width: 3840,
                height: 2160,
            },
        );
        let mut ds = Vec::new();
        for i in 0..3u64 {
            let id = MediaId(i + 1);
            let m = MediaDescriptor {
                id,
                original_path: format!("clip{i}.mp4").into(),
                proxy_path: None,
                frame_rate: Rational32::new(src_rate.0, src_rate.1),
                time_base: tb,
                frame_count: 10000,
                duration: SrcTime::new(3_000_000_000, tb),
                resolution: Resolution {
                    width: 3840,
                    height: 2160,
                },
                has_audio: false,
                dji_summary: None,
                srt_path: None,
            };
            s.register_media(m.clone()).unwrap();
            ds.push(m);
        }
        (s, ds)
    }
    fn append(
        clip: u64,
        media: u64,
        first: i64,
        count: i64,
        rate: (i32, i32),
        tb: Rational32,
    ) -> EditRequest {
        let (n, d) = rate;
        let source_in = ExactTime::new(i128::from(first) * i128::from(d), i128::from(n)).unwrap();
        let source_out =
            ExactTime::new(i128::from(first + count) * i128::from(d), i128::from(n)).unwrap();
        let _ = tb;
        EditRequest::Append {
            clip_id: ClipId(clip),
            media_id: MediaId(media),
            source_in,
            source_out,
        }
    }
    #[test]
    fn builds_sorted_split_trim_reorder_read_model() {
        let (mut s, _) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        s.apply_batch(
            Rev(0),
            vec![
                append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
                append(2, 2, 90, 30, (30_000, 1001), Rational32::new(1, 30_000)),
            ],
        )
        .unwrap();
        let g = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 1920,
                height: 1080,
            },
        )
        .unwrap();
        assert_eq!(g.total_frames, 60);
        assert_eq!(g.segments[1].source_first_frame, 90);
    }
    #[test]
    fn maps_2997_and_5994_source_frames_exactly() {
        let (mut a, _) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        a.apply(
            Rev(0),
            append(1, 1, 30, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        assert_eq!(
            RenderGraph::from_session(
                &a,
                FrameRate::Fps29_97,
                OutputResolution {
                    width: 1,
                    height: 1
                }
            )
            .unwrap()
            .segments[0]
                .source_first_frame,
            30
        );
        let (mut b, _) = session(
            FrameRate::Fps29_97,
            (60_000, 1001),
            Rational32::new(1, 60_000),
        );
        b.apply(
            Rev(0),
            append(1, 1, 60, 60, (60_000, 1001), Rational32::new(1, 60_000)),
        )
        .unwrap();
        let g = RenderGraph::from_session(
            &b,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 1,
                height: 1,
            },
        )
        .unwrap();
        assert_eq!(g.segments[0].frame_count, 30);
        assert_eq!(g.segments[0].source_end_frame, 120);
    }
    #[test]
    fn rejects_gap_and_inexact_source_frame() {
        let (mut s, descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        s.apply(
            Rev(0),
            append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let mut view = s.timeline_view().unwrap();
        view.clips[0].sequence_start = SeqTime(FrameRate::Fps29_97.frame_flicks());
        assert!(matches!(
            RenderGraph::from_read_models(
                &view,
                &descriptors,
                FrameRate::Fps29_97,
                OutputResolution {
                    width: 1,
                    height: 1
                }
            ),
            Err(RenderError::NonContiguous)
        ));
        let mut view = s.timeline_view().unwrap();
        view.clips[0].source_in = ExactTime::new(1, 1000).unwrap();
        assert!(matches!(
            RenderGraph::from_read_models(
                &view,
                &descriptors,
                FrameRate::Fps29_97,
                OutputResolution {
                    width: 1,
                    height: 1
                }
            ),
            Err(RenderError::InexactBoundary)
        ));
    }
    #[test]
    fn args_are_arrays_with_video_mapping_and_fallback() {
        assert_eq!(
            Encoder::FALLBACK,
            [
                Encoder::Nvenc,
                Encoder::MediaFoundation,
                Encoder::Qsv,
                Encoder::Libx264
            ]
        );
        let (mut s, ds) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        s.apply(
            Rev(0),
            append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let g = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 1,
                height: 1,
            },
        )
        .unwrap();
        let dir = std::env::temp_dir().join("aero-render-tests");
        fs::create_dir_all(&dir).unwrap();
        let script = dir.join("filters.txt");
        let spec = build_spec(
            &g,
            &ds,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            "ffmpeg",
            &script,
            &dir.join("o.mp4"),
            Encoder::Nvenc,
        )
        .unwrap();
        assert!(spec.args.iter().any(|v| v == "-map"));
        assert!(spec.args.iter().any(|v| v == "[outv]"));
        assert!(
            spec.args
                .iter()
                .all(|v| !v.to_string_lossy().contains("&&"))
        );
        assert!(fs::read_to_string(script).unwrap().contains("[0:v:0]"));
        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn newer_preview_cancels_older() {
        let c = PreviewCoordinator::default();
        let old = c.begin(1);
        let _new = c.begin(2);
        assert!(old.is_cancelled());
    }
    #[test]
    fn muted_clip_produces_silent_audio() {
        let (mut s, descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        s.apply(
            Rev(0),
            append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let mut view = s.timeline_view().unwrap();
        view.clips[0].muted = true;
        let graph = RenderGraph::from_read_models(
            &view,
            &descriptors,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        assert!(graph.segments[0].muted);
        let script = filter_script(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
        )
        .unwrap();
        assert!(script.contains("volume=0,"), "muted clip should have volume=0 filter");
        assert!(script.contains("[outa]"), "filter graph should produce audio output");
        assert!(script.contains("a=1"), "concat should include audio streams");
        assert!(
            script.contains("anullsrc="),
            "video-only source should use anullsrc for silent audio"
        );
        assert!(
            !script.contains("[0:a:0]"),
            "video-only source must not reference [i:a:0]"
        );
    }
    #[test]
    fn multi_clip_concat_interleaves_video_audio_labels() {
        let (mut s, mut descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        for d in &mut descriptors {
            d.has_audio = true;
        }
        s.apply_batch(
            Rev(0),
            vec![
                append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
                append(2, 2, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
            ],
        )
        .unwrap();
        let graph = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        let script = filter_script(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
        )
        .unwrap();
        let concat_line = script.lines().last().unwrap();
        assert!(
            concat_line.contains("[v0][a0][v1][a1]concat=n=2:v=1:a=1[outv][outa]"),
            "concat must interleave per-segment [vN][aN] not group all-video-then-all-audio; got: {concat_line}"
        );
    }
    #[test]
    fn nonzero_source_in_point_sets_absolute_trim_and_time_audio() {
        let (mut s, mut descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        for d in &mut descriptors {
            d.has_audio = true;
        }
        s.apply(
            Rev(0),
            append(1, 1, 90, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let graph = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        assert_eq!(graph.segments[0].source_first_frame, 90);
        assert_eq!(graph.segments[0].source_end_frame, 120);
        let script = filter_script(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
        )
        .unwrap();
        assert!(
            script.contains("trim=start_frame=90:end_frame=120"),
            "video trim must use absolute source frame numbers, not relative; got: {script}"
        );
        assert!(
            script.contains("atrim=start=3.003000000:end=4.004000000"),
            "audio trim must use time-based units derived from source frame rate, not video frame counts; got: {script}"
        );
        assert!(
            !script.contains("atrim=start_frame="),
            "audio trim must not use video frame counts as audio frame units; got: {script}"
        );
    }
    #[test]
    fn video_only_source_uses_anullsrc_not_audio_stream() {
        let (mut s, descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        s.apply(
            Rev(0),
            append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let graph = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        assert!(
            !descriptors[0].has_audio,
            "test fixture must be video-only"
        );
        let script = filter_script(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
        )
        .unwrap();
        assert!(
            script.contains("anullsrc="),
            "video-only source must generate silent audio via anullsrc"
        );
        assert!(
            !script.contains("[0:a:0]"),
            "video-only source must not reference [i:a:0] which would fail FFmpeg stream mapping"
        );
        assert!(
            script.contains("[outa]"),
            "filter graph must still produce [outa] for consistent concat"
        );
    }
    #[test]
    fn audio_bearing_clip_exercises_muted_and_unmuted_paths() {
        let (mut s, mut descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        for d in &mut descriptors {
            d.has_audio = true;
        }
        s.apply_batch(
            Rev(0),
            vec![
                append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
                append(2, 2, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
            ],
        )
        .unwrap();
        let mut view = s.timeline_view().unwrap();
        view.clips[0].muted = true;
        view.clips[1].muted = false;
        let graph = RenderGraph::from_read_models(
            &view,
            &descriptors,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        assert!(graph.segments[0].muted);
        assert!(!graph.segments[1].muted);
        let script = filter_script(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
        )
        .unwrap();
        let lines: Vec<&str> = script.lines().collect();
        let first_audio_line = lines.iter().find(|l| l.contains("[0:a:0]")).unwrap();
        assert!(
            first_audio_line.contains("volume=0,"),
            "muted audio-bearing clip must apply volume=0; got: {first_audio_line}"
        );
        assert!(
            first_audio_line.contains("atrim=start=0.000000000:end=1.001000000"),
            "muted audio trim must use time-based units; got: {first_audio_line}"
        );
        let second_audio_line = lines.iter().find(|l| l.contains("[1:a:0]")).unwrap();
        assert!(
            !second_audio_line.contains("volume=0"),
            "unmuted audio-bearing clip must not apply volume=0; got: {second_audio_line}"
        );
        assert!(
            second_audio_line.contains("atrim=start=0.000000000:end=1.001000000"),
            "unmuted audio trim must use time-based units; got: {second_audio_line}"
        );
        assert!(
            !script.contains("anullsrc="),
            "audio-bearing clips must use source audio, not anullsrc"
        );
    }
    #[test]
    fn non_integral_ns_frame_duration_uses_ceiling_for_end_bound() {
        let (mut s, mut descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        for d in &mut descriptors {
            d.has_audio = true;
        }
        s.apply(
            Rev(0),
            append(1, 1, 0, 1, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let graph = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        let script = filter_script(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
        )
        .unwrap();
        let audio_line = script.lines().find(|l| l.contains("[0:a:0]")).unwrap();
        assert!(
            audio_line.contains("end=0.033366667"),
            "audio end bound must use ceiling to include all samples of last frame; got: {audio_line}"
        );
        assert!(
            !audio_line.contains("end=0.033366666"),
            "audio end bound must not truncate and drop last frame samples; got: {audio_line}"
        );
    }
    #[test]
    fn cuda_path_with_matching_rates_produces_correct_duration() {
        let (mut s, mut descriptors) = session(
            FrameRate::Fps29_97,
            (30_000, 1001),
            Rational32::new(1, 30_000),
        );
        for d in &mut descriptors {
            d.has_audio = true;
        }
        s.apply(
            Rev(0),
            append(1, 1, 0, 30, (30_000, 1001), Rational32::new(1, 30_000)),
        )
        .unwrap();
        let graph = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        let script = filter_script_for_decode(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            DecodeMode::Cuda,
        )
        .unwrap();
        let video_line = script.lines().find(|l| l.contains("[0:v:0]")).unwrap();
        assert!(
            video_line.contains("trim=start_frame=0:end_frame=30"),
            "CUDA path with matching rates must produce exactly 30 frames; got: {video_line}"
        );
        assert!(
            !video_line.contains("fps="),
            "CUDA path must not apply fps conversion when rates match; got: {video_line}"
        );
    }
    #[test]
    fn cuda_path_rejects_mismatched_source_sequence_rates() {
        let (mut s, mut descriptors) = session(
            FrameRate::Fps29_97,
            (60_000, 1001),
            Rational32::new(1, 60_000),
        );
        for d in &mut descriptors {
            d.has_audio = true;
        }
        s.apply(
            Rev(0),
            append(1, 1, 0, 60, (60_000, 1001), Rational32::new(1, 60_000)),
        )
        .unwrap();
        let graph = RenderGraph::from_session(
            &s,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        let result = filter_script_for_decode(
            &graph,
            &descriptors,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            DecodeMode::Cuda,
        );
        assert!(
            matches!(result, Err(RenderError::IncompatibleDecodeMode(DecodeMode::Cuda))),
            "CUDA path must reject mismatched source/sequence rates"
        );
    }
}
