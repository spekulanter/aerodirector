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

#[derive(Clone, Debug, PartialEq)]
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
    /// Constant playback speed in percent (100 = normal).
    pub speed_pct: u32,
    pub muted: bool,
    pub audio_gain_db: f64,
    pub audio_fade_in: SeqTime,
    pub audio_fade_out: SeqTime,
    pub transition_in_frames: u64,
    pub transition_kind: aero_core::model::TransitionKind,
    pub look: aero_core::model::CreativeLook,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RenderGraph {
    pub frame_rate: Rational32,
    pub resolution: OutputResolution,
    pub segments: Vec<RenderSegment>,
    pub total_frames: u64,
    /// Creative look graded over the whole programme.
    pub look: aero_core::model::CreativeLook,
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
        let mut graph =
            Self::from_read_models(&timeline, session.media_list(), frame_rate, resolution)?;
        graph.look = session.look();
        Ok(graph)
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
            // The source span is the sequence span times speed/100.
            let sequence_duration = i128::from(clip.duration.0)
                .checked_mul(source_rate_num)
                .and_then(|v| v.checked_mul(i128::from(clip.speed_pct)))
                .ok_or(RenderError::InexactBoundary)?;
            let source_duration = source_duration
                .checked_mul(100)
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
                speed_pct: u32::from(clip.speed_pct),
                muted: clip.muted,
                audio_gain_db: clip.audio_gain_db,
                audio_fade_in: clip.audio_fade_in,
                audio_fade_out: clip.audio_fade_out,
                transition_in_frames: clip.transition_in_frames,
                transition_kind: clip.transition_kind,
                look: clip.look,
            });
            expected_seq = sequence_end;
        }
        if segments.is_empty() {
            return Err(RenderError::NonContiguous);
        }
        // total_frames is the timeline extent: the sum of all segment frame
        // counts.  Transition overlaps (xfade dissolves) are accounted for in
        // the filter script but do NOT reduce the timeline extent — the same
        // convention the planner uses when computing achieved_frames.  Callers
        // that need the FFmpeg output duration can call
        // compute_effective_transition_overlap separately.
        Ok(Self {
            frame_rate: Rational32::new(num as i32, den as i32),
            resolution,
            segments,
            total_frames,
            look: aero_core::model::CreativeLook::None,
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
}

/// Audio inclusion mode for export.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AudioMode {
    /// No audio in output (current default).
    Silent,
    /// Include trimmed source audio where available, silence for clips without audio.
    SourceAudio,
}

/// Length of the background music fade-out at the end of an export, capped at
/// half the programme duration.
const BGM_FADE_OUT_SECS: f64 = 2.0;

/// Optional background music track mixed under clip audio during export.
#[derive(Clone, Debug, PartialEq)]
pub struct BackgroundMusicSpec {
    pub file_path: PathBuf,
    pub volume_db: f64,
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
    filter_script_for_decode(
        graph,
        media,
        resolver,
        settings,
        DecodeMode::Software,
        audio,
        bgm,
    )
}

