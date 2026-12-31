//! Canonical, path-free render graph and FFmpeg adapter.
pub mod color;
mod effects;
pub mod graphics;
mod joins;
pub mod matching;
mod output;
mod script;
pub mod soundtrack;
mod textures;
mod titles;
pub use output::{Codec, Fit, Output, Quality};
pub use script::music_frames;
pub use soundtrack::render_soundtrack;

use aero_api::{MediaDescriptor, ProjectSession, TimelineTitle, TimelineView};
use aero_core::{
    ids::{ClipId, MediaId},
    source::ExactTime,
    style::{ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp},
    time::{FrameRate, Rational32, SeqTime},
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

/// `RenderSegment::focus` when nothing is known about the subject.
pub const MIDDLE: u16 = 500;

#[derive(Clone, Debug, PartialEq)]
pub struct RenderSegment {
    pub clip_id: ClipId,
    pub media_id: MediaId,
    pub source_in: ExactTime,
    pub source_out: ExactTime,
    pub seq_start: SeqTime,
    pub duration: SeqTime,
    pub source_first_frame: i64,
    pub source_end_frame: i64,
    /// Frames of the video from the first to the end that the clip does not
    /// need. At most speeds it ends inside a frame, so this is a part of one.
    pub source_spare: ExactTime,
    pub sequence_first_frame: i64,
    pub frame_count: u64,
    /// Constant playback speed in percent (100 = normal).
    pub speed_pct: u32,
    pub muted: bool,
    pub audio_gain_db: f64,
    pub audio_fade_in: SeqTime,
    pub audio_fade_out: SeqTime,
    pub transition_in_frames: u64,
    pub transition_kind: aero_core::model::TransitionKind,
    pub look: aero_core::model::CreativeLook,
    pub ramp: SpeedRamp,
    pub motion: ClipMotion,
    pub effect: ClipEffect,
    /// First and last (not included) frame with the effect, `None` for all.
    pub effect_range: Option<(u64, u64)>,
    pub adjust: ColorAdjust,
    /// Where the subject is, from the left or upper edge in thousandths. Used
    /// when a picture of another shape has to be cut out.
    pub focus: u16,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RenderGraph {
    pub frame_rate: Rational32,
    pub resolution: OutputResolution,
    pub segments: Vec<RenderSegment>,
    pub total_frames: u64,
    /// Creative look graded over the whole programme.
    pub look: aero_core::model::CreativeLook,
    pub adjust: ColorAdjust,
    pub finish: Finish,
    pub titles: Vec<TimelineTitle>,
    /// Sounds of what happens in the picture.
    pub sounds: Vec<aero_core::sound::Sound>,
    /// Moving graphics over the picture.
    pub graphics: Vec<aero_core::graphic::Graphic>,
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
    #[error("{0:?} has no encoder for this codec")]
    NoEncoder(Encoder),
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
            if seq_end <= seq_first {
                return Err(RenderError::InexactBoundary);
            }
            let cut = SourceCut::of(&clip, descriptor)?;
            let count =
                u64::try_from(seq_end - seq_first).map_err(|_| RenderError::NonContiguous)?;
            // A part that reaches the end goes on under the next transition.
            let part = |at: SeqTime| {
                let frame = frame_rate.seq_to_frame_exact(at);
                frame
                    .and_then(|f| u64::try_from(f).ok())
                    .ok_or(RenderError::InexactBoundary)
            };
            let effect_range = match clip.effect_range {
                Some(range) => Some((part(range.start)?, part(range.end)?)),
                None => None,
            };
            total_frames = total_frames
                .checked_add(count)
                .ok_or(RenderError::NonContiguous)?;
            segments.push(RenderSegment {
                clip_id: clip.clip_id,
                media_id: clip.media_id,
                source_in: clip.source_in,
                source_out: clip.source_out,
                seq_start: clip.sequence_start,
                duration: clip.duration,
                source_first_frame: cut.first,
                source_end_frame: cut.end,
                source_spare: cut.spare,
                sequence_first_frame: seq_first,
                frame_count: count,
                speed_pct: u32::from(clip.speed_pct),
                muted: clip.muted,
                audio_gain_db: clip.audio_gain_db,
                audio_fade_in: clip.audio_fade_in,
                audio_fade_out: clip.audio_fade_out,
                transition_in_frames: clip.transition_in_frames,
                transition_kind: clip.transition_kind,
                look: clip.look,
                ramp: clip.ramp,
                motion: clip.motion,
                effect: clip.effect,
                effect_range,
                adjust: clip.adjust,
                focus: MIDDLE,
            });
            expected_seq = sequence_end;
        }
        if segments.is_empty() {
            return Err(RenderError::NonContiguous);
        }
        // The film is exactly as long as the timeline: a transition runs over
        // the start of its clip while the clip before plays on.
        Ok(Self {
            frame_rate: Rational32::new(num as i32, den as i32),
            resolution,
            segments,
            total_frames,
            look: timeline.style.look,
            adjust: timeline.style.adjust,
            finish: timeline.style.finish,
            titles: timeline.titles.clone(),
            sounds: timeline.sounds.clone(),
            graphics: timeline.graphics.clone(),
        })
    }
}

