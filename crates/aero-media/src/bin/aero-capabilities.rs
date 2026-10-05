use aero_media::probe::CapabilityProbe;
use aero_media::runner::RealProcessRunner;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let runner = RealProcessRunner::new();
    let probe = CapabilityProbe::new(runner);
    let mut report = match probe.probe() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Probe failed: {}", e);
            std::process::exit(1);
        }
    };

    // Attempt to transcode and verify fixtures if available
    let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| String::new());
    if !local_app_data.is_empty() {
        let fixtures_dir = PathBuf::from(&local_app_data)
            .join("AeroDirector")
            .join("fixtures");
        let tests_dir = PathBuf::from(&local_app_data)
            .join("AeroDirector")
            .join("sp02-media");

        let manifest_path = fixtures_dir.join("manifest.json");
        if manifest_path.exists() {
            let _ = fs::create_dir_all(&tests_dir);

            // For each validated route, run transcode
            for enc in &mut report.encoders {
                if enc.state == aero_media::report::CapabilityState::Validated {
                    let fixture_name = if enc.name.contains("hevc") {
                        "hevc_1080p_2997fps_48k_stereo.mp4"
                    } else {
                        "h264_1080p_2997fps_48k_stereo.mp4"
                    };

                    let input_path = fixtures_dir.join(fixture_name);
                    if !input_path.exists() {
                        continue;
                    }

                    let out_name = format!(
                        "{}_{}_1080p.mp4",
                        enc.name,
                        if enc.is_10bit { "10bit" } else { "8bit" }
                    );
                    let out_path = tests_dir.join(&out_name);

                    let mut args = vec![
                        "-y",
                        "-v",
                        "error",
                        "-i",
                        input_path.to_str().unwrap(),
                        "-c:v",
                        &enc.name,
                        "-b:v",
                        "5M",
                    ];
                    if enc.is_10bit {
                        args.push("-pix_fmt");
                        args.push("p010le");
                    } else {
                        args.push("-pix_fmt");
                        args.push("yuv420p");
                    }
                    args.push(out_path.to_str().unwrap());

                    let status = Command::new("ffmpeg").args(&args).status();
                    if let Ok(st) = status {
                        if st.success() {
                            // Verify using python verifier
                            let py_status = Command::new("python")
                                .arg("C:\\dev\\aerodirector-wt\\synthetic-fixtures\\tools\\fixtures\\verify_fixture.py")
                                .arg(out_path.to_str().unwrap())
                                .arg("--skip-sha")
                                .arg("-m")
                                .arg(manifest_path.to_str().unwrap())
                                .arg("-e")
                                .arg(fixture_name)
                                .status();

                            if let Ok(py_st) = py_status {
                                enc.barcode_exact = Some(py_st.success());
                            } else {
                                enc.barcode_exact = Some(false);
                            }
                        } else {
                            enc.barcode_exact = Some(false);
                        }
                    } else {
                        enc.barcode_exact = Some(false);
                    }
                }
            }
        }
    }

    let json = serde_json::to_string_pretty(&report).unwrap();
    println!("{}", json);
}
