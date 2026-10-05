//! Barcode fixture verification per validated encode route.
//!
//! For each validated H.264 8-bit and HEVC Main10 route, re-encode the
//! matching 1080p barcode fixture (audio copied) into the work directory and
//! check it three ways: ffprobe facts (codec/profile/pix_fmt/size/decoded
//! frames), PTS list and time base identical to the source, and an external
//! fixture oracle (barcode index per frame, clip ID, audio clicks) launched by
//! a caller-supplied path.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

use crate::parse::{parse_pts_json, parse_stream_facts};
use crate::probe::{ENCODE_ROUTES, EncodeRoute, check_encode_facts, input_args, summarize_stderr};
use crate::report::{CheckState, Codec, EncodeResult, FixtureReport, FixtureRun};
use crate::runner::{ProcessSpec, Termination};
use crate::session::{Session, millis};

pub const H264_FIXTURE: &str = "h264_1080p_2997fps_48k_stereo.mp4";
pub const HEVC_MAIN10_FIXTURE: &str = "hevc_1080p_2997fps_48k_stereo.mp4";
pub const FIXTURE_WIDTH: u32 = 1920;
pub const FIXTURE_HEIGHT: u32 = 1080;
pub const DEFAULT_FIXTURE_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone, Debug)]
pub struct FixtureConfig {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub fixtures_dir: PathBuf,
    pub work_dir: PathBuf,
    /// The oracle script or executable.
    pub verifier: PathBuf,
    /// Interpreter that runs `verifier` (for example a Python executable);
    /// `None` launches `verifier` directly.
    pub interpreter: Option<PathBuf>,
    pub timeout: Duration,
}

#[derive(Deserialize)]
struct Manifest {
    fixtures: std::collections::BTreeMap<String, ManifestEntry>,
}

#[derive(Deserialize)]
struct ManifestEntry {
    expected_frame_count: u64,
}

/// Picks the fixture for a validated route, if the route is in scope.
pub fn fixture_for(route: &EncodeRoute) -> Option<&'static str> {
    match (route.codec, route.bit_depth) {
        (Codec::H264, 8) => Some(H264_FIXTURE),
        (Codec::Hevc, 10) => Some(HEVC_MAIN10_FIXTURE),
        _ => None,
    }
}

pub fn fixture_encode_args(route: &EncodeRoute, source: &Path, output: &Path) -> Vec<OsString> {
    let mut a: Vec<OsString> = [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-loglevel",
        "error",
        "-n",
    ]
    .iter()
    .map(Into::into)
    .collect();
    a.extend(input_args(source));
    a.extend(
        [
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-c:a",
            "copy",
            "-c:v",
            route.encoder,
            "-pix_fmt",
            route.pix_fmt,
        ]
        .iter()
        .map(Into::into),
    );
    a.extend(route.options.iter().map(Into::into));
    a.extend(["-f", "mp4"].iter().map(Into::into));
    a.push(output.as_os_str().to_owned());
    a
}

pub fn pts_args(file: &Path) -> Vec<OsString> {
    let mut a: Vec<OsString> = ["-hide_banner", "-v", "error"]
        .iter()
        .map(Into::into)
        .collect();
    a.extend(input_args(file));
    a.extend(
        [
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=time_base:frame=pts",
            "-of",
            "json",
        ]
        .iter()
        .map(Into::into),
    );
    a
}

pub fn oracle_spec(config: &FixtureConfig, output: &Path, fixture: &str) -> ProcessSpec {
    let manifest = config.fixtures_dir.join("manifest.json");
    let mut spec = match &config.interpreter {
        Some(interp) => ProcessSpec::new(interp, config.timeout).arg(config.verifier.as_os_str()),
        None => ProcessSpec::new(&config.verifier, config.timeout),
    };
    spec = spec
        .arg(output.as_os_str())
        .arg("-m")
        .arg(manifest.as_os_str())
        .arg("-e")
        .arg(fixture)
        .arg("--skip-sha");
    spec
}

fn oracle_summary(stdout: &str) -> Vec<String> {
    stdout
        .lines()
        .map(str::trim)
        .filter(|l| {
            l.contains("PASS")
                || l.contains("FAIL")
                || l.contains("[ERROR]")
                || l.starts_with("Verification Results")
        })
        .take(12)
        .map(|l| l.chars().take(240).collect())
        .collect()
}

/// Runs the fixture checks for every in-scope validated route.
pub fn verify_fixtures(
    session: &mut Session<'_>,
    config: &FixtureConfig,
    encodes: &[EncodeResult],
) -> FixtureReport {
    let oracle = config
        .verifier
        .file_name()
        .map_or_else(|| "verifier".into(), |n| n.to_string_lossy().into_owned());
    let mut report = FixtureReport {
        oracle: format!(
            "{} (external, barcode/frame-index/audio-click)",
            session.sanitize(&oracle)
        ),
        runs: Vec::new(),
    };
    let routes: Vec<(&EncodeRoute, &str)> = ENCODE_ROUTES
        .iter()
        .filter(|r| {
            encodes
                .iter()
                .any(|e| e.route == r.id && e.state.is_validated())
        })
        .filter_map(|r| Some((r, fixture_for(r)?)))
        .collect();
    let manifest_path = config.fixtures_dir.join("manifest.json");
    let manifest: Result<Manifest, String> = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("cannot read the fixture manifest: {e}"))
        .and_then(|t| {
            serde_json::from_str(&t).map_err(|e| format!("fixture manifest is not valid: {e}"))
        });
    for (route, fixture) in routes {
        let mut run = FixtureRun {
            route: route.id.to_owned(),
            fixture: fixture.to_owned(),
            state: CheckState::Unverified {
                reason: String::new(),
            },
            encode_ms: None,
            expected_frames: None,
            observed: None,
            pts_identical: None,
            oracle_exit: None,
            oracle_summary: Vec::new(),
        };
        let expected = match &manifest {
            Ok(m) => m.fixtures.get(fixture).map(|e| e.expected_frame_count),
            Err(e) => {
                run.state = CheckState::Unverified {
                    reason: session.sanitize(e),
                };
                report.runs.push(run);
                continue;
            }
        };
        let Some(expected) = expected else {
            run.state = CheckState::Unverified {
                reason: format!("{fixture} is not in the fixture manifest"),
            };
            report.runs.push(run);
            continue;
        };
        run.expected_frames = Some(expected);
        run.state = verify_one(session, config, route, fixture, expected, &mut run);
        report.runs.push(run);
    }
    report
}

