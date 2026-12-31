//! Audio export verification through the production render path.
//!
//! These tests verify that:
//! 1. Default AudioMode::Silent produces no audio stream
//! 2. AudioMode::SourceAudio produces audio stream when source has audio
//! 3. Silence is synthesized for clips without source audio
//! 4. Audio duration matches video duration
//!
//! Run with: AERO_FFMPEG=/path/to/ffmpeg AERO_FFPROBE=/path/to/ffprobe cargo test --test audio_export

// Test code: FFmpeg duration args require f64; format! in args is idiomatic
#![allow(clippy::float_arithmetic, clippy::useless_format)]

use aero_api::{MediaDescriptor, Resolution};
use aero_core::{
    ids::{ClipId, MediaId},
    source::ExactTime,
    time::{FrameRate, Rational32, SeqTime, SrcTime},
};
use aero_render::{
    AudioMode, CancellationToken, Encoder, OutputResolution, RenderGraph, RenderSegment,
    RenderSettings, build_spec,
};
use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

struct Resolver;
impl aero_render::MediaResolver for Resolver {
    fn resolve(&self, m: &MediaDescriptor, _: aero_render::MediaQuality) -> Option<PathBuf> {
        Some(m.original_path.clone())
    }
}

fn ffmpeg() -> Option<PathBuf> {
    std::env::var_os("AERO_FFMPEG")
        .map(PathBuf::from)
        .or_else(|| Some("ffmpeg".into()))
}

fn ffprobe() -> Option<PathBuf> {
    std::env::var_os("AERO_FFPROBE")
        .map(PathBuf::from)
        .or_else(|| Some("ffprobe".into()))
}

/// Verify FFmpeg is available and working. Panics if required but unavailable.
/// Tests should call this at the start when FFmpeg is required.
fn require_ffmpeg() -> PathBuf {
    let ff = ffmpeg().expect("AERO_FFMPEG must be set for audio export tests");
    // A bare name (the default) is resolved through PATH by the spawn below.
    if ff.components().count() > 1 && !ff.exists() {
        panic!(
            "FFmpeg not found at {:?}. Set AERO_FFMPEG to a valid FFmpeg binary path.",
            ff
        );
    }
    // Verify it actually works
    let result = Command::new(&ff)
        .args(["-version"])
        .output()
        .expect("FFmpeg should be executable");
    if !result.status.success() {
        panic!(
            "FFmpeg at {:?} is not working: {}",
            ff,
            String::from_utf8_lossy(&result.stderr)
        );
    }
    ff
}

/// Verify ffprobe is available and working. Panics if required but unavailable.
fn require_ffprobe() -> PathBuf {
    let probe = ffprobe().expect("AERO_FFPROBE must be set for audio export tests");
    if probe.components().count() > 1 && !probe.exists() {
        panic!(
            "FFprobe not found at {:?}. Set AERO_FFPROBE to a valid FFprobe binary path.",
            probe
        );
    }
    let result = Command::new(&probe)
        .args(["-version"])
        .output()
        .expect("FFprobe should be executable");
    if !result.status.success() {
        panic!(
            "FFprobe at {:?} is not working: {}",
            probe,
            String::from_utf8_lossy(&result.stderr)
        );
    }
    probe
}