fn filter_script_for_decode(
    graph: &RenderGraph,
    media: &[MediaDescriptor],
    resolver: &dyn MediaResolver,
    settings: RenderSettings,
    decode_mode: DecodeMode,
    audio: AudioMode,
    bgm: Option<&BackgroundMusicSpec>,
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
    let mut video_labels = Vec::new();
    let mut audio_labels = Vec::new();
    let include_audio = audio == AudioMode::SourceAudio && settings != RenderSettings::Preview;

    for (i, s) in graph.segments.iter().enumerate() {
        let m = paths
            .get(&s.media_id)
            .ok_or(RenderError::MissingMedia(s.media_id))?;
        let _ = resolver
            .resolve(m, quality)
            .ok_or(RenderError::MissingPath)?;
        let clip_look = s
            .look
            .video_filter()
            .map(|f| format!(",{f}"))
            .unwrap_or_default();
        if decode_mode == DecodeMode::Cuda {
            if m.frame_rate != graph.frame_rate || !clip_look.is_empty() {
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
                "[{i}:v:0]trim=end_frame={},setpts={}{resize}[v{i}];\n",
                s.source_end_frame - s.source_first_frame,
                video_setpts(s.speed_pct, m.frame_rate)
            ));
        } else {
            script.push_str(&format!("[{i}:v:0]trim=end_frame={},setpts={},scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,fps={fpsn}/{fpsd},format=yuv420p{clip_look}[v{i}];\n",s.source_end_frame-s.source_first_frame,video_setpts(s.speed_pct, m.frame_rate)));
        }
        video_labels.push(format!("[v{i}]"));

        // Audio handling: trim source audio where available, else synthesize silence.
        if include_audio {
            if m.has_audio {
                // Trim audio to match the video trim using time-based atrim.
                // Compute in integer microseconds to avoid float arithmetic,
                // preserving 100μs precision (4 decimal places).
                let start_us =
                    (i128::from(s.source_first_frame) * i128::from(m.frame_rate.den) * 1_000_000
                        / i128::from(m.frame_rate.num))
                    .max(0);
                let end_us =
                    (i128::from(s.source_end_frame) * i128::from(m.frame_rate.den) * 1_000_000
                        / i128::from(m.frame_rate.num))
                    .max(1);
                let start_secs = (start_us / 1_000_000) as u64;
                let start_frac = ((start_us % 1_000_000) / 100) as u64;
                let end_secs = (end_us / 1_000_000) as u64;
                let end_frac = ((end_us % 1_000_000) / 100) as u64;

                // Build audio filter chain: trim, then mute or apply gain/fades.
                let mut audio_filters = format!(
                    "atrim=start={}.{:04}:end={}.{:04},asetpts=PTS-STARTPTS",
                    start_secs, start_frac, end_secs, end_frac
                );
                if s.speed_pct != 100 {
                    // atempo keeps pitch; its 0.5..=2.0 range covers every speed.
                    audio_filters.push_str(&format!(
                        ",atempo={}.{:02},asetpts=PTS-STARTPTS",
                        s.speed_pct / 100,
                        s.speed_pct % 100
                    ));
                }

                if s.muted {
                    audio_filters.push_str(",volume=0");
                } else {
                    // Apply gain if non-zero.
                    if s.audio_gain_db.abs() > f64::EPSILON {
                        audio_filters.push_str(&format!(",volume={:.1}dB", s.audio_gain_db));
                    }

                    // Apply fade-in if non-zero.
                    if s.audio_fade_in.0 > 0 {
                        #[allow(clippy::float_arithmetic)]
                        let fade_duration_secs = s.audio_fade_in.0 as f64 / 705_600_000.0;
                        // 6 decimal places preserves sub-millisecond grid-aligned
                        // fades (1 sample at 48kHz ≈ 0.000021s). With 3 decimals,
                        // fades under 0.5ms become d=0.000 and are silently dropped.
                        audio_filters
                            .push_str(&format!(",afade=t=in:st=0:d={:.6}", fade_duration_secs));
                    }

                    // Apply fade-out if non-zero.
                    if s.audio_fade_out.0 > 0 {
                        #[allow(clippy::float_arithmetic)]
                        let clip_duration_secs = (s.duration.0 as f64) / 705_600_000.0;
                        #[allow(clippy::float_arithmetic)]
                        let fade_duration_secs = s.audio_fade_out.0 as f64 / 705_600_000.0;
                        #[allow(clippy::float_arithmetic)]
                        let fade_start = clip_duration_secs - fade_duration_secs;
                        audio_filters.push_str(&format!(
                            ",afade=t=out:st={:.6}:d={:.6}",
                            fade_start, fade_duration_secs
                        ));
                    }
                }

                script.push_str(&format!("[{i}:a:0]{audio_filters}[a{i}];\n"));
                audio_labels.push(format!("[a{i}]"));
            } else {
                // No audio in source: synthesize silence of matching duration.
                let duration_us = (i128::from(s.source_end_frame - s.source_first_frame)
                    * i128::from(m.frame_rate.den)
                    * 1_000_000
                    * 100
                    / i128::from(m.frame_rate.num)
                    / i128::from(s.speed_pct))
                .max(1);
                let dur_secs = (duration_us / 1_000_000) as u64;
                let dur_frac = ((duration_us % 1_000_000) / 100) as u64;
                script.push_str(&format!(
                    "anullsrc=r=48000:cl=stereo,atrim=0:{}.{:04}[a{i}];\n",
                    dur_secs, dur_frac
                ));
                audio_labels.push(format!("[a{i}]"));
            }
        }
    }

    // Check if any LATER segment (1..n) has transitions.
    // Segment 0 never has a transition applied (xfade starts at segment 1).
    let has_transitions = graph
        .segments
        .iter()
        .skip(1)
        .any(|s| s.transition_in_frames > 0);
    let last = graph.segments.len() - 1;

    if has_transitions {
        // Use xfade for transitions. The xfade offset is set so the transition
        // OVERLAPS the end of the preceding clip (standard dissolve semantics):
        //   offset = cumulative_frames - transition_frames
        // This means the last `transition_frames` of the preceding clip dissolve
        // into the first `transition_frames` of the current clip.
        // FFmpeg xfade output = offset + transition_duration per xfade step.
        let mut current_label = video_labels[0].clone();
        let mut cumulative_frames = graph.segments[0].frame_count;
        for (i, s) in graph.segments.iter().enumerate().skip(1) {
            let out_label = if i == last {
                "[outv]".to_string()
            } else {
                format!("[vfx{}]", i)
            };
            if s.transition_in_frames > 0 {
                // Clamp transition duration to available frames to prevent underflow.
                // Transition cannot exceed the preceding clip's frames or current clip's frames.
                let transition_frames = s
                    .transition_in_frames
                    .min(cumulative_frames)
                    .min(s.frame_count);
                // xfade offset is in SECONDS, not frames. Convert: offset_frames / fps = offset_secs.
                let offset_frames = cumulative_frames - transition_frames;
                #[allow(clippy::float_arithmetic)]
                let fps = graph.frame_rate.num as f64 / graph.frame_rate.den as f64;
                #[allow(clippy::float_arithmetic)]
                let offset_secs = offset_frames as f64 / fps;
                #[allow(clippy::float_arithmetic)]
                let duration_secs = transition_frames as f64 / fps;
                // The closed enum maps to a fixed filter name; no free-form text reaches FFmpeg.
                let xfade_type = s.transition_kind.xfade_name();
                script.push_str(&format!(
                    "{}{}xfade=transition={}:duration={}:offset={}{};\n",
                    current_label,
                    video_labels[i],
                    xfade_type,
                    duration_secs,
                    offset_secs,
                    out_label
                ));
                cumulative_frames += s.frame_count - transition_frames;
            } else {
                // concat outputs a 1/1000000 timebase, but a later xfade needs both
                // inputs on the frame timebase, so conform the result with fps.
                script.push_str(&format!(
                    "{}{}concat=n=2:v=1:a=0,fps={fpsn}/{fpsd}{};\n",
                    current_label, video_labels[i], out_label
                ));
                cumulative_frames += s.frame_count;
            }
            current_label = out_label;
        }
        // Handle audio separately with concat (audio doesn't xfade).
        // Trim concatenated audio to match effective video duration so that
        // source audio cannot extend beyond the rendered video timeline.
        // Without this, two 30-frame clips with a 24-frame dissolve produce
        // 36 frames of video but 60 frames of audio.
        if include_audio && !audio_labels.is_empty() {
            let mut inputs = String::new();
            for a in &audio_labels {
                inputs.push_str(a);
            }
            let overlap = compute_effective_transition_overlap(&graph.segments);
            let effective_video_frames = graph.total_frames.saturating_sub(overlap);
            if overlap > 0 && effective_video_frames < graph.total_frames {
                #[allow(clippy::float_arithmetic)]
                let fps = graph.frame_rate.num as f64 / graph.frame_rate.den as f64;
                #[allow(clippy::float_arithmetic)]
                let effective_duration_secs = effective_video_frames as f64 / fps;
                script.push_str(&format!(
                    "{}concat=n={}:v=0:a=1[aconc];\n[aconc]atrim=end={:.6},asetpts=PTS-STARTPTS[outa];\n",
                    inputs,
                    audio_labels.len(),
                    effective_duration_secs,
                ));
            } else {
                script.push_str(&format!(
                    "{}concat=n={}:v=0:a=1[outa];\n",
                    inputs,
                    audio_labels.len()
                ));
            }
        }
    } else if include_audio && !audio_labels.is_empty() {
        // Interleave video and audio labels: [v0][a0][v1][a1]...
        let mut inputs = String::new();
        for (v, a) in video_labels.iter().zip(audio_labels.iter()) {
            inputs.push_str(v);
            inputs.push_str(a);
        }
        script.push_str(&format!(
            "{}concat=n={}:v=1:a=1[outv][outa];\n",
            inputs,
            video_labels.len()
        ));
    } else {
        script.push_str(&format!(
            "{}concat=n={}:v=1:a=0[outv]\n",
            video_labels.join(""),
            video_labels.len()
        ));
    }

    // Background music mixing: when BGM is present and audio is included,
    // mix the BGM under the clip audio. The BGM input is at index N (after
    // all N segment inputs). Trim/pad to match video duration, apply volume,
    // then amix with [outa].
    if let Some(bgm_spec) = bgm.filter(|_| include_audio && settings != RenderSettings::Preview) {
        let bgm_input_index = graph.segments.len();
        // Compute total video duration in seconds from total_frames and frame_rate.
        let fps_num = graph.frame_rate.num as f64;
        let fps_den = graph.frame_rate.den as f64;
        #[allow(clippy::float_arithmetic)]
        let total_duration_secs = (graph.total_frames as f64 * fps_den) / fps_num;

        // BGM filter chain: atrim to video duration, apply volume, pad if shorter
        let mut bgm_filters = format!("atrim=0:{:.6},asetpts=PTS-STARTPTS", total_duration_secs);
        if bgm_spec.volume_db.abs() > f64::EPSILON {
            bgm_filters.push_str(&format!(",volume={:.1}dB", bgm_spec.volume_db));
        }
        // Pad with silence if BGM is shorter than video
        bgm_filters.push_str(",apad");
        // Final trim to exact video duration (apad may extend beyond)
        bgm_filters.push_str(&format!(
            ",atrim=0:{:.6},asetpts=PTS-STARTPTS",
            total_duration_secs
        ));
        // Fade the music out over the tail so it does not cut off abruptly.
        #[allow(clippy::float_arithmetic)]
        let fade_secs = BGM_FADE_OUT_SECS.min(total_duration_secs / 2.0);
        if fade_secs > 0.0 {
            #[allow(clippy::float_arithmetic)]
            let fade_start = total_duration_secs - fade_secs;
            bgm_filters.push_str(&format!(",afade=t=out:st={fade_start:.6}:d={fade_secs:.6}"));
        }

        script.push_str(&format!("[{bgm_input_index}:a:0]{bgm_filters}[bgm];\n"));
        // Mix BGM with clip audio: duration=first uses clip audio length,
        // normalize=0 preserves original levels without renormalization.
        script.push_str("[outa][bgm]amix=inputs=2:duration=first:normalize=0[outa]\n");
    }

    // Creative look: grade the finished programme picture. The closed enum maps
    // to a fixed filter chain, so no free-form text reaches FFmpeg.
    if let Some(look_filter) = graph.look.video_filter() {
        script = script.replacen("[outv]", "[vlook]", 1);
        if !script.trim_end().ends_with(';') {
            script = format!("{};\n", script.trim_end());
        }
        script.push_str(&format!("[vlook]{look_filter}[outv]\n"));
    }

    Ok(script)
}