fn verify_one(
    session: &mut Session<'_>,
    config: &FixtureConfig,
    route: &EncodeRoute,
    fixture: &str,
    expected: u64,
    run: &mut FixtureRun,
) -> CheckState {
    let source = config.fixtures_dir.join(fixture);
    let output = config.work_dir.join(format!("fixture-{}.mp4", route.id));
    let spec = ProcessSpec::new(&config.ffmpeg, config.timeout)
        .args(fixture_encode_args(route, &source, &output));
    let out = match session.run(&format!("fixture encode {}", route.id), &spec) {
        Ok(o) => o,
        Err(e) => {
            return CheckState::Unverified {
                reason: session.sanitize(&format!("FFmpeg could not be launched: {e}")),
            };
        }
    };
    run.encode_ms = Some(millis(out.elapsed));
    if !out.success() {
        let why = match out.termination {
            Termination::TimedOut => format!("timed out after {} ms", millis(config.timeout)),
            _ => summarize_stderr(&out.stderr.text()),
        };
        return CheckState::Failed {
            reason: session.sanitize(&format!("1080p encode failed: {why}")),
        };
    }

    let mut failures: Vec<String> = Vec::new();
    let mut unverified: Vec<String> = Vec::new();

    // 1. Stream facts and decoded frame count.
    let probe = ProcessSpec::new(&config.ffprobe, config.timeout)
        .args(crate::probe::ffprobe_facts_args(&output));
    match session.run(&format!("fixture facts {}", route.id), &probe) {
        Ok(p) if p.success() => match parse_stream_facts(&p.stdout.text()) {
            Ok(facts) => {
                if let Err(e) =
                    check_encode_facts(route, &facts, FIXTURE_WIDTH, FIXTURE_HEIGHT, expected)
                {
                    failures.push(e);
                }
                run.observed = Some(facts);
            }
            Err(e) => failures.push(e),
        },
        Ok(p) => failures.push(session.sanitize(&format!(
            "ffprobe could not read the output: {}",
            summarize_stderr(&p.stderr.text())
        ))),
        Err(e) => unverified.push(session.sanitize(&format!("ffprobe launch failed: {e}"))),
    }

    // 2. PTS and time base identical to the source.
    let pts_of = |session: &mut Session<'_>, label: &str, file: &Path| {
        let spec = ProcessSpec::new(&config.ffprobe, config.timeout).args(pts_args(file));
        match session.run(label, &spec) {
            Ok(p) if p.success() => parse_pts_json(&p.stdout.text()),
            Ok(p) => Err(format!(
                "ffprobe PTS read failed: {}",
                summarize_stderr(&p.stderr.text())
            )),
            Err(e) => Err(format!("ffprobe launch failed: {e}")),
        }
    };
    let src_pts = pts_of(session, &format!("fixture source pts {fixture}"), &source);
    let out_pts = pts_of(
        session,
        &format!("fixture output pts {}", route.id),
        &output,
    );
    match (src_pts, out_pts) {
        (Ok(a), Ok(b)) => {
            let same = a == b;
            run.pts_identical = Some(same);
            if !same {
                let detail = if a.time_base != b.time_base {
                    format!("time base {} became {}", a.time_base, b.time_base)
                } else if a.pts.len() != b.pts.len() {
                    format!("{} source frames became {}", a.pts.len(), b.pts.len())
                } else {
                    let i = a
                        .pts
                        .iter()
                        .zip(&b.pts)
                        .position(|(x, y)| x != y)
                        .unwrap_or(0);
                    format!("frame {i} PTS {} became {}", a.pts[i], b.pts[i])
                };
                failures.push(format!("PTS differ from the source: {detail}"));
            }
        }
        (Err(e), _) | (_, Err(e)) => unverified.push(session.sanitize(&e)),
    }

    // 3. External barcode oracle.
    let spec = oracle_spec(config, &output, fixture);
    match session.run(&format!("fixture oracle {}", route.id), &spec) {
        Ok(o) => {
            run.oracle_summary = oracle_summary(&session.sanitize(&o.stdout.text()));
            match o.termination {
                Termination::Exited(code) => {
                    run.oracle_exit = Some(code);
                    if code != 0 {
                        failures.push(format!("fixture oracle reported FAIL (exit {code})"));
                    }
                }
                Termination::TimedOut => unverified.push(format!(
                    "fixture oracle did not finish within {} ms",
                    millis(config.timeout)
                )),
                Termination::Signaled => {
                    unverified.push("fixture oracle was terminated by a signal".to_owned());
                }
            }
        }
        Err(e) => {
            unverified.push(session.sanitize(&format!("fixture oracle could not be launched: {e}")))
        }
    }

    if !failures.is_empty() {
        CheckState::Failed {
            reason: failures.join("; "),
        }
    } else if !unverified.is_empty() {
        CheckState::Unverified {
            reason: unverified.join("; "),
        }
    } else {
        CheckState::Passed
    }
}
