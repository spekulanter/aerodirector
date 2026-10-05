use crate::report::{CapabilityReport, CapabilityState, DecodeRoute, EncodeRoute};
use crate::runner::ProcessRunner;

pub struct CapabilityProbe<R: ProcessRunner> {
    runner: R,
}

impl<R: ProcessRunner> CapabilityProbe<R> {
    pub fn new(runner: R) -> Self {
        Self { runner }
    }

    pub fn probe(&self) -> Result<CapabilityReport, String> {
        let ffmpeg_version = self.get_ffmpeg_version()?;
        let mut report = CapabilityReport::new(ffmpeg_version);

        let available_encoders = self.get_available_encoders()?;
        let available_hwaccels = self.get_available_hwaccels()?;

        let encode_candidates = vec![
            ("h264_nvenc", false),
            ("hevc_nvenc", false),
            ("hevc_nvenc", true),
            ("h264_qsv", false),
            ("hevc_qsv", false),
            ("hevc_qsv", true),
            ("h264_amf", false),
            ("hevc_amf", false),
            ("h264_mf", false),
            ("h264_mf_sw", false),
            ("hevc_mf", false),
        ];

        for (name, is_10bit) in encode_candidates {
            let base_name = if name == "h264_mf_sw" {
                "h264_mf"
            } else {
                name
            };
            if available_encoders.contains(&base_name.to_string()) {
                let state = self.test_encoder(name, is_10bit);
                report.encoders.push(EncodeRoute {
                    name: name.to_string(),
                    is_10bit,
                    state: state.0,
                    validation_time_ms: state.1,
                    barcode_exact: None,
                });
            } else {
                report.encoders.push(EncodeRoute {
                    name: name.to_string(),
                    is_10bit,
                    state: CapabilityState::NotListed,
                    validation_time_ms: 0,
                    barcode_exact: None,
                });
            }
        }

        let decode_candidates = vec!["software", "d3d11va", "cuda", "qsv"];

        for name in decode_candidates {
            if name == "software" || available_hwaccels.contains(&name.to_string()) {
                let state = self.test_decoder(name);
                report.decoders.push(DecodeRoute {
                    name: name.to_string(),
                    state: state.0,
                    validation_time_ms: state.1,
                });
            } else {
                report.decoders.push(DecodeRoute {
                    name: name.to_string(),
                    state: CapabilityState::NotListed,
                    validation_time_ms: 0,
                });
            }
        }

        Ok(report)
    }

    fn get_ffmpeg_version(&self) -> Result<String, String> {
        let res = self.runner.run("ffmpeg", &["-version"], 2000)?;
        if res.exit_code == Some(0) {
            let first_line = res.stdout.lines().next().unwrap_or("unknown");
            Ok(first_line.to_string())
        } else {
            Err("Failed to get ffmpeg version".into())
        }
    }

    fn get_available_encoders(&self) -> Result<Vec<String>, String> {
        let res = self.runner.run("ffmpeg", &["-encoders"], 2000)?;
        let mut encoders = Vec::new();
        if res.exit_code == Some(0) {
            for line in res.stdout.lines() {
                if line.starts_with(" V") {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    if parts.len() >= 2 {
                        encoders.push(parts[1].to_string());
                    }
                }
            }
        }
        Ok(encoders)
    }

    fn get_available_hwaccels(&self) -> Result<Vec<String>, String> {
        let res = self.runner.run("ffmpeg", &["-hwaccels"], 2000)?;
        let mut hwaccels = Vec::new();
        if res.exit_code == Some(0) {
            let mut past_header = false;
            for line in res.stdout.lines() {
                let line = line.trim();
                if line.starts_with("Hardware acceleration methods:") {
                    past_header = true;
                    continue;
                }
                if past_header && !line.is_empty() {
                    hwaccels.push(line.to_string());
                }
            }
        }
        Ok(hwaccels)
    }

