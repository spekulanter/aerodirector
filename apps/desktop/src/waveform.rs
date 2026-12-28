//! Audio waveforms for the timeline: a few hundred peak values per file, read
//! with FFmpeg as 4 kHz mono PCM. The files are only read, never modified.

use std::{path::Path, time::Duration};

use aero_core::ids::MediaId;
use aero_media::runner::{ProcessRunner, ProcessSpec, SystemRunner};
use serde::Serialize;
use specta::Type;
use tauri::State;

use super::{ApiError, AppState, current_mut, jobs};

/// PCM sample rate used for peak extraction.
const SAMPLE_RATE: u64 = 4_000;
/// Most peaks returned for one file.
const MAX_PEAKS: usize = 1_600;
/// Upper bound on PCM kept in memory: one hour of 4 kHz 16-bit mono.
const MAX_PCM_BYTES: usize = 4_000 * 2 * 3_600;

#[derive(Clone, Debug, Serialize, Type)]
pub struct Waveform {
    /// Peak level per bucket, 0 (silence) to 255 (full scale).
    pub peaks: Vec<u8>,
    /// Length of the audio in milliseconds.
    #[specta(type = f64)]
    pub duration_ms: u64,
}

fn fail(code: &str) -> ApiError {
    ApiError {
        code: code.into(),
        message: match code {
            "no_audio" => "this file has no audio".into(),
            "no_music" => "no soundtrack is set".into(),
            _ => "could not read the audio".into(),
        },
    }
}

/// Peak per bucket of signed 16-bit samples, scaled to 0..=255.
pub(crate) fn peaks_from_pcm(samples: &[i16], max_buckets: usize) -> Vec<u8> {
    if samples.is_empty() || max_buckets == 0 {
        return Vec::new();
    }
    let buckets = samples.len().min(max_buckets);
    (0..buckets)
        .map(|b| {
            let start = b * samples.len() / buckets;
            let end = ((b + 1) * samples.len() / buckets).max(start + 1);
            let peak = samples[start..end]
                .iter()
                .map(|s| u32::from(s.unsigned_abs()))
                .max()
                .unwrap_or(0);
            u8::try_from((peak * 255 / 32_768).min(255)).unwrap_or(255)
        })
        .collect()
}

pub(crate) fn compute(path: &Path) -> Result<Waveform, ApiError> {
    let spec = ProcessSpec::new(jobs::ffmpeg_program(), Duration::from_secs(300))
        .capture_limit(MAX_PCM_BYTES)
        .arg("-v")
        .arg("error")
        .args(["-protocol_whitelist", "file", "-i"])
        .arg(path.as_os_str())
        .args(["-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"]);
    let out = SystemRunner
        .run(&spec)
        .map_err(|_| fail("waveform_failed"))?;
    if !out.success() {
        return Err(fail("waveform_failed"));
    }
    let samples: Vec<i16> = out
        .stdout
        .bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| i16::from_le_bytes(*b))
        .collect();
    if samples.is_empty() {
        return Err(fail("no_audio"));
    }
    Ok(Waveform {
        peaks: peaks_from_pcm(&samples, MAX_PEAKS),
        duration_ms: samples.len() as u64 * 1_000 / SAMPLE_RATE,
    })
}

/// Waveform of the project's soundtrack.
#[tauri::command]
#[specta::specta]
pub async fn music_waveform(state: State<'_, AppState>) -> Result<Waveform, ApiError> {
    let path = {
        let guard = current_mut(&state)?;
        guard
            .as_ref()
            .and_then(|p| p.session.background_music().map(|m| m.file_path.clone()))
            .ok_or_else(|| fail("no_music"))?
    };
    tauri::async_runtime::spawn_blocking(move || compute(&path))
        .await
        .map_err(|_| fail("waveform_failed"))?
}

/// Waveform of the audio of an imported media file.
#[tauri::command]
#[specta::specta]
pub async fn media_waveform(
    state: State<'_, AppState>,
    media_id: MediaId,
) -> Result<Waveform, ApiError> {
    let path = {
        let guard = current_mut(&state)?;
        let project = guard.as_ref().expect("checked above");
        let media = project
            .session
            .media_list()
            .iter()
            .find(|m| m.id == media_id)
            .ok_or_else(|| fail("unknown_media"))?;
        if !media.has_audio {
            return Err(fail("no_audio"));
        }
        media.original_path.clone()
    };
    tauri::async_runtime::spawn_blocking(move || compute(&path))
        .await
        .map_err(|_| fail("waveform_failed"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peaks_follow_the_loudest_sample_of_each_bucket() {
        let mut samples = vec![0i16; 1000];
        samples[10] = 16_384;
        samples[990] = -32_768;
        let peaks = peaks_from_pcm(&samples, 10);
        assert_eq!(peaks.len(), 10);
        assert_eq!(peaks[0], 127);
        assert_eq!(peaks[9], 255);
        assert!(peaks[1..9].iter().all(|&p| p == 0));
    }

    #[test]
    fn short_input_gets_one_bucket_per_sample_and_empty_gives_nothing() {
        assert_eq!(peaks_from_pcm(&[100, -200, 300], 1_600).len(), 3);
        assert!(peaks_from_pcm(&[], 10).is_empty());
    }

    #[test]
    fn a_real_tone_is_read_with_its_length_and_level() {
        let ffmpeg = jobs::ffmpeg_program();
        if std::process::Command::new(&ffmpeg)
            .arg("-version")
            .output()
            .is_err()
        {
            return;
        }
        let dir = std::env::temp_dir().join(format!("aero-wave-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let tone = dir.join("tone.wav");
        let ok = std::process::Command::new(&ffmpeg)
            .args([
                "-v",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=2",
            ])
            .arg(&tone)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let wave = compute(&tone).unwrap();
        assert!(
            (1_990..=2_010).contains(&wave.duration_ms),
            "{}",
            wave.duration_ms
        );
        assert!(!wave.peaks.is_empty() && wave.peaks.iter().any(|&p| (20..=60).contains(&p)));
        let _ = std::fs::remove_dir_all(dir);
    }
}