impl RenderSegment {
    /// Frames of the video the clip plays, often with a part of a last one.
    pub fn source_span(&self) -> ExactTime {
        let whole = i128::from(self.source_end_frame - self.source_first_frame);
        let ExactTime { num, den } = self.source_spare;
        ExactTime::new(whole * den - num, den).unwrap_or(ExactTime { num: whole, den: 1 })
    }

    /// Whether the clip ends inside a frame of its video.
    pub(crate) fn is_uneven(&self) -> bool {
        self.source_spare != ExactTime::ZERO
    }

    /// Its length as a decimal number.
    #[allow(
        clippy::float_arithmetic,
        reason = "where a picture is, not when it is shown"
    )]
    pub(crate) fn source_length(&self) -> f64 {
        let ExactTime { num, den } = self.source_span();
        num as f64 / den as f64
    }
}

/// Whole frames of a video that hold a clip.
struct SourceCut {
    first: i64,
    end: i64,
    spare: ExactTime,
}

impl SourceCut {
    /// A clip may begin and end between two frames of its video: 100 frames of
    /// the film at 135 percent are 135 frames, but 101 are 136.35.
    fn of(clip: &aero_api::TimelineClip, video: &MediaDescriptor) -> Result<Self, RenderError> {
        let inexact = || RenderError::InexactBoundary;
        let (num, den) = (
            i128::from(video.frame_rate.num),
            i128::from(video.frame_rate.den),
        );
        let length = ExactTime::from_seq(clip.duration)
            .scaled(i128::from(clip.speed_pct), 100)
            .map_err(|_| inexact())?;
        if clip.source_in.checked_add(length) != Ok(clip.source_out) {
            return Err(inexact());
        }
        let start = clip.source_in.scaled(num, den).map_err(|_| inexact())?;
        let span = length.scaled(num, den).map_err(|_| inexact())?;
        // To the nearest frame, like the editor.
        let first = (start.num * 2 + start.den).div_euclid(start.den * 2);
        let mut end = first - (-span.num).div_euclid(span.den);
        if first * start.den > start.num {
            // Rounded up at the very end of the video there is one frame less.
            end = end.min(i128::from(video.frame_count).max(first + 1));
        }
        if first < 0 || end <= first {
            return Err(inexact());
        }
        Ok(Self {
            first: i64::try_from(first).map_err(|_| inexact())?,
            end: i64::try_from(end).map_err(|_| inexact())?,
            spare: ExactTime::new((end - first) * span.den - span.num, span.den)
                .map_err(|_| inexact())?,
        })
    }
}

fn midpoint_seek(frame: i64, fps_num: i32, fps_den: i32) -> Result<String, RenderError> {
    if frame == 0 {
        return Ok("0.000000000".into());
    }
    let numerator = i128::from(frame)
        .checked_mul(2)
        .and_then(|v| v.checked_sub(1))
        .and_then(|v| v.checked_mul(i128::from(fps_den)))
        .and_then(|v| v.checked_mul(1_000_000_000))
        .ok_or(RenderError::InexactBoundary)?;
    let nanos = numerator / (i128::from(fps_num) * 2);
    Ok(format!(
        "{}.{:09}",
        nanos / 1_000_000_000,
        nanos % 1_000_000_000
    ))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderSettings {
    Preview,
    ExportSource,
    Export720p,
    Export1080p,
    Export4K30,
    Export1080pVertical,
    Export4KVertical,
    /// Everything chosen by the person.
    Custom(Output),
}

impl RenderSettings {
    pub(crate) fn output(self) -> Option<Output> {
        match self {
            Self::Custom(output) => Some(output),
            _ => None,
        }
    }
}

/// Audio inclusion mode for export.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AudioMode {
    /// No audio in output (current default).
    Silent,
    /// Include trimmed source audio where available, silence for clips without audio.
    SourceAudio,
}

/// Optional background music track mixed under clip audio during export.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BackgroundMusicSpec {
    pub file_path: PathBuf,
    pub volume_db: f64,
    /// Where in the track the film starts.
    pub start: SeqTime,
    /// Beats for effects that follow them, in milliseconds from where the music
    /// of the film begins.
    pub beats_ms: Vec<u32>,
    /// Cuts, volume curve and fades.
    pub shape: aero_core::sound::MusicShape,
    /// The file is everything under the film already, as long as the film.
    pub mixed: bool,
}