    fn test_encoder(&self, name: &str, is_10bit: bool) -> (CapabilityState, u64) {
        let actual_encoder = if name == "h264_mf_sw" {
            "h264_mf"
        } else {
            name
        };
        let mut args = vec![
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=128x128:d=0.1",
        ];

        if is_10bit {
            args.push("-pix_fmt");
            args.push("p010le");
        }

        args.push("-c:v");
        args.push(actual_encoder);

        if name == "h264_mf_sw" {
            args.push("-hw_encoding");
            args.push("0");
        }

        args.push("-f");
        args.push("null");
        args.push("-");

        match self.runner.run("ffmpeg", &args, 5000) {
            Ok(res) if res.exit_code == Some(0) => (CapabilityState::Validated, res.duration_ms),
            Ok(res) => {
                let err = extract_error(&res.stderr, name, "encoding");
                (
                    CapabilityState::ListedButFailed { reason: err },
                    res.duration_ms,
                )
            }
            Err(e) => (CapabilityState::ListedButFailed { reason: e }, 0),
        }
    }

    fn test_decoder(&self, name: &str) -> (CapabilityState, u64) {
        let temp_dir = std::env::temp_dir();
        let temp_file = temp_dir.join("aero_test_decode.mp4");
        let temp_file_str = temp_file.to_string_lossy();

        if !temp_file.exists() {
            let gen_args = vec![
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=128x128:d=0.1",
                "-c:v",
                "libx264",
                "-y",
                &temp_file_str,
            ];
            let _ = self.runner.run("ffmpeg", &gen_args, 5000);
        }

        let mut args = vec!["-v", "error"];
        if name != "software" {
            args.push("-hwaccel");
            args.push(name);
        }

        args.push("-i");
        args.push(&temp_file_str);
        args.push("-f");
        args.push("null");
        args.push("-");

        match self.runner.run("ffmpeg", &args, 5000) {
            Ok(res) if res.exit_code == Some(0) => (CapabilityState::Validated, res.duration_ms),
            Ok(res) => {
                let err = extract_error(&res.stderr, name, "decoding");
                (
                    CapabilityState::ListedButFailed { reason: err },
                    res.duration_ms,
                )
            }
            Err(e) => (CapabilityState::ListedButFailed { reason: e }, 0),
        }
    }
}

