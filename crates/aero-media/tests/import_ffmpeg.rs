//! Synthetic frame-exact integration check; skipped automatically without FFmpeg.
use aero_media::import::import_one;
use std::{
    fs,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

#[test]
fn lavfi_30000_1001_proxy_preserves_frame_count() {
    let ffmpeg = std::env::var_os("AERO_FFMPEG").unwrap_or_else(|| "ffmpeg".into());
    if Command::new(&ffmpeg).arg("-version").output().is_err() {
        eprintln!("skipping: ffmpeg not found");
        return;
    }
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("aero-media-integration-{unique}"));
    fs::create_dir_all(&root).unwrap();
    let source = root.join("synthetic.mp4");
    let generated = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=320x180:rate=30000/1001",
            "-frames:v",
            "30",
            "-c:v",
            "mpeg4",
            "-q:v",
            "3",
        ])
        .arg(&source)
        .output()
        .unwrap();
    assert!(
        generated.status.success(),
        "fixture generation failed: {}",
        String::from_utf8_lossy(&generated.stderr)
    );
    let encoders = ["libx264".to_owned()];
    let imported = import_one(&source, &root.join("cache"), &encoders).unwrap();
    assert!(imported.proxy_verified);
    assert_eq!(imported.frame_rate.num, 30_000);
    assert_eq!(imported.frame_rate.den, 1_001);
    assert_eq!(imported.frame_count, 30);
    fs::remove_dir_all(root).unwrap();
}