impl From<&aero_core::model::BackgroundMusic> for BackgroundMusicSpec {
    fn from(music: &aero_core::model::BackgroundMusic) -> Self {
        Self {
            file_path: music.file_path.clone(),
            volume_db: music.volume_db,
            start: music.start,
            shape: music.shape.clone(),
            ..Self::default()
        }
    }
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
    pub const fn name(self) -> &'static str {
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

/// The filter graph with source audio or silence but no music.
pub fn filter_script(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    audio: AudioMode,
) -> Result<String, RenderError> {
    filter_script_with_bgm(graph, media, resolver, settings, audio, None)
}

pub fn filter_script_with_bgm(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
) -> Result<String, RenderError> {
    script::build(
        graph,
        media,
        resolver,
        settings,
        DecodeMode::Software,
        audio,
        bgm,
    )
    .map(|script| script.graph)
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
    audio: AudioMode,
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
        audio,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn build_spec_with_bgm(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    ffmpeg: impl Into<PathBuf>,
    script_path: &Path,
    output: &Path,
    encoder: Encoder,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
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
        audio,
        bgm,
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
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
) -> Result<ProcessSpec, RenderError> {
    let quality = if settings == RenderSettings::Preview {
        MediaQuality::Proxy
    } else {
        MediaQuality::Original
    };
    let mut args: Vec<OsString> = vec![
        "-hide_banner".into(),
        "-y".into(),
        "-progress".into(),
        "pipe:1".into(),
    ];
    args.extend(video_inputs(graph, media, resolver, quality, decode_mode)?);
    // Add BGM file as additional input when present and audio is included.
    let sound = script::has_sound(settings, audio, bgm);
    if let Some(bgm_spec) = bgm.filter(|_| sound) {
        args.extend(["-protocol_whitelist", "file", "-i"].map(OsString::from));
        args.push(absolute(&bgm_spec.file_path).into_os_string());
    }
    let script = script::build(graph, media, resolver, settings, decode_mode, audio, bgm)?;
    let (script_path, folder) = write_script(&script, script_path)?;

    // Map outputs based on whether audio is included in the filter graph.
    args.extend([
        "-/filter_complex".into(),
        script_path.as_os_str().to_owned(),
        "-map".into(),
        "[outv]".into(),
    ]);

    if sound {
        args.extend(["-map".into(), "[outa]".into()]);
        match settings.output() {
            Some(output) => args.extend(output.sound_args().into_iter().map(Into::into)),
            None => args.extend(["-c:a", "aac", "-b:a", "192k"].map(OsString::from)),
        }
    } else {
        args.extend(["-an".into()]);
    }

    let (rate, frames) =
        settings
            .output()
            .map_or((graph.frame_rate, graph.total_frames), |output| {
                (
                    output.frame_rate.unwrap_or(graph.frame_rate),
                    output.frames(graph.frame_rate, graph.total_frames),
                )
            });
    args.extend([
        "-r".into(),
        format!("{}/{}", rate.num, rate.den).into(),
        "-frames:v".into(),
        frames.to_string().into(),
        "-color_primaries".into(),
        "bt709".into(),
        "-color_trc".into(),
        "bt709".into(),
        "-colorspace".into(),
        "bt709".into(),
        "-movflags".into(),
        "+faststart".into(),
    ]);
    let container = if let Some(output) = settings.output() {
        let picture = output
            .picture_args(encoder, graph.resolution, graph.frame_rate)
            .ok_or(RenderError::NoEncoder(encoder))?;
        args.extend(picture.into_iter().map(Into::into));
        output.codec.extension()
    } else {
        args.extend([
            "-c:v".into(),
            encoder.name().into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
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
        "mp4"
    };
    args.extend([
        "-f".into(),
        container.into(),
        absolute(output).into_os_string(),
    ]);
    let program = ffmpeg.into();
    Ok(ProcessSpec {
        // A bare name is looked up in PATH; anything longer is a place.
        program: if program.components().count() > 1 {
            absolute(&program)
        } else {
            program
        },
        cwd: Some(folder),
        args,
        env: vec![],
        timeout: Duration::from_secs(7200),
        capture_limit: 1024 * 1024,
    })
}

/// The videos of the clips, each from its first frame.
fn video_inputs(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    quality: MediaQuality,
    decode_mode: DecodeMode,
) -> Result<Vec<OsString>, RenderError> {
    let by_id: BTreeMap<_, _> = media.iter().map(|m| (m.id, m)).collect();
    let mut args: Vec<OsString> = Vec::new();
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
        args.extend([
            "-ss".into(),
            midpoint_seek(s.source_first_frame, m.frame_rate.num, m.frame_rate.den)?.into(),
            "-protocol_whitelist".into(),
            "file".into(),
            "-i".into(),
            absolute(&p).into_os_string(),
        ]);
    }
    Ok(args)
}

/// Write the filter graph and what it reads; its place and its folder.
fn write_script(
    script: &script::Script,
    script_path: &Path,
) -> Result<(PathBuf, PathBuf), RenderError> {
    let script_path = absolute(script_path);
    let folder = script_path.parent().ok_or(RenderError::MissingPath)?;
    fs::write(&script_path, &script.graph)?;
    for (name, text) in &script.files {
        fs::write(folder.join(name), text)?;
    }
    if script.needs_fonts {
        let fonts = folder.join(script::FONTS);
        fs::create_dir_all(&fonts)?;
        for (name, bytes) in titles::FONT_FILES {
            fs::write(fonts.join(name), bytes)?;
        }
    }
    let folder = folder.to_path_buf();
    Ok((script_path, folder))
}

/// One frame of the film as a JPEG in full quality, made the same way as an
/// export. Only the clips it is made of are read.
#[allow(clippy::too_many_arguments)]
pub fn render_picture<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    ffmpeg: impl Into<PathBuf>,
    frame: u64,
    path: &Path,
    music: Option<&BackgroundMusicSpec>,
) -> Result<(), RenderError> {
    fs::create_dir_all(path.parent().ok_or(RenderError::MissingPath)?)?;
    let work = WorkFolder::new(path.with_extension(format!("{}.work", std::process::id())))?;
    // Ten bits until the last step, so that skies stay smooth.
    let settings = RenderSettings::Custom(Output {
        codec: Codec::H265,
        quality: Quality::Best,
        frame_rate: None,
        audio_kbps: 320,
        fit: Fit::Bars,
    });
    let window = script::Window::around(graph, frame);
    let mode = DecodeMode::Software;
    let script = script::build_part(
        graph,
        Some(&window),
        media,
        resolver,
        settings,
        mode,
        AudioMode::Silent,
        music,
    )?;
    let (script_path, folder) = write_script(&script, &work.script())?;
    let mut args: Vec<OsString> = vec!["-hide_banner".into(), "-y".into()];
    args.extend(video_inputs(
        &window.graph,
        media,
        resolver,
        MediaQuality::Original,
        mode,
    )?);
    args.extend(["-/filter_complex".into(), script_path.into_os_string()]);
    args.extend(
        [
            "-map",
            "[outv]",
            "-an",
            "-frames:v",
            "1",
            "-c:v",
            "mjpeg",
            "-q:v",
            "2",
            "-map_metadata",
            "-1",
            "-update",
            "1",
            "-f",
            "image2",
        ]
        .map(OsString::from),
    );
    args.push(absolute(path).into_os_string());
    let program = ffmpeg.into();
    let spec = ProcessSpec {
        program: if program.components().count() > 1 {
            absolute(&program)
        } else {
            program
        },
        cwd: Some(folder),
        args,
        env: vec![],
        timeout: Duration::from_secs(300),
        capture_limit: 1024 * 1024,
    };
    match runner.run_controlled(&spec, &|| false, &mut |_| {}) {
        Ok(done) if done.success() && path.is_file() => Ok(()),
        Ok(done) => Err(RenderError::Process(
            String::from_utf8_lossy(&done.stderr.bytes).into_owned(),
        )),
        Err(error) => Err(RenderError::Process(error.to_string())),
    }
}

/// Folder with one render's script, colour tables, titles and fonts. It is
/// removed when the render ends, however it ends.
struct WorkFolder(PathBuf);
impl WorkFolder {
    fn new(path: PathBuf) -> Result<Self, RenderError> {
        fs::create_dir_all(&path)?;
        Ok(Self(path))
    }
    fn script(&self) -> PathBuf {
        self.0.join("film.ffscript")
    }
}
impl Drop for WorkFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// FFmpeg runs in the script's folder, so every other path must be absolute.
fn absolute(path: &Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

fn bitrate(s: RenderSettings) -> &'static str {
    match s {
        RenderSettings::Preview => "4M",
        RenderSettings::ExportSource | RenderSettings::Custom(_) => "16M",
        RenderSettings::Export720p => "8M",
        RenderSettings::Export1080p => "16M",
        RenderSettings::Export4K30 => "60M",
        RenderSettings::Export1080pVertical => "16M",
        RenderSettings::Export4KVertical => "60M",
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
    audio: AudioMode,
    progress: impl FnMut(RenderProgress),
) -> Result<(Encoder, DecodeMode, Duration), RenderError> {
    let (encoder, decode, elapsed, _) = export_with_bgm(
        runner, graph, media, resolver, settings, ffmpeg, out_path, overwrite, cancel, audio, None,
        progress,
    )?;
    Ok((encoder, decode, elapsed))
}

#[allow(clippy::too_many_arguments)]
pub fn export_with_bgm<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    ffmpeg: impl Into<PathBuf>,
    out_path: &Path,
    overwrite: bool,
    cancel: &CancellationToken,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
    mut progress: impl FnMut(RenderProgress),
) -> Result<(Encoder, DecodeMode, Duration, Option<String>), RenderError> {
    let ffmpeg = ffmpeg.into();
    // Validate the optional input before starting an encoder fallback chain. An
    // invalid soundtrack is recoverable; failures after rendering starts are not.
    let mixing = audio == AudioMode::SourceAudio && soundtrack::is_needed(graph, bgm);
    let mixed = if mixing && settings != RenderSettings::Preview {
        let path = out_path.with_extension("aero-sound");
        Some(mix(runner, graph, media, bgm, &ffmpeg, &path, cancel)?)
    } else {
        None
    };
    let (bgm, warning) = if let Some((mixed, _, missing)) = &mixed {
        let words = "Some of the music or sounds are missing or unreadable; exported without them.";
        (Some(mixed), (*missing > 0).then(|| words.into()))
    } else if let Some(spec) =
        bgm.filter(|_| audio == AudioMode::SourceAudio && settings != RenderSettings::Preview)
    {
        if soundtrack_has_audio(&ffmpeg, &spec.file_path)? {
            (Some(spec), None)
        } else {
            (
                None,
                Some("Background music is missing, unreadable, or has no audio; exported without it.".into()),
            )
        }
    } else {
        (None, None)
    };
    let (encoder, decode, elapsed) = export_with_bgm_inner(
        runner,
        graph,
        media,
        resolver,
        settings,
        ffmpeg.clone(),
        out_path,
        overwrite,
        cancel,
        audio,
        bgm,
        &mut progress,
    )?;
    Ok((encoder, decode, elapsed, warning))
}

/// The finished sound under the film as the music of a render. The folder goes
/// away with the second value; the third counts files that could not be used.
fn mix<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    music: Option<&BackgroundMusicSpec>,
    ffmpeg: &Path,
    beside: &Path,
    cancel: &CancellationToken,
) -> Result<(BackgroundMusicSpec, WorkFolder, usize), RenderError> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let turn = NEXT.fetch_add(1, Ordering::Relaxed);
    let folder =
        WorkFolder::new(beside.with_extension(format!("{}-{turn}.sound", std::process::id())))?;
    let file_path = folder.0.join("film.wav");
    let missing = render_soundtrack(runner, graph, media, music, ffmpeg, &file_path, cancel)?;
    let spec = BackgroundMusicSpec {
        file_path,
        beats_ms: music.map(|m| m.beats_ms.clone()).unwrap_or_default(),
        mixed: true,
        ..BackgroundMusicSpec::default()
    };
    Ok((spec, folder, missing))
}

