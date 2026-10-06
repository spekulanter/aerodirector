use serde_json::Value;
use std::{path::PathBuf, process::Command};
fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../crates/aero-dji/tests/fixtures/mini3-synthetic.mp4")
}
#[test]
fn json_has_model_and_timed_claims_with_locations_omitted_by_default() {
    let output = Command::new(env!("CARGO_BIN_EXE_sp08-dji-inspect"))
        .arg(fixture())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let json: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["location_omitted"], true);
    assert_eq!(json["tracks"][0]["samples"], 2);
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(text.contains("DJI Mini 3"));
    assert!(text.contains("text sample 1"));
    assert!(!text.contains("Latitude"));
    assert!(!text.contains("Longitude"));
    assert!(!text.contains("DO_NOT_EXPOSE"));
    let output = Command::new(env!("CARGO_BIN_EXE_sp08-dji-inspect"))
        .args([
            fixture().as_os_str(),
            std::ffi::OsStr::new("--include-location"),
        ])
        .output()
        .unwrap();
    assert!(output.status.success());
    let json: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["location_omitted"], false);
    assert!(
        String::from_utf8(output.stdout)
            .unwrap()
            .contains("Latitude")
    );
}
#[test]
fn rejects_samples_outside_mdat_before_reading_them() {
    let mut bytes = std::fs::read(fixture()).unwrap();
    let stco = bytes.windows(4).position(|b| b == b"stco").unwrap();
    bytes[stco + 12..stco + 16].copy_from_slice(&0u32.to_be_bytes());
    let path =
        std::env::temp_dir().join(format!("sp08-synthetic-invalid-{}.mp4", std::process::id()));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .unwrap();
    std::io::Write::write_all(&mut file, &bytes).unwrap();
    drop(file);
    let output = Command::new(env!("CARGO_BIN_EXE_sp08-dji-inspect"))
        .arg(&path)
        .output()
        .unwrap();
    std::fs::remove_file(path).unwrap();
    assert!(!output.status.success());
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("sample outside mdat")
    );
    assert!(output.stdout.is_empty());
}
const FFPROBE_JSON: &str = r#"{"streams":[{"codec_type":"video","codec_name":"h264","profile":"High",
    "width":3840,"height":2160,"pix_fmt":"yuv420p","r_frame_rate":"30000/1001",
    "avg_frame_rate":"30000/1001"}],"format":{"duration":"2.002","bit_rate":"75000000"}}"#;
fn run(args: &[&std::ffi::OsStr]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_sp08-dji-inspect"))
        .args(args)
        .output()
        .unwrap()
}
#[test]
fn summary_mode_prints_media_summary_without_coordinates() {
    let json_path = std::env::temp_dir().join(format!(
        "sp08-synthetic-ffprobe-{}.json",
        std::process::id()
    ));
    std::fs::write(&json_path, FFPROBE_JSON).unwrap();
    let fixture = fixture();
    let output = run(&[
        fixture.as_os_str(),
        "--summary".as_ref(),
        "--ffprobe-json".as_ref(),
        json_path.as_os_str(),
    ]);
    std::fs::remove_file(&json_path).unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let json: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["model_code"]["value"], "FC3682");
    assert_eq!(json["model"]["value"], "DJI Mini 3");
    assert_eq!(json["color_profile"]["value"], "Normal");
    assert_eq!(json["color_profile"]["confidence"], "High");
    assert_eq!(json["resolution"]["value"]["width"], 3840);
    assert_eq!(json["frame_rate"]["value"]["numerator"], 30000);
    assert_eq!(json["frame_rate"]["value"]["denominator"], 1001);
    assert_eq!(json["codec"]["value"]["name"], "h264");
    assert_eq!(json["bit_depth"]["value"], 8);
    assert!(json["telemetry"]["Present"]["samples"].as_u64().unwrap() > 0);
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(!text.contains("Latitude") && !text.contains("Longitude"));
    assert!(!text.contains("DO_NOT_EXPOSE"));
}
#[test]
fn summary_without_ffprobe_leaves_probe_fields_unknown_and_options_are_checked() {
    let fixture = fixture();
    let output = run(&[fixture.as_os_str(), "--summary".as_ref()]);
    assert!(output.status.success());
    let json: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(json["codec"].is_null() && json["resolution"].is_null() && json["duration"].is_null());
    assert_eq!(json["model"]["value"], "DJI Mini 3");
    for bad in [
        vec!["--ffprobe-json", "x.json"],
        vec!["--summary", "--include-location"],
        vec!["--summary", "--ffprobe-json"],
        vec!["--summary", "--ffprobe-json", "does-not-exist.json"],
    ] {
        let mut args: Vec<&std::ffi::OsStr> = vec![fixture.as_os_str()];
        args.extend(bad.iter().map(std::ffi::OsStr::new));
        assert!(!run(&args).status.success(), "{bad:?}");
    }
}
