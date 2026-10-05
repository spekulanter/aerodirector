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