fn soundtrack_has_audio(ffmpeg: &Path, soundtrack: &Path) -> Result<bool, RenderError> {
    if !soundtrack.is_file() {
        return Ok(false);
    }
    let probe = if ffmpeg.components().count() > 1 || ffmpeg.is_absolute() {
        ffmpeg.with_file_name(if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        })
    } else {
        PathBuf::from(if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        })
    };
    let output = aero_media::runner::quiet_command(probe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(soundtrack)
        .output()
        .map_err(|error| {
            RenderError::Process(format!("could not inspect background music: {error}"))
        })?;
    Ok(output.status.success()
        && String::from_utf8_lossy(&output.stdout)
            .lines()
            .any(|line| line == "audio"))
}

#[allow(clippy::too_many_arguments)]
fn export_with_bgm_inner<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    ffmpeg: impl Into<PathBuf>,
    out_path: &Path,
    overwrite: bool,
    cancel: &CancellationToken,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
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
    let work = WorkFolder::new(parent.join(format!(".aero-render-{stamp}")))?;
    let script = work.script();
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
                audio,
                bgm,
            ) {
                Ok(spec) => spec,
                Err(RenderError::IncompatibleDecodeMode(_) | RenderError::NoEncoder(_)) => {
                    continue;
                }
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
    render_film_preview(
        runner, graph, media, resolver, ffmpeg, &path, cancel, None, progress,
    )
}