fn tmp() -> PathBuf {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    // Use Windows temp for Windows FFmpeg binaries
    let ffmpeg_path = ffmpeg().unwrap_or_else(|| "ffmpeg".into());
    let is_windows_ffmpeg = ffmpeg_path.to_string_lossy().contains("Users")
        || ffmpeg_path.to_string_lossy().contains("Windows")
        || ffmpeg_path.extension().map(|e| e == "exe").unwrap_or(false);

    if is_windows_ffmpeg {
        // Use a fixed Windows temp path - must be accessible from both WSL and Windows
        // Use C:\Temp or fall back to user temp
        let base = PathBuf::from("/mnt/c/Temp");
        if base.exists() || std::fs::create_dir_all(&base).is_ok() {
            return base.join(format!(
                "aero-audio-{}-{}",
                std::process::id(),
                COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ));
        }
        // Fallback to user temp
        PathBuf::from("/mnt/c/Users/maros/AppData/Local/Temp").join(format!(
            "aero-audio-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
    } else {
        std::env::temp_dir().join(format!(
            "aero-audio-test-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
    }
}

/// Convert paths in FFmpeg args from WSL format to Windows format.
/// This handles the script file path and output paths that need conversion.
fn convert_args_for_windows_ffmpeg(args: &[OsString]) -> Vec<OsString> {
    let is_windows_ffmpeg = std::env::var_os("AERO_FFMPEG")
        .map(|p| {
            let s = p.to_string_lossy();
            s.contains("Users") || s.contains("Windows") || s.ends_with(".exe")
        })
        .unwrap_or(false);

    if !is_windows_ffmpeg {
        return args.to_vec();
    }

    let mut result = Vec::with_capacity(args.len());
    let mut prev_was_file_opt = false;

    for arg in args {
        let arg_str = arg.to_string_lossy();

        // Check if this arg is a file path that needs conversion
        if prev_was_file_opt || arg_str.starts_with("/mnt/") {
            // Convert WSL path to Windows path
            if arg_str.starts_with("/mnt/") {
                let chars: Vec<char> = arg_str.chars().collect();
                if chars.len() >= 6 {
                    let drive = chars[5].to_ascii_uppercase();
                    let rest: String = chars[6..].iter().collect();
                    result.push(OsString::from(format!(
                        "{}:{}",
                        drive,
                        rest.replace('/', "\\")
                    )));
                } else {
                    result.push(arg.clone());
                }
            } else {
                result.push(arg.clone());
            }
        } else {
            result.push(arg.clone());
        }

        // Track if the next arg should be treated as a file path
        prev_was_file_opt =
            arg_str == "-i" || arg_str == "-/filter_complex" || arg_str == "-filter_complex";
    }

    result
}

/// Convert a WSL path to Windows format for Windows FFmpeg.
fn to_windows_path(path: &Path) -> String {
    let path_str = path.to_string_lossy();
    if path_str.starts_with("/mnt/") {
        let chars: Vec<char> = path_str.chars().collect();
        if chars.len() >= 6 {
            let drive = chars[5].to_ascii_uppercase();
            let rest: String = chars[6..].iter().collect();
            return format!("{}:{}", drive, rest.replace('/', "\\"));
        }
    }
    path_str.into_owned()
}

/// Create a synthetic video file with a known audio tone.
/// Duration is calculated from frame count at 29.97fps (30000/1001).
fn create_video_with_audio(ff: &Path, path: &Path, frames: i64, has_audio: bool) {
    // Duration: frames / (30000/1001) = frames * 1001 / 30000
    // Compute in integer milliseconds to avoid float arithmetic.
    let duration_ms = (frames as i128 * 1001 * 1000 / 30000) as u64;
    let dur_secs = duration_ms / 1000;
    let dur_frac = duration_ms % 1000;

    let mut args = vec![
        "-v".into(),
        "error".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "testsrc2=size=64x64:rate=30000/1001".to_string(),
    ];

    if has_audio {
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            format!("sine=frequency=440:duration={}.{:03}", dur_secs, dur_frac),
        ]);
    }

    // Output options after all inputs
    args.extend([
        "-frames:v".into(),
        frames.to_string(),
        "-c:v".into(),
        "ffv1".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
    ]);

    if has_audio {
        args.extend([
            "-c:a".into(),
            "pcm_s16le".into(),
            "-ar".into(),
            "48000".into(),
        ]);
    }

    let output_path = if ff.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(path)
    } else {
        path.to_string_lossy().into_owned()
    };
    args.extend([output_path]);

    let out = Command::new(ff).args(&args).output().expect("create video");
    assert!(
        out.status.success(),
        "ffmpeg failed creating video: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// Check if output has an audio stream.
fn has_audio_stream(probe: &Path, input: &Path) -> bool {
    let input_path = if probe.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(input)
    } else {
        input.to_string_lossy().into_owned()
    };
    let out = Command::new(probe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=codec_type",
            "-of",
            "csv=p=0",
        ])
        .arg(&input_path)
        .output()
        .expect("ffprobe audio check");
    !out.stdout.is_empty()
}

/// Get audio duration in seconds.
fn audio_duration_seconds(probe: &Path, input: &Path) -> Option<f64> {
    let input_path = if probe.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(input)
    } else {
        input.to_string_lossy().into_owned()
    };
    let out = Command::new(probe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(&input_path)
        .output()
        .expect("ffprobe audio duration");
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// Get video duration in seconds.
fn video_duration_seconds(probe: &Path, input: &Path) -> Option<f64> {
    let input_path = if probe.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(input)
    } else {
        input.to_string_lossy().into_owned()
    };
    let out = Command::new(probe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(&input_path)
        .output()
        .expect("ffprobe video duration");
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// Get audio integrated loudness in LUFS using ebur128 filter.
/// Returns None if no audio or measurement fails.
/// For reference: -23 LUFS is broadcast standard, -70 or lower is effectively silence.
fn audio_lufs(ff: &Path, input: &Path) -> Option<f64> {
    let input_path = if ff.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(input)
    } else {
        input.to_string_lossy().into_owned()
    };

    // ebur128 outputs to stderr, capture it
    let out = Command::new(ff)
        .args(["-i", &input_path, "-af", "ebur128", "-f", "null", "-"])
        .output()
        .expect("ffmpeg ebur128 measurement");

    // Parse the final "I: X.X LUFS" line from stderr
    let stderr = String::from_utf8_lossy(&out.stderr);
    for line in stderr.lines() {
        // Match: "    I:         -21.8 LUFS"
        if line.trim().starts_with("I:") && line.contains("LUFS") {
            // Extract the number between "I:" and "LUFS"
            let rest = line.trim().strip_prefix("I:").unwrap_or("");
            if let Some(num_str) = rest.split_whitespace().next()
                && let Ok(db) = num_str.parse::<f64>()
            {
                return Some(db);
            }
        }
    }
    None
}

/// Measure LUFS for a specific time interval in an audio file.
/// Returns None if no audio in that interval or measurement fails.
fn audio_lufs_interval(ff: &Path, input: &Path, start_sec: f64, duration_sec: f64) -> Option<f64> {
    let input_path = if ff.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(input)
    } else {
        input.to_string_lossy().into_owned()
    };

    // Extract segment and measure LUFS in one pass
    // -ss before -i for fast seeking, then apply ebur128 to the extracted segment
    let out = Command::new(ff)
        .args([
            "-ss",
            &format!("{:.3}", start_sec),
            "-i",
            &input_path,
            "-t",
            &format!("{:.3}", duration_sec),
            "-af",
            "ebur128",
            "-f",
            "null",
            "-",
        ])
        .output()
        .expect("ffmpeg interval measurement");

    let stderr = String::from_utf8_lossy(&out.stderr);
    for line in stderr.lines() {
        if line.trim().starts_with("I:") && line.contains("LUFS") {
            let rest = line.trim().strip_prefix("I:").unwrap_or("");
            if let Some(num_str) = rest.split_whitespace().next()
                && let Ok(db) = num_str.parse::<f64>()
            {
                return Some(db);
            }
        }
    }
    None
}

/// PCM volume statistics (peak and mean/RMS) for a time interval.
#[allow(dead_code)]
struct PcmVolumeStats {
    max_volume_db: f64,
    mean_volume_db: f64,
}

/// Measure PCM peak and mean volume for a specific time interval using volumedetect.
/// Returns None if measurement fails or no audio in interval.
fn audio_pcm_stats(
    ff: &Path,
    input: &Path,
    start_sec: f64,
    duration_sec: f64,
) -> Option<PcmVolumeStats> {
    let input_path = if ff.extension().map(|e| e == "exe").unwrap_or(false) {
        to_windows_path(input)
    } else {
        input.to_string_lossy().into_owned()
    };

    let out = Command::new(ff)
        .args([
            "-ss",
            &format!("{:.3}", start_sec),
            "-i",
            &input_path,
            "-t",
            &format!("{:.3}", duration_sec),
            "-af",
            "volumedetect",
            "-f",
            "null",
            "-",
        ])
        .output()
        .expect("ffmpeg volumedetect measurement");

    let stderr = String::from_utf8_lossy(&out.stderr);
    let mut max_volume_db: Option<f64> = None;
    let mut mean_volume_db: Option<f64> = None;

    for line in stderr.lines() {
        // Parse: [Parsed_volumedetect_0 @ ...] max_volume: -70.5 dB
        if line.contains("max_volume:")
            && let Some(pos) = line.find("max_volume:")
        {
            let rest = &line[pos + "max_volume:".len()..];
            if let Some(num_str) = rest.split_whitespace().next() {
                max_volume_db = num_str.parse::<f64>().ok();
            }
        }
        // Parse: [Parsed_volumedetect_0 @ ...] mean_volume: -91.3 dB
        if line.contains("mean_volume:")
            && let Some(pos) = line.find("mean_volume:")
        {
            let rest = &line[pos + "mean_volume:".len()..];
            if let Some(num_str) = rest.split_whitespace().next() {
                mean_volume_db = num_str.parse::<f64>().ok();
            }
        }
    }

    match (max_volume_db, mean_volume_db) {
        (Some(max_db), Some(mean_db)) => Some(PcmVolumeStats {
            max_volume_db: max_db,
            mean_volume_db: mean_db,
        }),
        _ => None,
    }
}

/// Verify audio export is silent by default.
#[test]
fn default_export_is_silent() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 30, true);

    let segment = RenderSegment {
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
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![MediaDescriptor {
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

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");
    let _cancel = CancellationToken::default();

    // Build spec with default AudioMode::Silent
    let spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        &ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();

    // Convert paths for Windows FFmpeg
    let args = convert_args_for_windows_ffmpeg(&spec.args);

    // Run the render
    let result = Command::new(&spec.program)
        .args(&args)
        .output()
        .expect("render");

    assert!(
        result.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );

    // Verify no audio stream in output
    assert!(
        !has_audio_stream(&probe, &output),
        "Default silent export should have no audio stream"
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Verify audio export includes source audio when enabled.
#[test]
fn source_audio_export_includes_audio_stream() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create source with audio (30 frames = ~1 second at 29.97fps)
    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 30, true);

    let segment = RenderSegment {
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
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![MediaDescriptor {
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

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");
    let _cancel = CancellationToken::default();

    // Build spec with AudioMode::SourceAudio
    let spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        &ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::SourceAudio,
    )
    .unwrap();

    // Convert paths for Windows FFmpeg
    let args = convert_args_for_windows_ffmpeg(&spec.args);

    // Run the render
    let result = Command::new(&spec.program)
        .args(&args)
        .output()
        .expect("render");

    assert!(
        result.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );

    // Verify audio stream exists in output
    assert!(
        has_audio_stream(&probe, &output),
        "SourceAudio export should have audio stream"
    );

    // Verify audio duration matches video duration (within 100ms tolerance)
    let audio_dur = audio_duration_seconds(&probe, &output).expect("audio duration");
    let video_dur = video_duration_seconds(&probe, &output).expect("video duration");
    let diff = (audio_dur - video_dur).abs();
    assert!(
        diff < 0.1,
        "Audio duration ({:.3}s) should match video ({:.3}s), diff={:.3}s",
        audio_dur,
        video_dur,
        diff
    );

    // Verify audio has measurable energy (not silence)
    // A 440Hz sine tone should have LUFS around -20 to -25
    let lufs = audio_lufs(&ff, &output).expect("audio loudness measurement");
    assert!(
        lufs > -40.0,
        "Audio should have measurable energy (LUFS={} should be > -40)",
        lufs
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Verify mixed timeline: clip with audio + clip without audio.
#[test]
fn mixed_audio_timeline_synthesizes_silence() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create two sources: one with audio, one without
    let source_audio = dir.join("with_audio.mkv");
    let source_silent = dir.join("silent.mkv");
    create_video_with_audio(&ff, &source_audio, 30, true);
    create_video_with_audio(&ff, &source_silent, 30, false);

    // Build timeline: 30 frames with audio + 30 frames silent
    let segment1 = RenderSegment {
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
    };

    let segment2 = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(2),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
        seq_start: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 30,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: 30,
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
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment1, segment2],
        total_frames: 60,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![
        MediaDescriptor {
            id: MediaId(1),
            original_path: source_audio,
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
        },
        MediaDescriptor {
            id: MediaId(2),
            original_path: source_silent,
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
        },
    ];

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");
    let _cancel = CancellationToken::default();

    let spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        &ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::SourceAudio,
    )
    .unwrap();

    let args = convert_args_for_windows_ffmpeg(&spec.args);
    let result = Command::new(&spec.program)
        .args(&args)
        .output()
        .expect("render");

    assert!(
        result.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );

    // Verify audio stream exists
    assert!(
        has_audio_stream(&probe, &output),
        "Mixed timeline with SourceAudio should have audio stream"
    );

    // Verify total duration matches (60 frames = ~2 seconds)
    let audio_dur = audio_duration_seconds(&probe, &output).expect("audio duration");
    let video_dur = video_duration_seconds(&probe, &output).expect("video duration");
    let diff = (audio_dur - video_dur).abs();
    assert!(
        diff < 0.15,
        "Audio duration ({:.3}s) should match video ({:.3}s), diff={:.3}s",
        audio_dur,
        video_dur,
        diff
    );

    // Verify audio has energy (first half has tone, second half is silence)
    // Timeline: [tone 0-1s][silence 1-2s]
    // Test interior windows avoiding boundary transitions:
    // - Tone window: 0.3-0.7s (should have measurable energy)
    // - Silence window: 1.3-1.7s (should be near zero)

    // Measure tone portion (interior of first segment)
    let tone_lufs = audio_lufs_interval(&ff, &output, 0.3, 0.4).expect("tone interval measurement");
    assert!(
        tone_lufs > -35.0,
        "Tone interval (0.3-0.7s) should have measurable energy (LUFS={})",
        tone_lufs
    );

    // Measure silence portion (interior of second segment)
    let silence_lufs =
        audio_lufs_interval(&ff, &output, 1.3, 0.4).expect("silence interval measurement");
    // Silence should be near -70 LUFS or lower (effectively silent)
    // Note: anullsrc produces digital silence (exact zeros), but AAC encoding
    // may add minor quantization noise, so we allow some tolerance
    assert!(
        silence_lufs < -50.0,
        "Silence interval (1.3-1.7s) should be near-silent (LUFS={}), not {}",
        silence_lufs,
        silence_lufs
    );

    // Verify tone is significantly louder than silence (LUFS)
    let db_difference = tone_lufs - silence_lufs;
    assert!(
        db_difference > 15.0,
        "Tone ({:.1} LUFS) should be significantly louder than silence ({:.1} LUFS), diff={:.1} dB",
        tone_lufs,
        silence_lufs,
        db_difference
    );

    // PCM peak/RMS measurements (volumedetect) — independent silence proof
    // Tone window: 0.3-0.7s (interior of first segment)
    let tone_pcm = audio_pcm_stats(&ff, &output, 0.3, 0.4).expect("tone PCM stats");
    // A 440Hz sine tone should have peak well above -30 dB
    assert!(
        tone_pcm.max_volume_db > -30.0,
        "Tone interval peak ({:.1} dB) should be > -30 dB",
        tone_pcm.max_volume_db
    );
    assert!(
        tone_pcm.mean_volume_db > -40.0,
        "Tone interval mean ({:.1} dB) should be > -40 dB",
        tone_pcm.mean_volume_db
    );

    // Silence window: 1.3-1.7s (interior of second segment)
    let silence_pcm = audio_pcm_stats(&ff, &output, 1.3, 0.4).expect("silence PCM stats");
    // AAC-encoded silence should have peak below -50 dB
    // (anullsrc produces exact zeros; AAC quantization noise is far below)
    assert!(
        silence_pcm.max_volume_db < -50.0,
        "Silence interval peak ({:.1} dB) should be < -50 dB",
        silence_pcm.max_volume_db
    );
    assert!(
        silence_pcm.mean_volume_db < -60.0,
        "Silence interval mean ({:.1} dB) should be < -60 dB",
        silence_pcm.mean_volume_db
    );

    // Verify PCM peak ordering: tone peak >> silence peak
    let pcm_peak_diff = tone_pcm.max_volume_db - silence_pcm.max_volume_db;
    assert!(
        pcm_peak_diff > 20.0,
        "Tone peak ({:.1} dB) should be >20 dB above silence peak ({:.1} dB), diff={:.1} dB",
        tone_pcm.max_volume_db,
        silence_pcm.max_volume_db,
        pcm_peak_diff
    );

    // Record measured values for report
    eprintln!(
        "Mixed timeline LUFS: tone={:.1}, silence={:.1}, diff={:.1} dB",
        tone_lufs, silence_lufs, db_difference
    );
    eprintln!(
        "Mixed timeline PCM:  tone_peak={:.1} dB, tone_mean={:.1} dB | silence_peak={:.1} dB, silence_mean={:.1} dB | peak_diff={:.1} dB",
        tone_pcm.max_volume_db,
        tone_pcm.mean_volume_db,
        silence_pcm.max_volume_db,
        silence_pcm.mean_volume_db,
        pcm_peak_diff
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Verify trimmed audio matches the trim points.
#[test]
fn audio_trim_matches_video_trim() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create a 90-frame source (3 seconds at 29.97fps)
    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 90, true);

    // Trim to frames 30-60 (middle third = ~1 second)
    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(30 * 1001, 30_000).unwrap(),
        source_out: ExactTime::new(60 * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 30,
        source_end_frame: 60,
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
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![MediaDescriptor {
        id: MediaId(1),
        original_path: source,
        proxy_path: None,
        frame_rate: Rational32::new(30_000, 1001),
        time_base: Rational32::new(1, 30_000),
        frame_count: 90,
        duration: SrcTime::new(90 * 1001, Rational32::new(1, 30_000)),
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

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");

    let spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        &ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::SourceAudio,
    )
    .unwrap();

    let args = convert_args_for_windows_ffmpeg(&spec.args);
    let result = Command::new(&spec.program)
        .args(&args)
        .output()
        .expect("render");

    assert!(
        result.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );

    // Verify audio stream exists
    assert!(
        has_audio_stream(&probe, &output),
        "Trimmed export should have audio"
    );

    // Verify duration is ~1 second (30 frames at 29.97fps)
    let audio_dur = audio_duration_seconds(&probe, &output).expect("audio duration");
    let video_dur = video_duration_seconds(&probe, &output).expect("video duration");

    // Expected duration: 30 frames / (30000/1001 fps) ≈ 1.001 seconds
    let expected = 30.0 * 1001.0 / 30000.0;
    let audio_diff = (audio_dur - expected).abs();
    let video_diff = (video_dur - expected).abs();

    assert!(
        video_diff < 0.05,
        "Video duration ({:.3}s) should be ~{:.3}s",
        video_dur,
        expected
    );

    assert!(
        audio_diff < 0.05,
        "Audio duration ({:.3}s) should match video ({:.3}s)",
        audio_dur,
        video_dur
    );

    let _ = fs::remove_dir_all(&dir);
}
/// Verify audio trim with start offset > 1 second uses correct time format.
/// This tests the atrim time format bug: "0.{:04}" produces wrong values for us >= 1_000_000.
#[test]
fn audio_trim_with_offset_over_one_second() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create a 150-frame source (5 seconds at 29.97fps)
    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 150, true);

    // Trim to frames 60-90 (2-3 seconds = start offset of 2 seconds)
    // This should produce atrim=start=2.0020:end=3.0030
    // But the buggy format produces atrim=start=0.20020:end=0.30030
    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(60 * 1001, 30_000).unwrap(), // ~2 seconds
        source_out: ExactTime::new(90 * 1001, 30_000).unwrap(), // ~3 seconds
        seq_start: SeqTime::ZERO,
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 60,
        source_end_frame: 90,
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
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![MediaDescriptor {
        id: MediaId(1),
        original_path: source,
        proxy_path: None,
        frame_rate: Rational32::new(30_000, 1001),
        time_base: Rational32::new(1, 30_000),
        frame_count: 150,
        duration: SrcTime::new(150 * 1001, Rational32::new(1, 30_000)),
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

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");

    let spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        &ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::SourceAudio,
    )
    .unwrap();

    // Read the filter script and check the atrim format
    let filter_script = std::fs::read_to_string(&script).unwrap();

    // The atrim should have start > 1 second, not 0.2xxx
    // Correct: atrim=start=2.002:end=3.003
    // Buggy: atrim=start=0.2002:end=0.3003
    if let Some(atrim_line) = filter_script.lines().find(|l| l.contains("atrim")) {
        // Check that start is >= 2 (not 0.2)
        if let Some(start_pos) = atrim_line.find("start=") {
            let rest = &atrim_line[start_pos + 6..];
            if let Some(end_pos) = rest.find(':') {
                let start_val: f64 = rest[..end_pos].parse().unwrap_or(0.0);
                assert!(
                    start_val >= 1.9,
                    "atrim start ({}) should be ~2.002s, not {}. Bug in time format!",
                    start_val,
                    atrim_line
                );
            }
        }
    }

    let args = convert_args_for_windows_ffmpeg(&spec.args);
    let result = Command::new(&spec.program)
        .args(&args)
        .output()
        .expect("render");

    assert!(
        result.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );

    // Verify audio stream exists
    assert!(
        has_audio_stream(&probe, &output),
        "Trimmed export should have audio"
    );

    // Verify duration is ~1 second (30 frames at 29.97fps)
    let audio_dur = audio_duration_seconds(&probe, &output).expect("audio duration");
    let video_dur = video_duration_seconds(&probe, &output).expect("video duration");
    let expected = 30.0 * 1001.0 / 30000.0; // ~1.001 seconds

    assert!(
        (video_dur - expected).abs() < 0.05,
        "Video duration ({:.3}s) should be ~{:.3}s",
        video_dur,
        expected
    );
    assert!(
        (audio_dur - video_dur).abs() < 0.05,
        "Audio duration ({:.3}s) should match video ({:.3}s)",
        audio_dur,
        video_dur
    );

    // Verify audio has measurable energy (trimmed portion still has tone)
    let lufs = audio_lufs(&ff, &output).expect("audio loudness measurement");
    assert!(
        lufs > -40.0,
        "Trimmed audio should have measurable energy (LUFS={})",
        lufs
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Helper: render a single-segment timeline with given audio parameters and return the output path.
fn render_with_audio_params(
    ff: &Path,
    dir: &Path,
    frames: i64,
    gain_db: f64,
    fade_in: SeqTime,
    fade_out: SeqTime,
) -> PathBuf {
    fs::create_dir_all(dir).unwrap();
    let source = dir.join("source.mkv");
    create_video_with_audio(ff, &source, frames, true);

    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new((frames * 1001).into(), 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(frames * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: frames,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: 0,
        frame_count: frames as u64,
        speed_pct: 100,
        muted: false,
        audio_gain_db: gain_db,
        audio_fade_in: fade_in,
        audio_fade_out: fade_out,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
        focus: 500,
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: frames as u64,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![MediaDescriptor {
        id: MediaId(1),
        original_path: source,
        proxy_path: None,
        frame_rate: Rational32::new(30_000, 1001),
        time_base: Rational32::new(1, 30_000),
        frame_count: frames as u64,
        duration: SrcTime::new(frames * 1001, Rational32::new(1, 30_000)),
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

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");
    let _cancel = CancellationToken::default();

    let spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::SourceAudio,
    )
    .unwrap();

    let args = convert_args_for_windows_ffmpeg(&spec.args);
    let result = Command::new(&spec.program)
        .args(&args)
        .output()
        .expect("render");

    assert!(
        result.status.success(),
        "render failed: {}",
        String::from_utf8_lossy(&result.stderr)
    );

    output
}

/// Verify that -6dB gain reduces measured volume by approximately 6dB compared to unity.
#[test]
fn gain_reduces_measured_volume() {
    let ff = require_ffmpeg();
    let _probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // 90 frames = ~3 seconds at 29.97fps
    let frames = 90;

    // Render at unity (0dB)
    let unity_output = render_with_audio_params(
        &ff,
        &dir.join("unity"),
        frames,
        0.0,
        SeqTime::ZERO,
        SeqTime::ZERO,
    );
    // Render at -6dB gain
    let gain_output = render_with_audio_params(
        &ff,
        &dir.join("gain"),
        frames,
        -6.0,
        SeqTime::ZERO,
        SeqTime::ZERO,
    );

    let unity_lufs = audio_lufs(&ff, &unity_output).expect("unity LUFS");
    let gain_lufs = audio_lufs(&ff, &gain_output).expect("gain LUFS");

    // -6dB gain should reduce LUFS by approximately 6dB (allow tolerance for codec)
    let diff = unity_lufs - gain_lufs;
    assert!(
        diff > 3.0 && diff < 9.0,
        "Gain -6dB should reduce LUFS by ~6dB, but unity={:.1} LUFS, gain={:.1} LUFS, diff={:.1}dB",
        unity_lufs,
        gain_lufs,
        diff
    );

    // PCM peak: gain output should have lower peak
    let unity_pcm = audio_pcm_stats(&ff, &unity_output, 0.5, 1.0).expect("unity PCM");
    let gain_pcm = audio_pcm_stats(&ff, &gain_output, 0.5, 1.0).expect("gain PCM");

    assert!(
        gain_pcm.max_volume_db < unity_pcm.max_volume_db,
        "Gain -6dB peak ({:.1}dB) should be lower than unity peak ({:.1}dB)",
        gain_pcm.max_volume_db,
        unity_pcm.max_volume_db
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Verify that fade-in makes the beginning quiet while the middle stays loud.
#[test]
fn fade_in_starts_quiet_ends_loud() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // 150 frames = ~5 seconds at 29.97fps
    let frames = 150;
    // Fade-in: 2 seconds = 2 * 705_600_000 flicks
    let fade_in_flicks = SeqTime(2 * 705_600_000);

    let output = render_with_audio_params(&ff, &dir, frames, 0.0, fade_in_flicks, SeqTime::ZERO);

    assert!(
        has_audio_stream(&probe, &output),
        "Fade-in export should have audio stream"
    );

    // First 0.5s should be quiet (within the 2s fade-in)
    let start_lufs = audio_lufs_interval(&ff, &output, 0.0, 0.5).expect("start LUFS");
    // Middle 1s (2.5-3.5s) should be loud (past the fade-in)
    let mid_lufs = audio_lufs_interval(&ff, &output, 2.5, 1.0).expect("mid LUFS");

    let diff = mid_lufs - start_lufs;
    assert!(
        diff > 6.0,
        "Fade-in: middle ({:.1} LUFS) should be >6dB louder than start ({:.1} LUFS), diff={:.1}dB",
        mid_lufs,
        start_lufs,
        diff
    );

    assert!(
        start_lufs < -25.0,
        "Fade-in start should be quiet ({} LUFS), expected < -25 LUFS",
        start_lufs
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Verify that fade-out makes the end quiet while the beginning stays loud.
#[test]
fn fade_out_starts_loud_ends_quiet() {
    let ff = require_ffmpeg();
    let probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // 150 frames = ~5 seconds at 29.97fps
    let frames = 150;
    // Fade-out: 2 seconds
    let fade_out_flicks = SeqTime(2 * 705_600_000);

    let output = render_with_audio_params(&ff, &dir, frames, 0.0, SeqTime::ZERO, fade_out_flicks);

    assert!(
        has_audio_stream(&probe, &output),
        "Fade-out export should have audio stream"
    );

    // Middle (1-2s) should be loud
    let mid_lufs = audio_lufs_interval(&ff, &output, 1.0, 1.0).expect("mid LUFS");
    // Last 0.8s should be quiet (within the 2s fade-out)
    let total_dur = frames as f64 * 1001.0 / 30000.0;
    let end_start = total_dur - 1.0;
    let end_lufs = audio_lufs_interval(&ff, &output, end_start, 0.8).expect("end LUFS");

    let diff = mid_lufs - end_lufs;
    assert!(
        diff > 6.0,
        "Fade-out: middle ({:.1} LUFS) should be >6dB louder than end ({:.1} LUFS), diff={:.1}dB",
        mid_lufs,
        end_lufs,
        diff
    );

    assert!(
        end_lufs < -25.0,
        "Fade-out end should be quiet ({} LUFS), expected < -25 LUFS",
        end_lufs
    );

    let _ = fs::remove_dir_all(&dir);
}

/// Verify that sub-millisecond sample-grid fades are preserved in the FFmpeg
/// filter script (not rounded to d=0.000). At 48kHz, 1 AUDIO_GRID unit = 1
/// sample = 1/48000 sec ≈ 0.000021s. With 3 decimal places this becomes
/// d=0.000 and the fade is silently dropped. With 6 decimal places the
/// duration is preserved as d=0.000208 (10 samples).
#[test]
fn sub_millisecond_fade_preserved_in_filter_script() {
    let ff = require_ffmpeg();
    let _probe = require_ffprobe();

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    let frames = 150; // ~5 seconds
    // 10 AUDIO_GRID units = 10 samples at 48kHz = 10 * 14700 = 147000 flicks
    let fade_in_flicks = SeqTime(10 * 14_700);

    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, frames, true);

    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new((frames * 1001).into(), 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(frames * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: frames,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: 0,
        frame_count: frames as u64,
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: fade_in_flicks,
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
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: frames as u64,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };

    let media = vec![MediaDescriptor {
        id: MediaId(1),
        original_path: source,
        proxy_path: None,
        frame_rate: Rational32::new(30_000, 1001),
        time_base: Rational32::new(1, 30_000),
        frame_count: frames as u64,
        duration: SrcTime::new(frames * 1001, Rational32::new(1, 30_000)),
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

    let output = dir.join("output.mp4");
    let script = dir.join("filter.txt");
    let _cancel = CancellationToken::default();

    let _spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        &ff,
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::SourceAudio,
    )
    .unwrap();

    // Read the filter script and verify the afade duration is non-zero
    let filter_script = std::fs::read_to_string(&script).unwrap();

    // The afade filter should contain d=0.000208 (10/48000), not d=0.000
    assert!(
        filter_script.contains("afade=t=in"),
        "Filter script should contain afade=t=in"
    );

    // Extract the duration value from the afade filter
    if let Some(afade_pos) = filter_script.find("afade=t=in") {
        let afade_region = &filter_script[afade_pos..];
        if let Some(d_pos) = afade_region.find("d=") {
            let d_start = d_pos + 2;
            let d_end = afade_region[d_start..]
                .find(|c: char| !c.is_ascii_digit() && c != '.')
                .unwrap_or(afade_region.len() - d_start);
            let d_value: f64 = afade_region[d_start..d_start + d_end]
                .parse()
                .unwrap_or(0.0);
            assert!(
                d_value > 0.0001,
                "Sub-millisecond fade duration ({}) should be preserved, not rounded to 0.000. Filter: {}",
                d_value,
                afade_region
            );
            eprintln!("Sub-millisecond fade preserved: d={:.6}s", d_value);
        } else {
            panic!("afade filter missing d= parameter");
        }
    }

    let _ = fs::remove_dir_all(&dir);
}