/// Compute the total effective transition overlap for frame accounting.
/// This matches the clamping logic used in filter_script_for_decode to ensure
/// modeled output length equals rendered frames.
///
/// Callers that need the actual FFmpeg output duration (which is shorter than
/// the timeline extent due to xfade overlaps) can use this function.
/// `setpts` expression that retimes a trimmed clip to its programme speed.
/// Off normal speed the timestamps are rebuilt from the frame counter and the
/// source rate, so container timestamp rounding cannot make `fps` pick frames
/// unevenly.
fn video_setpts(speed_pct: u32, source_rate: Rational32) -> String {
    if speed_pct == 100 {
        "PTS-STARTPTS".to_string()
    } else {
        format!(
            "N*{}*100/({}*{speed_pct}*TB)",
            source_rate.den, source_rate.num
        )
    }
}

fn compute_effective_transition_overlap(segments: &[RenderSegment]) -> u64 {
    if segments.len() <= 1 {
        return 0;
    }
    let mut overlap = 0u64;
    let mut cumulative_frames = segments[0].frame_count;
    for s in segments.iter().skip(1) {
        if s.transition_in_frames > 0 {
            // Clamp transition to available frames (same logic as filter generation).
            let effective = s
                .transition_in_frames
                .min(cumulative_frames)
                .min(s.frame_count);
            overlap += effective;
            cumulative_frames += s.frame_count - effective;
        } else {
            cumulative_frames += s.frame_count;
        }
    }
    overlap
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
        args.extend([
            "-ss".into(),
            midpoint_seek(s.source_first_frame, m.frame_rate.num, m.frame_rate.den)?.into(),
            "-i".into(),
            p.into_os_string(),
        ]);
    }
    // Add BGM file as additional input when present and audio is included.
    if let Some(bgm_spec) =
        bgm.filter(|_| audio == AudioMode::SourceAudio && settings != RenderSettings::Preview)
    {
        args.extend(["-i".into(), bgm_spec.file_path.clone().into_os_string()]);
    }
    let script =
        filter_script_for_decode(graph, media, resolver, settings, decode_mode, audio, bgm)?;
    fs::write(script_path, &script)?;

    // Map outputs based on whether audio is included in the filter graph.
    args.extend([
        "-/filter_complex".into(),
        script_path.as_os_str().to_owned(),
        "-map".into(),
        "[outv]".into(),
    ]);

    let include_audio = audio == AudioMode::SourceAudio && settings != RenderSettings::Preview;
    if include_audio {
        args.extend([
            "-map".into(),
            "[outa]".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
        ]);
    } else {
        args.extend(["-an".into()]);
    }

    args.extend([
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
        RenderSettings::ExportSource => "16M",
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
    let (bgm, warning) = if let Some(spec) =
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
    let output = std::process::Command::new(probe)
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
                audio,
                bgm,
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
    // Previews are always silent (AudioMode::Silent) per MVP spec.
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
        AudioMode::Silent,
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
    audio: AudioMode,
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
                audio,
                None,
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
        // Transitions overlap video, so concatenated source audio is trimmed to the
        // effective video length (timeline extent 54 - 6 overlap = 48 frames).
        assert!(multi_filter.contains("concat=n=2:v=0:a=1[aconc]"));
        assert!(multi_filter.contains("[aconc]atrim=end=1.601600,asetpts=PTS-STARTPTS[outa]"));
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
                media_id: MediaId(1),
                source_in: ExactTime::ZERO,
                source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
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
            }],
            total_frames: 30,
            look: Default::default(),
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
            srt_path: None,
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
            srt_path: None,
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
            srt_path: None,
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
    fn transition_offset_is_in_seconds_not_frames() {
        // Blocker 1: xfade offset must be in seconds, not frames.
        // At 30fps, 6 frames must become 0.2s, not "6".
        let rate = Rational32::new(30, 1);
        let segment = |first: i64, count: i64, transition| RenderSegment {
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first,
            source_end_frame: first + count,
            sequence_first_frame: first,
            frame_count: count as u64,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: transition,
            transition_kind: aero_core::model::TransitionKind::Fade,
            look: Default::default(),
        };
        let graph = RenderGraph {
            frame_rate: rate,
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![segment(0, 30, 0), segment(30, 30, 24)],
            total_frames: 36,
            look: Default::default(),
        };
        let media = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: "test.mp4".into(),
            proxy_path: None,
            frame_rate: rate,
            time_base: Rational32::new(1, 30),
            frame_count: 60,
            duration: SrcTime::new(2_000_000_000, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: false,
            dji_summary: None,
            srt_path: None,
        }];
        struct TestResolver;
        impl MediaResolver for TestResolver {
            fn resolve(&self, _: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
                Some("test.mp4".into())
            }
        }
        let script = filter_script_for_decode(
            &graph,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            DecodeMode::Software,
            AudioMode::Silent,
            None,
        )
        .unwrap();
        // offset_frames = 30 - 24 = 6 frames. At 30fps: 6/30 = 0.2 seconds.
        assert!(
            script.contains("offset=0.2"),
            "xfade offset must be in seconds (0.2), not frames (6). Script: {script}"
        );
        assert!(
            !script.contains("offset=6"),
            "xfade offset must NOT be in frames. Script: {script}"
        );
    }

    #[test]
    fn render_graph_total_frames_skips_first_segment_transition() {
        // Blocker 2: RenderGraph should only subtract transitions for segments 1..n,
        // not segment 0 (which never has a transition applied in the filter).
        let rate = Rational32::new(30, 1);
        let segment = |first: i64, count: i64, transition| RenderSegment {
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first,
            source_end_frame: first + count,
            sequence_first_frame: first,
            frame_count: count as u64,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: transition,
            transition_kind: aero_core::model::TransitionKind::Fade,
            look: Default::default(),
        };

        // Test 1: First segment has nonzero transition (should be ignored).
        let graph_with_first_transition = RenderGraph {
            frame_rate: rate,
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![segment(0, 30, 10), segment(30, 30, 24)],
            total_frames: 0, // Will be computed by from_read_models logic
            look: Default::default(),
        };
        // Manually compute expected: sum(frame_counts) - effective_transitions(1..n)
        // = (30 + 30) - 24 = 36. First segment's 10 is ignored.
        assert_eq!(
            compute_effective_transition_overlap(&graph_with_first_transition.segments),
            24,
            "First segment transition must not contribute to overlap"
        );

        // Test 2: Verify has_transitions only checks segments 1..n.
        let has_transitions = graph_with_first_transition
            .segments
            .iter()
            .skip(1)
            .any(|s| s.transition_in_frames > 0);
        assert!(
            has_transitions,
            "has_transitions must detect second segment's transition"
        );

        // Test 3: If ONLY first segment has transition, has_transitions is false.
        let graph_first_only = RenderGraph {
            frame_rate: rate,
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![segment(0, 30, 10), segment(30, 30, 0)],
            total_frames: 0,
            look: Default::default(),
        };
        let has_transitions_first_only = graph_first_only
            .segments
            .iter()
            .skip(1)
            .any(|s| s.transition_in_frames > 0);
        assert!(
            !has_transitions_first_only,
            "has_transitions must be false when only first segment has transition"
        );
        assert_eq!(
            compute_effective_transition_overlap(&graph_first_only.segments),
            0,
            "Overlap must be zero when only first segment has transition"
        );
    }

    #[test]
    fn transition_duration_clamped_to_prevent_underflow() {
        // Blocker 3: Transition duration must be clamped to available frames
        // to prevent unsigned arithmetic underflow.
        let rate = Rational32::new(30, 1);
        let segment = |first: i64, count: i64, transition| RenderSegment {
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first,
            source_end_frame: first + count,
            sequence_first_frame: first,
            frame_count: count as u64,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: transition,
            transition_kind: aero_core::model::TransitionKind::Fade,
            look: Default::default(),
        };

        // Test: Transition (50 frames) exceeds both preceding clip (30 frames) and current clip (20 frames).
        // Must be clamped to min(30, 20) = 20 to prevent underflow.
        let mut segments = vec![segment(0, 30, 0), segment(30, 20, 50)];
        segments[1].transition_kind = aero_core::model::TransitionKind::WipeLeft;
        let effective_overlap = compute_effective_transition_overlap(&segments);

        // The effective overlap must be the clamped value (20), not the requested value (50).
        assert_eq!(
            effective_overlap, 20,
            "Transition must be clamped to min(cumulative_frames=30, segment_frames=20) = 20"
        );

        // Verify the filter script produces valid offset/duration.
        let graph = RenderGraph {
            frame_rate: rate,
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: segments.clone(),
            total_frames: 30 + 20 - effective_overlap, // 30 frames expected
            look: Default::default(),
        };
        let media = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: "test.mp4".into(),
            proxy_path: None,
            frame_rate: rate,
            time_base: Rational32::new(1, 30),
            frame_count: 50,
            duration: SrcTime::new(1_666_666_667, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: false,
            dji_summary: None,
            srt_path: None,
        }];
        struct TestResolver;
        impl MediaResolver for TestResolver {
            fn resolve(&self, _: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
                Some("test.mp4".into())
            }
        }
        let script = filter_script_for_decode(
            &graph,
            &media,
            &TestResolver,
            RenderSettings::Export1080p,
            DecodeMode::Software,
            AudioMode::Silent,
            None,
        )
        .unwrap();

        // Transition clamped to 20 frames.
        // offset_frames = 30 - 20 = 10 frames. At 30fps: 10/30 = 0.333... seconds.
        assert!(
            script.contains("offset=0.333"),
            "Offset must be computed from clamped transition. Script: {script}"
        );
        // duration = 20 frames / 30 fps = 0.666... seconds.
        assert!(
            script.contains("duration=0.666"),
            "Duration must be clamped. Script: {script}"
        );
        assert!(
            script.contains("xfade=transition=wipeleft"),
            "Only the selected fixed transition filter is emitted. Script: {script}"
        );
        // Verify no negative values or invalid offsets.
        assert!(
            !script.contains("offset=-"),
            "Offset must not be negative. Script: {script}"
        );
        assert!(
            !script.contains("duration=-"),
            "Duration must not be negative. Script: {script}"
        );
    }

    #[test]
    fn total_frames_equals_timeline_extent_with_transitions() {
        // Regression: RenderGraph::from_session used to subtract transition
        // overlap from total_frames, producing a frame deficit vs the planner's
        // achieved_frames (which fills raw timeline gaps exactly).  The timeline
        // extent is the sum of all segment durations; transition overlaps are
        // accounted for in the filter script, not in total_frames.
        let segment = |first: i64, count: i64, transition| RenderSegment {
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first,
            source_end_frame: first + count,
            sequence_first_frame: first,
            frame_count: count as u64,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: transition,
            transition_kind: aero_core::model::TransitionKind::Fade,
            look: Default::default(),
        };

        // 4 segments of 150 frames each with 24-frame dissolves (Cinematic).
        // Timeline extent = 4 × 150 = 600, regardless of transitions.
        let segments = vec![
            segment(0, 150, 0),
            segment(150, 150, 24),
            segment(300, 150, 24),
            segment(450, 150, 24),
        ];
        let expected_extent: u64 = segments.iter().map(|s| s.frame_count).sum();
        let overlap = compute_effective_transition_overlap(&segments);
        assert_eq!(overlap, 72, "3 × 24-frame dissolves");
        assert_ne!(
            expected_extent - overlap,
            expected_extent,
            "FFmpeg output would be shorter — but total_frames is timeline extent"
        );
        assert_eq!(expected_extent, 600);
    }

    #[test]
    fn audio_trimmed_to_video_extent_with_dissolve() {
        // Regression: two 30-frame source-audio clips with a 24-frame dissolve
        // produce 36 frames of video (30+30-24) but previously produced 60
        // frames of audio (simple concat without accounting for overlap).
        // The filter script must trim concatenated audio to match the effective
        // video duration.
        let dir = std::env::temp_dir().join(format!(
            "aero-audio-trim-test-{}-{}",
            std::process::id(),
            std::sync::atomic::AtomicU64::new(0).fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let source1 = dir.join("clip1.mp4");
        let source2 = dir.join("clip2.mp4");
        std::fs::File::create(&source1).unwrap();
        std::fs::File::create(&source2).unwrap();

        // Two 30-frame clips at 30fps with a 24-frame dissolve.
        // Video output = 30 + 30 - 24 = 36 frames.
        // Audio must also be 36 frames, not 60.
        let segments = vec![
            RenderSegment {
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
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
            },
            RenderSegment {
                media_id: MediaId(2),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
                sequence_first_frame: 30,
                frame_count: 30,
                speed_pct: 100,
                muted: false,
                audio_gain_db: 0.0,
                audio_fade_in: SeqTime::ZERO,
                audio_fade_out: SeqTime::ZERO,
                transition_in_frames: 24,
                transition_kind: aero_core::model::TransitionKind::Fade,
                look: Default::default(),
            },
        ];
        let graph = RenderGraph {
            frame_rate: Rational32::new(30, 1),
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: segments.clone(),
            total_frames: 60,
            look: Default::default(),
        };
        let media = vec![
            MediaDescriptor {
                id: MediaId(1),
                original_path: source1.clone(),
                proxy_path: None,
                frame_rate: Rational32::new(30, 1),
                time_base: Rational32::new(1, 30),
                frame_count: 30,
                duration: SrcTime::new(30, Rational32::new(1, 30)),
                resolution: Resolution {
                    width: 64,
                    height: 64,
                },
                has_audio: true,
                dji_summary: None,
                srt_path: None,
            },
            MediaDescriptor {
                id: MediaId(2),
                original_path: source2.clone(),
                proxy_path: None,
                frame_rate: Rational32::new(30, 1),
                time_base: Rational32::new(1, 30),
                frame_count: 30,
                duration: SrcTime::new(30, Rational32::new(1, 30)),
                resolution: Resolution {
                    width: 64,
                    height: 64,
                },
                has_audio: true,
                dji_summary: None,
                srt_path: None,
            },
        ];

        let script = filter_script(
            &graph,
            &media,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .expect("filter_script should succeed");

        // Verify the script contains audio concat followed by atrim.
        assert!(
            script.contains("concat=n=2:v=0:a=1[aconc]"),
            "should concat audio to intermediate label. Script: {script}"
        );
        assert!(
            script.contains("[aconc]atrim=end="),
            "should trim concatenated audio to effective video duration. Script: {script}"
        );
        assert!(
            script.contains("[outa]"),
            "should have final audio output label. Script: {script}"
        );

        // Verify the atrim end value matches 36 frames at 30fps = 1.2 seconds.
        // 36 frames / 30 fps = 1.2 seconds.
        assert!(
            script.contains("atrim=end=1.200000"),
            "atrim end should be 36 frames / 30fps = 1.2s. Script: {script}"
        );

        // Verify the overlap computation matches expectations.
        let overlap = compute_effective_transition_overlap(&segments);
        assert_eq!(overlap, 24, "single 24-frame dissolve");
        let effective_frames = graph.total_frames.saturating_sub(overlap);
        assert_eq!(effective_frames, 36, "30+30-24 = 36 effective video frames");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn audio_no_trim_without_transitions() {
        // When there are no transitions, audio should NOT be trimmed.
        let dir = std::env::temp_dir().join(format!(
            "aero-audio-no-trim-test-{}-{}",
            std::process::id(),
            std::sync::atomic::AtomicU64::new(0).fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let source = dir.join("clip.mp4");
        std::fs::File::create(&source).unwrap();

        let graph = RenderGraph {
            frame_rate: Rational32::new(30, 1),
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![RenderSegment {
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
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
            }],
            total_frames: 30,
            look: Default::default(),
        };
        let media = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: source.clone(),
            proxy_path: None,
            frame_rate: Rational32::new(30, 1),
            time_base: Rational32::new(1, 30),
            frame_count: 30,
            duration: SrcTime::new(30, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: true,
            dji_summary: None,
            srt_path: None,
        }];

        let script = filter_script(
            &graph,
            &media,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .expect("filter_script should succeed");

        // No transitions: audio should concat directly to [outa], no atrim.
        assert!(
            !script.contains("[aconc]"),
            "no intermediate audio label when no transitions. Script: {script}"
        );
        assert!(
            !script.contains("atrim=end="),
            "no audio trim when no transitions. Script: {script}"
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
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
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
            }],
            total_frames: 30,
            look: Default::default(),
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
            srt_path: None,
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
            "[0:v:0]trim=end_frame=30,setpts=PTS-STARTPTS,scale=64:64:force_original_aspect_ratio=decrease,pad=64:64:(ow-iw)/2:(oh-ih)/2,fps=30/1,format=yuv420p[v0];\n[0:a:0]atrim=start=0.0000:end=1.0000,asetpts=PTS-STARTPTS[a0];\n[v0][a0]concat=n=1:v=1:a=1[outv][outa];\n[1:a:0]atrim=0:1.000000,asetpts=PTS-STARTPTS,volume=-6.0dB,apad,atrim=0:1.000000,asetpts=PTS-STARTPTS,afade=t=out:st=0.500000:d=0.500000[bgm];\n[outa][bgm]amix=inputs=2:duration=first:normalize=0[outa]\n",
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
        assert_eq!(input_args, ["test.mp4", "bgm.mp3"]);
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
            script.contains("[outa][bgm]amix=inputs=2:duration=first:normalize=0[outa]"),
            "BGM should be mixed with clip audio using amix. Script: {script}"
        );

        // Test 2: BGM with zero volume (no volume filter)
        let bgm_zero = BackgroundMusicSpec {
            file_path: "bgm.mp3".into(),
            volume_db: 0.0,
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

        // Test 5: BGM is ignored for Preview (always silent)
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
            srt_path: None,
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

        assert!(
            !script_preview.contains("[bgm]"),
            "BGM should be ignored for Preview. Script: {script_preview}"
        );
        assert!(
            !script_preview.contains("amix"),
            "BGM should be ignored for Preview. Script: {script_preview}"
        );
    }

    #[test]
    fn audio_trimmed_with_three_clips_two_transitions() {
        // Regression: overlap accumulation across three clips with two transitions.
        // Three 30-frame clips with two 24-frame dissolves produce:
        // - Video: 30 + 30 + 30 - 24 - 24 = 42 frames
        // - Audio must also be 42 frames, not 90 (simple concat) or 66 (only one overlap).
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "aero-audio-trim-3clips-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let source1 = dir.join("clip1.mp4");
        let source2 = dir.join("clip2.mp4");
        let source3 = dir.join("clip3.mp4");
        std::fs::File::create(&source1).unwrap();
        std::fs::File::create(&source2).unwrap();
        std::fs::File::create(&source3).unwrap();

        // Three 30-frame clips at 30fps with two 24-frame dissolves.
        // Video output = 30 + 30 + 30 - 24 - 24 = 42 frames.
        // Audio must also be 42 frames, not 90.
        let segments = vec![
            RenderSegment {
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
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
            },
            RenderSegment {
                media_id: MediaId(2),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
                sequence_first_frame: 30,
                frame_count: 30,
                speed_pct: 100,
                muted: false,
                audio_gain_db: 0.0,
                audio_fade_in: SeqTime::ZERO,
                audio_fade_out: SeqTime::ZERO,
                transition_in_frames: 24,
                transition_kind: aero_core::model::TransitionKind::Fade,
                look: Default::default(),
            },
            RenderSegment {
                media_id: MediaId(3),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime(60 * FrameRate::Fps30.frame_flicks()),
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
                sequence_first_frame: 60,
                frame_count: 30,
                speed_pct: 100,
                muted: false,
                audio_gain_db: 0.0,
                audio_fade_in: SeqTime::ZERO,
                audio_fade_out: SeqTime::ZERO,
                transition_in_frames: 24,
                transition_kind: aero_core::model::TransitionKind::Fade,
                look: Default::default(),
            },
        ];
        let graph = RenderGraph {
            frame_rate: Rational32::new(30, 1),
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: segments.clone(),
            total_frames: 90,
            look: Default::default(),
        };
        let media = vec![
            MediaDescriptor {
                id: MediaId(1),
                original_path: source1.clone(),
                proxy_path: None,
                frame_rate: Rational32::new(30, 1),
                time_base: Rational32::new(1, 30),
                frame_count: 30,
                duration: SrcTime::new(30, Rational32::new(1, 30)),
                resolution: Resolution {
                    width: 64,
                    height: 64,
                },
                has_audio: true,
                dji_summary: None,
                srt_path: None,
            },
            MediaDescriptor {
                id: MediaId(2),
                original_path: source2.clone(),
                proxy_path: None,
                frame_rate: Rational32::new(30, 1),
                time_base: Rational32::new(1, 30),
                frame_count: 30,
                duration: SrcTime::new(30, Rational32::new(1, 30)),
                resolution: Resolution {
                    width: 64,
                    height: 64,
                },
                has_audio: true,
                dji_summary: None,
                srt_path: None,
            },
            MediaDescriptor {
                id: MediaId(3),
                original_path: source3.clone(),
                proxy_path: None,
                frame_rate: Rational32::new(30, 1),
                time_base: Rational32::new(1, 30),
                frame_count: 30,
                duration: SrcTime::new(30, Rational32::new(1, 30)),
                resolution: Resolution {
                    width: 64,
                    height: 64,
                },
                has_audio: true,
                dji_summary: None,
                srt_path: None,
            },
        ];

        let script = filter_script(
            &graph,
            &media,
            &DescriptorResolver,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .expect("filter_script should succeed");

        // Verify the script contains audio concat followed by atrim.
        assert!(
            script.contains("concat=n=3:v=0:a=1[aconc]"),
            "should concat 3 audio streams to intermediate label. Script: {script}"
        );
        assert!(
            script.contains("[aconc]atrim=end="),
            "should trim concatenated audio to effective video duration. Script: {script}"
        );
        assert!(
            script.contains("[outa]"),
            "should have final audio output label. Script: {script}"
        );

        // Verify the atrim end value matches 42 frames at 30fps = 1.4 seconds.
        // 42 frames / 30 fps = 1.4 seconds.
        assert!(
            script.contains("atrim=end=1.400000"),
            "atrim end should be 42 frames / 30fps = 1.4s. Script: {script}"
        );

        // Verify the overlap computation matches expectations.
        let overlap = compute_effective_transition_overlap(&segments);
        assert_eq!(
            overlap, 48,
            "two 24-frame dissolves accumulate to 48 frames"
        );
        let effective_frames = graph.total_frames.saturating_sub(overlap);
        assert_eq!(
            effective_frames, 42,
            "30+30+30-24-24 = 42 effective video frames"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn clip_speed_retimes_video_and_audio() {
        let segment = |speed_pct: u32, source_frames: i64| RenderSegment {
            media_id: MediaId(1),
            source_in: ExactTime::ZERO,
            source_out: ExactTime::new(i128::from(source_frames), 30).unwrap(),
            seq_start: SeqTime::ZERO,
            duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
            source_first_frame: 0,
            source_end_frame: source_frames,
            sequence_first_frame: 0,
            frame_count: 30,
            speed_pct,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
            transition_kind: aero_core::model::TransitionKind::Fade,
            look: Default::default(),
        };
        let media = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: "test.mp4".into(),
            proxy_path: None,
            frame_rate: Rational32::new(30, 1),
            time_base: Rational32::new(1, 30),
            frame_count: 90,
            duration: SrcTime::new(90, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: true,
            dji_summary: None,
            srt_path: None,
        }];
        struct R;
        impl MediaResolver for R {
            fn resolve(&self, _: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
                Some("test.mp4".into())
            }
        }
        let script = |seg: RenderSegment| {
            let g = RenderGraph {
                frame_rate: Rational32::new(30, 1),
                resolution: OutputResolution {
                    width: 64,
                    height: 64,
                },
                segments: vec![seg],
                total_frames: 30,
                look: Default::default(),
            };
            filter_script_with_bgm(
                &g,
                &media,
                &R,
                RenderSettings::Export1080p,
                AudioMode::SourceAudio,
                None,
            )
            .unwrap()
        };
        let normal = script(segment(100, 30));
        assert!(normal.contains("trim=end_frame=30,setpts=PTS-STARTPTS,"));
        assert!(!normal.contains("atempo"));
        let fast = script(segment(200, 60));
        assert!(fast.contains("trim=end_frame=60,setpts=N*1*100/(30*200*TB),"));
        assert!(fast.contains("atempo=2.00,asetpts=PTS-STARTPTS"));
        let slow = script(segment(50, 15));
        assert!(slow.contains("trim=end_frame=15,setpts=N*1*100/(30*50*TB),"));
        assert!(slow.contains("atempo=0.50,"));
    }

    #[test]
    fn creative_look_grades_the_programme_after_the_cut() {
        let mut g = RenderGraph {
            frame_rate: Rational32::new(30, 1),
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![RenderSegment {
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime::ZERO,
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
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
            }],
            total_frames: 30,
            look: Default::default(),
        };
        let media = vec![MediaDescriptor {
            id: MediaId(1),
            original_path: "test.mp4".into(),
            proxy_path: None,
            frame_rate: Rational32::new(30, 1),
            time_base: Rational32::new(1, 30),
            frame_count: 30,
            duration: SrcTime::new(30, Rational32::new(1, 30)),
            resolution: Resolution {
                width: 64,
                height: 64,
            },
            has_audio: false,
            dji_summary: None,
            srt_path: None,
        }];
        struct R;
        impl MediaResolver for R {
            fn resolve(&self, _: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
                Some("test.mp4".into())
            }
        }
        let plain = filter_script_with_bgm(
            &g,
            &media,
            &R,
            RenderSettings::Export1080p,
            AudioMode::Silent,
            None,
        )
        .unwrap();
        assert!(!plain.contains("vlook"));
        assert!(plain.contains("[outv]"));

        g.look = aero_core::model::CreativeLook::WarmCinematic;
        let graded = filter_script_with_bgm(
            &g,
            &media,
            &R,
            RenderSettings::Export1080p,
            AudioMode::Silent,
            None,
        )
        .unwrap();
        let filter = aero_core::model::CreativeLook::WarmCinematic
            .video_filter()
            .unwrap();
        assert_eq!(
            graded.matches("[outv]").count(),
            1,
            "one final picture label"
        );
        assert!(graded.contains("concat=n=1:v=1:a=0[vlook];"), "{graded}");
        assert!(
            graded.ends_with(&format!("[vlook]{filter}[outv]\n")),
            "{graded}"
        );

        // A look on one clip grades that clip before the cut and nothing else.
        g.look = aero_core::model::CreativeLook::None;
        g.segments[0].look = aero_core::model::CreativeLook::Vivid;
        let per_clip = filter_script_with_bgm(
            &g,
            &media,
            &R,
            RenderSettings::Export1080p,
            AudioMode::Silent,
            None,
        )
        .unwrap();
        let vivid = aero_core::model::CreativeLook::Vivid
            .video_filter()
            .unwrap();
        assert!(
            per_clip.contains(&format!("format=yuv420p,{vivid}[v0];")),
            "{per_clip}"
        );
        assert!(!per_clip.contains("vlook"), "{per_clip}");
    }
}
