use aero_analysis::{FrameRate, analyze};
use std::{
    env, fs,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

#[test]
#[ignore = "run natively on Windows with AERO_ANALYSIS_FFMPEG_TEST=1"]
fn candidates_avoid_black_and_blurred_segments() {
    if env::var_os("AERO_ANALYSIS_FFMPEG_TEST").is_none() {
        return;
    }
    let root = env::temp_dir().join(format!(
        "aero-analysis-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&root).unwrap();
    let clip = root.join("fixture.mp4");
    let graph = "[1:v]boxblur=20[b];[0:v][b][2:v]concat=n=3:v=1:a=0,format=yuv420p[out]";
    let output = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=320x180:r=30:d=5",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=30:d=5",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=30:d=8",
            "-filter_complex",
            graph,
            "-map",
            "[out]",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ])
        .arg(&clip)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report = analyze(&clip, None, FrameRate::new(30, 1).unwrap(), 540).unwrap();
    assert!(!report.candidates.is_empty());
    assert_eq!(report.shots[0].source_in_frame, 0);
    assert_eq!(report.shots.last().unwrap().source_out_frame, 540);
    for c in report.candidates {
        assert!(
            c.source_in_frame >= 300,
            "candidate overlaps black/blurred segment: {c:?}"
        );
        assert!(
            c.source_out_frame <= 540,
            "candidate leaves the recording: {c:?}"
        );
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn the_colour_of_the_light_is_measured() {
    let measured = |color: &str| {
        let clip = env::temp_dir().join(format!("aero-tint-{}-{color}.mp4", std::process::id()));
        let source = format!("color=c={color}:s=640x360:r=30:d=3");
        let made = Command::new("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i", &source])
            .args(["-c:v", "libx264", "-preset", "ultrafast"])
            .args(["-pix_fmt", "yuv420p"])
            .arg(&clip)
            .status()
            .unwrap();
        assert!(made.success());
        let report = analyze(&clip, None, FrameRate::new(30, 1).unwrap(), 90).unwrap();
        fs::remove_file(&clip).unwrap();
        let sample = report.samples[1].clone();
        (sample.warmth, sample.green)
    };
    let (warm, _) = measured("0xc08040");
    let (cold, _) = measured("0x4080c0");
    assert!(warm > 30 && cold < -30, "{warm} {cold}");
    let (_, meadow) = measured("0x508030");
    let (_, purple) = measured("0x804080");
    assert!(meadow > 20 && purple < -20, "{meadow} {purple}");
    let (none, neither) = measured("0x808080");
    assert!(none.abs() <= 1 && neither.abs() <= 1, "{none} {neither}");
}