fn extract_error(stderr: &str, route: &str, action: &str) -> String {
    let mut err = stderr.trim().to_string();
    if err.is_empty() {
        err = "Unknown error occurred".to_string();
    }
    let codec_type = if route.contains("hevc") {
        "H.265"
    } else {
        "H.264"
    };
    let method = if route == "software" || route.ends_with("_sw") {
        "software"
    } else {
        "Hardware"
    };
    let hw_name = route.split('_').nth(1).unwrap_or(route).to_uppercase();

    let user_msg = if method == "software" {
        format!("Software {} {} failed.", codec_type, action)
    } else {
        format!(
            "{} {} {} failed using {}. AeroDirector can retry with software {}.",
            method, codec_type, action, hw_name, action
        )
    };

    format!("{} Details: {}", user_msg, err.lines().last().unwrap_or(""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runner::ProcessResult;
    use std::sync::Mutex;

    struct FakeRunner {
        expected_calls: Mutex<Vec<(String, Vec<String>, ProcessResult)>>,
    }

    impl FakeRunner {
        fn new(calls: Vec<(&str, Vec<&str>, ProcessResult)>) -> Self {
            let mapped = calls
                .into_iter()
                .map(|(p, args, res)| {
                    (
                        p.to_string(),
                        args.into_iter().map(|s| s.to_string()).collect(),
                        res,
                    )
                })
                .collect();
            Self {
                expected_calls: Mutex::new(mapped),
            }
        }
    }

    impl ProcessRunner for FakeRunner {
        fn run(
            &self,
            program: &str,
            args: &[&str],
            _timeout_ms: u64,
        ) -> Result<ProcessResult, String> {
            let mut calls = self.expected_calls.lock().unwrap();
            if calls.is_empty() {
                return Err("Unexpected call".into());
            }
            let (exp_prog, exp_args, res) = calls.remove(0);
            assert_eq!(program, exp_prog);

            // Check that argv never goes through a shell. A shell would be `cmd.exe /c` or `sh -c`.
            assert_ne!(program, "cmd.exe");
            assert_ne!(program, "sh");
            assert_ne!(program, "bash");

            let args_vec: Vec<String> = args.iter().map(|s| s.to_string()).collect();
            assert_eq!(args_vec, exp_args);

            if let Some(pos) = args.iter().position(|&a| a == "-y") {
                if let Some(file_path) = args.get(pos + 1) {
                    let _ = std::fs::File::create(file_path);
                }
            }

            Ok(res)
        }
    }

    #[test]
    fn test_probe_parsing_and_failure() {
        let _ = std::fs::remove_file(std::env::temp_dir().join("aero_test_decode.mp4"));
        let runner = FakeRunner::new(vec![
            (
                "ffmpeg",
                vec!["-version"],
                ProcessResult {
                    stdout: "ffmpeg version 9.0.1\n".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 10,
                },
            ),
            (
                "ffmpeg",
                vec!["-encoders"],
                ProcessResult {
                    stdout: " V.... h264_nvenc\n V.... hevc_nvenc\n".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 10,
                },
            ),
            (
                "ffmpeg",
                vec!["-hwaccels"],
                ProcessResult {
                    stdout: "Hardware acceleration methods:\ncuda\n".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 10,
                },
            ),
            // h264_nvenc success
            (
                "ffmpeg",
                vec![
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=128x128:d=0.1",
                    "-c:v",
                    "h264_nvenc",
                    "-f",
                    "null",
                    "-",
                ],
                ProcessResult {
                    stdout: "".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 100,
                },
            ),
            // hevc_nvenc failure
            (
                "ffmpeg",
                vec![
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=128x128:d=0.1",
                    "-c:v",
                    "hevc_nvenc",
                    "-f",
                    "null",
                    "-",
                ],
                ProcessResult {
                    stdout: "".into(),
                    stderr: "NVENC Error".into(),
                    exit_code: Some(1),
                    duration_ms: 100,
                },
            ),
            // hevc_nvenc 10-bit failure
            (
                "ffmpeg",
                vec![
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=128x128:d=0.1",
                    "-pix_fmt",
                    "p010le",
                    "-c:v",
                    "hevc_nvenc",
                    "-f",
                    "null",
                    "-",
                ],
                ProcessResult {
                    stdout: "".into(),
                    stderr: "NVENC 10-bit Error".into(),
                    exit_code: Some(1),
                    duration_ms: 100,
                },
            ),
            // file generation
            (
                "ffmpeg",
                vec![
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=128x128:d=0.1",
                    "-c:v",
                    "libx264",
                    "-y",
                    std::env::temp_dir()
                        .join("aero_test_decode.mp4")
                        .to_string_lossy()
                        .to_string()
                        .as_str(),
                ],
                ProcessResult {
                    stdout: "".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 100,
                },
            ),
            // software decode success
            (
                "ffmpeg",
                vec![
                    "-v",
                    "error",
                    "-i",
                    std::env::temp_dir()
                        .join("aero_test_decode.mp4")
                        .to_string_lossy()
                        .to_string()
                        .as_str(),
                    "-f",
                    "null",
                    "-",
                ],
                ProcessResult {
                    stdout: "".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 100,
                },
            ),
            // cuda decode success
            (
                "ffmpeg",
                vec![
                    "-v",
                    "error",
                    "-hwaccel",
                    "cuda",
                    "-i",
                    std::env::temp_dir()
                        .join("aero_test_decode.mp4")
                        .to_string_lossy()
                        .to_string()
                        .as_str(),
                    "-f",
                    "null",
                    "-",
                ],
                ProcessResult {
                    stdout: "".into(),
                    stderr: "".into(),
                    exit_code: Some(0),
                    duration_ms: 100,
                },
            ),
        ]);

        let probe = CapabilityProbe::new(runner);
        let report = probe.probe().unwrap();

        assert_eq!(report.ffmpeg_version, "ffmpeg version 9.0.1");

        let h264 = report
            .encoders
            .iter()
            .find(|e| e.name == "h264_nvenc")
            .unwrap();
        assert_eq!(h264.state, CapabilityState::Validated);

        let hevc = report
            .encoders
            .iter()
            .find(|e| e.name == "hevc_nvenc" && !e.is_10bit)
            .unwrap();
        match &hevc.state {
            CapabilityState::ListedButFailed { reason } => assert!(reason.contains("NVENC Error")),
            _ => panic!("Expected ListedButFailed"),
        }
    }
}
