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

/// Verify FFmpeg is available and working. Panics if required but unavailable.
/// Tests should call this at the start when FFmpeg is required.
fn require_ffmpeg() -> PathBuf {
    let ff = ffmpeg().expect("AERO_FFMPEG must be set for audio export tests");
    if !ff.exists() {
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
    if !probe.exists() {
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

