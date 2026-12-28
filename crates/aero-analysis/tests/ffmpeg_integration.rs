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