/// Render the small preview to `path`, with the film's music when it is given
/// and can be read. An existing file stays until the new one is complete.
#[allow(clippy::too_many_arguments)]
pub fn render_film_preview<R: ProcessRunner>(
    runner: &R,
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    ffmpeg: impl Into<PathBuf>,
    path: &Path,
    cancel: &CancellationToken,
    music: Option<&BackgroundMusicSpec>,
    progress: impl FnMut(RenderProgress),
) -> Result<PreviewJob, RenderError> {
    let ffmpeg = ffmpeg.into();
    fs::create_dir_all(path.parent().ok_or(RenderError::MissingPath)?)?;
    let mixed = if soundtrack::is_needed(graph, music) {
        Some(mix(runner, graph, media, music, &ffmpeg, path, cancel)?)
    } else {
        None
    };
    let music = match (&mixed, music) {
        (Some((mixed, ..)), _) => Some(mixed),
        (None, Some(spec)) if soundtrack_has_audio(&ffmpeg, &spec.file_path)? => Some(spec),
        _ => None,
    };
    let (encoder, decode_mode, wall_time) = export_preview_inner(
        runner, graph, media, resolver, ffmpeg, path, cancel, progress, music,
    )?;
    Ok(PreviewJob {
        path: path.to_path_buf(),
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
    music: Option<&BackgroundMusicSpec>,
) -> Result<(Encoder, DecodeMode, Duration), RenderError> {
    let audio = if music.is_some() {
        AudioMode::SourceAudio
    } else {
        AudioMode::Silent
    };
    // Preview uses the same graph and temp+rename publishing policy.
    // Requests for the same revision can overlap while cancellation takes effect.
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let attempt = NEXT.fetch_add(1, Ordering::Relaxed);
    let suffix = format!("{}-{attempt}", std::process::id());
    let temp = path.with_extension(format!("{suffix}.tmp.mp4"));
    let work = WorkFolder::new(path.with_extension(format!("{suffix}.work")))?;
    let script = work.script();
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
                audio,
                music,
            ) {
                Ok(spec) => spec,
                Err(RenderError::IncompatibleDecodeMode(_) | RenderError::NoEncoder(_)) => {
                    continue;
                }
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
    use aero_core::{history::Rev, ids::ProjectId, time::SrcTime};

    #[test]
    fn export_resolution_presets_use_expected_bitrates() {
        assert_eq!(bitrate(RenderSettings::ExportSource), "16M");
        assert_eq!(bitrate(RenderSettings::Export720p), "8M");
        assert_eq!(bitrate(RenderSettings::Export1080p), "16M");
        assert_eq!(bitrate(RenderSettings::Export4K30), "60M");
        assert_eq!(bitrate(RenderSettings::Export1080pVertical), "16M");
        assert_eq!(bitrate(RenderSettings::Export4KVertical), "60M");
    }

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
                filmed_on: None,
                srt_path: None,
                role: Default::default(),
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
    fn a_clip_may_end_inside_a_frame_of_its_video() {
        let rate = Rational32::new(1, 30_000);
        let (mut s, _) = session(FrameRate::Fps29_97, (30_000, 1001), rate);
        s.apply_batch(
            Rev(0),
            vec![
                append(1, 1, 30, 31, (30_000, 1001), rate),
                EditRequest::SetSpeed {
                    clip_id: ClipId(1),
                    speed_pct: 135,
                },
            ],
        )
        .unwrap();
        let size = OutputResolution {
            width: 1,
            height: 1,
        };
        let film = RenderGraph::from_session(&s, FrameRate::Fps29_97, size).unwrap();
        let clip = &film.segments[0];
        // 31 frames at 135 percent are 41.85 frames of the video.
        assert_eq!((clip.source_first_frame, clip.source_end_frame), (30, 72));
        assert_eq!(clip.source_spare, ExactTime::new(15, 100).unwrap());
        assert_eq!(clip.source_span(), ExactTime::new(4185, 100).unwrap());
        assert_eq!(clip.frame_count, 31);
        // Cut in two, the second part begins inside a frame as well.
        s.apply(
            s.revision_state().revision,
            EditRequest::Split {
                clip_id: ClipId(1),
                at: SeqTime(11 * FrameRate::Fps29_97.frame_flicks()),
                right_clip_id: ClipId(2),
            },
        )
        .unwrap();
        let film = RenderGraph::from_session(&s, FrameRate::Fps29_97, size).unwrap();
        // 14.85 frames later is nearest to the fifteenth.
        assert_eq!(film.segments[1].source_first_frame, 45);
        assert_eq!(film.segments[1].source_end_frame, 72);
        assert_eq!(film.segments[1].frame_count, 20);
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
        let mut g = RenderGraph::from_session(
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
            AudioMode::Silent,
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
        let mut repeated = g.segments[0].clone();
        repeated.seq_start = SeqTime(24 * FrameRate::Fps29_97.frame_flicks());
        repeated.sequence_first_frame = 24;
        repeated.transition_in_frames = 6;
        g.segments.push(repeated);
        g.total_frames = 54;
        let bgm_path = dir.join("music.wav");
        let bgm_script = dir.join("multi.filters");
        let multi = build_spec_with_bgm(
            &g,
            &ds,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            "ffmpeg",
            &bgm_script,
            &dir.join("multi.mp4"),
            Encoder::Libx264,
            AudioMode::SourceAudio,
            Some(&BackgroundMusicSpec {
                file_path: bgm_path.clone(),
                volume_db: -3.0,
                start: SeqTime::ZERO,
                beats_ms: Vec::new(),
                ..BackgroundMusicSpec::default()
            }),
        )
        .unwrap();
        let input_args = multi
            .args
            .windows(2)
            .filter(|pair| pair[0] == "-i")
            .map(|pair| pair[1].clone())
            .collect::<Vec<_>>();
        assert_eq!(input_args.len(), 3);
        assert_eq!(input_args[0], input_args[1]);
        assert_eq!(input_args[2], bgm_path.as_os_str());
        let multi_filter = fs::read_to_string(bgm_script).unwrap();
        assert!(multi_filter.contains("[2:a:0]"));
        assert!(multi_filter.contains("xfade=transition=fade"));
        assert!(multi_filter.contains("concat=n=2:v=0:a=1[outa]"));
        assert!(multi_filter.contains("amix=inputs=2:duration=first:normalize=0"));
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
    fn audio_filter_script_has_correct_format() {
        // Verify audio filter generation produces valid FFmpeg filter syntax
        // without needing actual FFmpeg execution.

        let dir = std::env::temp_dir().join(format!(
            "aero-audio-filter-test-{}-{}",
            std::process::id(),
            std::sync::atomic::AtomicU64::new(0).fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();

        // Create dummy source files (they don't need real content)
        let source = dir.join("test.mp4");
        std::fs::File::create(&source).unwrap();

        // Verify the file exists
        assert!(source.exists(), "test file should exist");

        let g = RenderGraph {
            frame_rate: Rational32::new(30_000, 1001),
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![RenderSegment {
                clip_id: ClipId(1),
                media_id: MediaId(1),
                source_in: ExactTime::ZERO,
                source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
                source_spare: ExactTime::ZERO,
                sequence_first_frame: 0,
                frame_count: 30,
                speed_pct: 100,
                muted: false,
                audio_gain_db: 0.0,
                audio_fade_in: SeqTime::ZERO,
                audio_fade_out: SeqTime::ZERO,
                transition_in_frames: 0,
                transition_kind: aero_core::model::TransitionKind::Fade,
                look: Default::default(),
                ramp: Default::default(),
                motion: Default::default(),
                effect: Default::default(),
                effect_range: None,
                adjust: Default::default(),
                focus: 500,
            }],
            total_frames: 30,
            look: Default::default(),
            adjust: Default::default(),
            finish: Default::default(),
            titles: Vec::new(),
            sounds: vec![],
            graphics: Vec::new(),
        };

        let media_with_audio = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: source.clone(),
            proxy_path: None,
            frame_rate: Rational32::new(30_000, 1001),
            time_base: Rational32::new(1, 30_000),
            frame_count: 30,
            duration: SrcTime::new(30 * 1001, Rational32::new(1, 30_000)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: true,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        }];

        let media_no_audio = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: source.clone(),
            proxy_path: None,
            frame_rate: Rational32::new(30_000, 1001),
            time_base: Rational32::new(1, 30_000),
            frame_count: 30,
            duration: SrcTime::new(30 * 1001, Rational32::new(1, 30_000)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: false,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        }];

        // Test 1: SourceAudio with audio source produces atrim filter
        let script_audio = filter_script(
            &g,
            &media_with_audio,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .expect("filter_script with audio should succeed");

        assert!(
            script_audio.contains("[0:a:0]atrim="),
            "should have audio trim filter"
        );
        assert!(script_audio.contains("[a0]"), "should have audio label");
        assert!(
            script_audio.contains("concat=n=1:v=1:a=1"),
            "should concat audio"
        );
        assert!(
            script_audio.contains("[outv][outa]"),
            "should have audio output"
        );

        // A muted clip must keep its audio segment aligned for concat while
        // suppressing both its source level and any per-clip gain/fades.
        let mut muted_graph = g.clone();
        muted_graph.segments[0].muted = true;
        muted_graph.segments[0].audio_gain_db = 6.0;
        muted_graph.segments[0].audio_fade_in = SeqTime(FrameRate::Fps29_97.frame_flicks());
        let script_muted = filter_script(
            &muted_graph,
            &media_with_audio,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .expect("filter_script for muted audio should succeed");
        assert!(script_muted.contains("asetpts=PTS-STARTPTS,volume=0[a0]"));
        assert!(!script_muted.contains("volume=6.0dB"));
        assert!(!script_muted.contains("afade="));

        // Test 2: SourceAudio with no-audio source synthesizes silence
        let script_silent = filter_script(
            &g,
            &media_no_audio,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .expect("filter_script silent should succeed");

        assert!(
            script_silent.contains("anullsrc"),
            "should synthesize silence"
        );
        assert!(
            script_silent.contains("r=48000"),
            "should use 48kHz sample rate"
        );
        assert!(script_silent.contains("[a0]"), "should have audio label");

        // Test 3: Silent mode produces no audio filters
        let script_silent_mode = filter_script(
            &g,
            &media_with_audio,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::Silent,
        )
        .expect("filter_script silent mode should succeed");

        assert!(
            !script_silent_mode.contains("atrim"),
            "should not have audio trim"
        );
        assert!(
            !script_silent_mode.contains("anullsrc"),
            "should not have silence synth"
        );
        assert!(
            script_silent_mode.contains("concat=n=1:v=1:a=0"),
            "should concat without audio"
        );

        // Test 4: Preview is always silent regardless of AudioMode
        // For Preview, we need a proxy path since it uses MediaQuality::Proxy
        let media_with_proxy = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: source.clone(),
            proxy_path: Some(source.clone()), // Preview uses proxy
            frame_rate: Rational32::new(30_000, 1001),
            time_base: Rational32::new(1, 30_000),
            frame_count: 30,
            duration: SrcTime::new(30 * 1001, Rational32::new(1, 30_000)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: true,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        }];

        let script_preview = filter_script(
            &g,
            &media_with_proxy,
            &DescriptorResolver,
            RenderSettings::Preview,
            AudioMode::SourceAudio,
        )
        .expect("filter_script preview should succeed");

        assert!(
            !script_preview.contains("atrim"),
            "preview should not have audio"
        );
        assert!(
            script_preview.contains("concat=n=1:v=1:a=0"),
            "preview should concat without audio"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn bgm_filter_script_includes_mixing_filters() {
        // Verify BGM filter generation produces valid FFmpeg filter syntax
        // with volume adjustment, trimming, and amix when BGM is present.
        let g = RenderGraph {
            frame_rate: Rational32::new(30, 1),
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![RenderSegment {
                clip_id: ClipId(1),
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
                source_spare: ExactTime::ZERO,
                sequence_first_frame: 0,
                frame_count: 30,
                speed_pct: 100,
                muted: false,
                audio_gain_db: 0.0,
                audio_fade_in: SeqTime::ZERO,
                audio_fade_out: SeqTime::ZERO,
                transition_in_frames: 0,
                transition_kind: aero_core::model::TransitionKind::Fade,
                look: Default::default(),
                ramp: Default::default(),
                motion: Default::default(),
                effect: Default::default(),
                effect_range: None,
                adjust: Default::default(),
                focus: 500,
            }],
            total_frames: 30,
            look: Default::default(),
            adjust: Default::default(),
            finish: Default::default(),
            titles: Vec::new(),
            sounds: vec![],
            graphics: Vec::new(),
        };

        let media = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: "test.mp4".into(),
            proxy_path: None,
            frame_rate: Rational32::new(30, 1),
            time_base: Rational32::new(1, 30),
            frame_count: 30,
            duration: SrcTime::new(1_000_000_000, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: true,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        }];

        struct TestResolver;
        impl MediaResolver for TestResolver {
            fn resolve(&self, _: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
                Some("test.mp4".into())
            }
        }

        // Test 1: BGM with volume adjustment produces correct filter chain
        let bgm = BackgroundMusicSpec {
            file_path: "bgm.mp3".into(),
            volume_db: -6.0,
            start: SeqTime::ZERO,
            beats_ms: Vec::new(),
            ..BackgroundMusicSpec::default()
        };
        let script = filter_script_with_bgm(
            &g,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
            Some(&bgm),
        )
        .expect("filter_script_with_bgm should succeed");

        assert_eq!(
            script,
            "[0:v:0]trim=end_frame=30,setpts=PTS-STARTPTS,scale=64:64:force_original_aspect_ratio=decrease,pad=64:64:(ow-iw)/2:(oh-ih)/2,fps=30/1,format=yuv420p[v0];\n[0:a:0]atrim=start=0.0000:end=1.0000,asetpts=PTS-STARTPTS[a0];\n[v0][a0]concat=n=1:v=1:a=1[outv][outa];\n[1:a:0]atrim=0:1.000000,asetpts=PTS-STARTPTS,volume=-6.0dB,apad=whole_dur=1.000000,atrim=0:1.000000,asetpts=PTS-STARTPTS,afade=t=out:st=0.500000:d=0.500000[bgm];\n[outa][bgm]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=0:latency=1[outa]\n",
            "Complete BGM filter script must retain valid separators, labels, and indices"
        );

        let temp_dir = std::env::temp_dir().join(format!("aero-bgm-spec-{}", std::process::id()));
        fs::create_dir_all(&temp_dir).expect("create BGM spec test directory");
        let script_path = temp_dir.join("export.filter");
        let spec = build_spec_with_bgm(
            &g,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            "ffmpeg",
            &script_path,
            &temp_dir.join("output.mp4"),
            Encoder::Libx264,
            AudioMode::SourceAudio,
            Some(&bgm),
        )
        .expect("build BGM export spec");
        let args: Vec<String> = spec
            .args
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        let input_args: Vec<&str> = args
            .windows(2)
            .filter(|pair| pair[0] == "-i")
            .map(|pair| pair[1].as_str())
            .collect();
        assert!(input_args[0].ends_with("test.mp4") && input_args[1].ends_with("bgm.mp3"));
        assert!(input_args.iter().all(|path| Path::new(path).is_absolute()));
        let bgm_filter_index = args
            .iter()
            .position(|arg| arg == "-map")
            .expect("output maps exist");
        assert_eq!(
            &args[bgm_filter_index + 1..bgm_filter_index + 3],
            ["[outv]", "-map"]
        );
        assert!(args.windows(2).any(|pair| pair == ["-map", "[outa]"]));
        assert_eq!(fs::read_to_string(script_path).unwrap(), script);
        let _ = fs::remove_dir_all(temp_dir);

        // BGM input should be at index 1 (after segment 0)
        assert!(
            script.contains("[1:a:0]"),
            "BGM should use input index 1. Script: {script}"
        );
        // Volume adjustment should be applied
        assert!(
            script.contains("volume=-6.0dB"),
            "BGM volume should be applied. Script: {script}"
        );
        // BGM should be trimmed to video duration (1.0 seconds at 30fps)
        assert!(
            script.contains("atrim=0:1.000000"),
            "BGM should be trimmed to video duration. Script: {script}"
        );
        // apad should be present to pad shorter BGM
        assert!(
            script.contains("apad"),
            "BGM should use apad for padding. Script: {script}"
        );
        // amix should combine BGM with clip audio
        assert!(
            script.contains("[outa][bgm]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.84:level=0:latency=1[outa]"),
            "BGM should be mixed with clip audio using amix. Script: {script}"
        );

        // Test 2: BGM with zero volume (no volume filter)
        let bgm_zero = BackgroundMusicSpec {
            file_path: "bgm.mp3".into(),
            volume_db: 0.0,
            start: SeqTime::ZERO,
            beats_ms: Vec::new(),
            ..BackgroundMusicSpec::default()
        };
        let script_zero = filter_script_with_bgm(
            &g,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
            Some(&bgm_zero),
        )
        .expect("filter_script_with_bgm should succeed");

        assert!(
            !script_zero.contains("volume="),
            "Zero volume should not add volume filter. Script: {script_zero}"
        );
        assert!(
            script_zero.contains("[outa][bgm]amix"),
            "BGM should still be mixed even at zero volume. Script: {script_zero}"
        );

        // Test 3: No BGM produces no mixing filters
        let script_no_bgm = filter_script_with_bgm(
            &g,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
            None,
        )
        .expect("filter_script_with_bgm should succeed");

        assert!(
            !script_no_bgm.contains("[bgm]"),
            "No BGM should produce no BGM filters. Script: {script_no_bgm}"
        );
        assert!(
            !script_no_bgm.contains("amix"),
            "No BGM should produce no amix filter. Script: {script_no_bgm}"
        );

        // Test 4: BGM is ignored when AudioMode is Silent
        let script_silent = filter_script_with_bgm(
            &g,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            AudioMode::Silent,
            Some(&bgm),
        )
        .expect("filter_script_with_bgm should succeed");

        assert!(
            !script_silent.contains("[bgm]"),
            "BGM should be ignored when audio mode is Silent. Script: {script_silent}"
        );
        assert!(
            !script_silent.contains("amix"),
            "BGM should be ignored when audio mode is Silent. Script: {script_silent}"
        );

        // Test 5: a preview has the music but never the clips' own sound
        let media_with_proxy = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: "test.mp4".into(),
            proxy_path: Some("test.mp4".into()),
            frame_rate: Rational32::new(30, 1),
            time_base: Rational32::new(1, 30),
            frame_count: 30,
            duration: SrcTime::new(1_000_000_000, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: true,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        }];
        let script_preview = filter_script_with_bgm(
            &g,
            &media_with_proxy,
            &TestResolver,
            RenderSettings::Preview,
            AudioMode::SourceAudio,
            Some(&bgm),
        )
        .expect("filter_script_with_bgm should succeed");
        assert!(script_preview.contains("[bgm]"), "{script_preview}");
        assert!(
            !script_preview.contains("[0:a:0]"),
            "proxies need no sound of their own: {script_preview}"
        );
    }
}
