//! Audio import integration test; skipped automatically without FFmpeg.
use aero_media::import::import_audio_one;
use std::{
    fs,
    path::PathBuf,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

fn is_audio_public(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|x| x.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "wav" | "mp3"))
        .unwrap_or(false)
}

#[test]
fn test_is_audio_detection() {
    assert!(is_audio_public(&PathBuf::from("test.wav")));
    assert!(is_audio_public(&PathBuf::from("test.mp3")));
    assert!(is_audio_public(&PathBuf::from("test.WAV")));
    assert!(is_audio_public(&PathBuf::from("test.MP3")));
    assert!(!is_audio_public(&PathBuf::from("test.mp4")));
    assert!(!is_audio_public(&PathBuf::from("test.mov")));
    assert!(!is_audio_public(&PathBuf::from("test.txt")));
}

#[test]
fn lavfi_audio_import() {
    let ffmpeg = std::env::var_os("AERO_FFMPEG").unwrap_or_else(|| "ffmpeg".into());
    if Command::new(&ffmpeg).arg("-version").output().is_err() {
        eprintln!("skipping: ffmpeg not found");
        return;
    }
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("aero-audio-import-{unique}"));
    fs::create_dir_all(&root).unwrap();
    let source = root.join("synthetic.wav");
    let generated = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=2",
            "-ar",
            "48000",
            "-ac",
            "2",
        ])
        .arg(&source)
        .output()
        .unwrap();
    assert!(
        generated.status.success(),
        "fixture generation failed: {}",
        String::from_utf8_lossy(&generated.stderr)
    );
    let imported = import_audio_one(&source, &root.join("cache")).unwrap();
    assert!(imported.has_audio);
    assert_eq!(imported.width, 0);
    assert_eq!(imported.height, 0);
    assert_eq!(imported.frame_count, 0);
    assert!(imported.proxy_path.is_some());
    assert!(imported.proxy_path.as_ref().unwrap().exists());
    fs::remove_dir_all(root).unwrap();
}
