//! Audio export verification through the production render path.
//!
//! These tests verify that:
//! 1. Default AudioMode::Silent produces no audio stream
//! 2. AudioMode::SourceAudio produces audio stream when source has audio
//! 3. Silence is synthesized for clips without source audio
//! 4. Audio duration matches video duration
//!
//! Run with: AERO_FFMPEG=/path/to/ffmpeg AERO_FFPROBE=/path/to/ffprobe cargo test --test audio_export

use aero_api::{MediaDescriptor, Resolution};
use aero_core::{
    ids::MediaId,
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

fn tmp() -> PathBuf {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let dir_name = format!(
        "aero-audio-test-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    );

    // When using a Windows ffmpeg binary under WSL, place temp files on the
    // Windows drive via /mnt/c/... paths. Both WSL Rust (absolute path on
    // mounted C: drive) and Windows ffmpeg (convertible to C:/...) can
    // address the same physical location.
    if let Some(ff) = ffmpeg() {
        let ff_str = ff.to_string_lossy();
        if ff_str.ends_with(".exe")
            && let Some(drive_root) = windows_drive_root(&ff_str)
        {
            return PathBuf::from(format!("{}{}", drive_root, dir_name));
        }
    }

    std::env::temp_dir().join(dir_name)
}

/// Extract the Windows drive root from a WSL `/mnt/X/...` path.
/// Returns `/mnt/X/` form so Rust's Linux path ops treat it as absolute.
fn windows_drive_root(wsl_path: &str) -> Option<String> {
    let trimmed = wsl_path.strip_prefix("/mnt/")?;
    let drive_letter = trimmed.chars().next()?;
    if !drive_letter.is_ascii_alphabetic() {
        return None;
    }
    Some(format!("/mnt/{}/", drive_letter.to_ascii_lowercase()))
}

/// Convert a WSL `/mnt/X/...` path to Windows `X:/...` form for ffmpeg/ffprobe.
/// Non-matching paths are returned unchanged.
fn wsl_to_windows_path(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix("/mnt/")
        && let Some(drive_letter) = rest.chars().next()
        && drive_letter.is_ascii_alphabetic()
        && rest.len() > 1
        && rest.as_bytes()[1] == b'/'
    {
        let win = format!("{}:/{}", drive_letter.to_ascii_uppercase(), &rest[2..]);
        return PathBuf::from(win);
    }
    path.to_path_buf()
}

/// Convert all WSL `/mnt/...` path args to Windows format for ffmpeg/ffprobe.
fn win_args(args: &[OsString]) -> Vec<OsString> {
    args.iter()
        .map(|a| {
            let p = Path::new(a);
            let s = p.to_string_lossy();
            if s.starts_with("/mnt/") {
                wsl_to_windows_path(p).to_string_lossy().into_owned().into()
            } else {
                a.clone()
            }
        })
        .collect()
}

/// Create a synthetic video file with a known audio tone.
fn create_video_with_audio(ff: &Path, path: &Path, frames: i64, has_audio: bool) {
    let mut args: Vec<OsString> = vec![
        "-v".into(),
        "error".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "testsrc2=size=64x64:rate=30000/1001".into(),
    ];

    if has_audio {
        // Generate a 440Hz tone (A4) at -6dB for audio verification.
        // Duration is 4s to cover source offset trim tests (up to ~3s).
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "sine=frequency=440:duration=4".into(),
        ]);
    }

    args.extend([
        "-frames:v".into(),
        frames.to_string().into(),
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

    args.push(
        wsl_to_windows_path(path)
            .to_string_lossy()
            .into_owned()
            .into(),
    );

    let out = Command::new(ff).args(&args).output().expect("create video");
    assert!(
        out.status.success(),
        "ffmpeg failed creating video: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// Check if output has an audio stream.
fn has_audio_stream(probe: &Path, input: &Path) -> bool {
    let win_input = wsl_to_windows_path(input);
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
        .arg(win_input)
        .output()
        .expect("ffprobe audio check");
    !out.stdout.is_empty()
}

/// Get audio duration in seconds.
fn audio_duration_seconds(probe: &Path, input: &Path) -> Option<f64> {
    let win_input = wsl_to_windows_path(input);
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
        .arg(win_input)
        .output()
        .expect("ffprobe audio duration");
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// Get video duration in seconds.
fn video_duration_seconds(probe: &Path, input: &Path) -> Option<f64> {
    let win_input = wsl_to_windows_path(input);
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
        .arg(win_input)
        .output()
        .expect("ffprobe video duration");
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// Get audio RMS level in dB (approximate energy measurement).
#[allow(dead_code)]
fn audio_rms_db(ff: &Path, input: &Path) -> Option<f64> {
    let win_input = wsl_to_windows_path(input);
    let out = Command::new(ff)
        .args([
            "-v",
            "error",
            "-i",
            &win_input.to_string_lossy(),
            "-af",
            "ebur128=framelogging=quiet",
            "-f",
            "null",
        ])
        .output()
        .expect("ffmpeg rms measurement");

    // Parse "I:" line from stderr for integrated loudness.
    let stderr = String::from_utf8_lossy(&out.stderr);
    for line in stderr.lines() {
        if line.contains("I:") {
            // Parse " I:         -6.0 LUFS" format
            if let Some(pos) = line.find("I:") {
                let rest = &line[pos + 2..];
                if let Some(num_str) = rest.split_whitespace().next()
                    && let Ok(db) = num_str.parse::<f64>()
                {
                    return Some(db);
                }
            }
        }
    }
    None
}

/// Verify audio export is silent by default.
#[test]
fn default_export_is_silent() {
    let Some(ff) = ffmpeg() else { return };
    let Some(probe) = ffprobe() else { return };

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 30, true);

    let segment = RenderSegment {
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 30,
        sequence_first_frame: 0,
        frame_count: 30,
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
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
        srt_path: None,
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

    // Run the render
    let result = Command::new(&spec.program)
        .args(win_args(&spec.args))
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
    let Some(ff) = ffmpeg() else { return };
    let Some(probe) = ffprobe() else { return };

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create source with audio (30 frames = ~1 second at 29.97fps)
    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 30, true);

    let segment = RenderSegment {
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 30,
        sequence_first_frame: 0,
        frame_count: 30,
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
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
        srt_path: None,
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

    // Run the render
    let result = Command::new(&spec.program)
        .args(win_args(&spec.args))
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

    let _ = fs::remove_dir_all(&dir);
}

/// Verify mixed timeline: clip with audio + clip without audio.
#[test]
fn mixed_audio_timeline_synthesizes_silence() {
    let Some(ff) = ffmpeg() else { return };
    let Some(probe) = ffprobe() else { return };

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create two sources: one with audio, one without
    let source_audio = dir.join("with_audio.mkv");
    let source_silent = dir.join("silent.mkv");
    create_video_with_audio(&ff, &source_audio, 30, true);
    create_video_with_audio(&ff, &source_silent, 30, false);

    // Build timeline: 30 frames with audio + 30 frames silent
    let segment1 = RenderSegment {
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 30,
        sequence_first_frame: 0,
        frame_count: 30,
    };

    let segment2 = RenderSegment {
        media_id: MediaId(2),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(30 * 1001, 30_000).unwrap(),
        seq_start: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 30,
        sequence_first_frame: 30,
        frame_count: 30,
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment1, segment2],
        total_frames: 60,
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
            srt_path: None,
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
            srt_path: None,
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

    let result = Command::new(&spec.program)
        .args(win_args(&spec.args))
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

    let _ = fs::remove_dir_all(&dir);
}

/// Verify trimmed audio matches the trim points.
#[test]
fn audio_trim_matches_video_trim() {
    let Some(ff) = ffmpeg() else { return };
    let Some(probe) = ffprobe() else { return };

    let dir = tmp();
    fs::create_dir_all(&dir).unwrap();

    // Create a 90-frame source (3 seconds at 29.97fps)
    let source = dir.join("source.mkv");
    create_video_with_audio(&ff, &source, 90, true);

    // Trim to frames 30-60 (middle third = ~1 second)
    let segment = RenderSegment {
        media_id: MediaId(1),
        source_in: ExactTime::new(30 * 1001, 30_000).unwrap(),
        source_out: ExactTime::new(60 * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(30 * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 30,
        source_end_frame: 60,
        sequence_first_frame: 0,
        frame_count: 30,
    };

    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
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
        srt_path: None,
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

    let result = Command::new(&spec.program)
        .args(win_args(&spec.args))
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
